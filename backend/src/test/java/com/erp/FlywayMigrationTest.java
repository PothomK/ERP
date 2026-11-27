package com.erp;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.MySQLContainer;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

class FlywayMigrationTest {
    Flyway flyway(MySQLContainer<?> mysql, String target) {
        var config = Flyway.configure().dataSource(mysql.getJdbcUrl(), mysql.getUsername(), mysql.getPassword()).locations("classpath:db/migration");
        if (target != null) config.target(target);
        return config.load();
    }
    long scalar(Connection connection, String query) throws Exception {
        try (var statement = connection.createStatement(); var rows = statement.executeQuery(query)) { rows.next(); return rows.getLong(1); }
    }
    @Test void emptyDatabaseInstallsAllThreeSchemaVersions() throws Exception {
        try (var mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_empty_install")) {
            mysql.start(); var flyway = flyway(mysql, "3");
            assertThat(flyway.migrate().migrationsExecuted).isEqualTo(3);
            assertThat(flyway.info().current().getVersion().toString()).isEqualTo("3");
            try (var connection = DriverManager.getConnection(mysql.getJdbcUrl(), mysql.getUsername(), mysql.getPassword())) {
                assertThat(scalar(connection, "SELECT COUNT(*) FROM warehouse")).isEqualTo(1);
                assertThat(scalar(connection, "SELECT COUNT(*) FROM app_user")).isZero();
                for (String table : new String[]{"purchase_order", "purchase_order_line", "stock_receipt", "stock_movement", "payable", "sales_order", "sales_order_line", "sales_order_event", "stock_shipment"}) {
                    assertThat(scalar(connection, "SELECT COUNT(*) FROM " + table)).isZero();
                }
            }
        }
    }
    @Test void upgradeFromV1PreservesUsersMasterDataAndInventory() throws Exception {
        try (var mysql = new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_upgrade")) {
            mysql.start(); assertThat(flyway(mysql, "1").migrate().migrationsExecuted).isEqualTo(1);
            try (var connection = DriverManager.getConnection(mysql.getJdbcUrl(), mysql.getUsername(), mysql.getPassword()); var statement = connection.createStatement()) {
                statement.executeUpdate("INSERT INTO app_user(id,username,password_hash,display_name,role) VALUES(101,'upgrade-admin','not-a-login-hash','保留账号','ADMIN')");
                statement.executeUpdate("INSERT INTO sku(id,code,name,unit,enabled) VALUES(101,'UPGRADE-SKU','保留商品','件',false)");
                statement.executeUpdate("INSERT INTO stock_balance(warehouse_id,sku_id,quantity) VALUES(1,101,7)");
                statement.executeUpdate("INSERT INTO business_partner(id,code,name,type) VALUES(101,'UPGRADE-PARTNER','保留供应商','SUPPLIER')");
            }
            var upgrade = flyway(mysql, "2");
            assertThat(upgrade.migrate().migrationsExecuted).isEqualTo(1);
            assertThat(upgrade.info().current().getVersion().toString()).isEqualTo("2");
            upgrade.validate();
            try (var connection = DriverManager.getConnection(mysql.getJdbcUrl(), mysql.getUsername(), mysql.getPassword())) {
                assertThat(scalar(connection, "SELECT COUNT(*) FROM app_user WHERE id=101 AND username='upgrade-admin' AND display_name='保留账号'")).isEqualTo(1);
                assertThat(scalar(connection, "SELECT COUNT(*) FROM sku WHERE id=101 AND name='保留商品' AND enabled=false")).isEqualTo(1);
                assertThat(scalar(connection, "SELECT quantity FROM stock_balance WHERE sku_id=101 AND warehouse_id=1")).isEqualTo(7);
                assertThat(scalar(connection, "SELECT COUNT(*) FROM business_partner WHERE id=101 AND name='保留供应商'")).isEqualTo(1);
                assertThat(scalar(connection, "SELECT COUNT(*) FROM purchase_order")).isZero();
                assertThat(scalar(connection, "SELECT COUNT(*) FROM payable")).isZero();
            }
        }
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
    void sql(Connection connection,String sql) throws SQLException {
        try(var statement=connection.createStatement()) { statement.executeUpdate(sql); }
    }
    @Test void v2ReceiptDataSurvivesV3AndMovementSourcesEnforceTypeUniquenessAndForeignKeys() throws Exception {
        try(var mysql=new MySQLContainer<>("mysql:8.4.8").withDatabaseName("erp_v2_upgrade")) {
            mysql.start(); assertThat(flyway(mysql,"2").migrate().migrationsExecuted).isEqualTo(2);
            try(var connection=DriverManager.getConnection(mysql.getJdbcUrl(),mysql.getUsername(),mysql.getPassword())) {
                sql(connection,"INSERT INTO app_user(id,username,password_hash,display_name,role) VALUES(101,'upgrade-warehouse','not-a-login-hash','升级仓管','WAREHOUSE')");
                sql(connection,"INSERT INTO sku(id,code,name,unit) VALUES(101,'UPGRADE-SKU-1','历史商品','件'),(102,'UPGRADE-SKU-2','约束验收商品','件')");
                sql(connection,"INSERT INTO business_partner(id,code,name,type) VALUES(201,'UPGRADE-BOTH','历史供应商兼客户','BOTH')");
                sql(connection,"INSERT INTO stock_balance(warehouse_id,sku_id,quantity) VALUES(1,101,10),(1,102,0)");
                sql(connection,"INSERT INTO purchase_order(id,order_no,supplier_id,supplier_code,supplier_name,status,total_amount,version,created_by,created_by_name,approved_at,received_at) VALUES(301,'PO-UPGRADE-301',201,'UPGRADE-BOTH','历史供应商兼客户','RECEIVED',200.00,2,101,'升级仓管','2026-01-01 10:00:00','2026-01-01 11:00:00')");
                sql(connection,"INSERT INTO purchase_order_line(id,purchase_order_id,sku_id,sku_code,sku_name,unit,quantity,unit_price,line_amount) VALUES(311,301,101,'UPGRADE-SKU-1','历史商品','件',10,20.00,200.00)");
                sql(connection,"INSERT INTO purchase_order_event(purchase_order_id,action,operator_id,operator_name) VALUES(301,'CREATED',101,'升级仓管'),(301,'APPROVED',101,'升级仓管'),(301,'RECEIVED',101,'升级仓管')");
                sql(connection,"INSERT INTO stock_receipt(id,receipt_no,purchase_order_id,purchase_order_no,received_by,received_by_name) VALUES(401,'RC-UPGRADE-401',301,'PO-UPGRADE-301',101,'升级仓管')");
                sql(connection,"INSERT INTO stock_movement(id,warehouse_id,sku_id,sku_code,sku_name,unit,quantity,type,source_id,source_no,purchase_order_id,purchase_order_no,operator_id,operator_name) VALUES(501,1,101,'UPGRADE-SKU-1','历史商品','件',10,'IN',401,'RC-UPGRADE-401',301,'PO-UPGRADE-301',101,'升级仓管')");
                sql(connection,"INSERT INTO payable(id,purchase_order_id,supplier_id,supplier_code,supplier_name,total_amount,paid_amount,status) VALUES(601,301,201,'UPGRADE-BOTH','历史供应商兼客户',200.00,0.00,'UNPAID')");
                String oldMovement="SELECT id,warehouse_id,sku_id,sku_code,sku_name,unit,quantity,type,source_id,source_no,purchase_order_id,purchase_order_no,operator_id,operator_name,created_at FROM stock_movement WHERE type='IN' ORDER BY id";
                var preserved=new LinkedHashMap<String,List<Map<String,String>>>();
                for(String table:List.of("sku","app_user","business_partner","stock_balance","purchase_order","purchase_order_line","purchase_order_event","stock_receipt","payable")) {
                    String query="SELECT * FROM "+table+" ORDER BY 1"; preserved.put(query,snapshot(connection,query));
                }
                preserved.put(oldMovement,snapshot(connection,oldMovement));
                var migration=flyway(mysql,"3"); assertThat(migration.migrate().migrationsExecuted).isEqualTo(1);
                assertThat(migration.info().current().getVersion().toString()).isEqualTo("3"); migration.validate();
                for(var entry:preserved.entrySet()) assertThat(snapshot(connection,entry.getKey())).as(entry.getKey()).isEqualTo(entry.getValue());
                assertThat(scalar(connection,"SELECT COUNT(*) FROM stock_movement m JOIN stock_receipt r ON r.id=m.source_id JOIN purchase_order p ON p.id=m.purchase_order_id AND p.id=r.purchase_order_id WHERE m.id=501 AND m.quantity=10 AND m.shipment_id IS NULL AND m.sales_order_id IS NULL")).isEqualTo(1);
                assertThat(scalar(connection,"SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('fk_movement_receipt','fk_movement_purchase','fk_movement_shipment','fk_movement_sales','fk_movement_receipt_order','fk_movement_shipment_order')")).isEqualTo(6);

                sql(connection,"INSERT INTO sales_order(id,order_no,customer_id,customer_code,customer_name,status,total_amount,version,created_by,created_by_name) VALUES(701,'SO-UPGRADE-701',201,'UPGRADE-BOTH','历史供应商兼客户','APPROVED',90.00,1,101,'升级仓管'),(702,'SO-UPGRADE-702',201,'UPGRADE-BOTH','历史供应商兼客户','APPROVED',30.00,1,101,'升级仓管')");
                sql(connection,"INSERT INTO sales_order_line(sales_order_id,sku_id,sku_code,sku_name,unit,quantity,unit_price,line_amount) VALUES(701,101,'UPGRADE-SKU-1','历史商品','件',3,30.00,90.00)");
                connection.setAutoCommit(false);
                sql(connection,"INSERT INTO stock_shipment(id,shipment_no,sales_order_id,sales_order_no,shipped_by,shipped_by_name) VALUES(801,'SH-UPGRADE-801',701,'SO-UPGRADE-701',101,'升级仓管')");
                sql(connection,"UPDATE stock_balance SET quantity=quantity-3 WHERE warehouse_id=1 AND sku_id=101 AND quantity>=3");
                String columns="INSERT INTO stock_movement(warehouse_id,sku_id,sku_code,sku_name,unit,quantity,type,source_id,source_no,purchase_order_id,purchase_order_no,shipment_id,sales_order_id,sales_order_no,operator_id,operator_name) VALUES";
                String valid="(1,101,'UPGRADE-SKU-1','历史商品','件',-3,'OUT',NULL,'SH-UPGRADE-801',NULL,NULL,801,701,'SO-UPGRADE-701',101,'升级仓管')";
                sql(connection,columns+valid);
                sql(connection,"UPDATE sales_order SET status='SHIPPED',shipped_at=CURRENT_TIMESTAMP(6),version=version+1 WHERE id=701");
                sql(connection,"INSERT INTO sales_order_event(sales_order_id,action,operator_id,operator_name) VALUES(701,'SHIPPED',101,'升级仓管')");
                connection.commit(); connection.setAutoCommit(true);
                assertThat(scalar(connection,"SELECT quantity FROM stock_balance WHERE sku_id=101 AND warehouse_id=1")).isEqualTo(7);
                assertThat(scalar(connection,"SELECT COUNT(*) FROM stock_movement m JOIN stock_shipment s ON s.id=m.shipment_id JOIN sales_order o ON o.id=m.sales_order_id AND o.id=s.sales_order_id WHERE m.type='OUT' AND m.quantity=-3 AND m.source_id IS NULL AND m.purchase_order_id IS NULL")).isEqualTo(1);
                assertThat(snapshot(connection,oldMovement)).isEqualTo(preserved.get(oldMovement));
                // Every rejected statement uses existing masters; failures target source constraints.
                assertThatThrownBy(()->sql(connection,columns+valid)).isInstanceOf(SQLException.class); // duplicate source/SKU
                for(String invalid:List.of(
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',-1,'OUT',401,'SH-UPGRADE-801',301,'PO-UPGRADE-301',801,701,'SO-UPGRADE-701',101,'升级仓管')",
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',-1,'OUT',NULL,'NO-SOURCE',NULL,NULL,NULL,NULL,NULL,101,'升级仓管')",
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',1,'IN',NULL,'SH-UPGRADE-801',NULL,NULL,801,701,'SO-UPGRADE-701',101,'升级仓管')",
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',-1,'OUT',401,'RC-UPGRADE-401',301,'PO-UPGRADE-301',NULL,NULL,NULL,101,'升级仓管')",
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',1,'OUT',NULL,'SH-UPGRADE-801',NULL,NULL,801,701,'SO-UPGRADE-701',101,'升级仓管')",
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',-1,'OUT',NULL,'SH-UPGRADE-801',NULL,NULL,801,702,'SO-UPGRADE-702',101,'升级仓管')",
                    "(1,102,'UPGRADE-SKU-2','约束验收商品','件',-1,'OUT',NULL,'SH-NONEXISTENT',NULL,NULL,999,701,'SO-UPGRADE-701',101,'升级仓管')")) {
                    assertThatThrownBy(()->sql(connection,columns+invalid)).as(invalid).isInstanceOf(SQLException.class);
                }
                assertThat(scalar(connection,"SELECT COUNT(*) FROM stock_movement")).isEqualTo(2);
                assertThat(scalar(connection,"SELECT COUNT(*) FROM payable WHERE total_amount=200 AND paid_amount=0 AND status='UNPAID'")).isEqualTo(1);
            }
        }
    }
}
