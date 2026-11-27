package com.erp.inventory;

import com.erp.common.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDate;

@Service
public class StockMovementService {
    private final StockMovementMapper mapper;
    public StockMovementService(StockMovementMapper mapper) { this.mapper=mapper; }
    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','WAREHOUSE')")
    public PageResult<StockMovement> list(PageQuery filter,Long skuId,StockMovement.Type type,LocalDate from,LocalDate to) {
        if ((from!=null && (from.getYear()<1000 || from.getYear()>9999)) || (to!=null && (to.getYear()<1000 || to.getYear()>9999)) || (from!=null && to!=null && from.isAfter(to)))
            throw new BusinessException(HttpStatus.BAD_REQUEST,"INVALID_DATE_RANGE","日期须在1000至9999年之间，开始日期不能晚于结束日期");
        var start=from==null?null:from.atStartOfDay();
        // MySQL DATETIME cannot contain values past year 9999; a max-date filter has no upper restriction.
        var end=to==null || to.equals(LocalDate.of(9999,12,31))?null:to.plusDays(1).atStartOfDay();
        return new PageResult<>(mapper.list(filter,filter.offset(),skuId,type,start,end),mapper.count(filter,skuId,type,start,end),filter.page(),filter.size());
    }
}
