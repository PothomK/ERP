package com.erp.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import com.erp.demo.DemoAccounts;
import com.erp.demo.DemoBootstrap;
import org.springframework.stereotype.Component;

/** Opt-in development accounts; no demo users or passwords live in schema migrations. */
@Component
@ConditionalOnProperty(name = "erp.demo.enabled", havingValue = "true")
public class DemoDataInitializer implements ApplicationRunner {
    private final DemoAccounts accounts;
    private final DemoBootstrap bootstrap;
    private final String password;
    private final boolean dataEnabled;
    public DemoDataInitializer(DemoAccounts accounts, DemoBootstrap bootstrap,
        @Value("${erp.demo.password}") String password, @Value("${erp.demo.data-enabled:false}") boolean dataEnabled) {
        this.accounts = accounts; this.bootstrap = bootstrap; this.password = password; this.dataEnabled = dataEnabled;
    }
    @Override
    public void run(ApplicationArguments args) {
        if (dataEnabled) bootstrap.initialize(password);
        else accounts.ensure(password, false);
    }
}
