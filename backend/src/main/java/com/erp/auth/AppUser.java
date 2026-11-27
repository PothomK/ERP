package com.erp.auth;

public record AppUser(long id, String username, String passwordHash, String displayName, Role role, boolean enabled) {
    public UserView view() { return new UserView(id, username, displayName, role); }
    public record UserView(long id, String username, String displayName, Role role) {}
}
