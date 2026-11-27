package com.erp.master;

import com.erp.common.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SkuService {
    private final SkuMapper mapper;
    public SkuService(SkuMapper mapper) { this.mapper = mapper; }
    @Transactional(readOnly = true)
    public PageResult<Sku> list(PageQuery filter, boolean includeStock) {
        var items = mapper.list(filter, filter.offset());
        if (!includeStock) items = items.stream().map(Sku::withoutStock).toList();
        return new PageResult<>(items, mapper.count(filter), filter.page(), filter.size());
    }
    public Sku get(long id, boolean includeStock) {
        var sku = mapper.find(id);
        if (sku == null) throw BusinessException.notFound();
        return includeStock ? sku : sku.withoutStock();
    }
    public Sku byCode(String code, boolean includeStock) {
        var sku = mapper.findByCode(TextValues.code(code));
        if (sku == null) throw BusinessException.notFound();
        return includeStock ? sku : sku.withoutStock();
    }
    @Transactional @PreAuthorize("hasRole('ADMIN')")
    public Sku create(SkuInput input) {
        mapper.insert(input);
        long id = mapper.lastId();
        mapper.initializeStock(id);
        return get(id, true);
    }
    @Transactional @PreAuthorize("hasRole('ADMIN')")
    public Sku update(long id, SkuInput input) {
        if (mapper.update(id, input) == 0) throw BusinessException.notFound();
        return get(id, true);
    }
    @Transactional @PreAuthorize("hasRole('ADMIN')")
    public Sku status(long id, boolean enabled) {
        if (mapper.setStatus(id, enabled) == 0) throw BusinessException.notFound();
        return get(id, true);
    }
}
