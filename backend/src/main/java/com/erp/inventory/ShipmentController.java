package com.erp.inventory;

import com.erp.sales.SalesModels.Shipment;
import com.erp.sales.SalesService;
import jakarta.validation.constraints.Positive;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/stock-shipments")
public class ShipmentController {
    private final SalesService sales;
    public ShipmentController(SalesService sales) { this.sales=sales; }
    @GetMapping("/{id}") public Shipment get(@PathVariable @Positive long id) { return sales.shipment(id); }
}
