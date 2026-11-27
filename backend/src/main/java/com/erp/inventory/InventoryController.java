package com.erp.inventory;

import com.erp.common.*;
import com.erp.master.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/inventory")
public class InventoryController {
    private final SkuService skus;
    public InventoryController(SkuService skus) { this.skus = skus; }
    @GetMapping
    public PageResult<Sku> list(@RequestParam(defaultValue = "") String q, @RequestParam(required = false) Boolean enabled,
                               @RequestParam(defaultValue = "1") int page, @RequestParam(defaultValue = "20") int size) {
        return skus.list(new PageQuery(q, enabled, page, size), true);
    }
}
