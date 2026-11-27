package com.erp.sales;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

public final class SalesModels {
    private SalesModels() {}
    public record Order(long id, String orderNo, long customerId, String customerCode, String customerName,
        SalesStatus status, @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal totalAmount, long version,
        long createdBy, String createdByName, LocalDateTime createdAt, LocalDateTime updatedAt,
        LocalDateTime approvedAt, LocalDateTime shippedAt, LocalDateTime cancelledAt) {}
    public record Line(long id, long skuId, String skuCode, String skuName, String unit, int quantity,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal unitPrice,
        @JsonFormat(shape=JsonFormat.Shape.STRING) BigDecimal lineAmount) {}
    public record Event(long id, String action, long operatorId, String operatorName, LocalDateTime createdAt) {}
    public record Detail(@JsonUnwrapped Order order, List<Line> lines, Shipment shipment, List<Event> events) {}
    public record ShipmentHeader(long id, String shipmentNo, long salesOrderId, String salesOrderNo,
        long shippedBy, String shippedByName, LocalDateTime shippedAt) {}
    public record ShipmentLine(long skuId, String skuCode, String skuName, String unit, int quantity) {}
    public record Shipment(@JsonUnwrapped ShipmentHeader header, List<ShipmentLine> lines) {}
}
