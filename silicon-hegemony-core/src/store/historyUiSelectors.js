import { createSelector } from '@reduxjs/toolkit';
import { selectDisplayedGameForHud } from './hudSnapshotSelectors.js';
import { isFormationEntity } from '../game/formations/formationCatalog.js';
import { getFormationLiveStrength } from '../game/formations/formationManagement.js';
import { buildMatchChronicleReport } from '../game/matchChronicleAnalytics.js';

const EMPTY_TIMELINE_VIEW_MODEL = {
    hasTimeline: false,
    maxTurnIndex: -1,
    signature: 'empty',
    sliderValue: 0,
    turnNumbers: [],
    viewingTurn: -1,
};

const EMPTY_HISTORY_CHART_VIEW_MODEL = {
    datasetsByMetric: {
        money: [],
        territory_count: [],
        totalArmy: [],
    },
    labels: [],
    signature: 'empty',
    snapshotCount: 0,
};

const timelineCache = {
    signature: null,
    viewModel: null,
};

const historyChartCache = {
    signature: null,
    viewModel: null,
};

export const selectTimelineViewModel = createSelector(
    [
        (state) => state.history?.snapshots ?? [],
        (state) => state.history?.viewingTurn ?? -1,
    ],
    (snapshots, viewingTurn) => {
        if (!Array.isArray(snapshots) || snapshots.length < 2) {
            return EMPTY_TIMELINE_VIEW_MODEL;
        }

        const turnNumbers = snapshots.map(readTurnNumber);
        const signature = buildTimelineSignature(turnNumbers, viewingTurn);
        if (timelineCache.signature === signature && timelineCache.viewModel) {
            return timelineCache.viewModel;
        }

        const maxTurnIndex = turnNumbers.length - 1;
        const normalizedViewingTurn = Number.isInteger(viewingTurn) ? viewingTurn : -1;
        const sliderValue = normalizedViewingTurn === -1
            ? maxTurnIndex
            : Math.max(0, Math.min(normalizedViewingTurn, maxTurnIndex));

        const viewModel = {
            hasTimeline: true,
            maxTurnIndex,
            signature,
            sliderValue,
            turnNumbers,
            viewingTurn: normalizedViewingTurn,
        };
        timelineCache.signature = signature;
        timelineCache.viewModel = viewModel;
        return viewModel;
    },
);

export function areTimelineViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

export const selectHistoryChartViewModel = createSelector(
    [
        (state) => state.history?.snapshots ?? [],
    ],
    (snapshots) => {
        if (!Array.isArray(snapshots) || snapshots.length < 2) {
            return EMPTY_HISTORY_CHART_VIEW_MODEL;
        }

        const inputSignature = buildHistoryChartInputSignature(snapshots);
        if (historyChartCache.signature === inputSignature && historyChartCache.viewModel) {
            return historyChartCache.viewModel;
        }

        const labels = snapshots.map((snapshot) => `T${readTurnNumber(snapshot)}`);
        const factionInfo = buildFactionInfo(snapshots);
        const datasetsByMetric = {
            money: buildMetricDatasets(snapshots, factionInfo, 'money'),
            territory_count: buildMetricDatasets(snapshots, factionInfo, 'territory_count'),
            totalArmy: buildMetricDatasets(snapshots, factionInfo, 'totalArmy'),
        };

        const viewModel = {
            datasetsByMetric,
            labels,
            signature: inputSignature,
            snapshotCount: snapshots.length,
        };
        historyChartCache.signature = inputSignature;
        historyChartCache.viewModel = viewModel;
        return viewModel;
    },
);

const liveTelemetryChartCache = {
    signature: null,
    viewModel: null,
};

const TELEMETRY_METRICS = ['totalArmy', 'territory_count', 'money', 'avgSatisfaction', 'techCompleted', 'warExhaustion'];

export const selectLiveTelemetryChartViewModel = createSelector(
    [
        (state) => state.history?.telemetrySeries ?? [],
        (state) => selectDisplayedGameForHud(state),
    ],
    (telemetrySeries, liveGame) => {
        const samples = Array.isArray(telemetrySeries) ? telemetrySeries : [];
        const leaderboardByMetric = buildLiveLeaderboardByMetric(liveGame);
        const lbSig = buildLeaderboardSignature(leaderboardByMetric);
        const seriesSig = samples.map((s) => `${s.simTimeMs}:${s.simDay}:${Object.keys(s.factions || {}).map((fid) => {
            const f = s.factions[fid] || {};
            return `${fid}=${f.totalArmy},${f.territory_count},${f.money},${f.avgSatisfaction},${f.techCompleted},${f.warExhaustion}`;
        }).join(';')}`).join('|');
        const signature = `${samples.length}::${seriesSig}::${lbSig}`;
        if (liveTelemetryChartCache.signature === signature && liveTelemetryChartCache.viewModel) {
            return liveTelemetryChartCache.viewModel;
        }

        const factionMeta = {};
        samples.forEach((s) => {
            Object.values(s.factions || {}).forEach((f) => {
                if (f?.id && !factionMeta[f.id]) {
                    factionMeta[f.id] = { id: f.id, name: f.name || f.id, color: f.color || '#94a3b8' };
                }
            });
        });
        Object.values(liveGame?.factions ?? {}).forEach((f) => {
            if (f?.id && !factionMeta[f.id]) {
                factionMeta[f.id] = { id: f.id, name: f.name || f.id, color: f.color || '#94a3b8' };
            }
        });

        const labels = samples.map((s) => `D${s.simDay ?? 1}`);
        const datasetsByMetric = {};
        TELEMETRY_METRICS.forEach((metric) => {
            datasetsByMetric[metric] = Object.keys(factionMeta).sort().map((fid) => {
                const info = factionMeta[fid];
                return {
                    backgroundColor: `${info.color}80`,
                    borderColor: info.color,
                    data: samples.map((s) => s.factions?.[fid]?.[metric] ?? null),
                    factionId: fid,
                    label: info.name,
                    pointRadius: 2,
                    spanGaps: true,
                    tension: 0.15,
                };
            });
        });

        const viewModel = {
            sampleCount: samples.length,
            snapshotCount: samples.length,
            labels,
            datasetsByMetric,
            leaderboardByMetric,
            signature,
        };
        liveTelemetryChartCache.signature = signature;
        liveTelemetryChartCache.viewModel = viewModel;
        return viewModel;
    },
);

function buildLiveLeaderboardByMetric(liveGame) {
    const empty = Object.fromEntries(TELEMETRY_METRICS.map((m) => [m, []]));
    if (!liveGame?.factions) return empty;

    const territories = Object.values(liveGame.territories ?? {});
    const tCountMap = {};
    territories.forEach((t) => {
        if (t?.owner) tCountMap[t.owner] = (tCountMap[t.owner] ?? 0) + 1;
    });

    const sandbox = liveGame.totalWarSandbox;
    const isCampaign = Boolean(liveGame.campaignMap && sandbox?.entities?.byId);
    const liveArmyMap = {};
    if (isCampaign) {
        Object.values(sandbox.entities.byId).forEach((e) => {
            if (!isFormationEntity(e) || !e.factionId) return;
            liveArmyMap[e.factionId] = (liveArmyMap[e.factionId] ?? 0) + getFormationLiveStrength(e);
        });
    }

    const rows = Object.values(liveGame.factions).map((f) => {
        const legacyArmy = (f.totalArmy?.regulars ?? 0) + (f.totalArmy?.militia ?? 0);
        return {
            factionId: f.id,
            name: f.name ?? f.id,
            color: f.color ?? '#94a3b8',
            totalArmy: isCampaign ? (liveArmyMap[f.id] ?? 0) : legacyArmy,
            territory_count: tCountMap[f.id] ?? 0,
            money: Math.round(f.money ?? 0),
            avgSatisfaction: Math.round(f.avgSatisfaction ?? 70),
            techCompleted: Array.isArray(f.technology?.completed) ? f.technology.completed.length : 0,
            warExhaustion: Math.round((f.warExhaustion ?? 0) * 10) / 10,
        };
    });

    const result = {};
    TELEMETRY_METRICS.forEach((metric) => {
        result[metric] = [...rows]
            .sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0))
            .map((r) => ({
                factionId: r.factionId,
                name: r.name,
                color: r.color,
                value: r[metric] ?? 0,
            }));
    });
    return result;
}

function buildLeaderboardSignature(leaderboardByMetric = {}) {
    return TELEMETRY_METRICS.map((m) => (leaderboardByMetric[m] || []).map((r) => `${r.factionId}:${r.value}`).join(',')).join('|');
}

export function areHistoryChartViewModelsEqual(left, right) {
    return left?.signature === right?.signature;
}

function readTurnNumber(snapshot) {
    return snapshot?.turn?.number ?? snapshot?.turn ?? 0;
}

function buildTimelineSignature(turnNumbers, viewingTurn) {
    return [
        Number.isInteger(viewingTurn) ? viewingTurn : -1,
        turnNumbers.join(','),
    ].join('|');
}

function buildFactionInfo(snapshots = []) {
    const factionInfo = {};

    snapshots.forEach((snapshot) => {
        Object.values(snapshot?.factions ?? {}).forEach((faction) => {
            if (!factionInfo[faction.id]) {
                factionInfo[faction.id] = {
                    color: faction.color,
                    id: faction.id,
                    name: faction.name,
                };
            }
        });
    });

    return factionInfo;
}

function buildMetricDatasets(snapshots, factionInfo, metric) {
    return Object.keys(factionInfo).sort().map((factionId) => {
        const info = factionInfo[factionId];

        return {
            backgroundColor: `${info.color}80`,
            borderColor: info.color,
            data: snapshots.map((snapshot) => readMetricValue(snapshot, factionId, metric)),
            factionId,
            label: info.name,
            pointRadius: 2,
            spanGaps: true,
            tension: 0.1,
        };
    });
}

function readMetricValue(snapshot, factionId, metric) {
    const faction = snapshot?.factions?.[factionId];

    if (!faction) {
        return null;
    }

    if (metric === 'territory_count') {
        return Object.values(snapshot?.territories ?? {})
            .filter((territory) => territory?.owner === factionId)
            .length;
    }

    if (metric === 'totalArmy') {
        return (faction.totalArmy?.regulars ?? 0) + (faction.totalArmy?.militia ?? 0);
    }

    return faction[metric] ?? null;
}

function buildHistoryChartInputSignature(snapshots = []) {
    return snapshots.map((snapshot) => {
        const factionParts = Object.keys(snapshot?.factions ?? {}).sort().map((factionId) => {
            const faction = snapshot.factions[factionId] || {};
            return [
                factionId,
                faction.name || '',
                faction.color || '',
                faction.money ?? '',
                faction.totalArmy?.regulars ?? 0,
                faction.totalArmy?.militia ?? 0,
            ].join(':');
        });
        const territoryOwnerParts = Object.keys(snapshot?.territories ?? {}).sort().map((territoryId) => {
            const territory = snapshot.territories[territoryId] || {};
            return `${territoryId}:${territory.owner || ''}`;
        });

        return [
            readTurnNumber(snapshot),
            factionParts.join(','),
            territoryOwnerParts.join(','),
        ].join('|');
    }).join('||');
}

const chronicleReportCache = {
    game: null,
    factions: null,
    territories: null,
    matchChronicle: null,
    aiDecisionRecords: null,
    diplomaticCables: null,
    theaterEvents: null,
    telemetryLen: -1,
    factionsConfig: null,
    winnerId: null,
    gameStatus: null,
    result: null,
};

export const selectMatchChronicleReport = createSelector(
    [
        selectDisplayedGameForHud,
        (state) => state.history?.telemetrySeries ?? [],
        (state) => state.room?.factionsConfig ?? {},
    ],
    (displayedGame, telemetrySeries, factionsConfig) => {
        const telemetryLen = Array.isArray(telemetrySeries) ? telemetrySeries.length : 0;
        const winnerId = displayedGame?.winner?.id ?? null;
        const gameStatus = displayedGame?.gameStatus ?? null;
        if (
            chronicleReportCache.result
            && chronicleReportCache.game === displayedGame
            && chronicleReportCache.factions === displayedGame?.factions
            && chronicleReportCache.territories === displayedGame?.territories
            && chronicleReportCache.matchChronicle === displayedGame?.matchChronicle
            && chronicleReportCache.aiDecisionRecords === displayedGame?.aiDecisionRecords
            && chronicleReportCache.diplomaticCables === displayedGame?.diplomaticCables
            && chronicleReportCache.theaterEvents === displayedGame?.theaterEvents
            && chronicleReportCache.telemetryLen === telemetryLen
            && chronicleReportCache.factionsConfig === factionsConfig
            && chronicleReportCache.winnerId === winnerId
            && chronicleReportCache.gameStatus === gameStatus
        ) {
            return chronicleReportCache.result;
        }
        const report = buildMatchChronicleReport(displayedGame, { telemetrySeries, factionsConfig });
        chronicleReportCache.game = displayedGame;
        chronicleReportCache.factions = displayedGame?.factions ?? null;
        chronicleReportCache.territories = displayedGame?.territories ?? null;
        chronicleReportCache.matchChronicle = displayedGame?.matchChronicle ?? null;
        chronicleReportCache.aiDecisionRecords = displayedGame?.aiDecisionRecords ?? null;
        chronicleReportCache.diplomaticCables = displayedGame?.diplomaticCables ?? null;
        chronicleReportCache.theaterEvents = displayedGame?.theaterEvents ?? null;
        chronicleReportCache.telemetryLen = telemetryLen;
        chronicleReportCache.factionsConfig = factionsConfig;
        chronicleReportCache.winnerId = winnerId;
        chronicleReportCache.gameStatus = gameStatus;
        chronicleReportCache.result = report;
        return report;
    },
);
