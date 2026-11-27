package com.erp.demo;

import com.erp.auth.Role;
import com.erp.finance.PayableService;
import com.erp.finance.PaymentInput;
import com.erp.master.*;
import com.erp.purchase.PurchaseInput;
import com.erp.purchase.PurchaseModels;
import com.erp.purchase.PurchaseService;
import com.erp.sales.SalesInput;
import com.erp.sales.SalesService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.function.Supplier;

/** Runs only when requested by the local demo initializer; it has no HTTP endpoint. */
@Service
public class DemoBootstrap {
    public static final String SEED_VERSION = "standard-v1";
    private final JdbcTemplate jdbc;
    private final DemoAccounts accounts;
    private final SkuService skus;
    private final PartnerService partners;
    private final PurchaseService purchases;
    private final SalesService sales;
    private final PayableService payables;

    public DemoBootstrap(JdbcTemplate jdbc, DemoAccounts accounts, SkuService skus, PartnerService partners,
        PurchaseService purchases, SalesService sales, PayableService payables) {
        this.jdbc = jdbc; this.accounts = accounts; this.skus = skus; this.partners = partners;
        this.purchases = purchases; this.sales = sales; this.payables = payables;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public boolean initialize(String password) {
        // The unique row serializes simultaneous application starts. The row itself rolls back on failure.
        jdbc.update("INSERT INTO demo_initialization(id,seed_version) VALUES(1,?) ON DUPLICATE KEY UPDATE id=id", SEED_VERSION);
        var state = jdbc.queryForMap("SELECT seed_version,completed_at FROM demo_initialization WHERE id=1 FOR UPDATE");
        if (!SEED_VERSION.equals(state.get("seed_version")))
            throw new IllegalStateException("Unknown demo data version; automatic replacement is not supported.");
        if (state.get("completed_at") != null) return false;
        for (String table : List.of("sku", "business_partner", "purchase_order", "sales_order", "payable")) {
            if (jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class) != 0)
                throw new IllegalStateException("Standard demo requires an empty business database. Existing data in "
                    + table + " was preserved. Disable ERP_DEMO_DATA_ENABLED to use an existing database.");
        }
        if (jdbc.queryForObject("SELECT COUNT(*) FROM app_user WHERE username NOT IN ('admin','purchase','sales','warehouse','finance')", Long.class) != 0)
            throw new IllegalStateException("Standard demo requires only its five demo accounts; existing users were preserved.");
        accounts.ensure(password, true);

        var box = as(Role.ADMIN, () -> skus.create(new SkuInput("DEMO-BOX", "标准周转箱", "件", true)));
        var tape = as(Role.ADMIN, () -> skus.create(new SkuInput("DEMO-TAPE", "封箱胶带", "卷", true)));
        var bag = as(Role.ADMIN, () -> skus.create(new SkuInput("DEMO-BAG", "包装袋", "包", true)));
        var supplier1 = partner("DEMO-SUP-1", "华东包装供应商", PartnerType.SUPPLIER);
        var supplier2 = partner("DEMO-SUP-2", "安心耗材供应商", PartnerType.SUPPLIER);
        var customer1 = partner("DEMO-CUS-1", "星辰商贸", PartnerType.CUSTOMER);
        var customer2 = partner("DEMO-CUS-2", "远航物流", PartnerType.CUSTOMER);

        var boxOrder = received(supplier1.id(), box.id(), 10, "20.00");
        var tapeOrder = received(supplier1.id(), tape.id(), 20, "5.00");
        received(supplier2.id(), bag.id(), 15, "3.00");
        approved(supplier1.id(), tape.id(), 10, "5.00");
        purchase(supplier2.id(), bag.id(), 5, "3.00");

        var boxSale = as(Role.SALES, () -> sales.create(saleInput(customer1.id(), box.id(), 3, "30.00"), "sales"));
        as(Role.SALES, () -> sales.approve(boxSale.order().id(), boxSale.order().version(), "sales"));
        as(Role.WAREHOUSE, () -> sales.ship(boxSale.order().id(), "warehouse"));
        var tapeSale = as(Role.SALES, () -> sales.create(saleInput(customer2.id(), tape.id(), 4, "8.00"), "sales"));
        as(Role.SALES, () -> sales.approve(tapeSale.order().id(), tapeSale.order().version(), "sales"));
        as(Role.SALES, () -> sales.create(saleInput(customer2.id(), bag.id(), 2, "5.00"), "sales"));

        pay(boxOrder.order().id(), "DEMO-BOX-PAY-80", "80.00");
        pay(boxOrder.order().id(), "DEMO-BOX-PAY-120", "120.00");
        pay(tapeOrder.order().id(), "DEMO-TAPE-PAY-40", "40.00");
        jdbc.update("UPDATE demo_initialization SET completed_at=CURRENT_TIMESTAMP(6) WHERE id=1");
        return true;
    }

    private Partner partner(String code, String name, PartnerType type) {
        return as(Role.ADMIN, () -> partners.create(new PartnerInput(code, name, type, "", "", true)));
    }
    private PurchaseModels.Detail purchase(long supplier, long sku, int quantity, String price) {
        var input = new PurchaseInput(supplier, List.of(new PurchaseInput.Line(sku, quantity, new BigDecimal(price))));
        return as(Role.PURCHASE, () -> purchases.create(input, "purchase"));
    }
    private PurchaseModels.Detail approved(long supplier, long sku, int quantity, String price) {
        var order = purchase(supplier, sku, quantity, price);
        return as(Role.PURCHASE, () -> purchases.approve(order.order().id(), order.order().version(), "purchase"));
    }
    private PurchaseModels.Detail received(long supplier, long sku, int quantity, String price) {
        var order = approved(supplier, sku, quantity, price);
        as(Role.WAREHOUSE, () -> purchases.receive(order.order().id(), "warehouse"));
        return order;
    }
    private SalesInput saleInput(long customer, long sku, int quantity, String price) {
        return new SalesInput(customer, List.of(new SalesInput.Line(sku, quantity, new BigDecimal(price))));
    }
    private void pay(long purchaseId, String requestId, String amount) {
        long payableId = jdbc.queryForObject("SELECT id FROM payable WHERE purchase_order_id=?", Long.class, purchaseId);
        as(Role.FINANCE, () -> payables.registerWithinTransaction(payableId, new PaymentInput(requestId, amount), "finance"));
    }
    private <T> T as(Role role, Supplier<T> action) {
        var previous = SecurityContextHolder.getContext();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(new UsernamePasswordAuthenticationToken(role.name().toLowerCase(Locale.ROOT), null,
            List.of(new SimpleGrantedAuthority("ROLE_" + role.name()))));
        SecurityContextHolder.setContext(context);
        try { return action.get(); }
        finally { SecurityContextHolder.setContext(previous); }
    }
}
