package com.erp.inventory;

import com.erp.common.*;
import jakarta.validation.constraints.Positive;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.*;
import java.time.LocalDate;

@RestController
@RequestMapping("/api/stock-movements")
public class StockMovementController {
    private final StockMovementService service;
    public StockMovementController(StockMovementService service) { this.service=service; }
    @GetMapping public PageResult<StockMovement> list(@RequestParam(defaultValue="") String q,
        @RequestParam(required=false) @Positive Long skuId,@RequestParam(required=false) StockMovement.Type type,
        @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
        @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        return service.list(new PageQuery(q,null,page,size),skuId,type,from,to);
    }
}
