package com.erp.auth;

import org.springframework.security.core.Authentication;

public final class CurrentRole {
    private CurrentRole() {}
    public static Role of(Authentication auth) {
        return auth.getAuthorities().stream().map(a -> a.getAuthority())
            .filter(a -> a.startsWith("ROLE_")).map(a -> Role.valueOf(a.substring(5))).findFirst().orElseThrow();
    }
}
