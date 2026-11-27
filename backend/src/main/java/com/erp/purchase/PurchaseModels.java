package com.erp.purchase;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

public final class PurchaseModels {
    private PurchaseModels() {}
    public record Order(long id, String orderNo, long supplierId, String supplierCode, String supplierName,
        PurchaseStatus status, @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal totalAmount, long version,
        long createdBy, String createdByName, LocalDateTime createdAt, LocalDateTime updatedAt,
        LocalDateTime approvedAt, LocalDateTime receivedAt, LocalDateTime cancelledAt) {}
    public record Line(long id, long skuId, String skuCode, String skuName, String unit, int quantity,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal unitPrice,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal lineAmount) {}
    public record Event(long id, String action, long operatorId, String operatorName, LocalDateTime createdAt) {}
    public record Detail(@JsonUnwrapped Order order, List<Line> lines, Receipt receipt, List<Event> events) {}
    public record ReceiptHeader(long id, String receiptNo, long purchaseOrderId, String purchaseOrderNo,
        long receivedBy, String receivedByName, LocalDateTime receivedAt) {}
    public record ReceiptLine(long skuId, String skuCode, String skuName, String unit, int quantity) {}
    public record Receipt(@JsonUnwrapped ReceiptHeader header, List<ReceiptLine> lines) {}
}
