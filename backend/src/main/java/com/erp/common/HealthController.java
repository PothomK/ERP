package com.erp.common;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.Map;

@RestController
public class HealthController {
    private final JdbcTemplate jdbc;
    private final ApplicationReadiness readiness;
    public HealthController(JdbcTemplate jdbc, ApplicationReadiness readiness) { this.jdbc = jdbc; this.readiness = readiness; }
    @GetMapping("/api/health")
    public ResponseEntity<Map<String, String>> health() {
        if (!readiness.isReady()) return ResponseEntity.status(503).body(Map.of("status", "STARTING"));
        jdbc.queryForObject("SELECT 1", Integer.class);
        return ResponseEntity.ok(Map.of("status", "UP"));
    }
}
