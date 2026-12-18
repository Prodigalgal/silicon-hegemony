package com.pro.siliconhegemony.controller;

import com.pro.siliconhegemony.ReleaseVersion;
import com.pro.siliconhegemony.service.RoomRelayService;
import com.pro.siliconhegemony.storage.SqlitePersistenceStore;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

@RestController
public class MultiplayerApiController {

    private final RoomRelayService roomService;
    private final SqlitePersistenceStore store;
    private final ObjectMapper objectMapper;

    public MultiplayerApiController(
            RoomRelayService roomService,
            SqlitePersistenceStore store,
            ObjectMapper objectMapper
    ) {
        this.roomService = roomService;
        this.store = store;
        this.objectMapper = objectMapper;
    }

    @GetMapping(path = {"/healthz", "/api/mp/healthz", "/silicon-hegemony/healthz", "/silicon-hegemony/api/mp/healthz"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> healthz() {
        boolean dbOk = store.healthCheck();
        ObjectNode body = roomService.getStats();
        body.put("ok", dbOk);
        body.put("service", "silicon-hegemony-backend");
        body.put("mode", "pure-relay");
        body.put("runtime", "JDK " + Runtime.version().feature() + " + Spring Boot 4.2 + Virtual Threads");
        body.put("virtualThreadRequest", Thread.currentThread().isVirtual());
        body.put("version", ReleaseVersion.value());
        return ResponseEntity.status(dbOk ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).body(body);
    }

    @GetMapping(path = {"/readyz", "/api/mp/readyz", "/silicon-hegemony/readyz", "/silicon-hegemony/api/mp/readyz"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> readyz() {
        boolean dbOk = store.healthCheck();
        ObjectNode body = objectMapper.createObjectNode();
        body.put("ready", dbOk);
        return ResponseEntity.status(dbOk ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).body(body);
    }

    @GetMapping(path = {"/api/mp/status", "/silicon-hegemony/api/mp/status"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> status() {
        ObjectNode body = roomService.getStats();
        body.put("ok", true);
        body.put("mode", "pure-relay");
        body.put("syncProtocol", "incremental-delta");
        body.put("deltaHistoryLimit", RoomRelayService.DELTA_HISTORY_LIMIT);
        body.put("version", ReleaseVersion.value());
        body.put("runtime", "JDK " + Runtime.version().feature() + " + Spring Boot 4.2 + Virtual Threads");
        body.put("virtualThreadRequest", Thread.currentThread().isVirtual());
        body.put("serverTimeMs", System.currentTimeMillis());
        ObjectNode ai = objectMapper.createObjectNode();
        ai.put("hasServerDefaultKey", false);
        ai.put("clientInitiatedOnly", true);
        body.set("ai", ai);
        return ResponseEntity.ok(body);
    }

    @GetMapping(path = {"/api/mp/rooms", "/silicon-hegemony/api/mp/rooms"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> listRooms(
            @RequestParam(name = "q", required = false, defaultValue = "") String query,
            @RequestParam(name = "status", required = false, defaultValue = "all") String status,
            @RequestParam(name = "page", required = false, defaultValue = "1") int page,
            @RequestParam(name = "pageSize", required = false, defaultValue = "8") int pageSize
    ) {
        return ResponseEntity.ok(roomService.queryPublicRoomsPage(query, status, page, pageSize));
    }

    @PostMapping(path = {"/api/mp/rooms", "/silicon-hegemony/api/mp/rooms"},
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> createRoom(@RequestBody(required = false) JsonNode payload) {
        try {
            JsonNode safePayload = payload != null ? payload : objectMapper.createObjectNode();
            ObjectNode created = roomService.createRoom(safePayload);
            return ResponseEntity.status(HttpStatus.CREATED).body(created);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(objectMapper.createObjectNode().put("error", e.getMessage()));
        }
    }

    @GetMapping(path = {"/api/mp/rooms/{idOrCode}", "/silicon-hegemony/api/mp/rooms/{idOrCode}"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> getRoom(@PathVariable String idOrCode) {
        RoomRelayService.RelayRoom room = roomService.findRoom(idOrCode);
        if (room == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(objectMapper.createObjectNode().put("error", "房间不存在或已关闭。"));
        }
        ObjectNode body = objectMapper.createObjectNode();
        body.set("room", room.toSummaryDto(objectMapper));
        return ResponseEntity.ok(body);
    }

    @GetMapping(path = {"/api/mp/archives", "/silicon-hegemony/api/mp/archives"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> listArchives(
            @RequestParam(name = "q", required = false, defaultValue = "") String query,
            @RequestParam(name = "page", required = false, defaultValue = "1") int page,
            @RequestParam(name = "pageSize", required = false, defaultValue = "8") int pageSize
    ) {
        return ResponseEntity.ok(store.queryMatchArchivesPage(query, page, pageSize));
    }

    @GetMapping(path = {"/api/mp/archives/{matchId}", "/silicon-hegemony/api/mp/archives/{matchId}"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> getArchive(@PathVariable String matchId) {
        ObjectNode archive = store.getMatchArchive(matchId);
        if (archive == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(objectMapper.createObjectNode().put("error", "未找到指定战局档案。"));
        }
        ObjectNode body = objectMapper.createObjectNode();
        body.set("archive", archive);
        return ResponseEntity.ok(body);
    }

    @GetMapping(path = {"/api/mp/ladder", "/silicon-hegemony/api/mp/ladder"},
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ObjectNode> getLadder(
            @RequestParam(name = "q", required = false, defaultValue = "") String query,
            @RequestParam(name = "page", required = false, defaultValue = "1") int page,
            @RequestParam(name = "pageSize", required = false, defaultValue = "10") int pageSize
    ) {
        return ResponseEntity.ok(store.queryModelLadderPage(query, page, pageSize));
    }
}
