package com.erp.demo;

import com.erp.auth.Role;
import com.erp.auth.UserMapper;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;

@Service
public class DemoAccounts {
    private final UserMapper users;
    private final PasswordEncoder encoder;

    public DemoAccounts(UserMapper users, PasswordEncoder encoder) {
        this.users = users;
        this.encoder = encoder;
    }

    @Transactional
    public void ensure(String password, boolean requireMatchingAccounts) {
        if (password.length() < 12 || password.getBytes(StandardCharsets.UTF_8).length > 72)
            throw new IllegalStateException("ERP_DEMO_PASSWORD must be at least 12 characters and at most 72 UTF-8 bytes");
        var names = Map.of(Role.ADMIN, "系统管理员", Role.PURCHASE, "采购员", Role.SALES, "销售员",
            Role.WAREHOUSE, "仓库管理员", Role.FINANCE, "财务员");
        for (var role : Role.values()) {
            String username = role.name().toLowerCase(Locale.ROOT);
            var existing = users.findByUsername(username);
            if (existing == null) {
                users.insert(username, encoder.encode(password), names.get(role), role);
            } else if (requireMatchingAccounts && (existing.role() != role || !existing.enabled()
                || !encoder.matches(password, existing.passwordHash()))) {
                throw new IllegalStateException("Existing demo account differs from configuration: " + username
                    + ". Use an empty database for the standard demo; existing accounts are never overwritten.");
            }
        }
    }
}
