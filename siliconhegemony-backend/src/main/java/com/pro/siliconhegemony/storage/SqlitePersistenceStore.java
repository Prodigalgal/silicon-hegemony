package com.pro.siliconhegemony.storage;

import com.pro.siliconhegemony.config.AppProperties;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.locks.ReentrantLock;

@Component
public class SqlitePersistenceStore {

    private static final Logger log = LoggerFactory.getLogger(SqlitePersistenceStore.class);
    private static final String LADDER_META_KEY = "global_model_ladder_v1";

    private final ObjectMapper objectMapper;
    private final ReentrantLock lock = new ReentrantLock();
    private final Connection connection;
    private final String dbPath;

    public SqlitePersistenceStore(AppProperties properties, ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        this.dbPath = properties.getDbPath() == null || properties.getDbPath().isBlank()
                ? ":memory:"
                : properties.getDbPath().trim();
        try {
            if (!":memory:".equals(this.dbPath)) {
                Path path = Path.of(this.dbPath).toAbsolutePath();
                if (path.getParent() != null) {
                    Files.createDirectories(path.getParent());
                }
            }
            this.connection = DriverManager.getConnection("jdbc:sqlite:" + this.dbPath);
            try (Statement stmt = this.connection.createStatement()) {
                if (!":memory:".equals(this.dbPath)) {
                    stmt.execute("PRAGMA journal_mode = WAL;");
                    stmt.execute("PRAGMA synchronous = FULL;");
                }
                stmt.execute("PRAGMA busy_timeout = 5000;");
                stmt.execute("PRAGMA foreign_keys = ON;");
            }
            migrate();
            log.info("[SqlitePersistenceStore] Initialized SQLite database at {}", this.dbPath);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to initialize SQLite database at " + this.dbPath, e);
        }
    }

    private void migrate() throws SQLException {
        try (Statement stmt = connection.createStatement()) {
            stmt.execute("""
                    CREATE TABLE IF NOT EXISTS rooms (
                        room_id TEXT PRIMARY KEY,
                        room_code TEXT UNIQUE NOT NULL,
                        name TEXT NOT NULL,
                        is_public INTEGER NOT NULL DEFAULT 1,
                        password_hash TEXT,
                        status TEXT NOT NULL DEFAULT 'lobby',
                        max_players INTEGER NOT NULL DEFAULT 8,
                        host_player_id TEXT,
                        lobby_json TEXT NOT NULL,
                        secrets_json TEXT NOT NULL DEFAULT '{}',
                        state_snapshot_json TEXT,
                        telemetry_json TEXT NOT NULL DEFAULT '[]',
                        chat_json TEXT NOT NULL DEFAULT '[]',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );
                    """);
            stmt.execute("CREATE INDEX IF NOT EXISTS idx_rooms_status_updated ON rooms (status, updated_at DESC);");
            stmt.execute("""
                    CREATE TABLE IF NOT EXISTS match_archives (
                        match_id TEXT PRIMARY KEY,
                        room_id TEXT,
                        room_name TEXT,
                        winner_name TEXT,
                        leader_model_label TEXT,
                        duration_days INTEGER NOT NULL DEFAULT 1,
                        factions_count INTEGER NOT NULL DEFAULT 0,
                        report_json TEXT NOT NULL,
                        telemetry_json TEXT NOT NULL DEFAULT '[]',
                        created_at TEXT NOT NULL
                    );
                    """);
            ensureColumnExists("match_archives", "leader_model_label", "TEXT");
            stmt.execute("CREATE INDEX IF NOT EXISTS idx_match_archives_created ON match_archives (created_at DESC);");
            stmt.execute("""
                    CREATE TABLE IF NOT EXISTS meta_kv (
                        key TEXT PRIMARY KEY,
                        value_json TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );
                    """);
        }
    }

    private void ensureColumnExists(String table, String column, String columnDef) {
        try (Statement stmt = connection.createStatement();
             ResultSet rs = stmt.executeQuery("PRAGMA table_info(" + table + ")")) {
            while (rs.next()) {
                if (column.equalsIgnoreCase(rs.getString("name"))) {
                    return;
                }
            }
            stmt.execute("ALTER TABLE " + table + " ADD COLUMN " + column + " " + columnDef);
        } catch (Exception e) {
            log.warn("[SqlitePersistenceStore] ensureColumnExists {}.{} skipped: {}", table, column, e.getMessage());
        }
    }

    public boolean healthCheck() {
        lock.lock();
        try (Statement stmt = connection.createStatement();
             ResultSet rs = stmt.executeQuery("PRAGMA quick_check")) {
            return rs.next() && "ok".equalsIgnoreCase(rs.getString(1));
        } catch (Exception e) {
            log.warn("[SqlitePersistenceStore] Health check failed: {}", e.getMessage());
            return false;
        } finally {
            lock.unlock();
        }
    }

    public record RoomRecord(
            String roomId,
            String roomCode,
            String name,
            boolean isPublic,
            String passwordHash,
            String status,
            int maxPlayers,
            String hostPlayerId,
            JsonNode lobby,
            JsonNode secrets,
            JsonNode gameState,
            JsonNode telemetrySeries,
            JsonNode chatMessages,
            String createdAt,
            String updatedAt
    ) {
    }

    public void saveRoom(RoomRecord record) {
        lock.lock();
        try (PreparedStatement ps = connection.prepareStatement("""
                INSERT INTO rooms (
                    room_id, room_code, name, is_public, password_hash, status,
                    max_players, host_player_id, lobby_json, secrets_json,
                    state_snapshot_json, telemetry_json, chat_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(room_id) DO UPDATE SET
                    room_code = excluded.room_code,
                    name = excluded.name,
                    is_public = excluded.is_public,
                    password_hash = excluded.password_hash,
                    status = excluded.status,
                    max_players = excluded.max_players,
                    host_player_id = excluded.host_player_id,
                    lobby_json = excluded.lobby_json,
                    secrets_json = excluded.secrets_json,
                    state_snapshot_json = excluded.state_snapshot_json,
                    telemetry_json = excluded.telemetry_json,
                    chat_json = excluded.chat_json,
                    updated_at = excluded.updated_at
                """)) {
            String now = Instant.now().toString();
            ps.setString(1, record.roomId());
            ps.setString(2, record.roomCode());
            ps.setString(3, record.name());
            ps.setInt(4, record.isPublic() ? 1 : 0);
            ps.setString(5, record.passwordHash());
            ps.setString(6, record.status());
            ps.setInt(7, record.maxPlayers());
            ps.setString(8, record.hostPlayerId());
            ps.setString(9, objectMapper.writeValueAsString(record.lobby() != null ? record.lobby() : objectMapper.createObjectNode()));
            ps.setString(10, objectMapper.writeValueAsString(record.secrets() != null ? record.secrets() : objectMapper.createObjectNode()));
            ps.setString(11, record.gameState() != null ? objectMapper.writeValueAsString(record.gameState()) : null);
            ps.setString(12, objectMapper.writeValueAsString(record.telemetrySeries() != null ? record.telemetrySeries() : objectMapper.createArrayNode()));
            ps.setString(13, objectMapper.writeValueAsString(record.chatMessages() != null ? record.chatMessages() : objectMapper.createArrayNode()));
            ps.setString(14, record.createdAt() != null ? record.createdAt() : now);
            ps.setString(15, now);
            ps.executeUpdate();
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] saveRoom failed for {}: {}", record.roomCode(), e.getMessage());
        } finally {
            lock.unlock();
        }
    }

    public List<RoomRecord> loadActiveRooms(int limit) {
        lock.lock();
        List<RoomRecord> result = new ArrayList<>();
        try (PreparedStatement ps = connection.prepareStatement("""
                SELECT * FROM rooms
                WHERE status IN ('lobby', 'running', 'finished')
                ORDER BY updated_at DESC
                LIMIT ?
                """)) {
            ps.setInt(1, Math.max(1, limit));
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    result.add(new RoomRecord(
                            rs.getString("room_id"),
                            rs.getString("room_code"),
                            rs.getString("name"),
                            rs.getInt("is_public") != 0,
                            rs.getString("password_hash"),
                            rs.getString("status"),
                            rs.getInt("max_players"),
                            rs.getString("host_player_id"),
                            parseOrDefault(rs.getString("lobby_json"), objectMapper.createObjectNode()),
                            parseOrDefault(rs.getString("secrets_json"), objectMapper.createObjectNode()),
                            parseOrNull(rs.getString("state_snapshot_json")),
                            parseOrDefault(rs.getString("telemetry_json"), objectMapper.createArrayNode()),
                            parseOrDefault(rs.getString("chat_json"), objectMapper.createArrayNode()),
                            rs.getString("created_at"),
                            rs.getString("updated_at")
                    ));
                }
            }
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] loadActiveRooms failed: {}", e.getMessage());
        } finally {
            lock.unlock();
        }
        return result;
    }

    public void deleteRoom(String roomId) {
        lock.lock();
        try (PreparedStatement ps = connection.prepareStatement("DELETE FROM rooms WHERE room_id = ?")) {
            ps.setString(1, roomId);
            ps.executeUpdate();
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] deleteRoom failed: {}", e.getMessage());
        } finally {
            lock.unlock();
        }
    }

    public void saveMatchArchive(String roomId, String roomName, JsonNode report, JsonNode telemetrySeries) {
        if (report == null || !report.hasNonNull("matchId")) {
            return;
        }
        String matchId = report.get("matchId").asString();
        if (matchId.isBlank()) {
            return;
        }
        JsonNode scorecards = report.get("factionScorecards");
        JsonNode topCard = (scorecards != null && scorecards.isArray() && !scorecards.isEmpty()) ? scorecards.get(0) : null;
        String winnerName = null;
        if (report.has("winner") && report.get("winner").hasNonNull("name")) {
            winnerName = report.get("winner").get("name").asString();
        } else if (topCard != null && topCard.hasNonNull("factionName")) {
            winnerName = topCard.get("factionName").asString();
        }
        int durationDays = report.has("durationDays") ? Math.max(1, report.get("durationDays").asInt(1)) : 1;
        int factionsCount = (scorecards != null && scorecards.isArray()) ? scorecards.size() : 0;
        String leaderModelLabel = (topCard != null && topCard.hasNonNull("modelLabel"))
                ? topCard.get("modelLabel").asString()
                : null;

        lock.lock();
        try (PreparedStatement ps = connection.prepareStatement("""
                INSERT INTO match_archives (
                    match_id, room_id, room_name, winner_name, leader_model_label, duration_days,
                    factions_count, report_json, telemetry_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(match_id) DO UPDATE SET
                    room_name = excluded.room_name,
                    winner_name = excluded.winner_name,
                    leader_model_label = excluded.leader_model_label,
                    duration_days = excluded.duration_days,
                    factions_count = excluded.factions_count,
                    report_json = excluded.report_json,
                    telemetry_json = excluded.telemetry_json
                """)) {
            ps.setString(1, matchId);
            ps.setString(2, roomId);
            ps.setString(3, roomName);
            ps.setString(4, winnerName);
            ps.setString(5, leaderModelLabel);
            ps.setInt(6, durationDays);
            ps.setInt(7, factionsCount);
            ps.setString(8, objectMapper.writeValueAsString(report));
            ps.setString(9, objectMapper.writeValueAsString(telemetrySeries != null ? telemetrySeries : objectMapper.createArrayNode()));
            ps.setString(10, Instant.now().toString());
            ps.executeUpdate();
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] saveMatchArchive failed: {}", e.getMessage());
        } finally {
            lock.unlock();
        }
    }

    public ObjectNode queryMatchArchivesPage(String query, int page, int pageSize) {
        int safeSize = Math.max(1, Math.min(50, pageSize));
        int safePage = Math.max(1, page);
        String cleanQ = query == null ? "" : query.trim();
        boolean hasQuery = !cleanQ.isEmpty();
        String likePattern = "%" + cleanQ.toLowerCase(Locale.ROOT) + "%";

        String whereClause = hasQuery
                ? " WHERE lower(COALESCE(room_name, '')) LIKE ? OR lower(COALESCE(winner_name, '')) LIKE ? OR lower(COALESCE(leader_model_label, '')) LIKE ? OR lower(COALESCE(match_id, '')) LIKE ? "
                : "";

        lock.lock();
        try {
            int total = 0;
            try (PreparedStatement countPs = connection.prepareStatement("SELECT COUNT(*) FROM match_archives" + whereClause)) {
                if (hasQuery) {
                    countPs.setString(1, likePattern);
                    countPs.setString(2, likePattern);
                    countPs.setString(3, likePattern);
                    countPs.setString(4, likePattern);
                }
                try (ResultSet rs = countPs.executeQuery()) {
                    if (rs.next()) {
                        total = rs.getInt(1);
                    }
                }
            }

            int totalPages = total == 0 ? 1 : (int) Math.ceil((double) total / safeSize);
            int clampedPage = Math.min(safePage, totalPages);
            int offset = (clampedPage - 1) * safeSize;

            ArrayNode list = objectMapper.createArrayNode();
            String sql = """
                    SELECT match_id, room_id, room_name, winner_name, leader_model_label, duration_days, factions_count, report_json, created_at
                    FROM match_archives
                    """ + whereClause + """
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?
                    """;
            try (PreparedStatement ps = connection.prepareStatement(sql)) {
                int idx = 1;
                if (hasQuery) {
                    ps.setString(idx++, likePattern);
                    ps.setString(idx++, likePattern);
                    ps.setString(idx++, likePattern);
                    ps.setString(idx++, likePattern);
                }
                ps.setInt(idx++, safeSize);
                ps.setInt(idx, offset);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        JsonNode report = parseOrDefault(rs.getString("report_json"), objectMapper.createObjectNode());
                        JsonNode scorecards = report.get("factionScorecards");
                        JsonNode topCard = (scorecards != null && scorecards.isArray() && !scorecards.isEmpty()) ? scorecards.get(0) : null;
                        ObjectNode item = objectMapper.createObjectNode();
                        item.put("matchId", rs.getString("match_id"));
                        item.put("roomId", rs.getString("room_id"));
                        item.put("roomName", rs.getString("room_name"));
                        item.put("winnerName", rs.getString("winner_name"));
                        item.put("durationDays", rs.getInt("duration_days"));
                        item.put("factionsCount", rs.getInt("factions_count"));
                        String modelLbl = rs.getString("leader_model_label");
                        if (modelLbl == null && topCard != null && topCard.hasNonNull("modelLabel")) {
                            modelLbl = topCard.get("modelLabel").asString();
                        }
                        if (modelLbl != null) item.put("leaderModelLabel", modelLbl);
                        else item.putNull("leaderModelLabel");
                        item.put("leaderScore", topCard != null && topCard.has("score") ? topCard.get("score").asInt(0) : 0);
                        item.put("leaderTier", topCard != null && topCard.hasNonNull("tier") ? topCard.get("tier").asString() : "D");
                        item.put("isFinished", report.has("isFinished") && report.get("isFinished").asBoolean(false));
                        item.put("savedAtIso", rs.getString("created_at"));
                        list.add(item);
                    }
                }
            }

            ObjectNode result = objectMapper.createObjectNode();
            result.set("archives", list);
            result.put("total", total);
            result.put("page", clampedPage);
            result.put("pageSize", safeSize);
            result.put("totalPages", totalPages);
            result.put("q", cleanQ);
            return result;
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] queryMatchArchivesPage failed: {}", e.getMessage());
            ObjectNode fallback = objectMapper.createObjectNode();
            fallback.set("archives", objectMapper.createArrayNode());
            fallback.put("total", 0);
            fallback.put("page", 1);
            fallback.put("pageSize", safeSize);
            fallback.put("totalPages", 1);
            fallback.put("q", cleanQ);
            return fallback;
        } finally {
            lock.unlock();
        }
    }

    public ArrayNode listMatchArchives(int limit) {
        return (ArrayNode) queryMatchArchivesPage("", 1, limit).get("archives");
    }

    public ObjectNode getMatchArchive(String matchId) {
        lock.lock();
        try (PreparedStatement ps = connection.prepareStatement("SELECT * FROM match_archives WHERE match_id = ?")) {
            ps.setString(1, matchId);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                JsonNode reportNode = parseOrDefault(rs.getString("report_json"), objectMapper.createObjectNode());
                ObjectNode merged = reportNode.isObject() ? (ObjectNode) reportNode.deepCopy() : objectMapper.createObjectNode();
                merged.put("matchId", rs.getString("match_id"));
                merged.put("roomId", rs.getString("room_id"));
                merged.put("roomName", rs.getString("room_name"));
                merged.put("savedAtIso", rs.getString("created_at"));
                merged.set("telemetrySeries", parseOrDefault(rs.getString("telemetry_json"), objectMapper.createArrayNode()));
                return merged;
            }
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] getMatchArchive failed: {}", e.getMessage());
            return null;
        } finally {
            lock.unlock();
        }
    }

    public ObjectNode loadModelLadder() {
        lock.lock();
        try (PreparedStatement ps = connection.prepareStatement("SELECT value_json FROM meta_kv WHERE key = ?")) {
            ps.setString(1, LADDER_META_KEY);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    JsonNode parsed = parseOrNull(rs.getString("value_json"));
                    if (parsed != null && parsed.isObject()) {
                        return (ObjectNode) parsed;
                    }
                }
            }
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] loadModelLadder failed: {}", e.getMessage());
        } finally {
            lock.unlock();
        }
        ObjectNode empty = objectMapper.createObjectNode();
        empty.put("version", 1);
        empty.set("recordedMatchIds", objectMapper.createArrayNode());
        empty.set("models", objectMapper.createObjectNode());
        return empty;
    }

    public ObjectNode queryModelLadderPage(String query, int page, int pageSize) {
        int safeSize = Math.max(1, Math.min(50, pageSize));
        int safePage = Math.max(1, page);
        String cleanQ = query == null ? "" : query.trim();
        String lowerQ = cleanQ.toLowerCase(Locale.ROOT);

        ObjectNode ladder = loadModelLadder();
        JsonNode modelsNode = ladder.get("models");
        List<ObjectNode> ranked = new ArrayList<>();
        if (modelsNode != null && modelsNode.isObject()) {
            modelsNode.properties().forEach(entry -> {
                if (entry.getValue() != null && entry.getValue().isObject()) {
                    ObjectNode copy = (ObjectNode) entry.getValue().deepCopy();
                    if (!copy.hasNonNull("modelKey")) {
                        copy.put("modelKey", entry.getKey());
                    }
                    ranked.add(copy);
                }
            });
        }

        ranked.sort(Comparator
                .comparingDouble((ObjectNode n) -> n.path("rating").asDouble(1200.0)).reversed()
                .thenComparing(Comparator.comparingInt((ObjectNode n) -> n.path("wins").asInt(0)).reversed())
                .thenComparing(Comparator.comparingDouble((ObjectNode n) -> n.path("avgScore").asDouble(0.0)).reversed())
                .thenComparing(n -> n.path("modelKey").asString("")));

        List<ObjectNode> filtered = new ArrayList<>();
        for (int i = 0; i < ranked.size(); i++) {
            ObjectNode item = ranked.get(i);
            item.put("rank", i + 1);
            if (lowerQ.isEmpty()) {
                filtered.add(item);
            } else {
                String haystack = (item.path("modelLabel").asString("") + " "
                        + item.path("modelKey").asString("") + " "
                        + item.path("providerLabel").asString("")).toLowerCase(Locale.ROOT);
                if (haystack.contains(lowerQ)) {
                    filtered.add(item);
                }
            }
        }

        int total = filtered.size();
        int totalPages = total == 0 ? 1 : (int) Math.ceil((double) total / safeSize);
        int clampedPage = Math.min(safePage, totalPages);
        int fromIdx = (clampedPage - 1) * safeSize;
        int toIdx = Math.min(total, fromIdx + safeSize);

        ArrayNode pageItems = objectMapper.createArrayNode();
        for (int i = fromIdx; i < toIdx; i++) {
            pageItems.add(filtered.get(i));
        }

        ObjectNode out = objectMapper.createObjectNode();
        out.set("items", pageItems);
        out.put("total", total);
        out.put("totalModels", ranked.size());
        out.put("page", clampedPage);
        out.put("pageSize", safeSize);
        out.put("totalPages", totalPages);
        out.put("q", cleanQ);
        out.put("version", ladder.path("version").asInt(1));
        out.put("recordedMatches", ladder.path("recordedMatchIds").isArray() ? ladder.path("recordedMatchIds").size() : 0);
        return out;
    }

    public void mergeReportIntoModelLadder(JsonNode report) {
        if (report == null || !report.isObject()) return;
        String matchId = report.path("matchId").asString("");
        JsonNode scorecards = report.get("factionScorecards");
        if (matchId.isBlank() || scorecards == null || !scorecards.isArray() || scorecards.isEmpty()) {
            return;
        }
        ObjectNode ladder = loadModelLadder();
        ArrayNode recorded = ladder.has("recordedMatchIds") && ladder.get("recordedMatchIds").isArray()
                ? (ArrayNode) ladder.get("recordedMatchIds")
                : objectMapper.createArrayNode();
        for (JsonNode idNode : recorded) {
            if (matchId.equals(idNode.asString(""))) {
                return;
            }
        }
        recorded.add(matchId);
        ladder.set("recordedMatchIds", recorded);

        ObjectNode models = ladder.has("models") && ladder.get("models").isObject()
                ? (ObjectNode) ladder.get("models")
                : objectMapper.createObjectNode();
        String winnerId = report.path("winner").path("id").asString("");

        for (JsonNode card : scorecards) {
            if (card == null || !card.isObject()) continue;
            String modelLabel = card.path("modelLabel").asString("").trim();
            String modelKey = card.path("modelKey").asString(modelLabel).trim();
            if (modelKey.isEmpty() || "Local Rule AI".equalsIgnoreCase(modelKey) || "Human".equalsIgnoreCase(modelKey)) {
                continue;
            }
            ObjectNode entry = models.has(modelKey) && models.get(modelKey).isObject()
                    ? (ObjectNode) models.get(modelKey)
                    : objectMapper.createObjectNode();
            int prevMatches = entry.path("matches").asInt(0);
            int prevWins = entry.path("wins").asInt(0);
            double prevRating = entry.path("rating").asDouble(1200.0);
            double prevAvgScore = entry.path("avgScore").asDouble(0.0);

            int score = card.path("score").asInt(0);
            boolean isWin = !winnerId.isEmpty() && winnerId.equals(card.path("factionId").asString(""));
            int nextMatches = prevMatches + 1;
            int nextWins = prevWins + (isWin ? 1 : 0);
            double delta = isWin ? 24.0 : Math.max(-18.0, (score - 55.0) * 0.25);
            double nextRating = Math.max(800.0, Math.round((prevRating + delta) * 10.0) / 10.0);
            double nextAvgScore = Math.round(((prevAvgScore * prevMatches + score) / nextMatches) * 10.0) / 10.0;

            entry.put("modelKey", modelKey);
            entry.put("modelLabel", modelLabel.isEmpty() ? modelKey : modelLabel);
            if (card.hasNonNull("providerLabel")) {
                entry.put("providerLabel", card.get("providerLabel").asString());
            }
            entry.put("matches", nextMatches);
            entry.put("wins", nextWins);
            entry.put("rating", nextRating);
            entry.put("avgScore", nextAvgScore);
            models.set(modelKey, entry);
        }
        ladder.set("models", models);
        saveModelLadder(ladder);
    }

    public void saveModelLadder(JsonNode ledger) {
        if (ledger == null || !ledger.isObject()) {
            return;
        }
        lock.lock();
        try (PreparedStatement ps = connection.prepareStatement("""
                INSERT INTO meta_kv (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value_json = excluded.value_json,
                    updated_at = excluded.updated_at
                """)) {
            ps.setString(1, LADDER_META_KEY);
            ps.setString(2, objectMapper.writeValueAsString(ledger));
            ps.setString(3, Instant.now().toString());
            ps.executeUpdate();
        } catch (Exception e) {
            log.error("[SqlitePersistenceStore] saveModelLadder failed: {}", e.getMessage());
        } finally {
            lock.unlock();
        }
    }

    private JsonNode parseOrDefault(String raw, JsonNode fallback) {
        JsonNode parsed = parseOrNull(raw);
        return parsed != null ? parsed : fallback;
    }

    private JsonNode parseOrNull(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readTree(raw);
        } catch (Exception e) {
            return null;
        }
    }

    @PreDestroy
    public void close() {
        lock.lock();
        try {
            if (connection != null && !connection.isClosed()) {
                connection.close();
            }
        } catch (Exception ignored) {
        } finally {
            lock.unlock();
        }
    }
}
