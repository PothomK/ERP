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
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** All payable fixtures come from real purchase/approval/receipt APIs on isolated MySQL. */
@SpringBootTest(properties = {"erp.demo.enabled=true", "erp.demo.password=Integration-Only-123!", "erp.jwt-secret=integration-only-jwt-secret-at-least-32-bytes"})
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PaymentIntegrationTest {
    static MySQLContainer<?> mysql;
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_payment_test")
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
            var result=mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("username",role,"password","Integration-Only-123!"))))
                .andExpect(status().isOk()).andReturn();
            tokens.put(role,body(result).path("token").asText());
        }
    }
    ResultActions api(String role,MockHttpServletRequestBuilder request,Object payload) throws Exception {
        request.header("Authorization","Bearer "+tokens.get(role));
        if(payload!=null) request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(payload));
        return mvc.perform(request);
    }
    JsonNode body(MvcResult result) throws Exception { return json.readTree(result.getResponse().getContentAsString()); }
    JsonNode ok(String role,MockHttpServletRequestBuilder request,Object payload) throws Exception {
        return body(api(role,request,payload).andExpect(status().isOk()).andReturn());
    }
    String unique() { return "P4-"+UUID.randomUUID(); }
    record Fixture(JsonNode sku,JsonNode supplier,JsonNode purchase,long payableId) {
        String path() { return "/api/payables/"+payableId; }
        long orderId() { return purchase.path("id").asLong(); }
    }
    JsonNode supplier(String name) throws Exception {
        return body(api("admin",post("/api/partners"),Map.of("code",unique(),"name",name,"type","BOTH","enabled",true))
            .andExpect(status().isCreated()).andReturn());
    }
    JsonNode sku() throws Exception {
        return body(api("admin",post("/api/skus"),Map.of("code",unique(),"name","付款验收商品","unit","件","enabled",true))
            .andExpect(status().isCreated()).andReturn());
    }
    Fixture fixture(JsonNode sku,JsonNode supplier,int quantity,String price) throws Exception {
        var purchase=body(api("purchase",post("/api/purchase-orders"),Map.of("supplierId",supplier.path("id").asLong(),"lines",List.of(Map.of("skuId",sku.path("id").asLong(),"quantity",quantity,"unitPrice",price))))
            .andExpect(status().isCreated()).andReturn());
        String path="/api/purchase-orders/"+purchase.path("id").asLong();
        ok("purchase",post(path+"/approve"),Map.of("version",purchase.path("version").asLong()));
        ok("warehouse",post(path+"/receive"),null);
        long payableId=jdbc.queryForObject("SELECT id FROM payable WHERE purchase_order_id=?",Long.class,purchase.path("id").asLong());
        return new Fixture(sku,supplier,purchase,payableId);
    }
    Fixture fixture() throws Exception { return fixture(sku(),supplier("中文付款供应商"+unique()),10,"20.00"); }
    Map<String,Object> payment(String requestId,Object amount) { return Map.of("requestId",requestId,"amount",amount); }
    JsonNode pay(Fixture f,String requestId,String amount,int expected) throws Exception {
        return body(api("finance",post(f.path()+"/payments"),payment(requestId,amount)).andExpect(status().is(expected)).andReturn());
    }
    JsonNode state(Fixture f,String paid,String remaining,String status,int count) throws Exception {
        var detail=ok("finance",get(f.path()),null);
        for(String field:List.of("totalAmount","paidAmount","remainingAmount")) assertThat(detail.path(field).isTextual()).as(field).isTrue();
        assertThat(detail.path("paidAmount").asText()).isEqualTo(paid);
        assertThat(detail.path("remainingAmount").asText()).isEqualTo(remaining);
        assertThat(detail.path("status").asText()).isEqualTo(status);
        assertThat(detail.path("payments").size()).isEqualTo(count);
        assertThat(jdbc.queryForObject("SELECT COALESCE(SUM(amount),0) FROM payable_payment WHERE payable_id=?",BigDecimal.class,f.payableId())).isEqualByComparingTo(paid);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM payable WHERE id=?",BigDecimal.class,f.payableId())).isEqualByComparingTo(paid);
        return detail;
    }
    List<MvcResult> race(Callable<MvcResult> first,Callable<MvcResult> second) throws Exception {
        var gate=new CountDownLatch(1); var pool=Executors.newFixedThreadPool(2);
        try {
            var a=pool.submit(()->{gate.await();return first.call();});
            var b=pool.submit(()->{gate.await();return second.call();}); gate.countDown();
            return List.of(a.get(30,TimeUnit.SECONDS),b.get(30,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
    }
    void conflict(Fixture f,String requestId,String amount,String code) throws Exception {
        assertThat(body(api("finance",post(f.path()+"/payments"),payment(requestId,amount)).andExpect(status().isConflict()).andReturn()).path("code").asText()).isEqualTo(code);
    }
    long waitingPaymentInserts(Connection observer) throws Exception {
        long count=0;
        try(var statement=observer.createStatement();var rows=statement.executeQuery("SHOW FULL PROCESSLIST")) {
            while(rows.next()) {
                String state=rows.getString("State"),query=rows.getString("Info");
                if("User lock".equalsIgnoreCase(state) && query!=null && query.toLowerCase(Locale.ROOT).contains("insert into payable_payment")) count++;
            }
        }
        return count;
    }

    @Test void installmentsNormalizeMoneyAndReplayAfterSettlementWithoutChangingStock() throws Exception {
        var f=fixture(); String first=unique(); state(f,"0.00","200.00","UNPAID",0);
        var payment=pay(f,first,"80",201); assertThat(payment.path("amount").asText()).isEqualTo("80.00");
        assertThat(payment.path("payableId").asLong()).isEqualTo(f.payableId());
        assertThat(payment.path("registeredBy").asLong()).isEqualTo(jdbc.queryForObject("SELECT id FROM app_user WHERE username='finance'",Long.class));
        assertThat(payment.path("registeredByName").asText()).isEqualTo("财务员");
        assertThat(payment.path("registeredAt").asText()).isNotBlank();
        state(f,"80.00","120.00","PARTIAL",1);
        assertThat(pay(f,first,"80.0",200)).isEqualTo(payment);
        assertThat(pay(f,first,"80.00",200)).isEqualTo(payment);
        pay(f,unique(),"120.00",201); state(f,"200.00","0.00","PAID",2);
        assertThat(pay(f,first,"80",200)).isEqualTo(payment); state(f,"200.00","0.00","PAID",2);
        assertThat(jdbc.queryForObject("SELECT quantity FROM stock_balance WHERE warehouse_id=1 AND sku_id=?",Integer.class,f.sku().path("id").asLong())).isEqualTo(10);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM stock_movement WHERE purchase_order_id=?",Integer.class,f.orderId())).isEqualTo(1);
    }

    @Test void overpaymentAndRequestReuseConflictsDoNotWriteAnything() throws Exception {
        var f=fixture(); var other=fixture(); String id=unique(); pay(f,id,"80.00",201);
        conflict(f,unique(),"121.00","PAYMENT_EXCEEDS_REMAINING");
        conflict(f,id,"79.99","PAYMENT_REQUEST_CONFLICT");
        conflict(other,id,"80.00","PAYMENT_REQUEST_CONFLICT");
        state(f,"80.00","120.00","PARTIAL",1); state(other,"0.00","200.00","UNPAID",0);
        pay(f,unique(),"120.00",201); conflict(f,unique(),"0.01","PAYMENT_EXCEEDS_REMAINING");
        conflict(f,id,"81.00","PAYMENT_REQUEST_CONFLICT"); state(f,"200.00","0.00","PAID",2);
    }

    @Test void concurrentSameRequestReturnsOneCreatedOneReplayAndOnePayment() throws Exception {
        var f=fixture(); String id=unique();
        var results=race(()->api("finance",post(f.path()+"/payments"),payment(id,"80")).andReturn(),()->api("finance",post(f.path()+"/payments"),payment(id,"80.00")).andReturn());
        assertThat(results.stream().map(r->r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(201,200);
        assertThat(body(results.get(0))).isEqualTo(body(results.get(1))); state(f,"80.00","120.00","PARTIAL",1);
    }

    @Test void concurrentSameRequestWithDifferentAmountsHasOneWinner() throws Exception {
        var f=fixture(); String id=unique();
        var results=race(()->api("finance",post(f.path()+"/payments"),payment(id,"80.00")).andReturn(),()->api("finance",post(f.path()+"/payments"),payment(id,"90.00")).andReturn());
        assertThat(results.stream().map(r->r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(201,409);
        for(var r:results) if(r.getResponse().getStatus()==409) assertThat(body(r).path("code").asText()).isEqualTo("PAYMENT_REQUEST_CONFLICT");
        var winner=body(results.stream().filter(r->r.getResponse().getStatus()==201).findFirst().orElseThrow());
        String paid=winner.path("amount").asText(); state(f,paid,new BigDecimal("200.00").subtract(new BigDecimal(paid)).toPlainString(),"PARTIAL",1);
    }

    @Test void crossPayableConcurrentGlobalRequestConflictRollsBackLosingTransaction() throws Exception {
        var a=fixture(); var b=fixture(); String id=unique();
        String gateName="payment-test-"+UUID.randomUUID();
        var pool=Executors.newFixedThreadPool(2); List<MvcResult> results;
        try(var gate=DriverManager.getConnection(mysql.getJdbcUrl(),mysql.getUsername(),mysql.getPassword())) {
            try(var statement=gate.createStatement();var rows=statement.executeQuery("SELECT GET_LOCK('"+gateName+"',10)")) { rows.next(); assertThat(rows.getInt(1)).isEqualTo(1); }
            jdbc.execute("CREATE TRIGGER test_payment_barrier BEFORE INSERT ON payable_payment FOR EACH ROW BEGIN IF NEW.request_id='"+id+"' THEN IF GET_LOCK('"+gateName+"',20)<>1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='payment test gate timeout'; END IF; DO RELEASE_LOCK('"+gateName+"'); END IF; END");
            Future<MvcResult> first=null,second=null;
            try {
                first=pool.submit(()->api("finance",post(a.path()+"/payments"),payment(id,"80.00")).andReturn());
                second=pool.submit(()->api("finance",post(b.path()+"/payments"),payment(id,"80.00")).andReturn());
                long waiting=0,deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
                while(System.nanoTime()<deadline && (waiting=waitingPaymentInserts(gate))<2) Thread.sleep(25);
                // Both inserts are visibly blocked inside BEFORE INSERT: both request lookups already missed.
                // Releasing this gate therefore forces the global UNIQUE-key recovery path, not an early replay.
                assertThat(waiting).as("both inserts must reach the gate before either can commit").isEqualTo(2);
                try(var statement=gate.createStatement()) { statement.executeQuery("SELECT RELEASE_LOCK('"+gateName+"')").close(); }
                results=List.of(first.get(30,TimeUnit.SECONDS),second.get(30,TimeUnit.SECONDS));
            } finally {
                try(var statement=gate.createStatement()) { statement.executeQuery("SELECT RELEASE_LOCK('"+gateName+"')").close(); }
                // Let both server requests leave the trigger before removing it, including on assertion failure.
                for(var pending:Arrays.asList(first,second)) if(pending!=null) try { pending.get(30,TimeUnit.SECONDS); } catch(Exception ignored) { }
                jdbc.execute("DROP TRIGGER test_payment_barrier");
            }
        } finally { pool.shutdownNow(); }
        assertThat(results.stream().map(r->r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(201,409);
        for(int i=0;i<2;i++) {
            var f=i==0?a:b;
            if(results.get(i).getResponse().getStatus()==201) state(f,"80.00","120.00","PARTIAL",1);
            else { assertThat(body(results.get(i)).path("code").asText()).isEqualTo("PAYMENT_REQUEST_CONFLICT"); state(f,"0.00","200.00","UNPAID",0); }
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM payable_payment WHERE request_id=?",Integer.class,id)).isEqualTo(1);
    }

    @Test void twoHundredYuanRequestsCompeteForOneHundredTwentyRemaining() throws Exception {
        var f=fixture(); pay(f,unique(),"80.00",201);
        var results=race(()->api("finance",post(f.path()+"/payments"),payment(unique(),"100.00")).andReturn(),()->api("finance",post(f.path()+"/payments"),payment(unique(),"100.00")).andReturn());
        assertThat(results.stream().map(r->r.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(201,409);
        for(var r:results) if(r.getResponse().getStatus()==409) assertThat(body(r).path("code").asText()).isEqualTo("PAYMENT_EXCEEDS_REMAINING");
        state(f,"180.00","20.00","PARTIAL",2);
    }

    @Test void failureAfterPaymentInsertRollsBackAndOriginalRequestCanRetry() throws Exception {
        var f=fixture(); String id=unique();
        jdbc.execute("CREATE TRIGGER test_reject_paid BEFORE UPDATE ON payable FOR EACH ROW BEGIN IF NEW.paid_amount<>OLD.paid_amount THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='controlled payment failure'; END IF; END");
        try { api("finance",post(f.path()+"/payments"),payment(id,"80.00")).andExpect(status().isInternalServerError()); state(f,"0.00","200.00","UNPAID",0); }
        finally { jdbc.execute("DROP TRIGGER test_reject_paid"); }
        pay(f,id,"80.00",201); state(f,"80.00","120.00","PARTIAL",1); pay(f,id,"80",200);
    }

    @Test void decimalCentsAndLargestRepresentableAmountRemainExact() throws Exception {
        var f=fixture(sku(),supplier("金额边界"+unique()),1,"9999999999999999.99");
        pay(f,unique(),"0.01",201); state(f,"0.01","9999999999999999.98","PARTIAL",1);
        pay(f,unique(),"9999999999999999.98",201); state(f,"9999999999999999.99","0.00","PAID",2);
    }

    @Test void authorizationMatchesFinanceAndAdminReadsAndFinanceOnlyWrites() throws Exception {
        var f=fixture();
        for(String role:List.of("admin","finance")) {
            ok(role,get("/api/payables").param("purchaseOrderId",Long.toString(f.orderId())),null);
            ok(role,get(f.path()),null); ok(role,get("/api/purchase-orders/"+f.orderId()),null);
        }
        for(String role:List.of("purchase","sales","warehouse")) { api(role,get("/api/payables"),null).andExpect(status().isForbidden()); api(role,get(f.path()),null).andExpect(status().isForbidden()); }
        for(String role:List.of("admin","purchase","sales","warehouse")) api(role,post(f.path()+"/payments"),payment(unique(),"1.00")).andExpect(status().isForbidden());
        state(f,"0.00","200.00","UNPAID",0);
        mvc.perform(get(f.path())).andExpect(status().isUnauthorized());
        mvc.perform(post(f.path()+"/payments").contentType(MediaType.APPLICATION_JSON).content("{\"requestId\":\"x\",\"amount\":\"1.00\"}")).andExpect(status().isUnauthorized());
    }

    @Test void strictInputRejectsNumbersExponentWhitespaceFractionsAndForgedActor() throws Exception {
        var f=fixture();
        for(Object amount:List.of(80,new BigDecimal("1.20"),true,""," ","0","0.00","-1","+1","1.001","80.000","1e2","1E2"," 1.00","1.00 ",".5","1.","10000000000000000.00"))
            api("finance",post(f.path()+"/payments"),payment(unique(),amount)).andExpect(status().isBadRequest());
        for(String id:List.of(""," ","含中文", "bad id","-bad","a".repeat(65))) api("finance",post(f.path()+"/payments"),payment(id,"1.00")).andExpect(status().isBadRequest());
        for(Object payload:List.of(Map.of("amount","1.00"),Map.of("requestId",unique()),Map.of("requestId",unique(),"amount","1.00","registeredBy",999),Map.of("requestId",unique(),"amount","1.00","paidAmount","0.00")))
            api("finance",post(f.path()+"/payments"),payload).andExpect(status().isBadRequest());
        state(f,"0.00","200.00","UNPAID",0);
    }

    @Test void requestIdsAreCaseSensitiveAndMaximumLengthIsAccepted() throws Exception {
        var f=fixture(); String id=unique();
        pay(f,id.toUpperCase(Locale.ROOT),"1.00",201); pay(f,id.toLowerCase(Locale.ROOT),"1.00",201);
        pay(f,"a"+UUID.randomUUID().toString()+"X".repeat(27),"1.00",201); state(f,"3.00","197.00","PARTIAL",3);
    }

    @Test void supplierSnapshotAndPurchaseTraceSurviveRenameDisable() throws Exception {
        var f=fixture(); long supplierId=f.supplier().path("id").asLong();
        ok("admin",put("/api/partners/"+supplierId),Map.of("code",f.supplier().path("code").asText(),"name","已改名"+unique(),"type","BOTH","enabled",false));
        var detail=state(f,"0.00","200.00","UNPAID",0);
        assertThat(detail.path("supplierCode")).isEqualTo(f.supplier().path("code")); assertThat(detail.path("supplierName")).isEqualTo(f.supplier().path("name"));
        assertThat(detail.path("purchaseOrderId").asLong()).isEqualTo(f.orderId()); assertThat(detail.path("purchaseOrderNo")).isEqualTo(f.purchase().path("orderNo"));
        var list=ok("finance",get("/api/payables").param("q",f.supplier().path("name").asText()),null); assertThat(list.path("total").asInt()).isEqualTo(1);
        pay(f,unique(),"200.00",201); state(f,"200.00","0.00","PAID",1);
    }

    @Test void chineseSupplierAndOrderSearchFilterBeforePaginationWithOpenDefault() throws Exception {
        var supplier=supplier("中文分页供应商"+unique()); var sku=sku(); var fixtures=new ArrayList<Fixture>();
        for(int i=0;i<23;i++) fixtures.add(fixture(sku,supplier,10,"20.00"));
        pay(fixtures.get(0),unique(),"200.00",201); pay(fixtures.get(1),unique(),"200.00",201); pay(fixtures.get(2),unique(),"80.00",201);
        String name=supplier.path("name").asText();
        var page1=ok("finance",get("/api/payables").param("q",name),null);
        var page2=ok("finance",get("/api/payables").param("q",name).param("page","2"),null);
        assertThat(page1.path("total").asInt()).isEqualTo(21); assertThat(page1.path("items").size()).isEqualTo(20); assertThat(page2.path("items").size()).isEqualTo(1);
        var ids=new HashSet<Long>(); for(var row:page1.path("items")) { ids.add(row.path("id").asLong()); assertThat(row.path("status").asText()).isIn("UNPAID","PARTIAL"); }
        assertThat(ids).doesNotContain(page2.path("items").get(0).path("id").asLong());
        for(var entry:Map.of("ALL",23,"OPEN",21,"UNPAID",20,"PARTIAL",1,"PAID",2).entrySet()) {
            assertThat(ok("admin",get("/api/payables").param("q",name).param("status",entry.getKey()),null).path("total").asInt()).as(entry.getKey()).isEqualTo(entry.getValue());
        }
        assertThat(ok("finance",get("/api/payables").param("q",supplier.path("code").asText()).param("status","ALL"),null).path("total").asInt()).isEqualTo(23);
        assertThat(ok("finance",get("/api/payables").param("q",fixtures.get(0).purchase().path("orderNo").asText()).param("status","ALL"),null).path("total").asInt()).isEqualTo(1);
        assertThat(ok("finance",get("/api/payables").param("q","不存在"+unique()),null).path("total").asInt()).isZero();
    }

    @Test void missingPayableAndInvalidQueryReturnStableHttpErrors() throws Exception {
        api("finance",get("/api/payables/9223372036854775807"),null).andExpect(status().isNotFound());
        api("finance",post("/api/payables/9223372036854775807/payments"),payment(unique(),"1.00")).andExpect(status().isNotFound());
        for(var entry:Map.of("status","BOGUS","page","0","size","201","purchaseOrderId","-1").entrySet()) api("finance",get("/api/payables").param(entry.getKey(),entry.getValue()),null).andExpect(status().isBadRequest());
    }

    @Test void databaseRejectsDuplicateRequestNonpositiveAmountAndInvalidRelations() throws Exception {
        var f=fixture(); String id=unique(); var p=pay(f,id,"1.00",201);
        long actor=p.path("registeredBy").asLong();
        String insert="INSERT INTO payable_payment(payable_id,request_id,amount,registered_by,registered_by_name) VALUES(?,?,?,?,?)";
        assertThatThrownBy(()->jdbc.update(insert,f.payableId(),id,"1.00",actor,"财务员")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        for(String amount:List.of("0.00","-1.00")) {
            var rejected=catchThrowable(()->jdbc.update(insert,f.payableId(),unique(),amount,actor,"财务员"));
            assertThat(rejected).isInstanceOf(org.springframework.dao.DataAccessException.class);
            var cause=((org.springframework.dao.DataAccessException)rejected).getMostSpecificCause();
            assertThat(cause).isInstanceOf(java.sql.SQLException.class).hasMessageContaining("ck_payment_amount");
            assertThat(((java.sql.SQLException)cause).getErrorCode()).isEqualTo(3819);
        }
        assertThatThrownBy(()->jdbc.update(insert,Long.MAX_VALUE,unique(),"1.00",actor,"财务员")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update(insert,f.payableId(),unique(),"1.00",Long.MAX_VALUE,"不存在的财务员")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        state(f,"1.00","199.00","PARTIAL",1);
    }
}
