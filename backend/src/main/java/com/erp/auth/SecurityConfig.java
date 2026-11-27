package com.erp.auth;

import com.erp.common.ApiError;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jose.jwk.source.ImmutableSecret;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.SecurityFilterChain;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.util.List;

@Configuration
@EnableMethodSecurity
public class SecurityConfig {
    @Bean PasswordEncoder passwordEncoder() { return new BCryptPasswordEncoder(); }
    @Bean SecretKey jwtKey(@Value("${erp.jwt-secret}") String secret) {
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        if (bytes.length < 32) throw new IllegalStateException("JWT_SECRET must contain at least 32 UTF-8 bytes");
        return new SecretKeySpec(bytes, "HmacSHA256");
    }
    @Bean JwtEncoder jwtEncoder(SecretKey key) { return new NimbusJwtEncoder(new ImmutableSecret<>(key)); }
    @Bean JwtDecoder jwtDecoder(SecretKey key) {
        var decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer("erp"));
        return decoder;
    }
    @Bean SecurityFilterChain security(HttpSecurity http, ObjectMapper json, UserMapper users) throws Exception {
        http.csrf(csrf -> csrf.disable())
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .requestCache(cache -> cache.disable())
            .authorizeHttpRequests(auth -> auth
                .requestMatchers(HttpMethod.POST, "/api/auth/login").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/health").permitAll()
                .requestMatchers("/api/auth/me").authenticated()
                .requestMatchers(HttpMethod.POST, "/api/purchase-orders/*/receive").hasRole("WAREHOUSE")
                .requestMatchers(HttpMethod.GET, "/api/purchase-orders", "/api/purchase-orders/**").hasAnyRole("ADMIN", "PURCHASE", "WAREHOUSE", "FINANCE")
                .requestMatchers("/api/purchase-orders", "/api/purchase-orders/**").hasRole("PURCHASE")
                .requestMatchers(HttpMethod.GET, "/api/stock-receipts", "/api/stock-receipts/**").hasAnyRole("ADMIN", "PURCHASE", "WAREHOUSE")
                .requestMatchers("/api/stock-receipts", "/api/stock-receipts/**").denyAll()
                .requestMatchers(HttpMethod.POST, "/api/sales-orders/*/ship").hasRole("WAREHOUSE")
                .requestMatchers(HttpMethod.GET, "/api/sales-orders", "/api/sales-orders/**").hasAnyRole("ADMIN", "SALES", "WAREHOUSE")
                .requestMatchers("/api/sales-orders", "/api/sales-orders/**").hasRole("SALES")
                .requestMatchers(HttpMethod.GET, "/api/stock-shipments", "/api/stock-shipments/**").hasAnyRole("ADMIN", "SALES", "WAREHOUSE")
                .requestMatchers("/api/stock-shipments", "/api/stock-shipments/**").denyAll()
                .requestMatchers(HttpMethod.GET, "/api/stock-movements", "/api/stock-movements/**").hasAnyRole("ADMIN", "WAREHOUSE")
                .requestMatchers("/api/stock-movements", "/api/stock-movements/**").denyAll()
                .requestMatchers(HttpMethod.GET, "/api/skus", "/api/skus/**").hasAnyRole("ADMIN", "PURCHASE", "SALES", "WAREHOUSE")
                .requestMatchers("/api/skus", "/api/skus/**").hasRole("ADMIN")
                .requestMatchers(HttpMethod.GET, "/api/partners", "/api/partners/**").hasAnyRole("ADMIN", "PURCHASE", "SALES")
                .requestMatchers("/api/partners", "/api/partners/**").hasRole("ADMIN")
                .requestMatchers(HttpMethod.GET, "/api/inventory", "/api/inventory/**").hasAnyRole("ADMIN", "SALES", "WAREHOUSE")
                .requestMatchers(HttpMethod.POST, "/api/payables/*/payments").hasRole("FINANCE")
                .requestMatchers(HttpMethod.GET, "/api/payables", "/api/payables/**").hasAnyRole("ADMIN", "FINANCE")
                .requestMatchers("/api/payables", "/api/payables/**").denyAll()
                .anyRequest().authenticated())
            .exceptionHandling(errors -> errors
                .authenticationEntryPoint((request, response, error) -> writeError(response, json, 401, "UNAUTHORIZED", "请登录，或登录已失效"))
                .accessDeniedHandler((request, response, error) -> writeError(response, json, 403, "FORBIDDEN", "当前角色没有此操作权限")))
            .oauth2ResourceServer(oauth -> oauth
                .authenticationEntryPoint((request, response, error) -> writeError(response, json, 401, "UNAUTHORIZED", "登录已失效，请重新登录"))
                .accessDeniedHandler((request, response, error) -> writeError(response, json, 403, "FORBIDDEN", "当前角色没有此操作权限"))
                .jwt(jwt -> jwt.jwtAuthenticationConverter(token -> {
                    AppUser user;
                    try { user = users.findById(Long.parseLong(token.getSubject())); }
                    catch (NumberFormatException e) { throw new OAuth2AuthenticationException("invalid_token"); }
                    if (user == null || !user.enabled()) throw new OAuth2AuthenticationException("invalid_token");
                    return new JwtAuthenticationToken(token, List.of(new SimpleGrantedAuthority("ROLE_" + user.role().name())), user.username());
                })));
        return http.build();
    }
    private void writeError(HttpServletResponse response, ObjectMapper json, int status, String code, String message) throws java.io.IOException {
        response.setStatus(status); response.setContentType("application/json"); response.setCharacterEncoding("UTF-8");
        json.writeValue(response.getWriter(), new ApiError(code, message));
    }
}
