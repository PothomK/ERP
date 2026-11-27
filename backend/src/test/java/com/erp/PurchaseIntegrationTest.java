package com.erp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.MySQLContainer;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Isolated real MySQL: no writes to the running demonstration database. */
@SpringBootTest(properties = {"erp.demo.enabled=true", "erp.demo.password=Integration-Only-123!", "erp.jwt-secret=integration-only-jwt-secret-at-least-32-bytes"})
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PurchaseIntegrationTest {
    static MySQLContainer<?> mysql;
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_purchase_test")
            .withCommand("--log-bin-trust-function-creators=1");
        mysql.start();
        registry.add("spring.datasource.url", mysql::getJdbcUrl);
        registry.add("spring.datasource.username", mysql::getUsername);
        registry.add("spring.datasource.password", mysql::getPassword);
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    final Map<String, String> tokens = new HashMap<>();

    @BeforeAll void loginRoles() throws Exception {
        for (String role : List.of("admin", "purchase", "sales", "warehouse", "finance")) {
            var response = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("username", role, "password", "Integration-Only-123!"))))
                .andExpect(status().isOk()).andReturn();
            tokens.put(role, body(response).get("token").asText());
        }
    }
    ResultActions api(String role, MockHttpServletRequestBuilder request, Object payload) throws Exception {
        request.header("Authorization", "Bearer " + tokens.get(role));
        if (payload != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(payload));
        return mvc.perform(request);
    }
    JsonNode body(MvcResult response) throws Exception { return json.readTree(response.getResponse().getContentAsString()); }
    JsonNode ok(String role, MockHttpServletRequestBuilder request, Object payload) throws Exception {
        return body(api(role, request, payload).andExpect(status().isOk()).andReturn());
    }
    String unique() { return "P2-" + UUID.randomUUID().toString().substring(0, 12).toUpperCase(Locale.ROOT); }
    JsonNode sku(String name) throws Exception {
        return body(api("admin", post("/api/skus"), Map.of("code", unique(), "name", name, "unit", "件", "enabled", true))
            .andExpect(status().isCreated()).andReturn());
    }
    JsonNode partner(String type) throws Exception {
        return body(api("admin", post("/api/partners"), Map.of("code", unique(), "name", "采购测试供应商", "type", type, "enabled", true))
            .andExpect(status().isCreated()).andReturn());
    }
    record Fixture(JsonNode sku, JsonNode supplier) {
        long skuId() { return sku.get("id").asLong(); }
        long supplierId() { return supplier.get("id").asLong(); }
    }
    Fixture fixture() throws Exception { return new Fixture(sku("采购测试商品"), partner("SUPPLIER")); }
    Map<String, Object> line(long skuId, Object quantity, String price) { return Map.of("skuId", skuId, "quantity", quantity, "unitPrice", price); }
    Map<String, Object> orderInput(long supplierId, List<?> lines) { return Map.of("supplierId", supplierId, "lines", lines); }
    JsonNode create(Fixture f, List<?> lines) throws Exception {
        return body(api("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), lines)).andExpect(status().isCreated()).andReturn());
    }
    JsonNode create(Fixture f) throws Exception { return create(f, List.of(line(f.skuId(), 10, "20.00"))); }
    String orderPath(JsonNode order) { return "/api/purchase-orders/" + order.get("id").asLong(); }
    Map<String, Object> version(JsonNode order) { return Map.of("version", order.get("version").asInt()); }
    JsonNode approve(JsonNode order) throws Exception { return ok("purchase", post(orderPath(order) + "/approve"), version(order)); }
    JsonNode receive(JsonNode order) throws Exception { return ok("warehouse", post(orderPath(order) + "/receive"), null); }
    int stock(long skuId) { return jdbc.queryForObject("SELECT quantity FROM stock_balance WHERE warehouse_id=1 AND sku_id=?", Integer.class, skuId); }
    long count(String table, long orderId) { return jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE purchase_order_id=?", Long.class, orderId); }
    void payable(long orderId, String total) {
        var payable = jdbc.queryForMap("SELECT total_amount,paid_amount,status FROM payable WHERE purchase_order_id=?", orderId);
        assertThat((BigDecimal) payable.get("total_amount")).isEqualByComparingTo(total);
        assertThat((BigDecimal) payable.get("paid_amount")).isZero();
        assertThat(payable.get("status")).isEqualTo("UNPAID");
    }
    void noReceiptArtifacts(long orderId, long skuId) {
        assertThat(count("stock_receipt", orderId)).isZero();
        assertThat(count("stock_movement", orderId)).isZero();
        assertThat(count("payable", orderId)).isZero();
        assertThat(stock(skuId)).isZero();
    }
    void invalid(String role, MockHttpServletRequestBuilder request, Object payload) throws Exception {
        var response = api(role, request, payload).andReturn();
        assertThat(response.getResponse().getStatus()).isIn(400, 409);
        assertThat(body(response).path("code").asText()).isNotBlank();
        assertThat(body(response).path("message").asText()).isNotBlank();
    }
    List<MvcResult> race(Callable<MvcResult> first, Callable<MvcResult> second) throws Exception {
        var start = new CountDownLatch(1); var pool = Executors.newFixedThreadPool(2);
        try {
            var a = pool.submit(() -> { start.await(); return first.call(); });
            var b = pool.submit(() -> { start.await(); return second.call(); });
            start.countDown();
            return List.of(a.get(30, TimeUnit.SECONDS), b.get(30, TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
    }

    @Test void purchaseTenAtTwentyCreatesExactlyOneReceiptMovementAndUnpaidPayable() throws Exception {
        var f = fixture(); var draft = create(f);
        assertThat(draft.path("status").asText()).isEqualTo("DRAFT");
        assertThat(draft.path("totalAmount").isTextual()).isTrue();
        assertThat(draft.path("totalAmount").asText()).isEqualTo("200.00");
        var approved = approve(draft); var receipt = receive(approved); var again = receive(approved);
        long id = draft.path("id").asLong();
        assertThat(again.path("id")).isEqualTo(receipt.path("id"));
        assertThat(stock(f.skuId())).isEqualTo(10);
        assertThat(count("stock_receipt", id)).isEqualTo(1);
        assertThat(count("stock_movement", id)).isEqualTo(1);
        assertThat(count("payable", id)).isEqualTo(1); payable(id, "200.00");
        assertThat(receipt.path("lines").get(0).path("quantity").asInt()).isEqualTo(10);
        var detail = ok("purchase", get(orderPath(draft)), null);
        assertThat(detail.path("status").asText()).isEqualTo("RECEIVED");
        assertThat(detail.path("receipt").path("id")).isEqualTo(receipt.path("id"));
        assertThat(detail.path("events").findValuesAsText("action")).containsExactly("CREATED", "APPROVED", "RECEIVED");
        assertThat(receipt.path("receivedBy").asLong()).isEqualTo(jdbc.queryForObject("SELECT id FROM app_user WHERE username='warehouse'", Long.class));
        ok("purchase", get("/api/stock-receipts/" + receipt.path("id").asLong()), null);
    }

    @Test void concurrentConfirmationReturnsSameReceiptAndPostsStockOnce() throws Exception {
        var f = fixture(); var order = approve(create(f)); long id = order.path("id").asLong();
        var results = race(() -> api("warehouse", post(orderPath(order) + "/receive"), null).andReturn(),
            () -> api("warehouse", post(orderPath(order) + "/receive"), null).andReturn());
        assertThat(results).allSatisfy(r -> assertThat(r.getResponse().getStatus()).isEqualTo(200));
        assertThat(body(results.get(0)).path("id")).isEqualTo(body(results.get(1)).path("id"));
        assertThat(stock(f.skuId())).isEqualTo(10);
        assertThat(count("stock_receipt", id)).isEqualTo(1);
        assertThat(count("stock_movement", id)).isEqualTo(1);
        assertThat(count("payable", id)).isEqualTo(1); payable(id, "200.00");
    }

    @Test void repeatedSkuLinesAggregateQuantityButPreserveDistinctPrices() throws Exception {
        var f = fixture(); var order = approve(create(f, List.of(line(f.skuId(), 4, "20.00"), line(f.skuId(), 6, "30.00"))));
        var receipt = receive(order); long id = order.path("id").asLong();
        assertThat(order.path("lines").size()).isEqualTo(2);
        assertThat(order.path("totalAmount").asText()).isEqualTo("260.00");
        assertThat(receipt.path("lines").size()).isEqualTo(1);
        assertThat(receipt.path("lines").get(0).path("quantity").asInt()).isEqualTo(10);
        assertThat(stock(f.skuId())).isEqualTo(10);
        assertThat(count("stock_movement", id)).isEqualTo(1); payable(id, "260.00");
    }

    @Test void cancelledAndDraftOrdersCannotReceiveAndApprovedCannotEdit() throws Exception {
        var f = fixture(); var draft = create(f); long id = draft.path("id").asLong();
        api("warehouse", post(orderPath(draft) + "/receive"), null).andExpect(status().isConflict());
        var approved = approve(draft);
        var edit = new HashMap<String, Object>(orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "2.00"))));
        edit.put("version", approved.path("version").asInt());
        api("purchase", put(orderPath(draft)), edit).andExpect(status().isConflict());
        api("purchase", post(orderPath(draft) + "/approve"), version(approved)).andExpect(status().isConflict());
        var cancelled = ok("purchase", post(orderPath(draft) + "/cancel"), version(approved));
        assertThat(cancelled.path("status").asText()).isEqualTo("CANCELLED");
        api("warehouse", post(orderPath(draft) + "/receive"), null).andExpect(status().isConflict());
        api("purchase", post(orderPath(draft) + "/approve"), version(cancelled)).andExpect(status().isConflict());
        noReceiptArtifacts(id, f.skuId());
    }

    @Test void receiveAndCancelRaceHasExactlyOneWinner() throws Exception {
        var f = fixture(); var order = approve(create(f)); long id = order.path("id").asLong();
        var results = race(() -> api("warehouse", post(orderPath(order) + "/receive"), null).andReturn(),
            () -> api("purchase", post(orderPath(order) + "/cancel"), version(order)).andReturn());
        assertThat(results.stream().map(r -> r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(200, 409);
        String state = jdbc.queryForObject("SELECT status FROM purchase_order WHERE id=?", String.class, id);
        if (state.equals("CANCELLED")) noReceiptArtifacts(id, f.skuId());
        else {
            assertThat(state).isEqualTo("RECEIVED"); assertThat(stock(f.skuId())).isEqualTo(10);
            assertThat(count("stock_receipt", id)).isEqualTo(1); assertThat(count("stock_movement", id)).isEqualTo(1); payable(id, "200.00");
        }
    }

    @Test void payableFailureRollsBackEverythingAndRetrySucceeds() throws Exception {
        var f = fixture(); var order = approve(create(f)); long id = order.path("id").asLong();
        jdbc.execute("CREATE TRIGGER test_reject_payable BEFORE INSERT ON payable FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='controlled payable failure'");
        try {
            api("warehouse", post(orderPath(order) + "/receive"), null).andExpect(status().isInternalServerError());
            assertThat(jdbc.queryForObject("SELECT status FROM purchase_order WHERE id=?", String.class, id)).isEqualTo("APPROVED");
            noReceiptArtifacts(id, f.skuId());
            var detail = ok("purchase", get(orderPath(order)), null);
            assertThat(detail.path("events").findValuesAsText("action")).doesNotContain("RECEIVED");
        } finally { jdbc.execute("DROP TRIGGER test_reject_payable"); }
        receive(order); assertThat(stock(f.skuId())).isEqualTo(10);
        assertThat(count("stock_receipt", id)).isEqualTo(1); assertThat(count("stock_movement", id)).isEqualTo(1); payable(id, "200.00");
    }

    @Test void approvedSnapshotsSurviveMasterRenameDisableAndTypeChange() throws Exception {
        var f = fixture(); var order = approve(create(f));
        ok("admin", put("/api/skus/" + f.skuId()), Map.of("code", unique(), "name", "修改后的商品", "unit", "箱", "enabled", false));
        ok("admin", put("/api/partners/" + f.supplierId()), Map.of("code", unique(), "name", "修改后的客户", "type", "CUSTOMER", "enabled", false));
        var receipt = receive(order); var detail = ok("purchase", get(orderPath(order)), null);
        assertThat(detail.path("supplierName").asText()).isEqualTo(f.supplier().path("name").asText());
        assertThat(detail.path("supplierCode").asText()).isEqualTo(f.supplier().path("code").asText());
        assertThat(detail.path("lines").get(0).path("skuName").asText()).isEqualTo("采购测试商品");
        assertThat(receipt.path("lines").get(0).path("skuCode").asText()).isEqualTo(f.sku().path("code").asText());
        assertThat(receipt.path("lines").get(0).path("unit").asText()).isEqualTo("件");
        var movement = ok("warehouse", get("/api/stock-movements").param("skuId", Long.toString(f.skuId())), null);
        assertThat(movement.path("items").get(0).path("skuName").asText()).isEqualTo("采购测试商品");
        invalid("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "1.00"))));
    }

    @Test void approvalRefreshesDraftSnapshotsAndRevalidatesEnabledMasterData() throws Exception {
        var f = fixture(); var order = create(f);
        ok("admin", put("/api/skus/" + f.skuId()), Map.of("code", f.sku().path("code").asText(), "name", "审核时商品名", "unit", "套", "enabled", true));
        var approved = approve(order);
        assertThat(approved.path("lines").get(0).path("skuName").asText()).isEqualTo("审核时商品名");
        assertThat(approved.path("lines").get(0).path("unit").asText()).isEqualTo("套");
        var draft = create(f);
        ok("admin", patch("/api/skus/" + f.skuId() + "/status"), Map.of("enabled", false));
        invalid("purchase", post(orderPath(draft) + "/approve"), version(draft));
        var edit = new HashMap<String, Object>(orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "2.00")))); edit.put("version", draft.path("version").asInt());
        invalid("purchase", put(orderPath(draft)), edit);
        invalid("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "2.00"))));
        assertThat(ok("purchase", get(orderPath(draft)), null).path("status").asText()).isEqualTo("DRAFT");
    }

    @Test void supplierTypeAndStatusAreValidatedOnCreationAndApproval() throws Exception {
        var f = fixture(); var customer = partner("CUSTOMER");
        invalid("purchase", post("/api/purchase-orders"), orderInput(customer.path("id").asLong(), List.of(line(f.skuId(), 1, "1.00"))));
        var draft = create(f);
        ok("admin", patch("/api/partners/" + f.supplierId() + "/status"), Map.of("enabled", false));
        invalid("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "1.00"))));
        invalid("purchase", post(orderPath(draft) + "/approve"), version(draft));
        var both = partner("BOTH");
        var accepted = create(new Fixture(f.sku(), both)); assertThat(approve(accepted).path("status").asText()).isEqualTo("APPROVED");
    }

    @Test void staleDraftVersionCannotOverwriteOrApproveChangedContent() throws Exception {
        var f = fixture(); var draft = create(f);
        var edit = new HashMap<String, Object>(orderInput(f.supplierId(), List.of(line(f.skuId(), 2, "30.00")))); edit.put("version", draft.path("version").asInt());
        var updated = ok("purchase", put(orderPath(draft)), edit);
        assertThat(updated.path("version").asInt()).isGreaterThan(draft.path("version").asInt());
        assertThat(updated.path("totalAmount").asText()).isEqualTo("60.00");
        api("purchase", put(orderPath(draft)), edit).andExpect(status().isConflict());
        api("purchase", post(orderPath(draft) + "/approve"), version(draft)).andExpect(status().isConflict());
        api("purchase", post(orderPath(draft) + "/cancel"), version(draft)).andExpect(status().isConflict());
        assertThat(approve(updated).path("totalAmount").asText()).isEqualTo("60.00");
    }

    @Test void roleVisibilityAndWritePermissionsAreEnforcedAtApi() throws Exception {
        var f = fixture(); var draft = create(f);
        mvc.perform(get("/api/purchase-orders")).andExpect(status().isUnauthorized());
        for (String role : List.of("admin", "sales", "warehouse", "finance")) {
            api(role, post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "1.00")))).andExpect(status().isForbidden());
            api(role, post(orderPath(draft) + "/approve"), version(draft)).andExpect(status().isForbidden());
            api(role, post(orderPath(draft) + "/cancel"), version(draft)).andExpect(status().isForbidden());
        }
        for (String role : List.of("admin", "purchase", "sales", "finance")) api(role, post(orderPath(draft) + "/receive"), null).andExpect(status().isForbidden());
        api("warehouse", get(orderPath(draft)), null).andExpect(status().isNotFound());
        api("finance", get(orderPath(draft)), null).andExpect(status().isNotFound());
        api("sales", get(orderPath(draft)), null).andExpect(status().isForbidden());
        api("sales", get("/api/purchase-orders"), null).andExpect(status().isForbidden());
        var approved = approve(draft);
        ok("warehouse", get(orderPath(draft)), null);
        api("finance", get(orderPath(draft)), null).andExpect(status().isNotFound());
        assertThat(ok("finance", get("/api/purchase-orders").param("q", draft.path("orderNo").asText()), null).path("total").asInt()).isZero();
        var receipt = receive(approved); ok("finance", get(orderPath(draft)), null);
        for (String role : List.of("purchase", "sales", "finance")) api(role, get("/api/stock-movements"), null).andExpect(status().isForbidden());
        for (String role : List.of("sales", "finance")) api(role, get("/api/stock-receipts/" + receipt.path("id").asLong()), null).andExpect(status().isForbidden());
    }

    @Test void listsApplyRoleFiltersBeforeCountingAndPageResultsDoNotRepeat() throws Exception {
        var f = fixture(); var draft = create(f); var approved = approve(create(f)); var received = approve(create(f)); receive(received);
        String supplier = Long.toString(f.supplierId());
        var page1 = ok("purchase", get("/api/purchase-orders").param("supplierId", supplier).param("size", "1"), null);
        var page2 = ok("purchase", get("/api/purchase-orders").param("supplierId", supplier).param("size", "1").param("page", "2"), null);
        assertThat(page1.path("total").asInt()).isEqualTo(3);
        assertThat(page1.path("items").get(0).path("id")).isNotEqualTo(page2.path("items").get(0).path("id"));
        var warehouse = ok("warehouse", get("/api/purchase-orders").param("supplierId", supplier), null);
        assertThat(warehouse.path("total").asInt()).isEqualTo(2);
        assertThat(warehouse.path("items").findValuesAsText("status")).containsExactlyInAnyOrder("APPROVED", "RECEIVED");
        assertThat(ok("warehouse", get("/api/purchase-orders").param("supplierId", supplier).param("status", "DRAFT"), null).path("total").asInt()).isZero();
        assertThat(ok("finance", get("/api/purchase-orders").param("supplierId", supplier), null).path("total").asInt()).isEqualTo(1);
        var filtered = ok("purchase", get("/api/purchase-orders").param("q", approved.path("orderNo").asText()).param("status", "APPROVED"), null);
        assertThat(filtered.path("total").asInt()).isEqualTo(1);
    }

    @Test void invalidAmountsQuantitiesLinesAndForgedOperatorAreRejected() throws Exception {
        var f = fixture();
        for (String price : List.of("0", "-1.00", "0.001", "10000000000000000.00")) {
            api("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), 1, price)))).andExpect(status().isBadRequest());
        }
        for (Object quantity : List.of(0, -1, new BigDecimal("1.5"), 2147483648L)) {
            api("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), quantity, "20.00")))).andExpect(status().isBadRequest());
        }
        invalid("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), Integer.MAX_VALUE, "1.00"), line(f.skuId(), 1, "1.00"))));
        invalid("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of(line(f.skuId(), 2, "9999999999999999.99"))));
        api("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), List.of())).andExpect(status().isBadRequest());
        api("purchase", post("/api/purchase-orders"), orderInput(f.supplierId(), Collections.nCopies(101, line(f.skuId(), 1, "1.00")))).andExpect(status().isBadRequest());
        var forged = new HashMap<String, Object>(orderInput(f.supplierId(), List.of(line(f.skuId(), 1, "1.00")))); forged.put("createdBy", 999);
        api("purchase", post("/api/purchase-orders"), forged).andExpect(status().isBadRequest());
        api("purchase", get("/api/purchase-orders").param("status", "UNKNOWN"), null).andExpect(status().isBadRequest());
        api("purchase", get("/api/purchase-orders").param("page", "0"), null).andExpect(status().isBadRequest());
    }

    @Test void stockOverflowRollsBackReceiptWithoutAffectingExistingBalance() throws Exception {
        var f = fixture(); var order = approve(create(f)); long id = order.path("id").asLong();
        jdbc.update("UPDATE stock_balance SET quantity=? WHERE sku_id=?", Integer.MAX_VALUE - 5, f.skuId());
        api("warehouse", post(orderPath(order) + "/receive"), null).andExpect(status().isConflict());
        assertThat(stock(f.skuId())).isEqualTo(Integer.MAX_VALUE - 5);
        assertThat(count("stock_receipt", id)).isZero(); assertThat(count("stock_movement", id)).isZero(); assertThat(count("payable", id)).isZero();
        assertThat(ok("purchase", get(orderPath(order)), null).path("status").asText()).isEqualTo("APPROVED");
    }

    @Test void movementsSupportSkuTypeAndInclusiveDateAndTraceToReceipt() throws Exception {
        var f = fixture(); var order = approve(create(f)); var receipt = receive(order);
        String today = LocalDate.now(ZoneId.of("Asia/Shanghai")).toString();
        var movement = ok("warehouse", get("/api/stock-movements").param("skuId", Long.toString(f.skuId())).param("type", "IN").param("from", today).param("to", today), null);
        assertThat(movement.path("total").asInt()).isEqualTo(1);
        var row = movement.path("items").get(0);
        assertThat(row.path("sourceId")).isEqualTo(receipt.path("id"));
        assertThat(row.path("sourceNo")).isEqualTo(receipt.path("receiptNo"));
        assertThat(row.path("purchaseOrderId")).isEqualTo(order.path("id"));
        assertThat(row.path("quantity").asInt()).isEqualTo(10);
        assertThat(ok("admin", get("/api/stock-movements").param("skuId", Long.toString(f.skuId())).param("type", "OUT"), null).path("total").asInt()).isZero();
        api("warehouse", get("/api/stock-movements").param("from", "2026-11-27").param("to", "2026-11-26"), null).andExpect(status().isBadRequest());
        api("warehouse", get("/api/stock-movements").param("from", "invalid"), null).andExpect(status().isBadRequest());
        api("warehouse", get("/api/stock-movements").param("type", "INVALID"), null).andExpect(status().isBadRequest());
    }

    @Test void chineseSupplierSearchPaginatesTwentyPlusOneAndStillFindsAsciiOrderNumber() throws Exception {
        var f = fixture(); String supplierName = "中文供应商检索" + unique();
        ok("admin", put("/api/partners/" + f.supplierId()), Map.of("code", f.supplier().path("code").asText(),
            "name", supplierName, "type", "SUPPLIER", "enabled", true));
        JsonNode first = null;
        for (int i = 0; i < 21; i++) { var created = create(f); if (first == null) first = created; }
        var page1 = ok("purchase", get("/api/purchase-orders").param("q", supplierName).param("page", "1").param("size", "20"), null);
        var page2 = ok("purchase", get("/api/purchase-orders").param("q", supplierName).param("page", "2").param("size", "20"), null);
        assertThat(page1.path("total").asInt()).isEqualTo(21);
        assertThat(page2.path("total").asInt()).isEqualTo(21);
        assertThat(page1.path("items").size()).isEqualTo(20);
        assertThat(page2.path("items").size()).isEqualTo(1);
        var ids = new HashSet<Long>();
        page1.path("items").forEach(row -> { assertThat(row.path("supplierName").asText()).isEqualTo(supplierName); ids.add(row.path("id").asLong()); });
        assertThat(ids).hasSize(20).doesNotContain(page2.path("items").get(0).path("id").asLong());
        var absent = ok("purchase", get("/api/purchase-orders").param("q", "中文不存在供应商" + unique()), null);
        assertThat(absent.path("total").asInt()).isZero(); assertThat(absent.path("items").size()).isZero();
        var ascii = ok("purchase", get("/api/purchase-orders").param("q", first.path("orderNo").asText()), null);
        assertThat(ascii.path("total").asInt()).isEqualTo(1);
        assertThat(ascii.path("items").get(0).path("id")).isEqualTo(first.path("id"));
    }

    @Test void chineseMovementNameSearchReturnsSnapshotAndEmptyResultsWithoutCharsetErrors() throws Exception {
        String name = "中文入库流水商品" + unique();
        var f = new Fixture(sku(name), partner("SUPPLIER"));
        var receipt = receive(approve(create(f)));
        var found = ok("warehouse", get("/api/stock-movements").param("q", name), null);
        assertThat(found.path("total").asInt()).isEqualTo(1);
        assertThat(found.path("items").get(0).path("skuName").asText()).isEqualTo(name);
        assertThat(found.path("items").get(0).path("sourceId")).isEqualTo(receipt.path("id"));
        var empty = ok("warehouse", get("/api/stock-movements").param("q", "中文不存在流水" + unique()), null);
        assertThat(empty.path("total").asInt()).isZero(); assertThat(empty.path("items").size()).isZero();
    }
}
