package com.erp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.testcontainers.containers.MySQLContainer;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Always runs against real MySQL. An isolated external test DB can replace Testcontainers. */
@SpringBootTest(properties = {"erp.demo.enabled=true", "erp.demo.password=Integration-Only-123!", "erp.jwt-secret=integration-only-jwt-secret-at-least-32-bytes"})
@AutoConfigureMockMvc
class FoundationIntegrationTest {
    static MySQLContainer<?> mysql;
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        String externalUrl = System.getenv("TEST_DB_URL");
        if (externalUrl != null && !externalUrl.isBlank()) {
            registry.add("spring.datasource.url", () -> externalUrl);
            registry.add("spring.datasource.username", () -> System.getenv("TEST_DB_USERNAME"));
            registry.add("spring.datasource.password", () -> System.getenv("TEST_DB_PASSWORD"));
        } else {
            mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_test")
                // Permit this disposable database's non-root test user to install the rollback-fault trigger.
                // Production MySQL configuration is deliberately unaffected.
                .withCommand("--log-bin-trust-function-creators=1");
            mysql.start();
            registry.add("spring.datasource.url", mysql::getJdbcUrl);
            registry.add("spring.datasource.username", mysql::getUsername);
            registry.add("spring.datasource.password", mysql::getPassword);
        }
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    String token(String username) throws Exception {
        var result = mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsString(Map.of("username", username, "password", "Integration-Only-123!"))))
            .andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsString()).get("token").asText();
    }
    String unique() { return "T-" + UUID.randomUUID().toString().substring(0, 12); }
    ResultActions createSku(String bearer, String code) throws Exception {
        return mvc.perform(post("/api/skus").header("Authorization", "Bearer " + bearer).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsString(Map.of("code", code, "name", "测试商品", "unit", "件", "enabled", true))));
    }
    JsonNode createPartner(String bearer, String code, String type) throws Exception {
        var result = mvc.perform(post("/api/partners").header("Authorization", "Bearer " + bearer).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsString(Map.of("code", code, "name", "测试单位", "type", type, "contactName", "张三", "phone", "13800000000", "enabled", true))))
            .andExpect(status().isCreated()).andReturn();
        return json.readTree(result.getResponse().getContentAsString());
    }

    @Test void accountsOnlyModeDoesNotLoadStandardBusinessData() {
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM demo_initialization", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sku WHERE code IN ('DEMO-BOX','DEMO-TAPE','DEMO-BAG')", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM app_user", Integer.class)).isEqualTo(5);
    }

    @Test void loginAndIndependentAuthorization() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
        mvc.perform(get("/api/skus")).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
        mvc.perform(get("/api/skus").header("Authorization", "Bearer invalid")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON).content("{\"username\":\"admin\",\"password\":\"wrong\"}"))
            .andExpect(status().isUnauthorized());
        var warehouse = token("warehouse");
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + warehouse))
            .andExpect(status().isOk()).andExpect(jsonPath("$.role").value("WAREHOUSE")).andExpect(jsonPath("$.passwordHash").doesNotExist());
        createSku(warehouse, unique()).andExpect(status().isForbidden());
        mvc.perform(post("/api/payables/1/payments").header("Authorization", "Bearer " + warehouse).contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/payables/1/payments").header("Authorization", "Bearer " + token("admin")).contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/payables/1/payments").header("Authorization", "Bearer " + token("finance")).contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_INPUT"));
        mvc.perform(post("/api/payables/9223372036854775807/payments").header("Authorization", "Bearer " + token("finance")).contentType(MediaType.APPLICATION_JSON)
            .content("{\"requestId\":\"foundation-missing-payable\",\"amount\":\"1.00\"}"))
            .andExpect(status().isNotFound());
    }

    @Test void skuCreationUniquenessFiltersAndZeroInventory() throws Exception {
        var admin = token("admin"); var code = unique();
        var result = createSku(admin, " " + code.toLowerCase() + " ").andExpect(status().isCreated())
            .andExpect(jsonPath("$.code").value(code.toUpperCase())).andExpect(jsonPath("$.stockQuantity").value(0)).andReturn();
        long id = json.readTree(result.getResponse().getContentAsString()).get("id").asLong();
        assertThat(jdbc.queryForObject("SELECT quantity FROM stock_balance WHERE warehouse_id=1 AND sku_id=?", Integer.class, id)).isZero();
        createSku(admin, code).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("DUPLICATE_CODE"));
        mvc.perform(get("/api/skus/by-code/" + code.toLowerCase()).header("Authorization", "Bearer " + admin)).andExpect(status().isOk()).andExpect(jsonPath("$.id").value(id));
        mvc.perform(get("/api/skus").param("q", code).param("size", "1").header("Authorization", "Bearer " + admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.size").value(1));
        mvc.perform(patch("/api/skus/" + id + "/status").header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON).content("{\"enabled\":false}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(false));
        mvc.perform(get("/api/skus").param("q", code).param("enabled", "true").header("Authorization", "Bearer " + admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/inventory").param("q", code).header("Authorization", "Bearer " + token("warehouse")))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].stockQuantity").value(0));
    }

    @Test void partnerTypeIsolationAppliesToListIdAndCode() throws Exception {
        var admin = token("admin"); var prefix = unique();
        var supplier = createPartner(admin, prefix + "-S", "SUPPLIER");
        var customer = createPartner(admin, prefix + "-C", "CUSTOMER");
        createPartner(admin, prefix + "-B", "BOTH");
        var purchase = token("purchase"); var sales = token("sales");
        mvc.perform(get("/api/partners").param("q", prefix).header("Authorization", "Bearer " + purchase))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2));
        mvc.perform(get("/api/partners").param("q", prefix).param("type", "CUSTOMER").header("Authorization", "Bearer " + purchase))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/partners/" + customer.get("id").asLong()).header("Authorization", "Bearer " + purchase)).andExpect(status().isNotFound());
        mvc.perform(get("/api/partners/by-code/" + supplier.get("code").asText()).header("Authorization", "Bearer " + sales)).andExpect(status().isNotFound());
        mvc.perform(get("/api/partners").header("Authorization", "Bearer " + token("warehouse"))).andExpect(status().isForbidden());
        mvc.perform(get("/api/skus").header("Authorization", "Bearer " + token("finance"))).andExpect(status().isForbidden());
    }

    @Test void purchaseCannotReadStockThroughSkuEndpoint() throws Exception {
        var admin = token("admin"); var code = unique();
        createSku(admin, code).andExpect(status().isCreated());
        var purchase = token("purchase");
        mvc.perform(get("/api/skus/by-code/" + code).header("Authorization", "Bearer " + purchase))
            .andExpect(status().isOk()).andExpect(jsonPath("$.stockQuantity").isEmpty());
        mvc.perform(get("/api/skus").param("q", code).header("Authorization", "Bearer " + purchase))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].stockQuantity").isEmpty());
        mvc.perform(get("/api/inventory").header("Authorization", "Bearer " + purchase)).andExpect(status().isForbidden());
    }

    @Test void invalidInputsAndPagingDoNotBecomeServerErrors() throws Exception {
        var admin = token("admin");
        mvc.perform(post("/api/skus").header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON)
            .content("{\"code\":\"A\",\"name\":\"  \",\"unit\":\"件\",\"enabled\":true}"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.fieldErrors.name").exists());
        mvc.perform(get("/api/skus").param("page", "0").header("Authorization", "Bearer " + admin)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/skus").param("size", "101").header("Authorization", "Bearer " + admin)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/skus").param("enabled", "garbage").header("Authorization", "Bearer " + admin)).andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsString(Map.of("username", "admin", "password", "字".repeat(30)))))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/partners").header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON)
            .content("{\"code\":\"A\",\"name\":\"单位\",\"type\":\"INVALID\",\"enabled\":true}"))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/partners").header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON)
            .content("{\"code\":\"A\",\"name\":\"单位\",\"type\":0,\"enabled\":true}"))
            .andExpect(status().isBadRequest());
        mvc.perform(get("/api/skus/999999999").header("Authorization", "Bearer " + admin)).andExpect(status().isNotFound());
    }

    @Test void stockInitializationFailureRollsBackNewSku() throws Exception {
        var code = unique(); var admin = token("admin");
        jdbc.execute("CREATE TRIGGER test_reject_stock BEFORE INSERT ON stock_balance FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test failure'");
        try {
            createSku(admin, code).andExpect(status().isInternalServerError());
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sku WHERE code=?", Integer.class, code)).isZero();
        } finally { jdbc.execute("DROP TRIGGER test_reject_stock"); }
    }

    @Test void concurrentDuplicateSkuCreatesExactlyOneBalance() throws Exception {
        var code = unique(); var admin = token("admin");
        var start = new java.util.concurrent.CountDownLatch(1);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<Integer> create = () -> {
                start.await(); return createSku(admin, code).andReturn().getResponse().getStatus();
            };
            var first = pool.submit(create); var second = pool.submit(create);
            start.countDown();
            assertThat(java.util.List.of(first.get(30, java.util.concurrent.TimeUnit.SECONDS), second.get(30, java.util.concurrent.TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder(201, 409);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sku s JOIN stock_balance b ON b.sku_id=s.id WHERE s.code=?", Integer.class, code)).isEqualTo(1);
        } finally { pool.shutdownNow(); }
    }

    @Test void disabledIdentityCannotContinueUsingIssuedToken() throws Exception {
        var bearer = token("sales");
        jdbc.update("UPDATE app_user SET enabled=FALSE WHERE username='sales'");
        try {
            mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + bearer)).andExpect(status().isUnauthorized());
        } finally { jdbc.update("UPDATE app_user SET enabled=TRUE WHERE username='sales'"); }
    }

    @Test void chineseNamesCanBeSearchedAlongsideAsciiCodesWithoutCollationErrors() throws Exception {
        var admin = token("admin"); var code = unique(); var skuName = "中文商品搜索" + code;
        var created = createSku(admin, code).andExpect(status().isCreated()).andReturn();
        long skuId = json.readTree(created.getResponse().getContentAsString()).path("id").asLong();
        mvc.perform(put("/api/skus/" + skuId).header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsString(Map.of("code", code, "name", skuName, "unit", "件", "enabled", true)))).andExpect(status().isOk());
        var partner = createPartner(admin, code + "-SUP", "SUPPLIER"); var partnerName = "中文供应商搜索" + code;
        mvc.perform(put("/api/partners/" + partner.path("id").asLong()).header("Authorization", "Bearer " + admin).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsString(Map.of("code", code + "-SUP", "name", partnerName, "type", "SUPPLIER", "enabled", true)))).andExpect(status().isOk());
        mvc.perform(get("/api/skus").param("q", skuName).header("Authorization", "Bearer " + admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].id").value(skuId));
        mvc.perform(get("/api/inventory").param("q", skuName).header("Authorization", "Bearer " + token("warehouse")))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].stockQuantity").value(0));
        mvc.perform(get("/api/partners").param("q", partnerName).header("Authorization", "Bearer " + token("purchase")))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].id").value(partner.path("id").asLong()));
        for (String path : List.of("/api/skus", "/api/inventory", "/api/partners")) {
            mvc.perform(get(path).param("q", "中文没有匹配记录" + code).header("Authorization", "Bearer " + admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0)).andExpect(jsonPath("$.items").isEmpty());
        }
        mvc.perform(get("/api/skus").param("q", code).header("Authorization", "Bearer " + admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1));
        mvc.perform(get("/api/partners").param("q", code + "-SUP").header("Authorization", "Bearer " + admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1));
    }
}
