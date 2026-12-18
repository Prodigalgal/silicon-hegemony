/**
 * @file modelLadderStorage.js
 * @description 跨局大模型战力天梯本地持久化服务（SSR 安全封装 localStorage）。
 */

import {
    mergeMatchIntoPersistentLadder,
    normalizePersistentLadder,
} from '@silicon-hegemony/core/game/matchChronicleAnalytics.js';

export const MODEL_LADDER_STORAGE_KEY = 'silicon_hegemony_model_ladder_v1';

export function loadPersistentModelLadder() {
    if (typeof window === 'undefined' || !window.localStorage) {
        return normalizePersistentLadder(null);
    }
    try {
        const raw = window.localStorage.getItem(MODEL_LADDER_STORAGE_KEY);
        if (!raw) return normalizePersistentLadder(null);
        return normalizePersistentLadder(JSON.parse(raw));
    } catch {
        return normalizePersistentLadder(null);
    }
}

export function saveMatchReportToModelLadder(matchReport) {
    const current = loadPersistentModelLadder();
    const updated = mergeMatchIntoPersistentLadder(current, matchReport);
    if (updated === current) {
        return current;
    }
    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            window.localStorage.setItem(MODEL_LADDER_STORAGE_KEY, JSON.stringify(updated));
        } catch {
            // 忽略隐私模式或配额异常
        }
    }
    return updated;
}

export function clearPersistentModelLadder() {
    const empty = normalizePersistentLadder(null);
    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            window.localStorage.removeItem(MODEL_LADDER_STORAGE_KEY);
        } catch {
            // 忽略存储异常
        }
    }
    return empty;
}
