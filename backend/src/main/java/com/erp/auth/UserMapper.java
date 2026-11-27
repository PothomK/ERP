package com.erp.auth;

import org.apache.ibatis.annotations.*;

@Mapper
public interface UserMapper {
    @Select("SELECT id,username,password_hash,display_name,role,enabled FROM app_user WHERE username=#{username}")
    AppUser findByUsername(String username);
    @Select("SELECT id,username,password_hash,display_name,role,enabled FROM app_user WHERE id=#{id}")
    AppUser findById(long id);
    @Insert("INSERT INTO app_user(username,password_hash,display_name,role) VALUES(#{username},#{hash},#{displayName},#{role})")
    void insert(@Param("username") String username, @Param("hash") String hash, @Param("displayName") String displayName, @Param("role") Role role);
}
