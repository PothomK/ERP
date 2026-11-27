package com.erp.master;

import com.erp.auth.CurrentRole;
import com.erp.common.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/partners")
public class PartnerController {
    private final PartnerService service;
    public PartnerController(PartnerService service) { this.service = service; }
    @GetMapping
    public PageResult<Partner> list(@RequestParam(defaultValue = "") String q, @RequestParam(required = false) Boolean enabled,
        @RequestParam(defaultValue = "1") int page, @RequestParam(defaultValue = "20") int size,
        @RequestParam(required = false) PartnerType type, Authentication auth) {
        return service.list(new PageQuery(q, enabled, page, size), type, CurrentRole.of(auth));
    }
    @GetMapping("/{id}") public Partner get(@PathVariable @Positive long id, Authentication auth) { return service.get(id, CurrentRole.of(auth)); }
    @GetMapping("/by-code/{code}") public Partner byCode(@PathVariable String code, Authentication auth) { return service.byCode(code, CurrentRole.of(auth)); }
    @PostMapping @ResponseStatus(HttpStatus.CREATED)
    public Partner create(@Valid @RequestBody PartnerInput input) { return service.create(input); }
    @PutMapping("/{id}") public Partner update(@PathVariable @Positive long id, @Valid @RequestBody PartnerInput input) { return service.update(id, input); }
    @PatchMapping("/{id}/status") public Partner status(@PathVariable @Positive long id, @Valid @RequestBody StatusInput input) { return service.status(id, input.enabled()); }
}
