package com.erp.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.stereotype.Service;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Service
public class AuthService {
    private final UserMapper users;
    private final PasswordEncoder passwords;
    private final JwtEncoder encoder;
    private final long tokenHours;
    private final String dummyHash;
    public AuthService(UserMapper users, PasswordEncoder passwords, JwtEncoder encoder, @Value("${erp.token-hours}") long tokenHours) {
        this.users = users; this.passwords = passwords; this.encoder = encoder; this.tokenHours = tokenHours;
        dummyHash = passwords.encode("unused-login-timing-placeholder");
    }
    public LoginResult login(String username, String password) {
        if (password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72)
            throw new com.erp.common.BusinessException(org.springframework.http.HttpStatus.BAD_REQUEST, "INVALID_INPUT", "密码最多72个UTF-8字节");
        var user = users.findByUsername(username);
        boolean matches = passwords.matches(password, user == null ? dummyHash : user.passwordHash());
        if (user == null || !matches || !user.enabled()) throw new BadCredentialsException("Invalid credentials");
        var now = Instant.now();
        var claims = JwtClaimsSet.builder().issuer("erp").subject(Long.toString(user.id())).issuedAt(now)
            .expiresAt(now.plus(tokenHours, ChronoUnit.HOURS)).claim("role", user.role().name()).build();
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
        return new LoginResult(token, user.view());
    }
    public AppUser.UserView current(String username) {
        var user = users.findByUsername(username);
        if (user == null || !user.enabled()) throw new BadCredentialsException("Inactive user");
        return user.view();
    }
    public record LoginResult(String token, AppUser.UserView user) {}
}
