import { TIER_ORDER } from './chronicle/chronicleRecords.js';

export { CHRONICLE_MILESTONE_LIMIT, CHRONICLE_CATEGORIES, classifyFormationDomainBranch, recordChronicleFormationLoss, createEmptyMatchChronicle, ensureMatchChronicle, ensureFactionChronicleStat, incrementFactionChronicleStat, recordChronicleMilestone, CHRONICLE_MONOLOGUE_LIMIT, recordChronicleMonologue, recordChronicleDecision, recordChroniclePeakSnapshot } from './chronicle/chronicleRecords.js';
export { resolveFactionModelIdentity, computeCompositeScoreAndTier, buildMatchStrategicSummary, buildMatchChronicleReport } from './chronicle/chronicleReport.js';
export { formatMatchChronicleMarkdown, formatMatchChronicleCsv } from './chronicle/chronicleExports.js';

export function normalizePersistentLadder(raw = null) {
    if (!raw || typeof raw !== 'object') {
        return { version: 1, recordedMatchIds: [], models: {} };
    }
    return {
        version: 1,
        recordedMatchIds: Array.isArray(raw.recordedMatchIds) ? raw.recordedMatchIds.slice(-100) : [],
        models: raw.models && typeof raw.models === 'object' ? { ...raw.models } : {},
    };
}

export function mergeMatchIntoPersistentLadder(existingLedger = null, matchReport = null) {
    if (
        existingLedger
        && matchReport?.matchId
        && Array.isArray(existingLedger.recordedMatchIds)
        && existingLedger.recordedMatchIds.includes(matchReport.matchId)
    ) {
        return existingLedger;
    }
    const ledger = normalizePersistentLadder(existingLedger);
    if (!matchReport?.matchId || !Array.isArray(matchReport.modelLadder) || matchReport.modelLadder.length === 0) {
        return ledger;
    }
    if (ledger.recordedMatchIds.includes(matchReport.matchId)) {
        return ledger;
    }

    const nextModels = { ...ledger.models };
    const nowIso = new Date().toISOString();

    matchReport.modelLadder.forEach((entry) => {
        if (!entry?.modelKey) return;
        const prev = nextModels[entry.modelKey] || {
            modelKey: entry.modelKey,
            modelLabel: entry.modelLabel,
            providerLabel: entry.providerLabel,
            controlType: entry.controlType,
            matchesPlayed: 0,
            wins: 0,
            winRate: 0,
            totalScore: 0,
            avgScore: 0,
            bestScore: 0,
            bestTier: 'D',
            admissionSum: 0,
            admissionCount: 0,
            avgAdmissionRate: null,
            totalBetrayals: 0,
            totalCaptures: 0,
            totalKills: 0,
            lastPlayedAt: nowIso,
        };
        const matchesPlayed = prev.matchesPlayed + 1;
        const wins = prev.wins + (entry.wins > 0 ? 1 : 0);
        const totalScore = prev.totalScore + (Number(entry.avgScore) || 0);
        const admissionCount = prev.admissionCount + (entry.avgAdmissionRate !== null && entry.avgAdmissionRate !== undefined ? 1 : 0);
        const admissionSum = prev.admissionSum + (Number(entry.avgAdmissionRate) || 0);
        const bestTier = (TIER_ORDER[entry.bestTier] || 0) > (TIER_ORDER[prev.bestTier] || 0)
            ? entry.bestTier
            : prev.bestTier;

        nextModels[entry.modelKey] = {
            ...prev,
            modelLabel: entry.modelLabel || prev.modelLabel,
            providerLabel: entry.providerLabel || prev.providerLabel,
            matchesPlayed,
            wins,
            winRate: Math.round((wins / matchesPlayed) * 100),
            totalScore,
            avgScore: Math.round(totalScore / matchesPlayed),
            bestScore: Math.max(prev.bestScore, Number(entry.bestScore) || 0),
            bestTier,
            admissionSum,
            admissionCount,
            avgAdmissionRate: admissionCount > 0 ? Math.round(admissionSum / admissionCount) : null,
            totalBetrayals: prev.totalBetrayals + (Number(entry.totalBetrayals) || 0),
            totalCaptures: prev.totalCaptures + (Number(entry.totalCaptures) || 0),
            totalKills: prev.totalKills + (Number(entry.totalKills) || 0),
            lastPlayedAt: nowIso,
        };
    });

    return {
        version: 1,
        recordedMatchIds: [...ledger.recordedMatchIds, matchReport.matchId].slice(-100),
        models: nextModels,
    };
}
