package com.erp.sales;

import com.erp.auth.*;
import com.erp.common.*;
import com.erp.master.*;
import com.erp.sales.SalesModels.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.util.*;

@Service
public class SalesService {
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("9999999999999999.99");
    private final SalesMapper mapper;
    private final UserMapper users;
    public SalesService(SalesMapper mapper, UserMapper users) { this.mapper=mapper; this.users=users; }

    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','SALES','WAREHOUSE')")
    public PageResult<Order> list(PageQuery filter, Long customerId, SalesStatus status, Role role) {
        return new PageResult<>(mapper.list(filter, filter.offset(), customerId, status, role), mapper.count(filter, customerId, status, role), filter.page(), filter.size());
    }
    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','SALES','WAREHOUSE')")
    public Detail get(long id, Role role) {
        var order=mapper.find(id);
        if (order==null || (role==Role.WAREHOUSE && order.status()!=SalesStatus.APPROVED && order.status()!=SalesStatus.SHIPPED)) throw BusinessException.notFound();
        return detail(order);
    }
    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','SALES','WAREHOUSE')")
    public Shipment shipment(long id) {
        var header=mapper.shipment(id);
        if (header==null) throw BusinessException.notFound();
        return new Shipment(header, mapper.shipmentLines(id));
    }
    private Detail detail(Order order) {
        var shipment=mapper.shipmentForOrder(order.id());
        return new Detail(order,mapper.lines(order.id()),shipment==null?null:new Shipment(shipment,mapper.shipmentLines(shipment.id())),mapper.events(order.id()));
    }
    private AppUser actor(String username) {
        var user=users.findByUsername(username);
        if (user==null || !user.enabled()) throw new BadCredentialsException("Inactive identity");
        return user;
    }
    private Order lock(long id) {
        var order=mapper.lock(id);
        if (order==null) throw BusinessException.notFound();
        return order;
    }
    private void version(Order order, long expected) {
        if (order.version()!=expected) throw conflict("VERSION_CONFLICT","单据已被修改，请刷新当前单据再操作");
    }
    private void state(Order order, SalesStatus required) {
        if (order.status()!=required) throw conflict("INVALID_STATE","当前单据状态不允许此操作，请刷新单据");
    }
    private Partner customer(long id) {
        var partner=mapper.lockCustomer(id);
        if (partner==null || !partner.enabled() || partner.type()==PartnerType.SUPPLIER)
            throw conflict("INVALID_CUSTOMER","客户不存在、已停用或类型不符，请重新选择客户");
        return partner;
    }
    private Map<Long,Sku> skus(Collection<Long> ids) {
        var result=new TreeMap<Long,Sku>();
        for (long id:new TreeSet<>(ids)) {
            var sku=mapper.lockSku(id);
            if (sku==null || !sku.enabled()) throw conflict("INVALID_SKU","商品 "+(sku==null?id:sku.code())+" 不存在或已停用，请重新选择商品");
            result.put(id,sku);
        }
        return result;
    }
    private List<Line> prepare(SalesInput input, Map<Long,Sku> skus) {
        var result=new ArrayList<Line>();
        var quantities=new HashMap<Long,Long>();
        BigDecimal total=BigDecimal.ZERO;
        for (var line:input.lines()) {
            long aggregate=quantities.merge(line.skuId(),line.quantity().longValue(),Long::sum);
            if (aggregate>Integer.MAX_VALUE) throw invalid("QUANTITY_LIMIT","同一商品的销售数量合计不能超过2147483647");
            var sku=skus.get(line.skuId());
            var price=line.unitPrice().setScale(2);
            var amount=price.multiply(BigDecimal.valueOf(line.quantity()));
            total=total.add(amount);
            if (amount.compareTo(MAX_AMOUNT)>0 || total.compareTo(MAX_AMOUNT)>0) throw invalid("AMOUNT_LIMIT","销售金额超过支持的上限，请减少数量或单价");
            result.add(new Line(0,sku.id(),sku.code(),sku.name(),sku.unit(),line.quantity(),price,amount));
        }
        return result;
    }
    private BigDecimal total(List<Line> lines) { return lines.stream().map(Line::lineAmount).reduce(BigDecimal.ZERO.setScale(2),BigDecimal::add); }
    private void event(long orderId,String action,AppUser user) { mapper.event(orderId,action,user.id(),user.displayName()); }
    private String number(String prefix) { return prefix+"-"+UUID.randomUUID().toString().replace("-","").toUpperCase(Locale.ROOT); }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('SALES')")
    public Detail create(SalesInput input,String username) {
        var user=actor(username); var customer=customer(input.customerId());
        var lines=prepare(input,skus(input.lines().stream().map(SalesInput.Line::skuId).toList()));
        mapper.insert(number("SO"),customer,total(lines),user.id(),user.displayName());
        long id=mapper.lastId();
        for(var line:lines) mapper.insertLine(id,line);
        event(id,"CREATED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('SALES')")
    public Detail edit(long id,SalesInput.Edit input,String username) {
        var order=lock(id); state(order,SalesStatus.DRAFT); version(order,input.version());
        var user=actor(username); var customer=customer(input.customerId());
        var lines=prepare(input.document(),skus(input.lines().stream().map(SalesInput.Line::skuId).toList()));
        mapper.updateDraft(id,customer,total(lines)); mapper.deleteLines(id);
        for(var line:lines) mapper.insertLine(id,line);
        event(id,"UPDATED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('SALES')")
    public Detail approve(long id,long expectedVersion,String username) {
        var order=lock(id); state(order,SalesStatus.DRAFT); version(order,expectedVersion);
        var user=actor(username); var customer=customer(order.customerId());
        var lines=mapper.lines(id); var current=skus(lines.stream().map(Line::skuId).toList());
        // Snapshot refresh and state change share the master-data row locks and order lock.
        for(var line:lines) mapper.snapshotLine(line.id(),current.get(line.skuId()));
        mapper.approve(id,customer); event(id,"APPROVED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('SALES')")
    public Detail cancel(long id,long expectedVersion,String username) {
        var order=lock(id);
        if(order.status()!=SalesStatus.DRAFT && order.status()!=SalesStatus.APPROVED) throw conflict("INVALID_STATE","只有草稿或已审核销售单可以取消，请刷新单据");
        version(order,expectedVersion);
        var user=actor(username); mapper.cancel(id); event(id,"CANCELLED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('WAREHOUSE')")
    public Shipment ship(long id,String username) {
        var order=lock(id);
        // READ_COMMITTED ensures a waiter sees the winning transaction's shipment after acquiring the lock.
        if(order.status()==SalesStatus.SHIPPED) {
            var existing=mapper.shipmentForOrder(id);
            return new Shipment(existing,mapper.shipmentLines(existing.id()));
        }
        state(order,SalesStatus.APPROVED);
        var user=actor(username);
        var grouped=new TreeMap<Long,ShipmentLine>();
        for(var line:mapper.lines(id)) {
            var previous=grouped.get(line.skuId());
            long quantity=(previous==null?0L:previous.quantity())+line.quantity();
            if(quantity>Integer.MAX_VALUE) throw conflict("QUANTITY_LIMIT","商品 "+line.skuCode()+" 的出库数量超出上限");
            grouped.put(line.skuId(),new ShipmentLine(line.skuId(),line.skuCode(),line.skuName(),line.unit(),(int)quantity));
        }
        var shipmentNo=number("SH");
        mapper.insertShipment(shipmentNo,order,user.id(),user.displayName()); long shipmentId=mapper.lastId();
        for(var line:grouped.values()) {
            if(mapper.decrementStock(line.skuId(),line.quantity())!=1) {
                var available=mapper.stockQuantity(line.skuId());
                throw conflict("INSUFFICIENT_STOCK","商品 "+line.skuCode()+"（"+line.skuName()+"）库存不足：需要 "+line.quantity()+" "+line.unit()+"，当前可用 "+(available==null?0:available)+" "+line.unit()+"。本单未出库，请补货后重试");
            }
            mapper.movement(line,shipmentId,shipmentNo,order,user.id(),user.displayName());
        }
        mapper.ship(id); event(id,"SHIPPED",user);
        return new Shipment(mapper.shipment(shipmentId),mapper.shipmentLines(shipmentId));
    }
    private static BusinessException invalid(String code,String message) { return new BusinessException(HttpStatus.BAD_REQUEST,code,message); }
    private static BusinessException conflict(String code,String message) { return new BusinessException(HttpStatus.CONFLICT,code,message); }
}
