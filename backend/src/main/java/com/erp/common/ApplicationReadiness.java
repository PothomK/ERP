package com.erp.common;

import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
public class ApplicationReadiness {
    private volatile boolean ready;

    public boolean isReady() { return ready; }

    @EventListener
    public void ready(ApplicationReadyEvent event) { ready = true; }

    @EventListener
    public void closed(ContextClosedEvent event) { ready = false; }
}
