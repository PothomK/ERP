package com.erp.master;

import com.erp.common.PageQuery;
import org.apache.ibatis.annotations.*;
import java.util.List;

@Mapper
public interface PartnerMapper {
    String COLUMNS = "id,code,name,type,contact_name,phone,enabled,created_at,updated_at";
    String FILTER = "<where><if test='filter.q != null and filter.q != &quot;&quot;'> AND (LOCATE(#{filter.q},CONVERT(code USING utf8mb4))>0 OR LOCATE(#{filter.q},name)>0)</if><if test='filter.enabled != null'> AND enabled=#{filter.enabled}</if><if test='type != null'> AND type=#{type}</if><if test='allowedType != null'> AND type IN (#{allowedType},'BOTH')</if></where>";
    @Select("<script>SELECT " + COLUMNS + " FROM business_partner " + FILTER + " ORDER BY id DESC LIMIT #{filter.size} OFFSET #{offset}</script>")
    List<Partner> list(@Param("filter") PageQuery filter, @Param("offset") int offset, @Param("type") PartnerType type, @Param("allowedType") PartnerType allowedType);
    @Select("<script>SELECT COUNT(*) FROM business_partner " + FILTER + "</script>")
    long count(@Param("filter") PageQuery filter, @Param("type") PartnerType type, @Param("allowedType") PartnerType allowedType);
    @Select("SELECT " + COLUMNS + " FROM business_partner WHERE id=#{id}") Partner find(long id);
    @Select("SELECT " + COLUMNS + " FROM business_partner WHERE code=#{code}") Partner findByCode(String code);
    @Insert("INSERT INTO business_partner(code,name,type,contact_name,phone,enabled) VALUES(#{code},#{name},#{type},#{contactName},#{phone},#{enabled})")
    void insert(PartnerInput input);
    @Select("SELECT LAST_INSERT_ID()") long lastId();
    @Update("UPDATE business_partner SET code=#{input.code},name=#{input.name},type=#{input.type},contact_name=#{input.contactName},phone=#{input.phone},enabled=#{input.enabled} WHERE id=#{id}")
    int update(@Param("id") long id, @Param("input") PartnerInput input);
    @Update("UPDATE business_partner SET enabled=#{enabled} WHERE id=#{id}") int setStatus(@Param("id") long id, @Param("enabled") boolean enabled);
}
