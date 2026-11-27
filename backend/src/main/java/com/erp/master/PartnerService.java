package com.erp.master;

import com.erp.auth.Role;
import com.erp.common.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PartnerService {
    private final PartnerMapper mapper;
    public PartnerService(PartnerMapper mapper) { this.mapper = mapper; }
    private PartnerType allowed(Role role) {
        return role == Role.PURCHASE ? PartnerType.SUPPLIER : role == Role.SALES ? PartnerType.CUSTOMER : null;
    }
    private Partner visible(Partner partner, Role role) {
        var allowedType = allowed(role);
        if (partner == null || (allowedType != null && partner.type() != PartnerType.BOTH && partner.type() != allowedType))
            throw BusinessException.notFound();
        return partner;
    }
    @Transactional(readOnly = true)
    public PageResult<Partner> list(PageQuery filter, PartnerType type, Role role) {
        var permitted = allowed(role);
        return new PageResult<>(mapper.list(filter, filter.offset(), type, permitted), mapper.count(filter, type, permitted), filter.page(), filter.size());
    }
    public Partner get(long id, Role role) { return visible(mapper.find(id), role); }
    public Partner byCode(String code, Role role) { return visible(mapper.findByCode(TextValues.code(code)), role); }
    @Transactional @PreAuthorize("hasRole('ADMIN')")
    public Partner create(PartnerInput input) {
        mapper.insert(input); return get(mapper.lastId(), Role.ADMIN);
    }
    @Transactional @PreAuthorize("hasRole('ADMIN')")
    public Partner update(long id, PartnerInput input) {
        if (mapper.update(id, input) == 0) throw BusinessException.notFound();
        return get(id, Role.ADMIN);
    }
    @Transactional @PreAuthorize("hasRole('ADMIN')")
    public Partner status(long id, boolean enabled) {
        if (mapper.setStatus(id, enabled) == 0) throw BusinessException.notFound();
        return get(id, Role.ADMIN);
    }
}
