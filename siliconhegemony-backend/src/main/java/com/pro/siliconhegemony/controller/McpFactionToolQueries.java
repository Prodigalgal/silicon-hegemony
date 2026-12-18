package com.pro.siliconhegemony.controller;

import com.pro.siliconhegemony.security.CryptoUtils;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

final class McpFactionToolQueries {
    private final ObjectMapper mapper;

    McpFactionToolQueries(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    ObjectNode situationReport(ObjectNode state, JsonNode args) {
        String cursor = eventCursor(state);
        if (cursor != null) state.put("eventCursor", cursor);
        if (!(state.get("situation") instanceof ObjectNode snapshot)) return state;
        boolean includeRules = args.path("includeRules").asBoolean(false);
        boolean full = includeRules || "full".equals(args.path("detail").asString(""));
        state.put("detail", full ? "full" : "summary");
        ObjectNode report = snapshot.deepCopy();
        report.remove(List.of("assetCatalog", "eventHistory", "actionOptions"));
        if (!includeRules) report.remove("rulesGuide");
        if (!full) {
            if (report.get("visibleTerritoriesById") instanceof ObjectNode territories) {
                for (var entry : territories.properties()) {
                    if (entry.getValue() instanceof ObjectNode territory) {
                        territory.retain("id", "name", "owner", "visibility", "isSupplied", "terrain");
                    }
                }
            }
            if (report.get("board") instanceof ObjectNode board) {
                board.remove(List.of("previousDecisions", "logistics", "adjacentTerritories"));
            }
            report.remove(List.of("worldSites", "commandStatuses", "tacticalFrontlines"));
        }
        state.set("situation", report);
        return state;
    }

    ObjectNode queryAssets(JsonNode state, JsonNode args) {
        if (!state.path("situation").isObject()) return error("snapshot_unavailable", "尚无本势力的态势快照。");
        String type = args.path("type").asString("").trim();
        String regionId = args.path("regionId").asString("").trim();
        String status = args.path("status").asString("").trim();
        String filterKey = type + "\n" + regionId + "\n" + status;
        String cursorScope = cursorScope(state, "assets\n" + filterKey);
        String startAfter = decodeAssetCursor(args.path("cursor").asString(""), cursorScope);
        if (startAfter == null) return error("invalid_cursor", "资产游标已失效或筛选条件已变化。");

        int limit = Math.max(1, Math.min(80, args.path("limit").asInt(25)));
        List<JsonNode> candidates = new ArrayList<>();
        for (JsonNode asset : state.path("situation").path("assetCatalog")) {
            if ((type.isEmpty() || type.equals(asset.path("type").asString()))
                    && (regionId.isEmpty() || regionId.equals(asset.path("regionId").asString()))
                    && (status.isEmpty() || status.equals(asset.path("status").asString()))
                    && assetKey(asset).compareTo(startAfter) > 0) candidates.add(asset);
        }
        candidates.sort(Comparator.comparing(McpFactionToolQueries::assetKey));
        ObjectNode result = resultFor(state);
        ArrayNode items = result.putArray("items");
        for (int i = 0; i < Math.min(limit, candidates.size()); i++) items.add(candidates.get(i));
        boolean hasMore = candidates.size() > limit;
        result.put("hasMore", hasMore);
        if (hasMore) {
            String key = assetKey(candidates.get(limit - 1));
            result.put("nextCursor", cursorScope + Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(key.getBytes(StandardCharsets.UTF_8)));
        }
        return result;
    }

    ObjectNode actionOptions(JsonNode state, JsonNode args) {
        if (!state.path("situation").isObject()) return error("snapshot_unavailable", "尚无本势力的态势快照。");
        ObjectNode result = resultFor(state);
        String type = args.path("type").asString("").trim();
        String regionId = args.path("regionId").asString("").trim();
        String entityId = args.path("entityId").asString("").trim();
        String scope = args.path("scope").asString("").trim();
        JsonNode researchNode = state.path("situation").path("board").path("research");
        Set<String> blockedTechIds = new HashSet<>();
        if (researchNode.path("facilityBlocked").isArray()) {
            for (JsonNode blocked : researchNode.path("facilityBlocked")) {
                String blockedId = blocked.path("id").asString("").trim();
                if (!blockedId.isEmpty()) blockedTechIds.add(blockedId);
            }
        }
        ArrayNode options = result.putArray("options");
        for (JsonNode option : state.path("situation").path("actionOptions")) {
            if (option instanceof ObjectNode row
                    && (type.isEmpty() || type.equals(row.path("type").asString()))
                    && (regionId.isEmpty() || regionId.equals(row.path("regionId").asString()))
                    && (entityId.isEmpty() || entityId.equals(row.path("entityId").asString()))
                    && (scope.isEmpty() || scope.equals(row.path("scope").asString()))) {
                if ("RESEARCH".equals(row.path("type").asString())
                        && blockedTechIds.contains(row.path("technologyId").asString(""))) {
                    continue;
                }
                ObjectNode view = row.deepCopy();
                view.remove("selection");
                options.add(view);
            }
        }
        if ((type.isEmpty() || "RESEARCH".equals(type))
                && (scope.isEmpty() || "research".equals(scope))
                && researchNode.path("facilityBlocked").isArray()
                && !researchNode.path("facilityBlocked").isEmpty()) {
            ArrayNode blockedResearch = result.putArray("blockedResearch");
            for (JsonNode blocked : researchNode.path("facilityBlocked")) {
                if (!(blocked instanceof ObjectNode blockedObj)) continue;
                String blockedId = blockedObj.path("id").asString("").trim();
                if (!entityId.isEmpty() && !entityId.equals(blockedId)) continue;
                ObjectNode entry = blockedObj.deepCopy();
                if (!entry.has("code")) entry.put("code", "missing_facilities");
                if (!entry.has("reason")) entry.put("reason", "missing_facilities");
                blockedResearch.add(entry);
            }
        }
        return result;
    }

    ObjectNode operationalStatus(JsonNode state, JsonNode args) {
        JsonNode snapshot = state.path("situation");
        if (!snapshot.isObject()) return error("snapshot_unavailable", "尚无本势力的态势快照。");
        JsonNode sandbox = snapshot.path("board").path("pixelSandbox");
        if (!sandbox.isObject()) return error("sandbox_unavailable", "当前态势未提供实体单位的任务状态。");
        int limit = Math.max(1, Math.min(30, args.path("limit").asInt(12)));
        String corpsId = args.path("corpsId").asString("");
        String convoyId = args.path("convoyId").asString("");
        String goalId = args.path("goalId").asString("");
        String unitUid = args.path("unitUid").asString("");
        ObjectNode result = resultFor(state).put("simulationTimeMs", snapshot.path("simulationTimeMs").asLong());
        if (sandbox.path("corpsIntelSampledAtSec").isNumber()) {
            result.put("intelSampledAtSec", sandbox.path("corpsIntelSampledAtSec").asDouble());
        }
        copyMatchingRows(result.putArray("corps"), sandbox.path("ownCorps"), "corpsId", corpsId, limit);
        copyMatchingRows(result.putArray("convoys"), sandbox.path("ownConvoys"), "id", convoyId, limit);
        copyMatchingRows(result.putArray("recentShipmentOutcomes"), sandbox.path("recentShipmentOutcomes"), "convoyId", convoyId, limit);
        copyMatchingRows(result.putArray("goals"), sandbox.path("goals"), "id", goalId, limit);
        if (!unitUid.isEmpty() || args.path("includeUnits").asBoolean(false)) {
            ArrayNode units = result.putArray("units");
            long after = args.path("afterUnitUid").asLong(0);
            for (JsonNode row : snapshot.path("operationalUnits")) {
                long uid = row.path("uid").asLong();
                if ((!unitUid.isEmpty() && !unitUid.equals(row.path("uid").asString()))
                        || (unitUid.isEmpty() && uid <= after)
                        || (!goalId.isEmpty() && !goalId.equals(row.path("goalId").asString()))
                        || (!corpsId.isEmpty() && !corpsId.equals(row.path("corpsId").asString()))) continue;
                if (units.size() == limit) {
                    result.put("nextAfterUnitUid", units.get(units.size() - 1).path("uid").asLong());
                    break;
                }
                units.add(row);
            }
        }
        if (sandbox.path("tacticalIntelligence").path("powerComparison").isArray()) {
            result.set("enemyForceEstimates", sandbox.path("tacticalIntelligence").path("powerComparison"));
        } else result.putArray("enemyForceEstimates");
        return result;
    }

    private static void copyMatchingRows(ArrayNode output, JsonNode source, String key, String target, int limit) {
        for (JsonNode row : source) {
            if (output.size() >= limit) break;
            if (target.isEmpty() || target.equals(row.path(key).asString())) output.add(row);
        }
    }

    String eventCursor(JsonNode state) {
        JsonNode stream = state.path("situation").path("eventStream");
        return stream.isObject() ? cursorScope(state, "events") + stream.path("latest").asLong(0) : null;
    }

    ObjectNode recentEvents(JsonNode state, JsonNode args) {
        JsonNode situation = state.path("situation");
        JsonNode stream = situation.path("eventStream");
        String cursor = args.path("cursor").asString("");
        String category = args.path("category").asString("").trim();
        String prefix = cursorScope(state, "events");
        long latest = stream.path("latest").asLong(0);
        long oldest = stream.path("oldest").asLong(1);
        long after = cursor.isEmpty() ? oldest - 1 : sequence(cursor, prefix);
        if (!cursor.isEmpty() && (!stream.isObject() || after < oldest - 1 || after > latest)) {
            return error("cursor_expired", "事件游标已超出保留窗口，请重新读取态势简报。")
                    .put("refreshRequired", true);
        }
        int limit = Math.max(1, Math.min(40, args.path("limit").asInt(15)));
        List<JsonNode> available = new ArrayList<>();
        JsonNode scan = situation.path(stream.isObject() ? "eventHistory" : "recentEvents");
        for (JsonNode event : scan) {
            if ((category.isEmpty() || category.equals(event.path("category").asString()))
                    && (cursor.isEmpty() || eventSequence(event) > after)) available.add(event);
        }
        if (!cursor.isEmpty()) available.sort(Comparator.comparingLong(McpFactionToolQueries::eventSequence));
        ObjectNode result = resultFor(state);
        ArrayNode events = result.putArray("recentEvents");
        for (int i = 0; i < Math.min(limit, available.size()); i++) events.add(available.get(i));
        boolean hasMore = !cursor.isEmpty() && available.size() > limit;
        result.put("hasMore", hasMore);
        if (stream.isObject()) {
            long next = hasMore ? eventSequence(available.get(limit - 1)) : latest;
            result.put("nextCursor", prefix + next);
        }
        return result;
    }

    ObjectNode error(String code, String message) {
        return mapper.createObjectNode().put("ok", false).put("code", code).put("error", message);
    }

    private ObjectNode resultFor(JsonNode state) {
        return mapper.createObjectNode().put("ok", true).put("factionId", state.path("factionId").asString())
                .put("hostOnline", state.path("hostOnline").asBoolean()).put("scope", state.path("scope").asString());
    }

    private static String assetKey(JsonNode asset) {
        return asset.path("type").asString() + "\n" + asset.path("id").asString();
    }

    private static String cursorScope(JsonNode state, String purpose) {
        String session = state.path("bridgeId").asString() + "\n" + state.path("factionId").asString()
                + "\n" + state.path("situation").path("eventStream").path("id").asString();
        return CryptoUtils.sha256Hex(session + "\n" + purpose).substring(0, 16) + ".";
    }

    private static String decodeAssetCursor(String cursor, String scope) {
        if (cursor.isEmpty()) return "";
        if (!cursor.startsWith(scope) || cursor.length() > 300) return null;
        try {
            return new String(Base64.getUrlDecoder().decode(cursor.substring(scope.length())), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private static long eventSequence(JsonNode event) {
        return sequence(event.path("id").asString(), "event_");
    }

    private static long sequence(String cursor, String prefix) {
        if (!cursor.startsWith(prefix) || cursor.length() > 64) return -1;
        try {
            return Long.parseLong(cursor.substring(prefix.length()));
        } catch (NumberFormatException invalid) {
            return -1;
        }
    }
}
