package com.erp.inventory;

import com.erp.purchase.PurchaseModels.Receipt;
import com.erp.purchase.PurchaseService;
import jakarta.validation.constraints.Positive;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/stock-receipts")
public class ReceiptController {
    private final PurchaseService purchases;
    public ReceiptController(PurchaseService purchases) { this.purchases=purchases; }
    @GetMapping("/{id}") public Receipt get(@PathVariable @Positive long id) { return purchases.receipt(id); }
}
