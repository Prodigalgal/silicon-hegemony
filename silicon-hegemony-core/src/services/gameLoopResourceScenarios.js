import { getFactionEraIndex } from '../game/eras/eraIndex.js';
import { RESOURCE_TYPES } from '../game/economyResourceCatalog.js';
import { BUILDING_ENTITY_TYPES, ENTITY_STATES, VEHICLE_ENTITY_TYPES } from '../game/totalWarSandboxSchema.js';

export function typicalScenarioAmmunition(faction) {
    const era = getFactionEraIndex(faction, 3);
    return era < 2 ? RESOURCE_TYPES.ARROW_AMMUNITION : era === 2 ? RESOURCE_TYPES.PELLET_AMMUNITION : RESOURCE_TYPES.BULLET_AMMUNITION;
}

export function selectFirstFactionForTest(gameData) {
    return Object.values(gameData?.factions ?? {})
        .find((faction) => faction?.id && !faction.isHuman)?.id
        ?? Object.keys(gameData?.factions ?? {})[0]
        ?? null;
}

export function preparePlannerScenarioForTest(gameData, factionId, scenario) {
    if (scenario !== 'supply-shortage' && scenario !== 'fuel-shortage' && scenario !== 'power-shortage') {
        return { gameState: gameData, scenarioResult: scenario ? { ok: false, reason: `unsupported scenario: ${scenario}` } : null };
    }

    const resourceType = scenario === 'fuel-shortage'
        ? RESOURCE_TYPES.FUEL
        : scenario === 'power-shortage'
            ? RESOURCE_TYPES.POWER
            : typicalScenarioAmmunition(gameData?.factions?.[factionId]);
    const gameState = typeof structuredClone === 'function'
        ? structuredClone(gameData)
        : JSON.parse(JSON.stringify(gameData));
    const sandbox = gameState.totalWarSandbox ?? {};
    const settlements = Object.values(sandbox.settlements?.byId ?? {})
        .filter((settlement) => (
            settlement
            && settlement.factionId === factionId
            && settlement.territoryId
            && gameState.territories?.[settlement.territoryId]?.owner === factionId
        ))
        .sort((left, right) => left.territoryId.localeCompare(right.territoryId));
    const source = settlements.find((settlement) => {
        const hasSupplyTruck = (sandbox.entities?.byTerritoryId?.[settlement.territoryId] || [])
            .map((entityId) => sandbox.entities?.byId?.[entityId])
            .some((entity) => (
                entity
                && entity.factionId === factionId
                && entity.type === VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK
                && entity.state === ENTITY_STATES.IDLE
                && !entity.missionId
            ));
        return hasSupplyTruck && Number(settlement.storage?.[resourceType] ?? 0) > 0;
    });
    const target = settlements.find((settlement) => settlement.id !== source?.id);

    if (!source || !target) {
        return {
            gameState,
            scenarioResult: {
                ok: false,
                ownedSettlementCount: settlements.length,
                reason: `${scenario} scenario needs one source settlement with idle supply truck and one target settlement`,
            },
        };
    }

    source.storage = {
        ...(source.storage || {}),
        [resourceType]: Math.max(16, Number(source.storage?.[resourceType] ?? 0)),
    };
    target.storage = {
        ...(target.storage || {}),
        [resourceType]: 0,
    };
    target.resourceShortages = {
        ...(target.resourceShortages || {}),
        [resourceType]: {
            amount: 8,
            severity: 0.85,
        },
    };

    const targetAirDefense = (sandbox.entities?.byTerritoryId?.[target.territoryId] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .find((entity) => (
            entity
            && entity.factionId === factionId
            && entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE
        ));
    if (targetAirDefense) {
        targetAirDefense.metadata = {
            ...(targetAirDefense.metadata || {}),
            interceptorAmmo: 0,
            interceptorCooldownUntilMs: 0,
        };
    }

    return {
        gameState,
        scenarioResult: {
            ok: true,
            missionDurationMs: 1800,
            sourceSettlementId: source.id,
            sourceTerritoryId: source.territoryId,
            targetSettlementId: target.id,
            targetTerritoryId: target.territoryId,
            targetAirDefenseEntityId: targetAirDefense?.id ?? null,
            resourceType,
        },
    };
}

export function prepareAiComputePowerShortageScenarioForTest(gameData, input = {}) {
    if (!gameData) {
        return { ok: false, reason: 'no game state' };
    }

    const gameState = cloneGameForTest(gameData);
    const factionId = input.factionId || selectFirstFactionForTest(gameState);
    if (!factionId) {
        return { ok: false, reason: 'no AI faction is available' };
    }
    if (input.convertFactionToAi && gameState.factions?.[factionId]) {
        gameState.factions[factionId].isHuman = false;
    }
    if (gameState.factions?.[factionId]?.isHuman) {
        return { ok: false, reason: 'selected faction is human controlled' };
    }

    const simulationTimeMs = Math.max(0, Number(input.simulationTimeMs) || 0);
    const cooldownUntilMs = Math.max(0, Number(input.cooldownUntilMs) || simulationTimeMs + 1000);
    gameState.simulationTimeMs = simulationTimeMs;
    gameState.isPaused = Boolean(input.paused);
    gameState.gameStatus = input.gameStatus || 'realtime_running';
    if (input.deferEconomyTicks) {
        gameState.realtime = {
            ...(gameState.realtime || {}),
            lastEconomyTickMs: simulationTimeMs + 60000,
        };
    }
    gameState.factions[factionId].actionPoints = Math.max(4, Number(gameState.factions[factionId].actionPoints) || 0);
    gameState.aiStates[factionId] = {
        ...(gameState.aiStates[factionId] || { factionId }),
        factionId,
        status: 'idle',
        cooldownUntilMs,
        startedThinkingAtMs: null,
    };

    gameState.totalWarSandbox = gameState.totalWarSandbox || {};
    gameState.totalWarSandbox.economy = gameState.totalWarSandbox.economy || {};
    gameState.totalWarSandbox.economy.byFactionId = {
        ...(gameState.totalWarSandbox.economy.byFactionId || {}),
        [factionId]: {
            ...(gameState.totalWarSandbox.economy.byFactionId?.[factionId] || { factionId }),
            factionId,
            shortages: {
                ...(gameState.totalWarSandbox.economy.byFactionId?.[factionId]?.shortages || {}),
                [RESOURCE_TYPES.POWER]: {
                    count: 1,
                    maxSeverity: Number.isFinite(input.powerShortageSeverity)
                        ? input.powerShortageSeverity
                        : 1,
                },
            },
        },
    };

    const ownedSettlement = Object.values(gameState.totalWarSandbox.settlements?.byId ?? {})
        .find((settlement) => settlement?.factionId === factionId);
    if (ownedSettlement) {
        gameState.totalWarSandbox.economy.bySettlementId = {
            ...(gameState.totalWarSandbox.economy.bySettlementId || {}),
            [ownedSettlement.id]: {
                ...(gameState.totalWarSandbox.economy.bySettlementId?.[ownedSettlement.id] || {}),
                settlementId: ownedSettlement.id,
                factionId,
                productionLines: {
                    lines: [{
                        type: 'data_center',
                        slots: 1,
                        bottlenecks: [{
                            resourceType: RESOURCE_TYPES.POWER,
                            severity: Number.isFinite(input.dataCenterPowerBottleneckSeverity)
                                ? input.dataCenterPowerBottleneckSeverity
                                : 1,
                        }],
                    }],
                },
            },
        };
    }

    return {
        ok: true,
        cooldownUntilMs,
        factionId,
        simulationTimeMs,
        gameState,
    };
}

function cloneGameForTest(gameData) {
    return typeof structuredClone === 'function'
        ? structuredClone(gameData)
        : JSON.parse(JSON.stringify(gameData));
}

export function prepareStrategicPowerShortageScenarioForTest(gameData, input = {}) {
    if (!gameData?.totalWarSandbox?.settlements) {
        return { ok: false, reason: 'totalWarSandbox settlements are not available' };
    }

    const territoryId = input.territoryId || input.sourceTerritoryId || null;
    const severity = Number.isFinite(Number(input.severity))
        ? Math.max(0, Math.min(1, Number(input.severity)))
        : 1;
    const gameState = typeof structuredClone === 'function'
        ? structuredClone(gameData)
        : JSON.parse(JSON.stringify(gameData));
    const sandbox = gameState.totalWarSandbox ?? {};
    const settlementId = territoryId ? sandbox.settlements?.byTerritoryId?.[territoryId] : null;
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (!settlement) {
        return {
            ok: false,
            reason: `settlement for territory ${territoryId || '(missing)'} is not available`,
            territoryId,
        };
    }

    settlement.resourceShortages = {
        ...(settlement.resourceShortages || {}),
        [RESOURCE_TYPES.POWER]: {
            amount: Number.isFinite(Number(input.amount)) ? Math.max(0, Number(input.amount)) : 12,
            severity,
        },
    };
    settlement.storage = {
        ...(settlement.storage || {}),
        [RESOURCE_TYPES.POWER]: 0,
        [RESOURCE_TYPES.FUEL]: 0,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0,
    };
    settlement.industry = {
        ...(settlement.industry || {}),
        power: 0,
    };
    sandbox.economy = {
        bySettlementId: {},
        byFactionId: {},
        recent: [],
        ...(sandbox.economy || {}),
    };
    sandbox.economy.bySettlementId = {
        ...(sandbox.economy.bySettlementId || {}),
        [settlement.id]: {
            ...(sandbox.economy.bySettlementId?.[settlement.id] || {}),
            settlementId: settlement.id,
            territoryId: settlement.territoryId ?? territoryId,
            shortages: {
                ...(sandbox.economy.bySettlementId?.[settlement.id]?.shortages || {}),
                [RESOURCE_TYPES.POWER]: {
                    amount: settlement.resourceShortages[RESOURCE_TYPES.POWER].amount,
                    severity,
                },
            },
        },
    };

    return {
        ok: true,
        gameState,
        resourceType: RESOURCE_TYPES.POWER,
        settlementId: settlement.id,
        severity,
        territoryId: settlement.territoryId ?? territoryId,
    };
}

/**
 * 把指定发射平台的导弹库存强制设为给定值。
 *
 * 用于让 Playwright 在真实页面中确定性地验证"发射消耗库存 / 库存耗尽拒绝发射 / 经济tick补给"三段闭环，
 * 而不受经济补给节奏与武器冷却时间的相互干扰。
 */
export function prepareLauncherStockpileScenarioForTest(gameData, input = {}) {
    const sandbox = gameData?.totalWarSandbox;
    if (!sandbox?.entities?.byId) {
        return { ok: false, reason: 'totalWarSandbox entities are not available' };
    }

    const entityIds = Array.isArray(input.entityIds)
        ? input.entityIds.filter(Boolean)
        : [input.entityId].filter(Boolean);
    if (entityIds.length === 0) {
        return { ok: false, reason: 'no launcher entity ids provided' };
    }

    const missingEntityIds = entityIds.filter((candidateId) => !sandbox.entities.byId[candidateId]);
    if (missingEntityIds.length > 0) {
        return { ok: false, reason: `launcher entities not available: ${missingEntityIds.join(', ')}`, entityIds };
    }

    const stockpile = Number.isFinite(Number(input.stockpile))
        ? Math.max(0, Math.floor(Number(input.stockpile)))
        : 0;
    const gameState = typeof structuredClone === 'function'
        ? structuredClone(gameData)
        : JSON.parse(JSON.stringify(gameData));
    entityIds.forEach((candidateId) => {
        const targetEntity = gameState.totalWarSandbox.entities.byId[candidateId];
        targetEntity.metadata = {
            ...(targetEntity.metadata || {}),
            missileStockpile: stockpile,
        };
    });

    // 可选：同时清空该势力 settlement 的弹药库存，阻断经济 tick 补弹。
    // 不这样做时，等待发射结算期间的经济 tick 会把空仓发射平台补满，
    // 使"无弹不能发射"无法被稳定验证。
    // 可选：调整该势力 settlement 的弹药库存。
    // zeroSettlementAmmunition 清零用于验证空仓；settlementAmmunition 指定值用于验证经济 tick 补满。
    // 不这样做时，等待发射结算期间的经济 tick 会改变库存，使断言无法稳定复现。
    const adjustedSettlementIds = [];
    const shouldAdjustAmmunition = input.zeroSettlementAmmunition
        || Number.isFinite(Number(input.settlementAmmunition));
    if (shouldAdjustAmmunition) {
        const factionId = input.factionId
            ?? gameState.totalWarSandbox.entities.byId[entityIds[0]]?.factionId
            ?? null;
        const ammunitionValue = Number.isFinite(Number(input.settlementAmmunition))
            ? Math.max(0, Number(input.settlementAmmunition))
            : 0;
        Object.values(gameState.totalWarSandbox.settlements?.byId || {}).forEach((settlement) => {
            if (factionId && settlement?.factionId !== factionId) {
                return;
            }

            settlement.storage = {
                ...(settlement.storage || {}),
                [RESOURCE_TYPES.MISSILE_AMMUNITION]: ammunitionValue,
            };
            adjustedSettlementIds.push(settlement.id);
        });
    }

    return {
        ok: true,
        entityIds,
        gameState,
        stockpile,
        territoryId: gameState.totalWarSandbox.entities.byId[entityIds[0]]?.territoryId ?? null,
        adjustedSettlementCount: adjustedSettlementIds.length,
    };
}
