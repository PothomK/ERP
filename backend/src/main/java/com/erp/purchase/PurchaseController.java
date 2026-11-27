package com.erp.purchase;

import com.erp.auth.CurrentRole;
import com.erp.common.*;
import com.erp.purchase.PurchaseModels.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/purchase-orders")
public class PurchaseController {
    private final PurchaseService service;
    public PurchaseController(PurchaseService service) { this.service=service; }
    @GetMapping
    public PageResult<Order> list(@RequestParam(defaultValue="") String q,
        @RequestParam(required=false) @Positive Long supplierId, @RequestParam(required=false) PurchaseStatus status,
        @RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,Authentication auth) {
        return service.list(new PageQuery(q,null,page,size),supplierId,status,CurrentRole.of(auth));
    }
    @GetMapping("/{id}") public Detail get(@PathVariable @Positive long id,Authentication auth) { return service.get(id,CurrentRole.of(auth)); }
    @PostMapping @ResponseStatus(HttpStatus.CREATED)
    public Detail create(@Valid @RequestBody PurchaseInput input,Authentication auth) { return service.create(input,auth.getName()); }
    @PutMapping("/{id}") public Detail edit(@PathVariable @Positive long id,@Valid @RequestBody PurchaseInput.Edit input,Authentication auth) { return service.edit(id,input,auth.getName()); }
    @PostMapping("/{id}/approve") public Detail approve(@PathVariable @Positive long id,@Valid @RequestBody PurchaseInput.Version input,Authentication auth) { return service.approve(id,input.version(),auth.getName()); }
    @PostMapping("/{id}/cancel") public Detail cancel(@PathVariable @Positive long id,@Valid @RequestBody PurchaseInput.Version input,Authentication auth) { return service.cancel(id,input.version(),auth.getName()); }
    @PostMapping("/{id}/receive") public Receipt receive(@PathVariable @Positive long id,Authentication auth) { return service.receive(id,auth.getName()); }
}
