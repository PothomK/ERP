package com.erp.inventory;

import com.erp.common.PageQuery;
import org.apache.ibatis.annotations.*;
import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface StockMovementMapper {
    String FILTER="<where><if test='filter.q != &quot;&quot;'> AND (LOCATE(#{filter.q},sku_code)>0 OR LOCATE(#{filter.q},sku_name)>0)</if><if test='skuId != null'> AND sku_id=#{skuId}</if><if test='type != null'> AND type=#{type}</if><if test='from != null'> AND created_at &gt;= #{from}</if><if test='until != null'> AND created_at &lt; #{until}</if></where>";
    String COLUMNS="id,sku_id,sku_code,sku_name,unit,quantity,type,COALESCE(source_id,shipment_id) AS source_id,source_no,purchase_order_id,purchase_order_no,sales_order_id,sales_order_no,operator_id,operator_name,created_at";
    @Select("<script>SELECT "+COLUMNS+" FROM stock_movement "+FILTER+" ORDER BY created_at DESC,id DESC LIMIT #{filter.size} OFFSET #{offset}</script>")
    List<StockMovement> list(@Param("filter") PageQuery filter,@Param("offset") int offset,@Param("skuId") Long skuId,@Param("type") StockMovement.Type type,@Param("from") LocalDateTime from,@Param("until") LocalDateTime until);
    @Select("<script>SELECT COUNT(*) FROM stock_movement "+FILTER+"</script>")
    long count(@Param("filter") PageQuery filter,@Param("skuId") Long skuId,@Param("type") StockMovement.Type type,@Param("from") LocalDateTime from,@Param("until") LocalDateTime until);
}
