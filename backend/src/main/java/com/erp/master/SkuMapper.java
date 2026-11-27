package com.erp.master;

import com.erp.common.PageQuery;
import org.apache.ibatis.annotations.*;
import java.util.List;

@Mapper
public interface SkuMapper {
    String COLUMNS = "s.id,s.code,s.name,s.unit,s.enabled,COALESCE(b.quantity,0) AS stock_quantity,s.created_at,s.updated_at";
    String JOIN = " FROM sku s LEFT JOIN stock_balance b ON b.sku_id=s.id AND b.warehouse_id=1 ";
    String FILTER = "<where><if test='filter.q != null and filter.q != &quot;&quot;'> AND (LOCATE(#{filter.q},CONVERT(s.code USING utf8mb4))>0 OR LOCATE(#{filter.q},s.name)>0)</if><if test='filter.enabled != null'> AND s.enabled=#{filter.enabled}</if></where>";
    @Select("<script>SELECT " + COLUMNS + JOIN + FILTER + " ORDER BY s.id DESC LIMIT #{filter.size} OFFSET #{offset}</script>")
    List<Sku> list(@Param("filter") PageQuery filter, @Param("offset") int offset);
    @Select("<script>SELECT COUNT(*) FROM sku s " + FILTER + "</script>")
    long count(@Param("filter") PageQuery filter);
    @Select("SELECT " + COLUMNS + JOIN + " WHERE s.id=#{id}") Sku find(long id);
    @Select("SELECT " + COLUMNS + JOIN + " WHERE s.code=#{code}") Sku findByCode(String code);
    @Insert("INSERT INTO sku(code,name,unit,enabled) VALUES(#{code},#{name},#{unit},#{enabled})") void insert(SkuInput input);
    @Select("SELECT LAST_INSERT_ID()") long lastId();
    @Insert("INSERT INTO stock_balance(warehouse_id,sku_id,quantity) VALUES(1,#{id},0)") void initializeStock(long id);
    @Update("UPDATE sku SET code=#{input.code},name=#{input.name},unit=#{input.unit},enabled=#{input.enabled} WHERE id=#{id}")
    int update(@Param("id") long id, @Param("input") SkuInput input);
    @Update("UPDATE sku SET enabled=#{enabled} WHERE id=#{id}") int setStatus(@Param("id") long id, @Param("enabled") boolean enabled);
}
