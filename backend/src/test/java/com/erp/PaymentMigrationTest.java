package com.erp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.testcontainers.containers.MySQLContainer;
import java.net.URI;
import java.net.http.*;
import java.sql.*;
import java.time.Duration;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** Verifies both pristine V4 installation and an actual V3 receipt upgraded and paid through HTTP. */
class PaymentMigrationTest {
    final ObjectMapper json=new ObjectMapper();
    final HttpClient client=HttpClient.newHttpClient();
    Flyway flyway(MySQLContainer<?> mysql,String target) {
        var config=Flyway.configure().dataSource(mysql.getJdbcUrl(),mysql.getUsername(),mysql.getPassword()).locations("classpath:db/migration");
        if(target!=null) config.target(target);
        return config.load();
    }
    long scalar(Connection connection,String query) throws Exception {
        try(var statement=connection.createStatement();var rows=statement.executeQuery(query)) { rows.next(); return rows.getLong(1); }
    }
    List<Map<String,String>> snapshot(Connection connection,String query) throws Exception {
        var result=new ArrayList<Map<String,String>>();
        try(var statement=connection.createStatement();var rows=statement.executeQuery(query)) {
            while(rows.next()) {
                var row=new LinkedHashMap<String,String>();
                for(int i=1;i<=rows.getMetaData().getColumnCount();i++) row.put(rows.getMetaData().getColumnLabel(i),rows.getString(i));
                result.add(row);
            }
        }
        return result;
    }
    ServletWebServerApplicationContext application(MySQLContainer<?> mysql,String target) {
        return (ServletWebServerApplicationContext)new SpringApplicationBuilder(ErpApplication.class).run(
            "--server.port=0","--spring.datasource.url="+mysql.getJdbcUrl(),"--spring.datasource.username="+mysql.getUsername(),
            "--spring.datasource.password="+mysql.getPassword(),"--spring.flyway.target="+target,
            "--erp.demo.enabled=true","--erp.demo.password=Migration-Only-123!",
            "--erp.jwt-secret=migration-only-jwt-secret-at-least-32-bytes","--logging.level.root=WARN","--spring.main.banner-mode=off");
    }
    JsonNode http(int port,String token,String method,String path,Object payload,int status) throws Exception {
        var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)).timeout(Duration.ofSeconds(30));
        if(token!=null) request.header("Authorization","Bearer "+token);
        if(payload!=null) request.header("Content-Type","application/json");
        request.method(method,payload==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload)));
        var result=client.send(request.build(),HttpResponse.BodyHandlers.ofString());
        assertThat(result.statusCode()).as(method+" "+path+" "+result.body()).isEqualTo(status);
        return json.readTree(result.body());
    }
    String login(int port,String role) throws Exception { return http(port,null,"POST","/api/auth/login",Map.of("username",role,"password","Migration-Only-123!"),200).path("token").asText(); }

    @Test void pristineDatabaseInstallsV1ThroughV4WithEmptyPaymentTable() throws Exception {
        try(var mysql=new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_empty_v4")) {
            mysql.start(); var migration=flyway(mysql,null);
            assertThat(migration.migrate().migrationsExecuted).isEqualTo(4);
            assertThat(migration.info().current().getVersion().toString()).isEqualTo("4"); migration.validate();
            try(var connection=DriverManager.getConnection(mysql.getJdbcUrl(),mysql.getUsername(),mysql.getPassword())) {
                for(String table:List.of("payable","payable_payment","purchase_order","sales_order","stock_movement","app_user")) assertThat(scalar(connection,"SELECT COUNT(*) FROM "+table)).isZero();
                assertThat(scalar(connection,"SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('fk_payment_payable','fk_payment_operator')")).isEqualTo(2);
            }
        }
    }

    @Test void genuineV3ReceiptAndPayableSurviveV4UpgradeAndAcceptPaymentThroughApi() throws Exception {
        try(var mysql=new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_v3_payment_upgrade")) {
            mysql.start(); assertThat(flyway(mysql,"3").migrate().migrationsExecuted).isEqualTo(3);
            long orderId; long payableId;
            try(var app=application(mysql,"3")) {
                int port=app.getWebServer().getPort(); String admin=login(port,"admin"),purchase=login(port,"purchase"),warehouse=login(port,"warehouse");
                var sku=http(port,admin,"POST","/api/skus",Map.of("code","V3-OLD-SKU","name","升级前采购商品","unit","件","enabled",true),201);
                var supplier=http(port,admin,"POST","/api/partners",Map.of("code","V3-OLD-SUPPLIER","name","升级前供应商快照","type","SUPPLIER","enabled",true),201);
                var order=http(port,purchase,"POST","/api/purchase-orders",Map.of("supplierId",supplier.path("id").asLong(),"lines",List.of(Map.of("skuId",sku.path("id").asLong(),"quantity",10,"unitPrice","20.00"))),201);
                orderId=order.path("id").asLong();
                http(port,purchase,"POST","/api/purchase-orders/"+orderId+"/approve",Map.of("version",0),200);
                http(port,warehouse,"POST","/api/purchase-orders/"+orderId+"/receive",null,200);
                http(port,admin,"PUT","/api/partners/"+supplier.path("id").asLong(),Map.of("code","V3-OLD-SUPPLIER","name","后来改名且停用","type","SUPPLIER","enabled",false),200);
            }
            try(var connection=DriverManager.getConnection(mysql.getJdbcUrl(),mysql.getUsername(),mysql.getPassword())) {
                payableId=scalar(connection,"SELECT id FROM payable WHERE purchase_order_id="+orderId);
                var preserved=new LinkedHashMap<String,List<Map<String,String>>>();
                for(String table:List.of("payable","purchase_order","purchase_order_line","stock_receipt","stock_movement","stock_balance","business_partner")) {
                    String query="SELECT * FROM "+table+" ORDER BY 1"; preserved.put(query,snapshot(connection,query));
                }
                var migration=flyway(mysql,null); assertThat(migration.migrate().migrationsExecuted).isEqualTo(1);
                assertThat(migration.info().current().getVersion().toString()).isEqualTo("4"); migration.validate();
                for(var entry:preserved.entrySet()) assertThat(snapshot(connection,entry.getKey())).as(entry.getKey()).isEqualTo(entry.getValue());
                assertThat(scalar(connection,"SELECT COUNT(*) FROM payable_payment")).isZero();
                try(var app=application(mysql,"4")) {
                    int port=app.getWebServer().getPort(); String finance=login(port,"finance");
                    var before=http(port,finance,"GET","/api/payables/"+payableId,null,200);
                    assertThat(before.path("supplierName").asText()).isEqualTo("升级前供应商快照");
                    assertThat(before.path("totalAmount").asText()).isEqualTo("200.00");
                    assertThat(before.path("purchaseOrderId").asLong()).isEqualTo(orderId);
                    var payment=http(port,finance,"POST","/api/payables/"+payableId+"/payments",Map.of("requestId","V3-TO-V4-PAYMENT","amount","80.00"),201);
                    assertThat(http(port,finance,"POST","/api/payables/"+payableId+"/payments",Map.of("requestId","V3-TO-V4-PAYMENT","amount","80"),200)).isEqualTo(payment);
                    var after=http(port,finance,"GET","/api/payables/"+payableId,null,200);
                    assertThat(after.path("paidAmount").asText()).isEqualTo("80.00"); assertThat(after.path("remainingAmount").asText()).isEqualTo("120.00");
                    assertThat(after.path("status").asText()).isEqualTo("PARTIAL"); assertThat(after.path("payments").size()).isEqualTo(1);
                    http(port,finance,"GET","/api/purchase-orders/"+orderId,null,200);
                }
                for(var entry:preserved.entrySet()) if(!entry.getKey().equals("SELECT * FROM payable ORDER BY 1")) assertThat(snapshot(connection,entry.getKey())).isEqualTo(entry.getValue());
                assertThat(scalar(connection,"SELECT COUNT(*) FROM payable WHERE id="+payableId+" AND total_amount=200 AND paid_amount=80 AND status='PARTIAL' AND supplier_name='升级前供应商快照' AND purchase_order_id="+orderId)).isEqualTo(1);
                assertThat(scalar(connection,"SELECT COUNT(*) FROM payable_payment WHERE payable_id="+payableId+" AND amount=80")).isEqualTo(1);
            }
        }
    }
}
