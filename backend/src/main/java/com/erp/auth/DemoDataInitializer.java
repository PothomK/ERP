package com.erp.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** Opt-in development accounts; no demo users or passwords live in schema migrations. */
@Component
@ConditionalOnProperty(name = "erp.demo.enabled", havingValue = "true")
public class DemoDataInitializer implements ApplicationRunner {
    private final UserMapper users;
    private final PasswordEncoder encoder;
    private final String password;
    public DemoDataInitializer(UserMapper users, PasswordEncoder encoder, @Value("${erp.demo.password}") String password) {
        this.users = users; this.encoder = encoder; this.password = password;
    }
    @Override @Transactional
    public void run(ApplicationArguments args) {
        if (password.length() < 12 || password.getBytes(StandardCharsets.UTF_8).length > 72)
            throw new IllegalStateException("ERP_DEMO_PASSWORD must be at least 12 characters and at most 72 UTF-8 bytes");
        var names = Map.of(Role.ADMIN, "系统管理员", Role.PURCHASE, "采购员", Role.SALES, "销售员", Role.WAREHOUSE, "仓库管理员", Role.FINANCE, "财务员");
        for (var role : Role.values()) {
            String username = role.name().toLowerCase(java.util.Locale.ROOT);
            if (users.findByUsername(username) == null) users.insert(username, encoder.encode(password), names.get(role), role);
        }
    }
}
