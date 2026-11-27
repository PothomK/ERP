package com.erp.purchase;

import com.erp.auth.*;
import com.erp.common.*;
import com.erp.master.*;
import com.erp.purchase.PurchaseModels.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.util.*;

@Service
public class PurchaseService {
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("9999999999999999.99");
    private final PurchaseMapper mapper;
    private final UserMapper users;
    public PurchaseService(PurchaseMapper mapper, UserMapper users) { this.mapper=mapper; this.users=users; }

    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','PURCHASE','WAREHOUSE','FINANCE')")
    public PageResult<Order> list(PageQuery filter, Long supplierId, PurchaseStatus status, Role role) {
        return new PageResult<>(mapper.list(filter, filter.offset(), supplierId, status, role), mapper.count(filter, supplierId, status, role), filter.page(), filter.size());
    }
    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','PURCHASE','WAREHOUSE','FINANCE')")
    public Detail get(long id, Role role) {
        var order=mapper.find(id);
        if (order==null || (role==Role.WAREHOUSE && order.status()!=PurchaseStatus.APPROVED && order.status()!=PurchaseStatus.RECEIVED)
            || (role==Role.FINANCE && order.status()!=PurchaseStatus.RECEIVED)) throw BusinessException.notFound();
        return detail(order);
    }
    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','PURCHASE','WAREHOUSE')")
    public Receipt receipt(long id) {
        var header=mapper.receipt(id);
        if (header==null) throw BusinessException.notFound();
        return new Receipt(header, mapper.receiptLines(id));
    }
    private Detail detail(Order order) {
        var receipt=mapper.receiptForOrder(order.id());
        return new Detail(order,mapper.lines(order.id()),receipt==null?null:new Receipt(receipt,mapper.receiptLines(receipt.id())),mapper.events(order.id()));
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
    private void state(Order order, PurchaseStatus required) {
        if (order.status()!=required) throw conflict("INVALID_STATE","当前单据状态不允许此操作，请刷新单据");
    }
    private Partner supplier(long id) {
        var partner=mapper.lockSupplier(id);
        if (partner==null || !partner.enabled() || partner.type()==PartnerType.CUSTOMER)
            throw conflict("INVALID_SUPPLIER","供应商不存在、已停用或类型不符，请重新选择供应商");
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
    private List<Line> prepare(PurchaseInput input, Map<Long,Sku> skus) {
        var result=new ArrayList<Line>();
        var quantities=new HashMap<Long,Long>();
        BigDecimal total=BigDecimal.ZERO;
        for (var line:input.lines()) {
            long aggregate=quantities.merge(line.skuId(),line.quantity().longValue(),Long::sum);
            if (aggregate>Integer.MAX_VALUE) throw invalid("QUANTITY_LIMIT","同一商品的采购数量合计不能超过2147483647");
            var sku=skus.get(line.skuId());
            var price=line.unitPrice().setScale(2);
            var amount=price.multiply(BigDecimal.valueOf(line.quantity()));
            total=total.add(amount);
            if (amount.compareTo(MAX_AMOUNT)>0 || total.compareTo(MAX_AMOUNT)>0) throw invalid("AMOUNT_LIMIT","采购金额超过支持的上限，请减少数量或单价");
            result.add(new Line(0,sku.id(),sku.code(),sku.name(),sku.unit(),line.quantity(),price,amount));
        }
        return result;
    }
    private BigDecimal total(List<Line> lines) { return lines.stream().map(Line::lineAmount).reduce(BigDecimal.ZERO.setScale(2),BigDecimal::add); }
    private void event(long orderId,String action,AppUser user) { mapper.event(orderId,action,user.id(),user.displayName()); }
    private String number(String prefix) { return prefix+"-"+UUID.randomUUID().toString().replace("-","").toUpperCase(Locale.ROOT); }

    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('PURCHASE')")
    public Detail create(PurchaseInput input,String username) {
        var user=actor(username); var supplier=supplier(input.supplierId());
        var lines=prepare(input,skus(input.lines().stream().map(PurchaseInput.Line::skuId).toList()));
        mapper.insert(number("PO"),supplier,total(lines),user.id(),user.displayName());
        long id=mapper.lastId();
        for(var line:lines) mapper.insertLine(id,line);
        event(id,"CREATED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('PURCHASE')")
    public Detail edit(long id,PurchaseInput.Edit input,String username) {
        var order=lock(id); state(order,PurchaseStatus.DRAFT); version(order,input.version());
        var user=actor(username); var supplier=supplier(input.supplierId());
        var lines=prepare(input.document(),skus(input.lines().stream().map(PurchaseInput.Line::skuId).toList()));
        mapper.updateDraft(id,supplier,total(lines)); mapper.deleteLines(id);
        for(var line:lines) mapper.insertLine(id,line);
        event(id,"UPDATED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('PURCHASE')")
    public Detail approve(long id,long expectedVersion,String username) {
        var order=lock(id); state(order,PurchaseStatus.DRAFT); version(order,expectedVersion);
        var user=actor(username); var supplier=supplier(order.supplierId());
        var lines=mapper.lines(id); var current=skus(lines.stream().map(Line::skuId).toList());
        // Snapshot refresh and state change share the master-data row locks and order lock.
        for(var line:lines) mapper.snapshotLine(line.id(),current.get(line.skuId()));
        mapper.approve(id,supplier); event(id,"APPROVED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('PURCHASE')")
    public Detail cancel(long id,long expectedVersion,String username) {
        var order=lock(id);
        if(order.status()!=PurchaseStatus.DRAFT && order.status()!=PurchaseStatus.APPROVED) throw conflict("INVALID_STATE","只有草稿或已审核采购单可以取消，请刷新单据");
        version(order,expectedVersion);
        var user=actor(username); mapper.cancel(id); event(id,"CANCELLED",user);
        return detail(mapper.find(id));
    }
    @Transactional(isolation=Isolation.READ_COMMITTED)
    @PreAuthorize("hasRole('WAREHOUSE')")
    public Receipt receive(long id,String username) {
        var order=lock(id);
        // READ_COMMITTED ensures a waiter sees the winning transaction's receipt after acquiring the lock.
        if(order.status()==PurchaseStatus.RECEIVED) {
            var existing=mapper.receiptForOrder(id);
            return new Receipt(existing,mapper.receiptLines(existing.id()));
        }
        state(order,PurchaseStatus.APPROVED);
        var user=actor(username);
        var grouped=new TreeMap<Long,ReceiptLine>();
        for(var line:mapper.lines(id)) {
            var previous=grouped.get(line.skuId());
            long quantity=(previous==null?0L:previous.quantity())+line.quantity();
            if(quantity>Integer.MAX_VALUE) throw conflict("QUANTITY_LIMIT","商品 "+line.skuCode()+" 的收货数量超出上限");
            grouped.put(line.skuId(),new ReceiptLine(line.skuId(),line.skuCode(),line.skuName(),line.unit(),(int)quantity));
        }
        var receiptNo=number("RC");
        mapper.insertReceipt(receiptNo,order,user.id(),user.displayName()); long receiptId=mapper.lastId();
        for(var line:grouped.values()) {
            if(mapper.incrementStock(line.skuId(),line.quantity())!=1) throw conflict("STOCK_LIMIT","商品 "+line.skuCode()+" 的库存余额不存在或将超过2147483647，收货未完成");
            mapper.movement(line,receiptId,receiptNo,order,user.id(),user.displayName());
        }
        mapper.payable(order); mapper.receive(id); event(id,"RECEIVED",user);
        return new Receipt(mapper.receipt(receiptId),mapper.receiptLines(receiptId));
    }
    private static BusinessException invalid(String code,String message) { return new BusinessException(HttpStatus.BAD_REQUEST,code,message); }
    private static BusinessException conflict(String code,String message) { return new BusinessException(HttpStatus.CONFLICT,code,message); }
}
