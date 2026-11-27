package com.erp.master;

import java.time.LocalDateTime;

public record Partner(long id, String code, String name, PartnerType type, String contactName, String phone,
                      boolean enabled, LocalDateTime createdAt, LocalDateTime updatedAt) {}
