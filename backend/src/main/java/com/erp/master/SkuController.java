package com.erp.master;

import com.erp.auth.CurrentRole;
import com.erp.auth.Role;
import com.erp.common.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/skus")
public class SkuController {
    private final SkuService service;
    public SkuController(SkuService service) { this.service = service; }
    @GetMapping
    public PageResult<Sku> list(@RequestParam(defaultValue = "") String q, @RequestParam(required = false) Boolean enabled,
        @RequestParam(defaultValue = "1") int page, @RequestParam(defaultValue = "20") int size, Authentication auth) {
        return service.list(new PageQuery(q, enabled, page, size), CurrentRole.of(auth) != Role.PURCHASE);
    }
    @GetMapping("/{id}") public Sku get(@PathVariable @Positive long id, Authentication auth) { return service.get(id, CurrentRole.of(auth) != Role.PURCHASE); }
    @GetMapping("/by-code/{code}") public Sku byCode(@PathVariable String code, Authentication auth) { return service.byCode(code, CurrentRole.of(auth) != Role.PURCHASE); }
    @PostMapping @ResponseStatus(HttpStatus.CREATED)
    public Sku create(@Valid @RequestBody SkuInput input) { return service.create(input); }
    @PutMapping("/{id}") public Sku update(@PathVariable @Positive long id, @Valid @RequestBody SkuInput input) { return service.update(id, input); }
    @PatchMapping("/{id}/status") public Sku status(@PathVariable @Positive long id, @Valid @RequestBody StatusInput input) { return service.status(id, input.enabled()); }
}
