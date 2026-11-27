package com.erp.master;

import java.time.LocalDateTime;

public record Sku(long id, String code, String name, String unit, boolean enabled, Long stockQuantity,
                  LocalDateTime createdAt, LocalDateTime updatedAt) {
    public Sku withoutStock() { return new Sku(id, code, name, unit, enabled, null, createdAt, updatedAt); }
}
