package com.erp.finance;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

public final class PayableModels {
    private PayableModels() {}
    public record Payable(long id, long purchaseOrderId, String purchaseOrderNo,
        long supplierId, String supplierCode, String supplierName,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal totalAmount,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal paidAmount,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal remainingAmount,
        PayableStatus status, LocalDateTime createdAt) {}
    public record Payment(long id, long payableId, String requestId,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal amount,
        long registeredBy, String registeredByName, LocalDateTime registeredAt) {}
    public record Detail(@JsonUnwrapped Payable payable, List<Payment> payments) {}
    public record Balance(long id, BigDecimal totalAmount, BigDecimal paidAmount) {}
    public record PaymentResult(Payment payment, boolean created) {}
}
