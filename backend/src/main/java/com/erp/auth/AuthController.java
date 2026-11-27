package com.erp.auth;

import com.erp.common.TextValues;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AuthService service;
    public AuthController(AuthService service) { this.service = service; }
    @PostMapping("/login") public AuthService.LoginResult login(@Valid @RequestBody LoginInput input) {
        return service.login(input.username(), input.password());
    }
    @GetMapping("/me") public AppUser.UserView me(Authentication authentication) { return service.current(authentication.getName()); }
    public record LoginInput(@NotBlank(message = "请输入账号") @Size(max = 64) String username,
                             @NotBlank(message = "请输入密码") @Size(max = 72) String password) {
        public LoginInput { username = TextValues.trim(username); }
    }
}
