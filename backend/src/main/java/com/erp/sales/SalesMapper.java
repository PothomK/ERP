package com.erp.sales;

import com.erp.auth.Role;
import com.erp.common.PageQuery;
import com.erp.master.Partner;
import com.erp.master.PartnerMapper;
import com.erp.master.Sku;
import com.erp.sales.SalesModels.*;
import org.apache.ibatis.annotations.*;
import java.math.BigDecimal;
import java.util.List;

@Mapper
public interface SalesMapper {
    String COLUMNS = "id,order_no,customer_id,customer_code,customer_name,status,total_amount,version,created_by,created_by_name,created_at,updated_at,approved_at,shipped_at,cancelled_at";
    // Search input can be Chinese even when the document number is ASCII; convert the column, not the parameter.
    String FILTER = "<where><if test='filter.q != &quot;&quot;'> AND (LOCATE(#{filter.q},CONVERT(order_no USING utf8mb4))>0 OR LOCATE(#{filter.q},customer_code)>0 OR LOCATE(#{filter.q},customer_name)>0)</if><if test='customerId != null'> AND customer_id=#{customerId}</if><if test='status != null'> AND status=#{status}</if><if test='role.name() == &quot;WAREHOUSE&quot;'> AND status IN ('APPROVED','SHIPPED')</if></where>";
    @Select("<script>SELECT " + COLUMNS + " FROM sales_order " + FILTER + " ORDER BY id DESC LIMIT #{filter.size} OFFSET #{offset}</script>")
    List<Order> list(@Param("filter") PageQuery filter, @Param("offset") int offset, @Param("customerId") Long customerId, @Param("status") SalesStatus status, @Param("role") Role role);
    @Select("<script>SELECT COUNT(*) FROM sales_order " + FILTER + "</script>")
    long count(@Param("filter") PageQuery filter, @Param("customerId") Long customerId, @Param("status") SalesStatus status, @Param("role") Role role);
    @Select("SELECT " + COLUMNS + " FROM sales_order WHERE id=#{id}") Order find(long id);
    @Select("SELECT " + COLUMNS + " FROM sales_order WHERE id=#{id} FOR UPDATE") Order lock(long id);
    @Select("SELECT " + PartnerMapper.COLUMNS + " FROM business_partner WHERE id=#{id} FOR UPDATE") Partner lockCustomer(long id);
    @Select("SELECT id,code,name,unit,enabled,0 AS stock_quantity,created_at,updated_at FROM sku WHERE id=#{id} FOR UPDATE") Sku lockSku(long id);
    @Insert("INSERT INTO sales_order(order_no,customer_id,customer_code,customer_name,total_amount,created_by,created_by_name) VALUES(#{orderNo},#{customer.id},#{customer.code},#{customer.name},#{amount},#{actorId},#{actorName})")
    void insert(@Param("orderNo") String orderNo, @Param("customer") Partner customer, @Param("amount") BigDecimal amount, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Select("SELECT LAST_INSERT_ID()") long lastId();
    @Update("UPDATE sales_order SET customer_id=#{customer.id},customer_code=#{customer.code},customer_name=#{customer.name},total_amount=#{amount},version=version+1,updated_at=CURRENT_TIMESTAMP(6) WHERE id=#{id}")
    void updateDraft(@Param("id") long id, @Param("customer") Partner customer, @Param("amount") BigDecimal amount);
    @Update("UPDATE sales_order SET customer_code=#{customer.code},customer_name=#{customer.name},status='APPROVED',approved_at=CURRENT_TIMESTAMP(6),updated_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=#{id}")
    void approve(@Param("id") long id, @Param("customer") Partner customer);
    @Update("UPDATE sales_order SET status='CANCELLED',cancelled_at=CURRENT_TIMESTAMP(6),updated_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=#{id}") void cancel(long id);
    @Update("UPDATE sales_order SET status='SHIPPED',shipped_at=CURRENT_TIMESTAMP(6),updated_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=#{id}") void ship(long id);
    @Select("SELECT id,sku_id,sku_code,sku_name,unit,quantity,unit_price,line_amount FROM sales_order_line WHERE sales_order_id=#{id} ORDER BY id") List<Line> lines(long id);
    @Delete("DELETE FROM sales_order_line WHERE sales_order_id=#{id}") void deleteLines(long id);
    @Insert("INSERT INTO sales_order_line(sales_order_id,sku_id,sku_code,sku_name,unit,quantity,unit_price,line_amount) VALUES(#{orderId},#{line.skuId},#{line.skuCode},#{line.skuName},#{line.unit},#{line.quantity},#{line.unitPrice},#{line.lineAmount})")
    void insertLine(@Param("orderId") long orderId, @Param("line") Line line);
    @Update("UPDATE sales_order_line SET sku_code=#{sku.code},sku_name=#{sku.name},unit=#{sku.unit} WHERE id=#{lineId}")
    void snapshotLine(@Param("lineId") long lineId, @Param("sku") Sku sku);
    @Insert("INSERT INTO sales_order_event(sales_order_id,action,operator_id,operator_name) VALUES(#{orderId},#{action},#{actorId},#{actorName})")
    void event(@Param("orderId") long orderId, @Param("action") String action, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Select("SELECT id,action,operator_id,operator_name,created_at FROM sales_order_event WHERE sales_order_id=#{id} ORDER BY id") List<Event> events(long id);
    String SHIPMENT_COLUMNS = "id,shipment_no,sales_order_id,sales_order_no,shipped_by,shipped_by_name,shipped_at";
    @Select("SELECT " + SHIPMENT_COLUMNS + " FROM stock_shipment WHERE id=#{id}") ShipmentHeader shipment(long id);
    @Select("SELECT " + SHIPMENT_COLUMNS + " FROM stock_shipment WHERE sales_order_id=#{id}") ShipmentHeader shipmentForOrder(long id);
    @Select("SELECT sku_id,sku_code,sku_name,unit,-quantity AS quantity FROM stock_movement WHERE type='OUT' AND shipment_id=#{shipmentId} ORDER BY sku_id") List<ShipmentLine> shipmentLines(long shipmentId);
    @Insert("INSERT INTO stock_shipment(shipment_no,sales_order_id,sales_order_no,shipped_by,shipped_by_name) VALUES(#{shipmentNo},#{order.id},#{order.orderNo},#{actorId},#{actorName})")
    void insertShipment(@Param("shipmentNo") String shipmentNo, @Param("order") Order order, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Update("UPDATE stock_balance SET quantity=quantity-#{quantity},updated_at=CURRENT_TIMESTAMP(6) WHERE warehouse_id=1 AND sku_id=#{skuId} AND quantity>=#{quantity}")
    int decrementStock(@Param("skuId") long skuId, @Param("quantity") int quantity);
    @Select("SELECT quantity FROM stock_balance WHERE warehouse_id=1 AND sku_id=#{skuId} FOR UPDATE") Integer stockQuantity(long skuId);
    @Insert("INSERT INTO stock_movement(warehouse_id,sku_id,sku_code,sku_name,unit,quantity,type,shipment_id,source_no,sales_order_id,sales_order_no,operator_id,operator_name) VALUES(1,#{line.skuId},#{line.skuCode},#{line.skuName},#{line.unit},-#{line.quantity},'OUT',#{shipmentId},#{shipmentNo},#{order.id},#{order.orderNo},#{actorId},#{actorName})")
    void movement(@Param("line") ShipmentLine line, @Param("shipmentId") long shipmentId, @Param("shipmentNo") String shipmentNo, @Param("order") Order order, @Param("actorId") long actorId, @Param("actorName") String actorName);
}
