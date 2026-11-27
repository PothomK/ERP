package com.erp.purchase;

import com.erp.auth.Role;
import com.erp.common.PageQuery;
import com.erp.master.Partner;
import com.erp.master.PartnerMapper;
import com.erp.master.Sku;
import com.erp.purchase.PurchaseModels.*;
import org.apache.ibatis.annotations.*;
import java.math.BigDecimal;
import java.util.List;

@Mapper
public interface PurchaseMapper {
    String COLUMNS = "id,order_no,supplier_id,supplier_code,supplier_name,status,total_amount,version,created_by,created_by_name,created_at,updated_at,approved_at,received_at,cancelled_at";
    // Search input can be Chinese even when the document number is ASCII; convert the column, not the parameter.
    String FILTER = "<where><if test='filter.q != &quot;&quot;'> AND (LOCATE(#{filter.q},CONVERT(order_no USING utf8mb4))>0 OR LOCATE(#{filter.q},supplier_code)>0 OR LOCATE(#{filter.q},supplier_name)>0)</if><if test='supplierId != null'> AND supplier_id=#{supplierId}</if><if test='status != null'> AND status=#{status}</if><if test='role.name() == &quot;WAREHOUSE&quot;'> AND status IN ('APPROVED','RECEIVED')</if><if test='role.name() == &quot;FINANCE&quot;'> AND status='RECEIVED'</if></where>";
    @Select("<script>SELECT " + COLUMNS + " FROM purchase_order " + FILTER + " ORDER BY id DESC LIMIT #{filter.size} OFFSET #{offset}</script>")
    List<Order> list(@Param("filter") PageQuery filter, @Param("offset") int offset, @Param("supplierId") Long supplierId, @Param("status") PurchaseStatus status, @Param("role") Role role);
    @Select("<script>SELECT COUNT(*) FROM purchase_order " + FILTER + "</script>")
    long count(@Param("filter") PageQuery filter, @Param("supplierId") Long supplierId, @Param("status") PurchaseStatus status, @Param("role") Role role);
    @Select("SELECT " + COLUMNS + " FROM purchase_order WHERE id=#{id}") Order find(long id);
    @Select("SELECT " + COLUMNS + " FROM purchase_order WHERE id=#{id} FOR UPDATE") Order lock(long id);
    @Select("SELECT " + PartnerMapper.COLUMNS + " FROM business_partner WHERE id=#{id} FOR UPDATE") Partner lockSupplier(long id);
    @Select("SELECT id,code,name,unit,enabled,0 AS stock_quantity,created_at,updated_at FROM sku WHERE id=#{id} FOR UPDATE") Sku lockSku(long id);
    @Insert("INSERT INTO purchase_order(order_no,supplier_id,supplier_code,supplier_name,total_amount,created_by,created_by_name) VALUES(#{orderNo},#{supplier.id},#{supplier.code},#{supplier.name},#{amount},#{actorId},#{actorName})")
    void insert(@Param("orderNo") String orderNo, @Param("supplier") Partner supplier, @Param("amount") BigDecimal amount, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Select("SELECT LAST_INSERT_ID()") long lastId();
    @Update("UPDATE purchase_order SET supplier_id=#{supplier.id},supplier_code=#{supplier.code},supplier_name=#{supplier.name},total_amount=#{amount},version=version+1,updated_at=CURRENT_TIMESTAMP(6) WHERE id=#{id}")
    void updateDraft(@Param("id") long id, @Param("supplier") Partner supplier, @Param("amount") BigDecimal amount);
    @Update("UPDATE purchase_order SET supplier_code=#{supplier.code},supplier_name=#{supplier.name},status='APPROVED',approved_at=CURRENT_TIMESTAMP(6),updated_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=#{id}")
    void approve(@Param("id") long id, @Param("supplier") Partner supplier);
    @Update("UPDATE purchase_order SET status='CANCELLED',cancelled_at=CURRENT_TIMESTAMP(6),updated_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=#{id}") void cancel(long id);
    @Update("UPDATE purchase_order SET status='RECEIVED',received_at=CURRENT_TIMESTAMP(6),updated_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=#{id}") void receive(long id);
    @Select("SELECT id,sku_id,sku_code,sku_name,unit,quantity,unit_price,line_amount FROM purchase_order_line WHERE purchase_order_id=#{id} ORDER BY id") List<Line> lines(long id);
    @Delete("DELETE FROM purchase_order_line WHERE purchase_order_id=#{id}") void deleteLines(long id);
    @Insert("INSERT INTO purchase_order_line(purchase_order_id,sku_id,sku_code,sku_name,unit,quantity,unit_price,line_amount) VALUES(#{orderId},#{line.skuId},#{line.skuCode},#{line.skuName},#{line.unit},#{line.quantity},#{line.unitPrice},#{line.lineAmount})")
    void insertLine(@Param("orderId") long orderId, @Param("line") Line line);
    @Update("UPDATE purchase_order_line SET sku_code=#{sku.code},sku_name=#{sku.name},unit=#{sku.unit} WHERE id=#{lineId}")
    void snapshotLine(@Param("lineId") long lineId, @Param("sku") Sku sku);
    @Insert("INSERT INTO purchase_order_event(purchase_order_id,action,operator_id,operator_name) VALUES(#{orderId},#{action},#{actorId},#{actorName})")
    void event(@Param("orderId") long orderId, @Param("action") String action, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Select("SELECT id,action,operator_id,operator_name,created_at FROM purchase_order_event WHERE purchase_order_id=#{id} ORDER BY id") List<Event> events(long id);
    String RECEIPT_COLUMNS = "id,receipt_no,purchase_order_id,purchase_order_no,received_by,received_by_name,received_at";
    @Select("SELECT " + RECEIPT_COLUMNS + " FROM stock_receipt WHERE id=#{id}") ReceiptHeader receipt(long id);
    @Select("SELECT " + RECEIPT_COLUMNS + " FROM stock_receipt WHERE purchase_order_id=#{id}") ReceiptHeader receiptForOrder(long id);
    @Select("SELECT sku_id,sku_code,sku_name,unit,quantity FROM stock_movement WHERE type='IN' AND source_id=#{receiptId} ORDER BY sku_id") List<ReceiptLine> receiptLines(long receiptId);
    @Insert("INSERT INTO stock_receipt(receipt_no,purchase_order_id,purchase_order_no,received_by,received_by_name) VALUES(#{receiptNo},#{order.id},#{order.orderNo},#{actorId},#{actorName})")
    void insertReceipt(@Param("receiptNo") String receiptNo, @Param("order") Order order, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Update("UPDATE stock_balance SET quantity=quantity+#{quantity},updated_at=CURRENT_TIMESTAMP(6) WHERE warehouse_id=1 AND sku_id=#{skuId} AND quantity<=2147483647-#{quantity}")
    int incrementStock(@Param("skuId") long skuId, @Param("quantity") int quantity);
    @Insert("INSERT INTO stock_movement(warehouse_id,sku_id,sku_code,sku_name,unit,quantity,type,source_id,source_no,purchase_order_id,purchase_order_no,operator_id,operator_name) VALUES(1,#{line.skuId},#{line.skuCode},#{line.skuName},#{line.unit},#{line.quantity},'IN',#{receiptId},#{receiptNo},#{order.id},#{order.orderNo},#{actorId},#{actorName})")
    void movement(@Param("line") ReceiptLine line, @Param("receiptId") long receiptId, @Param("receiptNo") String receiptNo, @Param("order") Order order, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Insert("INSERT INTO payable(purchase_order_id,supplier_id,supplier_code,supplier_name,total_amount,paid_amount,status) VALUES(#{id},#{supplierId},#{supplierCode},#{supplierName},#{totalAmount},0,'UNPAID')") void payable(Order order);
}
