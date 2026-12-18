package com.pro.siliconhegemony.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "siliconhegemony")
public class AppProperties {

    private String dbPath = "./data/silicon-hegemony.sqlite";

    public String getDbPath() {
        return dbPath;
    }

    public void setDbPath(String dbPath) {
        this.dbPath = dbPath;
    }
}
