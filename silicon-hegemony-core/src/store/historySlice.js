/**
 * @file historySlice.js
 * @description Redux slice 用于管理游戏历史快照、实时遥测采样曲线和回溯状态。
 */
import { createSlice } from '@reduxjs/toolkit';

const MAX_HISTORY_SNAPSHOTS = 24;
const MAX_TELEMETRY_SAMPLES = 160;

const initialState = {
    snapshots: [],
    telemetrySeries: [],
    viewingTurn: -1,
};

const historySlice = createSlice({
    name: 'history',
    initialState,
    reducers: {
        addSnapshot: (state, action) => {
            const payload = action.payload;
            if (!payload || typeof payload !== 'object') return;
            const turnNum = payload.turn?.number ?? 1;
            console.log(`[日志][History] 添加回合 ${turnNum} 的快照。`);
            const snapshot = payload.__lightweightSnapshot
                ? payload
                : JSON.parse(JSON.stringify(payload));
            state.snapshots.push(snapshot);
            if (state.snapshots.length > MAX_HISTORY_SNAPSHOTS) {
                state.snapshots = state.snapshots.slice(-MAX_HISTORY_SNAPSHOTS);
                if (state.viewingTurn >= 0) {
                    state.viewingTurn = Math.max(0, Math.min(state.viewingTurn, state.snapshots.length - 1));
                }
            }
        },
        addTelemetrySample: (state, action) => {
            const sample = action.payload;
            if (!sample || typeof sample !== 'object') return;
            const list = Array.isArray(state.telemetrySeries) ? state.telemetrySeries : [];
            const last = list[list.length - 1];
            if (last && last.simTimeMs === sample.simTimeMs) {
                list[list.length - 1] = sample;
                state.telemetrySeries = list;
                return;
            }
            list.push(sample);
            state.telemetrySeries = list.length > MAX_TELEMETRY_SAMPLES
                ? list.slice(-MAX_TELEMETRY_SAMPLES)
                : list;
        },
        replaceTelemetrySeries: (state, action) => {
            const incoming = Array.isArray(action.payload) ? action.payload : [];
            state.telemetrySeries = incoming.length > MAX_TELEMETRY_SAMPLES
                ? incoming.slice(-MAX_TELEMETRY_SAMPLES)
                : [...incoming];
        },
        setViewingTurn: (state, action) => {
            const newTurnIndex = action.payload;
            if (newTurnIndex >= -1 && newTurnIndex < state.snapshots.length) {
                console.log(`[日志][History] 设置查看的回合索引为: ${newTurnIndex}`);
                state.viewingTurn = newTurnIndex;
            } else {
                console.warn(`[警告][History] 尝试设置无效的回合索引: ${newTurnIndex}。操作被忽略。`);
            }
        },
        resetHistory: (state) => {
            console.log('[日志][History] 重置历史记录。');
            state.snapshots = [];
            state.telemetrySeries = [];
            state.viewingTurn = -1;
        },
    },
});

export const { addSnapshot, addTelemetrySample, replaceTelemetrySeries, setViewingTurn, resetHistory } = historySlice.actions;
export const selectHistory = (state) => state.history;
export default historySlice.reducer;
