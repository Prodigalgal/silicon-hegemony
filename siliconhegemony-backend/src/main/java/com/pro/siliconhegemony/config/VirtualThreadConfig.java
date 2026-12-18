package com.pro.siliconhegemony.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@Configuration
public class VirtualThreadConfig {

    @Bean(name = "virtualRelayExecutor", destroyMethod = "close")
    public ExecutorService virtualRelayExecutor() {
        return Executors.newThreadPerTaskExecutor(
                Thread.ofVirtual().name("sh-vt-relay-", 0).factory()
        );
    }

    @Bean
    public HttpClient llmHttpClient(ExecutorService virtualRelayExecutor) {
        return HttpClient.newBuilder()
                .executor(virtualRelayExecutor)
                .connectTimeout(Duration.ofSeconds(15))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    @Bean
    public HttpClient llmRedirectHttpClient(ExecutorService virtualRelayExecutor) {
        return HttpClient.newBuilder()
                .executor(virtualRelayExecutor)
                .connectTimeout(Duration.ofSeconds(15))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
    }
}
