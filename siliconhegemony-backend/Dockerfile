# Pure JDK 25 JRE Alpine runtime (zero AI keys, pure virtual-thread incremental state relay)
# Fat bootJar is built & unit-tested locally via `./gradlew clean test bootJar` (architecture-independent JVM bytecode + multi-arch sqlite-jdbc)
FROM eclipse-temurin:25-jre-alpine
WORKDIR /app

RUN addgroup -g 1000 spring && adduser -u 1000 -G spring -D spring \
    && mkdir -p /data && chown -R 1000:1000 /app /data

COPY --chown=1000:1000 siliconhegemony-backend/build/libs/siliconhegemony-*.jar /app/app.jar

USER 1000:1000
EXPOSE 8080

ENV PORT=8080 \
    SILICON_HEGEMONY_DB_PATH=/data/silicon-hegemony.sqlite

ENTRYPOINT ["java", "--enable-native-access=ALL-UNNAMED", "-XX:MaxRAMPercentage=70.0", "-XX:+UseG1GC", "-jar", "/app/app.jar"]
