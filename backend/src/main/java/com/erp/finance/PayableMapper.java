package com.erp.finance;

import com.erp.common.PageQuery;
import com.erp.finance.PayableModels.*;
import org.apache.ibatis.annotations.*;
import java.math.BigDecimal;
import java.util.List;

@Mapper
public interface PayableMapper {
    String COLUMNS = "p.id,p.purchase_order_id,o.order_no AS purchase_order_no,p.supplier_id,p.supplier_code,p.supplier_name,p.total_amount,p.paid_amount,(p.total_amount-p.paid_amount) AS remaining_amount,p.status,p.created_at";
    String FROM = " FROM payable p JOIN purchase_order o ON o.id=p.purchase_order_id ";
    String FILTER = "<where><if test='filter.q != &quot;&quot;'> AND (LOCATE(#{filter.q},CONVERT(o.order_no USING utf8mb4))>0 OR LOCATE(#{filter.q},p.supplier_code)>0 OR LOCATE(#{filter.q},p.supplier_name)>0)</if><if test='purchaseOrderId != null'> AND p.purchase_order_id=#{purchaseOrderId}</if><choose><when test='status.name() == &quot;OPEN&quot;'> AND p.status IN ('UNPAID','PARTIAL')</when><when test='status.name() != &quot;ALL&quot;'> AND p.status=#{status}</when></choose></where>";
    @Select("<script>SELECT " + COLUMNS + FROM + FILTER + " ORDER BY p.id DESC LIMIT #{filter.size} OFFSET #{offset}</script>")
    List<Payable> list(@Param("filter") PageQuery filter, @Param("offset") int offset, @Param("status") PayableFilter status, @Param("purchaseOrderId") Long purchaseOrderId);
    @Select("<script>SELECT COUNT(*)" + FROM + FILTER + "</script>")
    long count(@Param("filter") PageQuery filter, @Param("status") PayableFilter status, @Param("purchaseOrderId") Long purchaseOrderId);
    @Select("SELECT " + COLUMNS + FROM + "WHERE p.id=#{id}") Payable find(long id);
    @Select("SELECT id,total_amount,paid_amount FROM payable WHERE id=#{id} FOR UPDATE") Balance lock(long id);

    String PAYMENT_COLUMNS = "id,payable_id,request_id,amount,registered_by,registered_by_name,registered_at";
    @Select("SELECT " + PAYMENT_COLUMNS + " FROM payable_payment WHERE payable_id=#{payableId} ORDER BY id") List<Payment> payments(long payableId);
    @Select("SELECT " + PAYMENT_COLUMNS + " FROM payable_payment WHERE request_id=#{requestId}") Payment paymentByRequest(String requestId);
    @Insert("INSERT INTO payable_payment(payable_id,request_id,amount,registered_by,registered_by_name) VALUES(#{payableId},#{requestId},#{amount},#{actorId},#{actorName})")
    void insertPayment(@Param("payableId") long payableId, @Param("requestId") String requestId, @Param("amount") BigDecimal amount, @Param("actorId") long actorId, @Param("actorName") String actorName);
    @Update("UPDATE payable SET paid_amount=#{paidAmount},status=#{status} WHERE id=#{id}")
    int updatePaid(@Param("id") long id, @Param("paidAmount") BigDecimal paidAmount, @Param("status") PayableStatus status);
}
