package com.erp.common;

import jakarta.validation.constraints.NotNull;

public record StatusInput(@NotNull(message = "请选择启停状态") Boolean enabled) {}
