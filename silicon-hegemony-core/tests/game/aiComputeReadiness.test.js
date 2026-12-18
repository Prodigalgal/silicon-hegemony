import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AI_COMPUTE_MAX_ELIGIBILITY_DELAY_MS,
    AI_COMPUTE_MIN_THROUGHPUT_MODIFIER,
    buildAiComputeEligibility,
    buildAiComputeReadiness,
} from '../../src/game/aiComputeReadiness.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { PRODUCTION_LINE_TYPES } from '../../src/game/productionLineCatalog.js';

test('buildAiComputeReadiness 会把 faction 电力短缺转成 AI 调度延迟', () => {
    const readiness = buildAiComputeReadiness({
        totalWarSandbox: {
            economy: {
                byFactionId: {
                    faction_2: {
                        shortages: {
                            [RESOURCE_TYPES.POWER]: { maxSeverity: 1 },
                        },
                    },
                },
            },
        },
    }, 'faction_2');

    assert.equal(readiness.applies, true);
    assert.equal(readiness.powerShortageSeverity, 1);
    assert.equal(readiness.modifier, AI_COMPUTE_MIN_THROUGHPUT_MODIFIER);
    assert.equal(readiness.extraDelayMs, AI_COMPUTE_MAX_ELIGIBILITY_DELAY_MS);
});

test('buildAiComputeReadiness 会读取数据中心产线电力瓶颈', () => {
    const readiness = buildAiComputeReadiness({
        totalWarSandbox: {
            economy: {
                byFactionId: {
                    faction_2: { shortages: {} },
                },
                bySettlementId: {
                    settlement_bravo: {
                        settlementId: 'settlement_bravo',
                        factionId: 'faction_2',
                        productionLines: {
                            lines: [{
                                type: PRODUCTION_LINE_TYPES.DATA_CENTER,
                                slots: 3,
                                bottlenecks: [{
                                    resourceType: RESOURCE_TYPES.POWER,
                                    severity: 0.8,
                                }],
                            }],
                        },
                    },
                },
            },
        },
    }, 'faction_2');

    assert.equal(readiness.applies, true);
    assert.equal(readiness.powerShortageSeverity, 0);
    assert.equal(readiness.dataCenterPowerBottleneckSeverity, 0.8);
    assert.equal(readiness.affectedDataCenterCount, 1);
    assert.deepEqual(readiness.sourceSettlementIds, ['settlement_bravo']);
    assert.ok(readiness.extraDelayMs > 0);
});

test('buildAiComputeEligibility 会保留基础 cooldown 并派生有效可调度时间', () => {
    const eligibility = buildAiComputeEligibility({
        totalWarSandbox: {
            economy: {
                byFactionId: {
                    faction_2: {
                        shortages: {
                            [RESOURCE_TYPES.COMPUTE]: { maxSeverity: 1 },
                        },
                    },
                },
            },
        },
    }, {
        factionId: 'faction_2',
        cooldownUntilMs: 5000,
    });

    assert.equal(eligibility.baseEligibleAtMs, 5000);
    assert.equal(eligibility.extraDelayMs, AI_COMPUTE_MAX_ELIGIBILITY_DELAY_MS);
    assert.equal(eligibility.effectiveEligibleAtMs, 17000);
});
