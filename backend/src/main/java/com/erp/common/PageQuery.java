package com.erp.common;

import org.springframework.http.HttpStatus;

public record PageQuery(String q, Boolean enabled, int page, int size) {
    public PageQuery {
        q = q == null ? "" : q.trim();
        if (q.length() > 128 || page < 1 || page > 1000000 || size < 1 || size > 100) {
            throw new BusinessException(HttpStatus.BAD_REQUEST, "INVALID_QUERY", "搜索词最多128字，页码为1至1000000，每页1至100条");
        }
    }
    public int offset() { return (page - 1) * size; }
}
