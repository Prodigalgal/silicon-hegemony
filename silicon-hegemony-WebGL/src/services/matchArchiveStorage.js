/**
 * @file matchArchiveStorage.js
 * @description 历史对局档案持久化存储（localStorage）与战报文件（Markdown / JSON / CSV）浏览器导出下载服务。
 */

export const MATCH_ARCHIVE_STORAGE_KEY = 'silicon_hegemony_match_archives_v1';
export const MAX_SAVED_MATCH_ARCHIVES = 20;
const MAX_ARCHIVE_TELEMETRY_SAMPLES = 48;

function downsampleTelemetrySeries(series = [], maxPoints = MAX_ARCHIVE_TELEMETRY_SAMPLES) {
    if (!Array.isArray(series) || series.length === 0) return [];
    if (series.length <= maxPoints) return series;
    const result = [];
    const step = (series.length - 1) / (maxPoints - 1);
    for (let i = 0; i < maxPoints; i += 1) {
        const idx = Math.min(series.length - 1, Math.round(i * step));
        result.push(series[idx]);
    }
    return result;
}

export function loadMatchArchives() {
    if (typeof window === 'undefined' || !window.localStorage) {
        return [];
    }
    try {
        const raw = window.localStorage.getItem(MATCH_ARCHIVE_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((item) => item && item.matchId) : [];
    } catch {
        return [];
    }
}

export function saveMatchToArchive(chronicleReport, telemetrySeries = []) {
    if (!chronicleReport?.matchId) {
        return loadMatchArchives();
    }
    const existing = loadMatchArchives();
    const nowIso = new Date().toISOString();
    const topCard = chronicleReport.factionScorecards?.[0] || null;
    const archiveRecord = {
        matchId: chronicleReport.matchId,
        savedAtIso: nowIso,
        isFinished: Boolean(chronicleReport.isFinished),
        durationDays: chronicleReport.durationDays ?? 1,
        simulationTimeMs: chronicleReport.simulationTimeMs ?? 0,
        winner: chronicleReport.winner || null,
        leaderFactionName: topCard?.factionName || null,
        leaderModelLabel: topCard?.modelLabel || null,
        leaderScore: topCard?.score ?? 0,
        leaderTier: topCard?.tier || 'D',
        factionsCount: Array.isArray(chronicleReport.factionScorecards) ? chronicleReport.factionScorecards.length : 0,
        summary: chronicleReport.summary || {},
        milestones: Array.isArray(chronicleReport.milestones) ? chronicleReport.milestones.slice(-80) : [],
        factionScorecards: Array.isArray(chronicleReport.factionScorecards) ? chronicleReport.factionScorecards : [],
        modelLadder: Array.isArray(chronicleReport.modelLadder) ? chronicleReport.modelLadder : [],
        strategicSummary: chronicleReport.strategicSummary || null,
        telemetrySeries: downsampleTelemetrySeries(telemetrySeries),
    };

    const filtered = existing.filter((item) => item.matchId !== archiveRecord.matchId);
    const nextList = [archiveRecord, ...filtered].slice(0, MAX_SAVED_MATCH_ARCHIVES);
    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            window.localStorage.setItem(MATCH_ARCHIVE_STORAGE_KEY, JSON.stringify(nextList));
        } catch (err) {
            console.warn('[matchArchiveStorage] 保存历史对局档案失败:', err?.message || err);
        }
    }
    return nextList;
}

export function deleteMatchArchive(matchId) {
    const existing = loadMatchArchives();
    const nextList = existing.filter((item) => item.matchId !== matchId);
    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            window.localStorage.setItem(MATCH_ARCHIVE_STORAGE_KEY, JSON.stringify(nextList));
        } catch {
            // ignore storage errors
        }
    }
    return nextList;
}

export function clearMatchArchives() {
    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            window.localStorage.removeItem(MATCH_ARCHIVE_STORAGE_KEY);
        } catch {
            // ignore
        }
    }
    return [];
}

export function triggerBrowserFileDownload(filename, content, mimeType = 'text/plain;charset=utf-8') {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return false;
    }
    try {
        const blob = new Blob([content], { type: mimeType });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => {
            window.URL.revokeObjectURL(url);
        }, 1500);
        return true;
    } catch (err) {
        console.warn('[matchArchiveStorage] 导出战报文件失败:', err?.message || err);
        return false;
    }
}
