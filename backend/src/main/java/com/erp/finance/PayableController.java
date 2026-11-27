package com.erp.finance;

import com.erp.common.*;
import com.erp.finance.PayableModels.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/payables")
public class PayableController {
    private final PayableService service;
    public PayableController(PayableService service) { this.service=service; }
    @GetMapping
    public PageResult<Payable> list(@RequestParam(defaultValue="") String q,
        @RequestParam(defaultValue="OPEN") PayableFilter status,
        @RequestParam(required=false) @Positive Long purchaseOrderId,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size) {
        return service.list(new PageQuery(q,null,page,size),status,purchaseOrderId);
    }
    @GetMapping("/{id}") public Detail get(@PathVariable @Positive long id) { return service.get(id); }
    @PostMapping("/{id}/payments")
    public ResponseEntity<Payment> registerPayment(@PathVariable @Positive long id,@Valid @RequestBody PaymentInput input,Authentication auth) {
        var result=service.registerPayment(id,input,auth.getName());
        return ResponseEntity.status(result.created()?HttpStatus.CREATED:HttpStatus.OK).body(result.payment());
    }
}
