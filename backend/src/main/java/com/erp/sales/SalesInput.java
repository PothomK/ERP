package com.erp.sales;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.List;

public record SalesInput(
    @NotNull(message="请选择客户") @Positive Long customerId,
    @NotNull(message="请添加销售明细") @Size(min=1,max=100,message="销售单必须包含1至100行明细") List<@NotNull @Valid Line> lines) {
    public record Line(@NotNull(message="请选择商品") @Positive Long skuId,
        @NotNull(message="请输入数量") @Positive(message="数量必须为正整数") Integer quantity,
        @NotNull(message="请输入单价") @DecimalMin(value="0.01",message="单价必须大于零")
        @Digits(integer=16,fraction=2,message="单价最多16位整数及2位小数") BigDecimal unitPrice) {}
    public record Edit(@NotNull(message="请刷新单据后重试") @PositiveOrZero Long version,
        @NotNull(message="请选择客户") @Positive Long customerId,
        @NotNull(message="请添加销售明细") @Size(min=1,max=100,message="销售单必须包含1至100行明细") List<@NotNull @Valid Line> lines) {
        public SalesInput document() { return new SalesInput(customerId, lines); }
    }
    public record Version(@NotNull(message="请刷新单据后重试") @PositiveOrZero Long version) {}
}
