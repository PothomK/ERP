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

/** Real MySQL and real purchase receipts; never touches the demonstration database. */
@SpringBootTest(properties = {"erp.demo.enabled=true", "erp.demo.password=Integration-Only-123!", "erp.jwt-secret=integration-only-jwt-secret-at-least-32-bytes"})
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class SalesIntegrationTest {
    static MySQLContainer<?> mysql;
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_sales_test")
            .withCommand("--log-bin-trust-function-creators=1");
        mysql.start();
        registry.add("spring.datasource.url", mysql::getJdbcUrl);
        registry.add("spring.datasource.username", mysql::getUsername);
        registry.add("spring.datasource.password", mysql::getPassword);
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    final Map<String,String> tokens = new HashMap<>();
    @BeforeAll void loginRoles() throws Exception {
        for (String role : List.of("admin", "purchase", "sales", "warehouse", "finance")) {
            var result = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("username",role,"password","Integration-Only-123!"))))
                .andExpect(status().isOk()).andReturn();
            tokens.put(role, body(result).path("token").asText());
        }
    }
    ResultActions api(String role, MockHttpServletRequestBuilder request, Object payload) throws Exception {
        request.header("Authorization", "Bearer " + tokens.get(role));
        if (payload != null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(payload));
        return mvc.perform(request);
    }
    JsonNode body(MvcResult result) throws Exception { return json.readTree(result.getResponse().getContentAsString()); }
    JsonNode ok(String role, MockHttpServletRequestBuilder request, Object payload) throws Exception {
        return body(api(role, request, payload).andExpect(status().isOk()).andReturn());
    }
    String unique() { return "S3-" + UUID.randomUUID().toString().substring(0,12).toUpperCase(Locale.ROOT); }
    JsonNode sku(String name) throws Exception {
        return body(api("admin", post("/api/skus"), Map.of("code",unique(),"name",name,"unit","件","enabled",true))
            .andExpect(status().isCreated()).andReturn());
    }
    JsonNode partner(String type) throws Exception {
        return body(api("admin", post("/api/partners"), Map.of("code",unique(),"name","销售客户"+unique(),"type",type,"enabled",true))
            .andExpect(status().isCreated()).andReturn());
    }
    record Fixture(JsonNode sku, JsonNode customer) {
        long skuId() { return sku.path("id").asLong(); }
        long customerId() { return customer.path("id").asLong(); }
    }
    Fixture fixture() throws Exception { return new Fixture(sku("销售测试商品"+unique()),partner("BOTH")); }
    Map<String,Object> line(long sku, Object quantity, String price) { return Map.of("skuId",sku,"quantity",quantity,"unitPrice",price); }
    Map<String,Object> input(long customer, List<?> lines) { return Map.of("customerId",customer,"lines",lines); }
    JsonNode create(Fixture f, List<?> lines) throws Exception {
        return body(api("sales", post("/api/sales-orders"), input(f.customerId(),lines)).andExpect(status().isCreated()).andReturn());
    }
    JsonNode create(Fixture f) throws Exception { return create(f,List.of(line(f.skuId(),3,"30.00"))); }
    String path(JsonNode order) { return "/api/sales-orders/"+order.path("id").asLong(); }
    Map<String,Object> version(JsonNode order) { return Map.of("version",order.path("version").asLong()); }
    JsonNode approve(JsonNode order) throws Exception { return ok("sales",post(path(order)+"/approve"),version(order)); }
    JsonNode ship(JsonNode order) throws Exception { return ok("warehouse",post(path(order)+"/ship"),null); }
    JsonNode replenish(Fixture f, List<?> lines) throws Exception {
        var supplier = partner("SUPPLIER");
        var order = body(api("purchase",post("/api/purchase-orders"), Map.of("supplierId",supplier.path("id").asLong(),"lines",lines))
            .andExpect(status().isCreated()).andReturn());
        String path = "/api/purchase-orders/"+order.path("id").asLong();
        ok("purchase",post(path+"/approve"),version(order));
        return ok("warehouse",post(path+"/receive"),null);
    }
    JsonNode replenish(Fixture f,int quantity) throws Exception { return replenish(f,List.of(line(f.skuId(),quantity,"20.00"))); }
    int stock(long sku) { return jdbc.queryForObject("SELECT quantity FROM stock_balance WHERE warehouse_id=1 AND sku_id=?",Integer.class,sku); }
    long count(String table,long order) { return jdbc.queryForObject("SELECT COUNT(*) FROM "+table+" WHERE sales_order_id=?",Long.class,order); }
    void noShipment(JsonNode order) throws Exception {
        long id=order.path("id").asLong();
        assertThat(count("stock_shipment",id)).isZero(); assertThat(count("stock_movement",id)).isZero();
        assertThat(ok("sales",get(path(order)),null).path("events").findValuesAsText("action")).doesNotContain("SHIPPED");
    }
    List<MvcResult> race(Callable<MvcResult> first,Callable<MvcResult> second) throws Exception {
        var gate=new CountDownLatch(1); var pool=Executors.newFixedThreadPool(2);
        try {
            var a=pool.submit(()->{gate.await();return first.call();});
            var b=pool.submit(()->{gate.await();return second.call();});
            gate.countDown(); return List.of(a.get(30,TimeUnit.SECONDS),b.get(30,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
    }

    @Test void purchaseTenThenShipThreeLeavesSevenAndPreservesBothSourceLinks() throws Exception {
        var f=fixture(); var receipt=replenish(f,10); var draft=create(f);
        assertThat(draft.path("totalAmount").isTextual()).isTrue();
        assertThat(draft.path("totalAmount").asText()).isEqualTo("90.00");
        var approved=approve(draft); assertThat(stock(f.skuId())).isEqualTo(10);
        var shipment=ship(approved); var repeated=ship(approved);
        assertThat(repeated).isEqualTo(shipment);
        assertThat(stock(f.skuId())).isEqualTo(7);
        long id=draft.path("id").asLong();
        assertThat(count("stock_shipment",id)).isEqualTo(1); assertThat(count("stock_movement",id)).isEqualTo(1);
        assertThat(shipment.path("lines").get(0).path("quantity").asInt()).isEqualTo(3);
        assertThat(shipment.path("shippedBy").asLong()).isEqualTo(jdbc.queryForObject("SELECT id FROM app_user WHERE username='warehouse'",Long.class));
        var detail=ok("sales",get(path(draft)),null);
        assertThat(detail.path("status").asText()).isEqualTo("SHIPPED");
        assertThat(detail.path("shipment").path("id")).isEqualTo(shipment.path("id"));
        assertThat(detail.path("events").findValuesAsText("action")).containsExactly("CREATED","APPROVED","SHIPPED");
        var movements=ok("warehouse",get("/api/stock-movements").param("skuId",Long.toString(f.skuId())),null);
        assertThat(movements.path("total").asInt()).isEqualTo(2);
        for(var row:movements.path("items")) {
            if(row.path("type").asText().equals("IN")) {
                assertThat(row.path("sourceId")).isEqualTo(receipt.path("id"));
                assertThat(row.path("purchaseOrderId")).isEqualTo(receipt.path("purchaseOrderId"));
                assertThat(row.path("salesOrderId").isNull()).isTrue();
                ok("warehouse",get("/api/stock-receipts/"+row.path("sourceId").asLong()),null);
            } else {
                assertThat(row.path("sourceId")).isEqualTo(shipment.path("id"));
                assertThat(row.path("sourceNo")).isEqualTo(shipment.path("shipmentNo"));
                assertThat(row.path("salesOrderId")).isEqualTo(draft.path("id"));
                assertThat(row.path("purchaseOrderId").isNull()).isTrue();
                assertThat(row.path("quantity").asInt()).isEqualTo(-3);
                ok("warehouse",get("/api/stock-shipments/"+row.path("sourceId").asLong()),null);
            }
        }
        assertThat(jdbc.queryForObject("SELECT total_amount FROM payable WHERE purchase_order_id=?",BigDecimal.class,receipt.path("purchaseOrderId").asLong())).isEqualByComparingTo("200.00");
    }

    @Test void sameOrderConcurrentShipReturnsSameShipmentAndDeductsOnce() throws Exception {
        var f=fixture(); replenish(f,10); var order=approve(create(f));
        var results=race(()->api("warehouse",post(path(order)+"/ship"),null).andReturn(),()->api("warehouse",post(path(order)+"/ship"),null).andReturn());
        assertThat(results).allSatisfy(r->assertThat(r.getResponse().getStatus()).isEqualTo(200));
        assertThat(body(results.get(0)).path("id")).isEqualTo(body(results.get(1)).path("id"));
        assertThat(stock(f.skuId())).isEqualTo(7);
        assertThat(count("stock_shipment",order.path("id").asLong())).isEqualTo(1);
        assertThat(count("stock_movement",order.path("id").asLong())).isEqualTo(1);
    }

    @Test void twoOrdersCompeteForLastUnitExactlyOneShipsAndStockNeverNegative() throws Exception {
        var f=fixture(); replenish(f,1);
        var a=approve(create(f,List.of(line(f.skuId(),1,"10.00"))));
        var b=approve(create(f,List.of(line(f.skuId(),1,"10.00"))));
        var results=race(()->api("warehouse",post(path(a)+"/ship"),null).andReturn(),()->api("warehouse",post(path(b)+"/ship"),null).andReturn());
        assertThat(results.stream().map(r->r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(200,409);
        assertThat(stock(f.skuId())).isZero();
        assertThat(count("stock_shipment",a.path("id").asLong())+count("stock_shipment",b.path("id").asLong())).isEqualTo(1);
        assertThat(count("stock_movement",a.path("id").asLong())+count("stock_movement",b.path("id").asLong())).isEqualTo(1);
        for(var result:results) if(result.getResponse().getStatus()==409) assertThat(body(result).path("message").asText()).contains(f.sku().path("code").asText());
        assertThat(List.of(ok("sales",get(path(a)),null).path("status").asText(),ok("sales",get(path(b)),null).path("status").asText())).containsExactlyInAnyOrder("SHIPPED","APPROVED");
    }

    @Test void laterSkuShortageRollsBackEarlierDeductionAndReplenishmentAllowsRetry() throws Exception {
        var f=fixture(); var later=sku("后序缺货商品"); long laterId=later.path("id").asLong();
        assertThat(laterId).isGreaterThan(f.skuId()); replenish(f,10);
        // Reversed input order proves the service uses a consistent SKU lock order.
        var order=approve(create(f,List.of(line(laterId,2,"30.00"),line(f.skuId(),3,"30.00"))));
        var error=body(api("warehouse",post(path(order)+"/ship"),null).andExpect(status().isConflict()).andReturn());
        assertThat(error.path("message").asText()).contains(later.path("code").asText());
        assertThat(stock(f.skuId())).isEqualTo(10); assertThat(stock(laterId)).isZero(); noShipment(order);
        assertThat(ok("sales",get(path(order)),null).path("status").asText()).isEqualTo("APPROVED");
        replenish(f,List.of(line(laterId,2,"20.00"))); ship(order);
        assertThat(stock(f.skuId())).isEqualTo(7); assertThat(stock(laterId)).isZero();
        assertThat(count("stock_movement",order.path("id").asLong())).isEqualTo(2);
    }

    @Test void failureWritingShippedEventRollsBackAllWritesAndRetrySucceeds() throws Exception {
        var f=fixture(); replenish(f,10); var order=approve(create(f));
        jdbc.execute("CREATE TRIGGER test_reject_shipped BEFORE INSERT ON sales_order_event FOR EACH ROW BEGIN IF NEW.action='SHIPPED' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='controlled shipped event failure'; END IF; END");
        try {
            api("warehouse",post(path(order)+"/ship"),null).andExpect(status().isInternalServerError());
            assertThat(stock(f.skuId())).isEqualTo(10); noShipment(order);
            assertThat(ok("sales",get(path(order)),null).path("status").asText()).isEqualTo("APPROVED");
        } finally { jdbc.execute("DROP TRIGGER test_reject_shipped"); }
        ship(order); assertThat(stock(f.skuId())).isEqualTo(7);
        assertThat(count("stock_shipment",order.path("id").asLong())).isEqualTo(1);
    }

    @Test void repeatedSkuRowsKeepPricesAndAggregateOneNegativeMovement() throws Exception {
        var f=fixture(); replenish(f,10); var order=approve(create(f,List.of(line(f.skuId(),1,"20.00"),line(f.skuId(),2,"30.00"))));
        assertThat(order.path("totalAmount").asText()).isEqualTo("80.00"); assertThat(order.path("lines").size()).isEqualTo(2);
        var shipment=ship(order); assertThat(shipment.path("lines").size()).isEqualTo(1);
        assertThat(shipment.path("lines").get(0).path("quantity").asInt()).isEqualTo(3);
        assertThat(stock(f.skuId())).isEqualTo(7); assertThat(count("stock_movement",order.path("id").asLong())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT quantity FROM stock_movement WHERE sales_order_id=?",Integer.class,order.path("id").asLong())).isEqualTo(-3);
    }

    @Test void illegalStatesAndCancellationLeaveStockUnchanged() throws Exception {
        var f=fixture(); replenish(f,10); var draft=create(f);
        api("warehouse",post(path(draft)+"/ship"),null).andExpect(status().isConflict());
        var order=approve(draft); var edited=new HashMap<String,Object>(input(f.customerId(),List.of(line(f.skuId(),1,"1.00")))); edited.put("version",order.path("version").asLong());
        api("sales",put(path(order)),edited).andExpect(status().isConflict());
        api("sales",post(path(order)+"/approve"),version(order)).andExpect(status().isConflict());
        var cancelled=ok("sales",post(path(order)+"/cancel"),version(order));
        assertThat(cancelled.path("status").asText()).isEqualTo("CANCELLED");
        api("warehouse",post(path(order)+"/ship"),null).andExpect(status().isConflict());
        noShipment(order); assertThat(stock(f.skuId())).isEqualTo(10);
        var shipped=approve(create(f)); ship(shipped);
        api("sales",post(path(shipped)+"/cancel"),version(shipped)).andExpect(status().isConflict());
        assertThat(stock(f.skuId())).isEqualTo(7);
        var draftCancel=create(f); ok("sales",post(path(draftCancel)+"/cancel"),version(draftCancel)); noShipment(draftCancel);
    }

    @Test void cancelAndShipRaceAllowsExactlyOneStateChange() throws Exception {
        var f=fixture(); replenish(f,10); var order=approve(create(f));
        var results=race(()->api("warehouse",post(path(order)+"/ship"),null).andReturn(),()->api("sales",post(path(order)+"/cancel"),version(order)).andReturn());
        assertThat(results.stream().map(r->r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(200,409);
        var detail=ok("sales",get(path(order)),null);
        if(detail.path("status").asText().equals("CANCELLED")) { noShipment(order); assertThat(stock(f.skuId())).isEqualTo(10); }
        else { assertThat(detail.path("status").asText()).isEqualTo("SHIPPED"); assertThat(stock(f.skuId())).isEqualTo(7); assertThat(count("stock_movement",order.path("id").asLong())).isEqualTo(1); }
    }

    @Test void approvedSnapshotsSurviveRenameDisableAndCustomerTypeChange() throws Exception {
        var f=fixture(); replenish(f,10); var order=approve(create(f));
        ok("admin",put("/api/skus/"+f.skuId()),Map.of("code",unique(),"name","新商品名","unit","箱","enabled",false));
        ok("admin",put("/api/partners/"+f.customerId()),Map.of("code",unique(),"name","新单位名","type","SUPPLIER","enabled",false));
        api("sales",post("/api/sales-orders"),input(f.customerId(),List.of(line(f.skuId(),1,"1.00")))).andExpect(status().isConflict());
        var shipment=ship(order); var detail=ok("sales",get(path(order)),null);
        assertThat(detail.path("customerName")).isEqualTo(f.customer().path("name"));
        assertThat(detail.path("lines").get(0).path("skuName")).isEqualTo(f.sku().path("name"));
        assertThat(shipment.path("lines").get(0).path("unit").asText()).isEqualTo("件");
        assertThat(stock(f.skuId())).isEqualTo(7);
    }

    @Test void approvalRechecksMasterDataAndRefreshesCurrentSnapshot() throws Exception {
        var f=fixture(); var draft=create(f);
        ok("admin",patch("/api/skus/"+f.skuId()+"/status"),Map.of("enabled",false));
        api("sales",post(path(draft)+"/approve"),version(draft)).andExpect(status().isConflict());
        ok("admin",put("/api/skus/"+f.skuId()),Map.of("code",f.sku().path("code").asText(),"name","审核时商品名","unit","套","enabled",true));
        ok("admin",put("/api/partners/"+f.customerId()),Map.of("code",f.customer().path("code").asText(),"name","临时供应商","type","SUPPLIER","enabled",true));
        api("sales",post(path(draft)+"/approve"),version(draft)).andExpect(status().isConflict());
        ok("admin",put("/api/partners/"+f.customerId()),Map.of("code",f.customer().path("code").asText(),"name","审核时客户名","type","CUSTOMER","enabled",true));
        var approved=approve(draft);
        assertThat(approved.path("customerName").asText()).isEqualTo("审核时客户名");
        assertThat(approved.path("lines").get(0).path("skuName").asText()).isEqualTo("审核时商品名");
        assertThat(approved.path("lines").get(0).path("unit").asText()).isEqualTo("套");
    }

    @Test void onlyEnabledCustomersAndSkusCanBeUsedForNewOrEditedDrafts() throws Exception {
        var f=fixture(); var supplier=partner("SUPPLIER"); var customer=partner("CUSTOMER");
        api("sales",post("/api/sales-orders"),input(supplier.path("id").asLong(),List.of(line(f.skuId(),1,"1.00")))).andExpect(status().isConflict());
        var draft=create(f);
        ok("admin",patch("/api/partners/"+customer.path("id").asLong()+"/status"),Map.of("enabled",false));
        api("sales",post("/api/sales-orders"),input(customer.path("id").asLong(),List.of(line(f.skuId(),1,"1.00")))).andExpect(status().isConflict());
        ok("admin",patch("/api/skus/"+f.skuId()+"/status"),Map.of("enabled",false));
        var edit=new HashMap<String,Object>(input(f.customerId(),List.of(line(f.skuId(),2,"1.00")))); edit.put("version",draft.path("version").asLong());
        api("sales",put(path(draft)),edit).andExpect(status().isConflict());
        assertThat(ok("sales",get(path(draft)),null).path("lines").get(0).path("quantity").asInt()).isEqualTo(3);
    }

    @Test void staleVersionCannotEditApproveOrCancelNewerDraft() throws Exception {
        var f=fixture(); var draft=create(f); var edit=new HashMap<String,Object>(input(f.customerId(),List.of(line(f.skuId(),2,"30.00")))); edit.put("version",draft.path("version").asLong());
        var updated=ok("sales",put(path(draft)),edit);
        assertThat(updated.path("version").asLong()).isGreaterThan(draft.path("version").asLong());
        api("sales",put(path(draft)),edit).andExpect(status().isConflict());
        api("sales",post(path(draft)+"/approve"),version(draft)).andExpect(status().isConflict());
        api("sales",post(path(draft)+"/cancel"),version(draft)).andExpect(status().isConflict());
        assertThat(ok("sales",get(path(draft)),null).path("totalAmount").asText()).isEqualTo("60.00");
    }

    @Test void rolesEnforceWritePermissionsAndWarehouseVisibility() throws Exception {
        var f=fixture(); replenish(f,10); var draft=create(f);
        for(String role:List.of("admin","purchase","warehouse","finance")) {
            api(role,post("/api/sales-orders"),input(f.customerId(),List.of(line(f.skuId(),1,"1.00")))).andExpect(status().isForbidden());
            api(role,post(path(draft)+"/approve"),version(draft)).andExpect(status().isForbidden());
            api(role,post(path(draft)+"/cancel"),version(draft)).andExpect(status().isForbidden());
            var edit=new HashMap<String,Object>(input(f.customerId(),List.of(line(f.skuId(),1,"1.00")))); edit.put("version",0);
            api(role,put(path(draft)),edit).andExpect(status().isForbidden());
        }
        for(String role:List.of("purchase","finance")) { api(role,get("/api/sales-orders"),null).andExpect(status().isForbidden()); api(role,get(path(draft)),null).andExpect(status().isForbidden()); }
        ok("admin",get(path(draft)),null); api("warehouse",get(path(draft)),null).andExpect(status().isNotFound());
        var approved=approve(draft); ok("warehouse",get(path(draft)),null);
        for(String role:List.of("admin","purchase","sales","finance")) api(role,post(path(draft)+"/ship"),null).andExpect(status().isForbidden());
        var shipment=ship(approved); String shipmentPath="/api/stock-shipments/"+shipment.path("id").asLong();
        for(String role:List.of("admin","sales","warehouse")) ok(role,get(shipmentPath),null);
        for(String role:List.of("purchase","finance")) api(role,get(shipmentPath),null).andExpect(status().isForbidden());
        api("sales",get("/api/stock-movements"),null).andExpect(status().isForbidden());
    }

    @Test void listsFilterVisibilityBeforePaginationAndSupportChineseCustomerSearch() throws Exception {
        var f=fixture(); String name="中文客户检索"+unique();
        ok("admin",put("/api/partners/"+f.customerId()),Map.of("code",f.customer().path("code").asText(),"name",name,"type","CUSTOMER","enabled",true));
        JsonNode first=null;
        for(int i=0;i<21;i++) { var order=create(f); if(first==null)first=order; }
        var p1=ok("sales",get("/api/sales-orders").param("q",name),null);
        var p2=ok("sales",get("/api/sales-orders").param("q",name).param("page","2"),null);
        assertThat(p1.path("total").asInt()).isEqualTo(21); assertThat(p1.path("items").size()).isEqualTo(20); assertThat(p2.path("items").size()).isEqualTo(1);
        var ids=new HashSet<Long>(); p1.path("items").forEach(r->ids.add(r.path("id").asLong()));
        assertThat(ids).hasSize(20).doesNotContain(p2.path("items").get(0).path("id").asLong());
        assertThat(ok("sales",get("/api/sales-orders").param("q",first.path("orderNo").asText()),null).path("total").asInt()).isEqualTo(1);
        assertThat(ok("sales",get("/api/sales-orders").param("q","不存在"+unique()),null).path("total").asInt()).isZero();
        approve(first);
        var warehouse=ok("warehouse",get("/api/sales-orders").param("customerId",Long.toString(f.customerId())),null);
        assertThat(warehouse.path("total").asInt()).isEqualTo(1); assertThat(warehouse.path("items").get(0).path("status").asText()).isEqualTo("APPROVED");
        assertThat(ok("warehouse",get("/api/sales-orders").param("customerId",Long.toString(f.customerId())).param("status","DRAFT"),null).path("total").asInt()).isZero();
    }

    @Test void invalidMoneyQuantitiesLinesAndForgedOperatorAreRejected() throws Exception {
        var f=fixture();
        for(String price:List.of("0","-1.00","0.001","10000000000000000.00")) api("sales",post("/api/sales-orders"),input(f.customerId(),List.of(line(f.skuId(),1,price)))).andExpect(status().isBadRequest());
        for(Object quantity:List.of(0,-1,new BigDecimal("1.5"),2147483648L)) api("sales",post("/api/sales-orders"),input(f.customerId(),List.of(line(f.skuId(),quantity,"1.00")))).andExpect(status().isBadRequest());
        api("sales",post("/api/sales-orders"),input(f.customerId(),List.of(line(f.skuId(),Integer.MAX_VALUE,"1.00"),line(f.skuId(),1,"1.00")))).andExpect(status().isBadRequest());
        api("sales",post("/api/sales-orders"),input(f.customerId(),List.of(line(f.skuId(),2,"9999999999999999.99")))).andExpect(status().isBadRequest());
        api("sales",post("/api/sales-orders"),input(f.customerId(),List.of())).andExpect(status().isBadRequest());
        api("sales",post("/api/sales-orders"),input(f.customerId(),Collections.nCopies(101,line(f.skuId(),1,"1.00")))).andExpect(status().isBadRequest());
        var forged=new HashMap<String,Object>(input(f.customerId(),List.of(line(f.skuId(),1,"1.00")))); forged.put("createdBy",999);
        api("sales",post("/api/sales-orders"),forged).andExpect(status().isBadRequest());
        api("sales",get("/api/sales-orders").param("status","UNKNOWN"),null).andExpect(status().isBadRequest());
        api("sales",get("/api/sales-orders").param("page","0"),null).andExpect(status().isBadRequest());
    }

    @Test void negativeMovementsSupportChineseSkuTypeDatesAndSnapshotTrace() throws Exception {
        var f=fixture(); replenish(f,10); var order=approve(create(f)); var shipment=ship(order);
        String today=LocalDate.now(ZoneId.of("Asia/Shanghai")).toString();
        var result=ok("warehouse",get("/api/stock-movements").param("q",f.sku().path("name").asText()).param("type","OUT").param("from",today).param("to",today),null);
        assertThat(result.path("total").asInt()).isEqualTo(1);
        var row=result.path("items").get(0); assertThat(row.path("quantity").asInt()).isEqualTo(-3);
        assertThat(row.path("sourceId")).isEqualTo(shipment.path("id")); assertThat(row.path("salesOrderNo")).isEqualTo(order.path("orderNo"));
        assertThat(ok("warehouse",get("/api/stock-movements").param("q","不存在"+unique()).param("type","OUT"),null).path("total").asInt()).isZero();
    }
}
