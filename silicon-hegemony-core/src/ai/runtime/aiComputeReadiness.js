import { isComputeEraActive } from '../../game/eras/eraIndex.js';
import { RESOURCE_TYPES } from '../../game/economyResourceCatalog.js';
import { PRODUCTION_LINE_TYPES } from '../../game/productionLineCatalog.js';

export const AI_COMPUTE_POWER_SHORTAGE_THRESHOLD = 0.15;
export const AI_COMPUTE_MIN_THROUGHPUT_MODIFIER = 0.35;
export const AI_COMPUTE_MAX_ELIGIBILITY_DELAY_MS = 12000;

export function buildAiComputeReadiness(state, factionId) {
    const summary = isComputeEraActive(state?.factions?.[factionId]) ? summarizeDataCenterPowerBottlenecks(state, factionId) : null;
    return buildAiComputeReadinessFromSummaries(state, factionId, summary);
}

export function buildAiComputeEligibility(state, aiState) {
    const baseEligibleAtMs = Math.max(0, Number(aiState?.cooldownUntilMs) || 0);
    const readiness = buildAiComputeReadiness(state, aiState?.factionId);
    const effectiveEligibleAtMs = baseEligibleAtMs + readiness.extraDelayMs;

    return {
        ...readiness,
        baseEligibleAtMs,
        effectiveEligibleAtMs,
    };
}

/**
 * 一次性汇总所有势力的数据中心电力瓶颈。
 * `_updateAiEligibility` 会对每个空闲 AI 势力评估就绪度，逐个势力全扫 settlement summaries
 * 会退化成 O(factions × settlements)。这里改用单遍分组，供批量评估复用。
 */
export function buildAiComputeDataCenterSummariesByFaction(state) {
    const summariesByFactionId = new Map();

    Object.values(state?.totalWarSandbox?.economy?.bySettlementId ?? {}).forEach((summary) => {
        const factionId = summary?.factionId;
        if (!factionId || !isComputeEraActive(state?.factions?.[factionId])) {
            return;
        }

        (summary.productionLines?.lines ?? []).forEach((line) => {
            if (line?.type !== PRODUCTION_LINE_TYPES.DATA_CENTER || (Number(line.slots) || 0) <= 0) {
                return;
            }

            const powerBottleneck = (line.bottlenecks ?? [])
                .find((bottleneck) => bottleneck?.resourceType === RESOURCE_TYPES.POWER);
            const severity = clamp01(powerBottleneck?.severity);
            if (severity <= 0) {
                return;
            }

            const bucket = summariesByFactionId.get(factionId)
                ?? { maxSeverity: 0, affectedDataCenterCount: 0, sourceSettlementIds: new Set() };
            bucket.maxSeverity = Math.max(bucket.maxSeverity, severity);
            bucket.affectedDataCenterCount += 1;
            if (summary.settlementId) {
                bucket.sourceSettlementIds.add(summary.settlementId);
            }

            summariesByFactionId.set(factionId, bucket);
        });
    });

    return new Map(Array.from(summariesByFactionId, ([factionId, bucket]) => [factionId, {
        maxSeverity: bucket.maxSeverity,
        affectedDataCenterCount: bucket.affectedDataCenterCount,
        sourceSettlementIds: Array.from(bucket.sourceSettlementIds).slice(0, 8),
    }]));
}

/**
 * 与 `buildAiComputeReadiness` 等价，但允许调用方传入预算好的 faction 汇总，
 * 避免在批量评估同一批势力时重复扫描 settlement。
 */
export function buildAiComputeReadinessFromSummaries(state, factionId, dataCenterPowerSummary) {
    const active = isComputeEraActive(state?.factions?.[factionId]);
    const factionEconomy = active ? state?.totalWarSandbox?.economy?.byFactionId?.[factionId] : null;
    const powerShortageSeverity = clamp01(factionEconomy?.shortages?.[RESOURCE_TYPES.POWER]?.maxSeverity);
    const computeShortageSeverity = clamp01(factionEconomy?.shortages?.[RESOURCE_TYPES.COMPUTE]?.maxSeverity);
    const dataCenterPower = (active ? dataCenterPowerSummary : null)
        ?? { maxSeverity: 0, affectedDataCenterCount: 0, sourceSettlementIds: [] };
    const severity = Math.max(
        powerShortageSeverity,
        computeShortageSeverity,
        dataCenterPower.maxSeverity,
    );
    const normalizedSeverity = severity >= AI_COMPUTE_POWER_SHORTAGE_THRESHOLD
        ? (severity - AI_COMPUTE_POWER_SHORTAGE_THRESHOLD) / (1 - AI_COMPUTE_POWER_SHORTAGE_THRESHOLD)
        : 0;
    const applies = normalizedSeverity > 0;
    const modifier = applies
        ? clampNumber(
            1 - normalizedSeverity * (1 - AI_COMPUTE_MIN_THROUGHPUT_MODIFIER),
            AI_COMPUTE_MIN_THROUGHPUT_MODIFIER,
            1,
        )
        : 1;

    return {
        applies,
        resourceTypes: [RESOURCE_TYPES.POWER, RESOURCE_TYPES.COMPUTE],
        severity: roundNumber(severity),
        modifier: roundNumber(modifier),
        extraDelayMs: applies
            ? Math.round(normalizedSeverity * AI_COMPUTE_MAX_ELIGIBILITY_DELAY_MS)
            : 0,
        powerShortageSeverity: roundNumber(powerShortageSeverity),
        computeShortageSeverity: roundNumber(computeShortageSeverity),
        dataCenterPowerBottleneckSeverity: roundNumber(dataCenterPower.maxSeverity),
        affectedDataCenterCount: dataCenterPower.affectedDataCenterCount,
        sourceSettlementIds: dataCenterPower.sourceSettlementIds,
    };
}

export function buildAiComputeEligibilityFromSummaries(state, aiState, dataCenterPowerSummary) {
    const baseEligibleAtMs = Math.max(0, Number(aiState?.cooldownUntilMs) || 0);
    const readiness = buildAiComputeReadinessFromSummaries(state, aiState?.factionId, dataCenterPowerSummary);
    const effectiveEligibleAtMs = baseEligibleAtMs + readiness.extraDelayMs;

    return {
        ...readiness,
        baseEligibleAtMs,
        effectiveEligibleAtMs,
    };
}

function summarizeDataCenterPowerBottlenecks(state, factionId) {
    const settlementSummaries = Object.values(state?.totalWarSandbox?.economy?.bySettlementId ?? {});
    let maxSeverity = 0;
    let affectedDataCenterCount = 0;
    const sourceSettlementIds = [];

    settlementSummaries
        .filter((summary) => summary?.factionId === factionId)
        .forEach((summary) => {
            (summary.productionLines?.lines ?? [])
                .filter((line) => line?.type === PRODUCTION_LINE_TYPES.DATA_CENTER && (Number(line.slots) || 0) > 0)
                .forEach((line) => {
                    const powerBottleneck = (line.bottlenecks ?? [])
                        .find((bottleneck) => bottleneck?.resourceType === RESOURCE_TYPES.POWER);
                    const severity = clamp01(powerBottleneck?.severity);
                    if (severity <= 0) {
                        return;
                    }

                    maxSeverity = Math.max(maxSeverity, severity);
                    affectedDataCenterCount += 1;
                    if (summary.settlementId) {
                        sourceSettlementIds.push(summary.settlementId);
                    }
                });
        });

    return {
        maxSeverity,
        affectedDataCenterCount,
        sourceSettlementIds: [...new Set(sourceSettlementIds)].slice(0, 8),
    };
}

function clamp01(value) {
    return clampNumber(value, 0, 1);
}

function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, Number(value) || 0));
}

function roundNumber(value) {
    return Math.round((Number(value) || 0) * 1000) / 1000;
}
