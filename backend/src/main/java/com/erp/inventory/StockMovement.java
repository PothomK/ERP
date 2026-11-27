package com.erp.inventory;

import java.time.LocalDateTime;

public record StockMovement(long id,long skuId,String skuCode,String skuName,String unit,int quantity,Type type,
    long sourceId,String sourceNo,Long purchaseOrderId,String purchaseOrderNo,Long salesOrderId,String salesOrderNo,
    long operatorId,String operatorName,LocalDateTime createdAt) {
    public enum Type { IN, OUT }
}
