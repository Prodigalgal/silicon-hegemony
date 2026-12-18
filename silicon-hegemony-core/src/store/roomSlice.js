/**
 * @file roomSlice.js
 * @description Redux slice 用于管理联机房间状态、玩家席位、聊天记录、连接延迟与同步版本。
 */
import { createSlice } from '@reduxjs/toolkit';

const MAX_CLIENT_CHAT_MESSAGES = 100;

const initialState = {
    isOnline: false,
    isConnected: false,
    connectionStatus: 'idle', // 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'in_lobby' | 'error'
    roomId: null,
    roomCode: null,
    roomName: '',
    isPublic: true,
    hasPassword: false,
    status: 'lobby', // 'lobby' | 'running' | 'finished'
    maxPlayers: 8,
    factionCount: 4,
    hostPlayerId: null,
    myFactionId: null,
    isHost: false,
    players: [],
    factionsConfig: {},
    startLocationConfig: null,
    aiControls: null,
    hasServerDefaultKey: false,
    serverInfo: null,
    chatMessages: [],
    pingMs: null,
    stateVersion: 0,
    reconnectAttempts: 0,
};

const roomSlice = createSlice({
    name: 'room',
    initialState,
    reducers: {
        setOnlineMode: (state, action) => {
            state.isOnline = Boolean(action.payload);
            if (!state.isOnline) {
                Object.assign(state, initialState);
            }
        },
        setConnected: (state, action) => {
            state.isConnected = Boolean(action.payload);
            if (state.isConnected) {
                state.connectionStatus = state.roomId ? 'in_lobby' : 'connected';
                state.reconnectAttempts = 0;
            } else if (state.connectionStatus !== 'reconnecting') {
                state.connectionStatus = 'idle';
            }
        },
        setConnectionStatus: (state, action) => {
            const payload = action.payload;
            if (typeof payload === 'string') {
                state.connectionStatus = payload;
                state.isConnected = payload === 'connected' || payload === 'in_lobby';
            } else if (payload && typeof payload === 'object') {
                if (payload.status) state.connectionStatus = payload.status;
                if (typeof payload.isConnected === 'boolean') state.isConnected = payload.isConnected;
                if (Number.isFinite(payload.reconnectAttempts)) state.reconnectAttempts = payload.reconnectAttempts;
            }
        },
        setServerInfo: (state, action) => {
            state.serverInfo = action.payload || null;
            if (typeof action.payload?.ai?.hasServerDefaultKey === 'boolean') {
                state.hasServerDefaultKey = action.payload.ai.hasServerDefaultKey;
            }
        },
        setRoomIdentity: (state, action) => {
            const { myFactionId, isHost, roomId, roomCode } = action.payload || {};
            if (roomId !== undefined) state.roomId = roomId;
            if (roomCode !== undefined) state.roomCode = roomCode;
            if (myFactionId !== undefined) state.myFactionId = myFactionId;
            if (typeof isHost === 'boolean') state.isHost = isHost;
        },
        setLobbyState: (state, action) => {
            const payload = action.payload || {};
            if (payload.roomId !== undefined) state.roomId = payload.roomId;
            if (payload.roomCode !== undefined) state.roomCode = payload.roomCode;
            if (payload.roomName !== undefined) state.roomName = payload.roomName;
            if (payload.isPublic !== undefined) state.isPublic = Boolean(payload.isPublic);
            if (payload.hasPassword !== undefined) state.hasPassword = Boolean(payload.hasPassword);
            if (payload.status !== undefined) state.status = payload.status;
            if (payload.maxPlayers !== undefined) state.maxPlayers = payload.maxPlayers;
            if (payload.factionCount !== undefined) state.factionCount = payload.factionCount;
            if (payload.hostPlayerId !== undefined) state.hostPlayerId = payload.hostPlayerId;
            if (payload.players !== undefined) state.players = payload.players;
            if (payload.factionsConfig !== undefined) state.factionsConfig = payload.factionsConfig;
            if (payload.startLocationConfig !== undefined) state.startLocationConfig = payload.startLocationConfig;
            if (payload.aiControls !== undefined) state.aiControls = payload.aiControls;
            if (payload.hasServerDefaultKey !== undefined) state.hasServerDefaultKey = Boolean(payload.hasServerDefaultKey);
            if (payload.myPlayerId && Array.isArray(state.players)) {
                const me = state.players.find((p) => p.id === payload.myPlayerId);
                state.myFactionId = me?.factionId ?? null;
                state.isHost = Boolean(state.hostPlayerId && state.hostPlayerId === payload.myPlayerId);
            }
            if (state.roomId && state.isConnected) {
                state.connectionStatus = 'in_lobby';
            }
        },
        setChatHistory: (state, action) => {
            state.chatMessages = Array.isArray(action.payload)
                ? action.payload.slice(-MAX_CLIENT_CHAT_MESSAGES)
                : [];
        },
        appendChatMessage: (state, action) => {
            const msg = action.payload;
            if (!msg || typeof msg !== 'object') return;
            if (msg.id && state.chatMessages.some((item) => item.id === msg.id)) return;
            state.chatMessages.push(msg);
            if (state.chatMessages.length > MAX_CLIENT_CHAT_MESSAGES) {
                state.chatMessages = state.chatMessages.slice(-MAX_CLIENT_CHAT_MESSAGES);
            }
        },
        setPingMs: (state, action) => {
            state.pingMs = Number.isFinite(action.payload) ? Math.max(0, Math.round(action.payload)) : null;
        },
        setStateVersion: (state, action) => {
            if (Number.isFinite(action.payload)) {
                state.stateVersion = action.payload;
            }
        },
        leaveRoomState: (state) => {
            state.roomId = null;
            state.roomCode = null;
            state.roomName = '';
            state.isPublic = true;
            state.hasPassword = false;
            state.status = 'lobby';
            state.hostPlayerId = null;
            state.myFactionId = null;
            state.isHost = false;
            state.players = [];
            state.factionsConfig = {};
            state.startLocationConfig = null;
            state.aiControls = null;
            state.chatMessages = [];
            state.stateVersion = 0;
            state.connectionStatus = state.isConnected ? 'connected' : 'idle';
        },
        resetRoom: () => initialState,
    },
});

export const {
    setOnlineMode,
    setConnected,
    setConnectionStatus,
    setServerInfo,
    setRoomIdentity,
    setLobbyState,
    setChatHistory,
    appendChatMessage,
    setPingMs,
    setStateVersion,
    leaveRoomState,
    resetRoom,
} = roomSlice.actions;

export const selectRoom = (state) => state.room;
export default roomSlice.reducer;
