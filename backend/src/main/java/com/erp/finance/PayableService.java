package com.erp.finance;

import com.erp.auth.*;
import com.erp.common.*;
import com.erp.finance.PayableModels.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionTemplate;
import java.math.BigDecimal;

@Service
public class PayableService {
    private final PayableMapper mapper;
    private final UserMapper users;
    private final TransactionTemplate paymentTransaction;
    private final TransactionTemplate recoveryRead;

    public PayableService(PayableMapper mapper, UserMapper users, PlatformTransactionManager transactions) {
        this.mapper=mapper; this.users=users;
        paymentTransaction=new TransactionTemplate(transactions);
        paymentTransaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        paymentTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        recoveryRead=new TransactionTemplate(transactions);
        recoveryRead.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        recoveryRead.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        recoveryRead.setReadOnly(true);
    }

    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','FINANCE')")
    public PageResult<Payable> list(PageQuery filter, PayableFilter status, Long purchaseOrderId) {
        return new PageResult<>(mapper.list(filter,filter.offset(),status,purchaseOrderId),mapper.count(filter,status,purchaseOrderId),filter.page(),filter.size());
    }

    @Transactional(readOnly=true)
    @PreAuthorize("hasAnyRole('ADMIN','FINANCE')")
    public Detail get(long id) {
        var payable=mapper.find(id);
        if (payable==null) throw BusinessException.notFound();
        return new Detail(payable,mapper.payments(id));
    }

    @PreAuthorize("hasRole('FINANCE')")
    public PaymentResult registerPayment(long id, PaymentInput input, String username) {
        var amount=input.normalizedAmount();
        try {
            return paymentTransaction.execute(transaction -> registerLocked(id,input.requestId(),amount,username));
        } catch (DuplicateKeyException conflict) {
            // A different payable may win the global request ID while this transaction waits.
            // execute() has rolled back all losing writes before this fresh committed read.
            var existing=recoveryRead.execute(transaction -> mapper.paymentByRequest(input.requestId()));
            if (existing==null) throw conflict;
            return replay(existing,id,amount);
        }
    }

    /** Internal composition entry point: the caller owns commit/rollback, including duplicate failures. */
    @Transactional(propagation = Propagation.MANDATORY)
    @PreAuthorize("hasRole('FINANCE')")
    public PaymentResult registerWithinTransaction(long id, PaymentInput input, String username) {
        return registerLocked(id, input.requestId(), input.normalizedAmount(), username);
    }

    private PaymentResult registerLocked(long id, String requestId, BigDecimal amount, String username) {
        var payable=mapper.lock(id);
        if (payable==null) throw BusinessException.notFound();
        var existing=mapper.paymentByRequest(requestId);
        // Retry recognition must precede the remaining-balance check, including settled payables.
        if (existing!=null) return replay(existing,id,amount);
        var remaining=payable.totalAmount().subtract(payable.paidAmount());
        if (amount.compareTo(remaining)>0)
            throw conflict("PAYMENT_EXCEEDS_REMAINING","本次付款金额超过最新剩余应付 "+remaining.toPlainString()+" 元，请刷新余额并核对金额");
        var actor=users.findByUsername(username);
        if (actor==null || !actor.enabled()) throw new BadCredentialsException("Inactive identity");
        mapper.insertPayment(id,requestId,amount,actor.id(),actor.displayName());
        var paid=payable.paidAmount().add(amount);
        var status=paid.compareTo(payable.totalAmount())==0?PayableStatus.PAID:PayableStatus.PARTIAL;
        if (mapper.updatePaid(id,paid,status)!=1) throw new IllegalStateException("Locked payable disappeared");
        return new PaymentResult(mapper.paymentByRequest(requestId),true);
    }

    private PaymentResult replay(Payment existing,long payableId,BigDecimal amount) {
        if (existing.payableId()!=payableId || existing.amount().compareTo(amount)!=0)
            throw conflict("PAYMENT_REQUEST_CONFLICT","付款请求编号已用于其他应付或不同金额，请核对原付款记录");
        return new PaymentResult(existing,false);
    }
    private static BusinessException conflict(String code,String message) { return new BusinessException(HttpStatus.CONFLICT,code,message); }
}
