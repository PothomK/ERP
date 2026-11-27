package com.erp;

import com.erp.common.ApplicationReadiness;
import com.erp.common.HealthController;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.support.GenericApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import java.time.Duration;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class HealthReadinessTest {
    @Test void databaseConnectivityAloneCannotReportReadyBeforeInitializersComplete() {
        var jdbc = mock(JdbcTemplate.class);
        var readiness = new ApplicationReadiness();
        var controller = new HealthController(jdbc, readiness);
        assertThat(controller.health().getStatusCode().value()).isEqualTo(503);
        verifyNoInteractions(jdbc);
        try (var context = new GenericApplicationContext()) {
            readiness.ready(new ApplicationReadyEvent(new SpringApplication(), new String[0], context, Duration.ZERO));
            when(jdbc.queryForObject("SELECT 1", Integer.class)).thenReturn(1);
            assertThat(controller.health().getStatusCode().value()).isEqualTo(200);
            verify(jdbc).queryForObject("SELECT 1", Integer.class);
            readiness.closed(new ContextClosedEvent(context));
            assertThat(controller.health().getStatusCode().value()).isEqualTo(503);
        }
    }
}
