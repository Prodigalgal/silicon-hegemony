package com.pro.siliconhegemony;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Properties;

public final class ReleaseVersion {
    private static final String VERSION = load();

    private ReleaseVersion() {
    }

    public static String value() {
        return VERSION;
    }

    private static String load() {
        try (var resource = ReleaseVersion.class.getResourceAsStream("/META-INF/build-info.properties")) {
            if (resource == null) return "development";
            var properties = new Properties();
            properties.load(resource);
            return properties.getProperty("build.version", "development");
        } catch (IOException e) {
            throw new UncheckedIOException("Could not read the application build version", e);
        }
    }
}
