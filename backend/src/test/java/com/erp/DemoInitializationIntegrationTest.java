package com.erp;

import com.erp.demo.DemoBootstrap;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.MySQLContainer;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"erp.demo.enabled=true", "erp.demo.data-enabled=true",
    "erp.demo.password=ErpDemo@2026!", "erp.jwt-secret=demo-test-only-jwt-secret-at-least-32-bytes"})
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DemoInitializationIntegrationTest {
    static final String PASSWORD = "ErpDemo@2026!";
    static final List<String> TABLES = List.of("payable_payment", "stock_movement", "stock_shipment",
        "sales_order_event", "sales_order_line", "sales_order", "payable", "stock_receipt",
        "purchase_order_event", "purchase_order_line", "purchase_order", "stock_balance",
        "business_partner", "sku", "app_user", "demo_initialization");
    static MySQLContainer<?> mysql;
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_demo_test")
            .withCommand("--log-bin-trust-function-creators=1");
        mysql.start();
        registry.add("spring.datasource.url", mysql::getJdbcUrl);
        registry.add("spring.datasource.username", mysql::getUsername);
        registry.add("spring.datasource.password", mysql::getPassword);
    }
    @Autowired DemoBootstrap bootstrap;
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    Map<String, List<Map<String, Object>>> startup;

    @BeforeAll void captureActualStartup() throws Exception {
        assertScenario();
        startup = snapshot();
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
        for (String role : List.of("admin", "purchase", "sales", "warehouse", "finance"))
            mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("username", role, "password", PASSWORD))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.user.role").value(role.toUpperCase(Locale.ROOT)));
    }
    @BeforeEach void resetTestData() {
        SecurityContextHolder.clearContext();
        for (String table : TABLES) jdbc.update("DELETE FROM " + table);
    }
    @AfterEach void clearAuthentication() { SecurityContextHolder.clearContext(); }

    @Test void enabledStartupCreatesCompleteScenarioAndAllFiveLogins() {
        assertThat(startup.get("app_user")).hasSize(5);
        assertThat(startup.get("purchase_order")).hasSize(5);
        assertThat(startup.get("sales_order")).hasSize(3);
        assertThat(startup.get("payable_payment")).hasSize(3);
        assertThat(startup.get("demo_initialization").get(0).get("completed_at")).isNotNull();
        assertThat(jdbc.queryForObject("SELECT MAX(version+0) FROM flyway_schema_history", Integer.class)).isEqualTo(5);
    }

    @Test void initializerCreatesExpectedStockStatesAndFinancialBalances() {
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(new UsernamePasswordAuthenticationToken("original-caller", null, List.of()));
        SecurityContextHolder.setContext(context);
        assertThat(bootstrap.initialize(PASSWORD)).isTrue();
        assertThat(SecurityContextHolder.getContext()).isSameAs(context);
        assertScenario();
    }

    @Test void restartsPreserveChangesAndDoNotDuplicateDocumentsOrResetPasswords() {
        bootstrap.initialize(PASSWORD);
        jdbc.update("UPDATE sku SET name='用户修改后的商品' WHERE code='DEMO-BOX'");
        jdbc.update("UPDATE app_user SET enabled=false WHERE username='sales'");
        var before = snapshot();
        assertThat(bootstrap.initialize("A-new-configured-password!")).isFalse();
        assertThat(bootstrap.initialize(PASSWORD)).isFalse();
        assertThat(snapshot()).isEqualTo(before);
    }

    @Test void failureAfterAllPaymentsRollsBackAccountsDocumentsStockAndMarkerAndCanRetry() {
        jdbc.execute("CREATE TRIGGER demo_completion_fault BEFORE UPDATE ON demo_initialization FOR EACH ROW "
            + "BEGIN IF NEW.completed_at IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='DEMO_COMPLETION_FAULT'; END IF; END");
        try {
            assertThatThrownBy(() -> bootstrap.initialize(PASSWORD)).hasStackTraceContaining("DEMO_COMPLETION_FAULT");
            for (String table : TABLES) assertThat(count(table)).as(table + " must roll back").isZero();
            assertThat(SecurityContextHolder.getContext().getAuthentication()).isNull();
        } finally { jdbc.execute("DROP TRIGGER demo_completion_fault"); }
        assertThat(bootstrap.initialize(PASSWORD)).isTrue();
        assertScenario();
    }

    @Test void concurrentStartsCreateExactlyOneScenario() throws Exception {
        var executor = Executors.newFixedThreadPool(4);
        var start = new CountDownLatch(1);
        try {
            var jobs = new ArrayList<Future<Boolean>>();
            for (int i = 0; i < 4; i++) jobs.add(executor.submit(() -> {
                start.await();
                try { return bootstrap.initialize(PASSWORD); }
                finally { SecurityContextHolder.clearContext(); }
            }));
            start.countDown();
            int created = 0;
            for (var job : jobs) if (job.get(45, TimeUnit.SECONDS)) created++;
            assertThat(created).isEqualTo(1);
            assertScenario();
        } finally { executor.shutdownNow(); }
    }

    @Test void nonEmptyUnmarkedDatabaseIsRejectedBeforeCreatingAccounts() {
        jdbc.update("INSERT INTO sku(code,name,unit) VALUES('EXISTING','原有商品','件')");
        var before = snapshot();
        assertThatThrownBy(() -> bootstrap.initialize(PASSWORD)).hasMessageContaining("empty business database");
        assertThat(snapshot()).isEqualTo(before);
        assertThat(count("app_user")).isZero();
    }

    @Test void incompatibleMarkerIsRejectedWithoutChangingExistingData() {
        bootstrap.initialize(PASSWORD);
        jdbc.update("UPDATE demo_initialization SET seed_version='unknown-version'");
        var before = snapshot();
        assertThatThrownBy(() -> bootstrap.initialize(PASSWORD)).hasMessageContaining("Unknown demo data version");
        assertThat(snapshot()).isEqualTo(before);
    }

    private int count(String table) { return jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Integer.class); }
    private Map<String, List<Map<String, Object>>> snapshot() {
        var result = new LinkedHashMap<String, List<Map<String, Object>>>();
        for (String table : TABLES) result.put(table, jdbc.queryForList("SELECT * FROM " + table + " ORDER BY 1"));
        return result;
    }
    private void assertScenario() {
        assertThat(count("app_user")).isEqualTo(5);
        assertThat(count("sku")).isEqualTo(3);
        assertThat(count("business_partner")).isEqualTo(4);
        assertThat(count("purchase_order")).isEqualTo(5);
        assertThat(count("sales_order")).isEqualTo(3);
        assertThat(count("stock_receipt")).isEqualTo(3);
        assertThat(count("stock_shipment")).isEqualTo(1);
        assertThat(count("stock_movement")).isEqualTo(4);
        assertThat(count("payable")).isEqualTo(3);
        assertThat(count("payable_payment")).isEqualTo(3);
        assertThat(jdbc.queryForList("SELECT CONCAT(s.code,':',b.quantity) FROM sku s JOIN stock_balance b ON b.sku_id=s.id ORDER BY s.code", String.class))
            .containsExactly("DEMO-BAG:15", "DEMO-BOX:7", "DEMO-TAPE:20");
        assertThat(jdbc.queryForList("SELECT CONCAT(status,':',COUNT(*)) FROM purchase_order GROUP BY status ORDER BY status", String.class))
            .containsExactly("APPROVED:1", "DRAFT:1", "RECEIVED:3");
        assertThat(jdbc.queryForList("SELECT status FROM sales_order ORDER BY status", String.class))
            .containsExactly("APPROVED", "DRAFT", "SHIPPED");
        assertThat(jdbc.queryForList("SELECT CONCAT(total_amount,':',paid_amount,':',status) FROM payable ORDER BY total_amount", String.class))
            .containsExactly("45.00:0.00:UNPAID", "100.00:40.00:PARTIAL", "200.00:200.00:PAID");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM stock_balance b WHERE b.quantity<>(SELECT COALESCE(SUM(m.quantity),0) FROM stock_movement m WHERE m.sku_id=b.sku_id)", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM payable p WHERE p.paid_amount<>(SELECT COALESCE(SUM(x.amount),0) FROM payable_payment x WHERE x.payable_id=p.id)", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM demo_initialization WHERE seed_version='standard-v1' AND completed_at IS NOT NULL", Integer.class)).isEqualTo(1);
    }
}
