/**
 * @file realtimeSandboxGodMode.js
 * @description AI 沙盒与玩家通用上帝模式干预引擎：支持任意编制投放、设施扩建、现代物资/财政/人口/民心注入、主权划转与全球事件触发/解除。
 */

import { getCrisisProfile, createActiveCrisisState } from '../../game/crisisCatalog.js';
import { RESOURCE_TYPE_VALUES } from '../../game/economyResourceCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    createWorldEntity,
    isTotalWarSandboxStateReady,
    normalizeTotalWarSandboxState,
    resolveEntityCategory,
    updateWorldEntityInIndexes,
} from '../../game/totalWarSandboxSchema.js';
import { buildFormationDisplayLabel, getFormationProfile } from '../../game/formations/formationCatalog.js';
import { FORMATION_STANCES } from '../../game/formations/formationManagement.js';
import { syncTerritoryArmyFromLiveFormations } from '../../game/formations/formationApRules.js';
import { applyCampaignFacilityConstruction } from '../../game/formations/missionFormationAdapter.js';
import { reassignCapitalIfLost } from '../../game/combat/frontlineEvacuation.js';
import {
    STRATEGIC_INTERCEPTOR_DEFAULT_AMMO,
    STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE,
} from '../../game/strategicCoverage.js';
import { markPendingRenderEntityDelta } from '../renderDeltaTracker.js';
import { PLAYER_DEPLOY_LOCAL_POSITIONS } from './realtimeConstants.js';
import { cloneStateForDecision, finalizeDecisionRenderRoot } from './realtimeStateSnapshots.js';
import { ensureRealtimeState, updateFactionTotals } from './realtimeState.js';
import { queueWorldEvent, refreshHotspots } from './realtimeWorldEvents.js';
import { CIVIC_ROAD_TOOL, CIVIC_SITE_TYPES, CIVIC_UNIT_PRICE } from './civilSandboxPlacement.js';
import { ensureBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../game/broadcastBubbles.js';
import { CHRONICLE_CATEGORIES, recordChronicleMilestone } from '../../game/matchChronicleAnalytics.js';
import {
    cloneTacticalTilesForMutation,
    hasTacticalTileMap,
    syncMacroStatesFromTacticalTiles,
} from '../../game/tactical/tacticalTileState.js';
import { ensureFormationTileAnchors } from '../../game/tactical/tacticalTilePathfinding.js';
import { buildHexRailCorridors } from '../../game/campaignMap/hexPathing.js';
import { BATTLEFIELD_ROLES } from '../../game/battlefield/battlefieldCatalog.js';
import { findNearestSeaPoint } from '../../game/battlefield/continuousPathfinding.js';
import { querySovereigntyAtPlane } from '../../game/sovereignty/sovereigntyField.js';
import { normalizeSiteKind } from '../../game/sovereignty/worldSiteCatalog.js';
import { applyPixelSandboxWorldEdit, SANDBOX_WORLD_ACTIONS } from './realtimeSandboxWorldEditor.js';
import { getPixelModeledUnitName, isPixelFormationProfile, PIXEL_GROUND_FORMATION_ERROR, toPixelModeledUnit } from '../../game/formations/pixelFormationRules.js';

export const SANDBOX_INJECTION_KINDS = Object.freeze({
    FORMATION: 'formation',
    BUILDING: 'building',
    RESOURCE: 'resource',
    TERRITORY_OWNER: 'territory_owner',
    CRISIS: 'crisis',
    WORLD_EDIT: 'world_edit',
});

export const SANDBOX_TARGET_MODES = Object.freeze({
    AUTO: '__TERRITORY_OWNER__',
    NEUTRAL: '__NEUTRAL__',
});

export const SANDBOX_RESOURCE_TYPES = Object.freeze({
    ALL_SUPPLIES: 'all_supplies',
    MONEY: 'money',
    COMPUTING_POWER: 'computing_power',
    SATISFACTION: 'satisfaction',
    POPULATION: 'population',
});

const GOD_MODE_FORMATION_COUNT_MAX = 20;
const GOD_MODE_BUILDING_COUNT_MAX = 10;
const GOD_MODE_RESOURCE_COUNT_MAX = 20;
const MODERN_RESOURCE_SET = new Set(RESOURCE_TYPE_VALUES);
const GROUND_DEPLOY_ROLE = Object.freeze({
    infantry: BATTLEFIELD_ROLES.RIFLEMAN,
    militia: BATTLEFIELD_ROLES.MILITIA,
    tank: BATTLEFIELD_ROLES.TANK,
    armored_car: BATTLEFIELD_ROLES.ARTILLERY,
    engineer: BATTLEFIELD_ROLES.PIONEER,
    recon: BATTLEFIELD_ROLES.ARCHER,
});

function clampCount(raw, max) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return 1;
    return Math.max(1, Math.min(max, Math.floor(num)));
}

function sanitizeIdPart(value) {
    return String(value || 'unknown')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'unknown';
}

function nextSandboxEntityId(state, territoryId, entityType) {
    state.realtime = state.realtime || {};
    state.realtime.nextPlayerEntityId = state.realtime.nextPlayerEntityId ?? 1;

    let entityId = '';
    do {
        const next = state.realtime.nextPlayerEntityId;
        state.realtime.nextPlayerEntityId = next + 1;
        entityId = `sandbox:${sanitizeIdPart(territoryId)}:${sanitizeIdPart(entityType)}:${String(next).padStart(5, '0')}`;
    } while (state.totalWarSandbox?.entities?.byId?.[entityId]);

    return entityId;
}

function ensureMutableTerritory(state, territoryId) {
    if (!territoryId || !state?.territories?.[territoryId]) return null;
    const prev = state.territories[territoryId];
    const cloned = {
        ...prev,
        army: prev.army ? { ...prev.army } : { regulars: 0, militia: 0 },
        ...(prev.facilities && typeof prev.facilities === 'object' ? { facilities: { ...prev.facilities } } : {}),
    };
    state.territories[territoryId] = cloned;
    return cloned;
}

function cloneOwnedTerritoriesForFaction(state, factionId) {
    if (!factionId || !state?.territories) return;
    Object.keys(state.territories).forEach((tid) => {
        if (state.territories[tid]?.owner === factionId) {
            ensureMutableTerritory(state, tid);
        }
    });
}

function resolveRequestedFactionId(state, territory, requestedFactionId) {
    if (requestedFactionId === SANDBOX_TARGET_MODES.NEUTRAL || requestedFactionId === null) {
        return null;
    }
    if (
        requestedFactionId
        && requestedFactionId !== SANDBOX_TARGET_MODES.AUTO
        && state.factions?.[requestedFactionId]
    ) {
        return requestedFactionId;
    }
    if (territory?.owner && state.factions?.[territory.owner]) {
        return territory.owner;
    }
    return null;
}

function finalizeSandboxResult(state, feedback) {
    const normalizedFeedback = {
        ...feedback,
        occurredAtMs: state.simulationTimeMs ?? 0,
    };
    state.lastSandboxFeedback = normalizedFeedback;
    if (state.totalWarSandbox?.render) {
        state.totalWarSandbox.render._tickTerritoryChanged = true;
        state.totalWarSandbox.render._tickSettlementChanged = true;
    }
    updateFactionTotals(state);
    refreshHotspots(state);
    finalizeDecisionRenderRoot(state);
    return state;
}

function handleFormationInjection(state, payload, territory) {
    if (!territory) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.FORMATION,
            error: '目标领土不存在',
            summary: '目标领土不存在，无法投放军队。',
        });
    }

    const entityType = payload.entityType;
    const category = resolveEntityCategory(entityType);
    if (!category || category === 'building') {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.FORMATION,
            error: `不支持的编制实体类型：${entityType}`,
            summary: `不支持的编制实体类型：${entityType}`,
            territoryId: territory.id,
        });
    }

    const count = clampCount(payload.count ?? payload.entityCount, GOD_MODE_FORMATION_COUNT_MAX);
    const explicitFaction = (
        payload.targetFactionId
        && payload.targetFactionId !== SANDBOX_TARGET_MODES.AUTO
        && payload.targetFactionId !== SANDBOX_TARGET_MODES.NEUTRAL
        && state.factions?.[payload.targetFactionId]
    )
        ? payload.targetFactionId
        : null;
    const targetFactionId = resolveRequestedFactionId(state, territory, payload.targetFactionId);
    const profile = getFormationProfile(entityType);
    if (state.pixelSandboxEnabled && (!isPixelFormationProfile(getFormationProfile(entityType, { strict: true })) || !targetFactionId)) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.FORMATION,
            error: targetFactionId ? PIXEL_GROUND_FORMATION_ERROR : '请选择空海或战略单位的所属势力。',
        });
    }
    let formationPoint = null;
    if (state.pixelSandboxEnabled && Number.isFinite(payload.planeX) && Number.isFinite(payload.planeY)) {
        formationPoint = profile?.domain === 'naval'
            ? findNearestSeaPoint(state.campaignMap, payload.planeX, payload.planeY)
            : [payload.planeX, payload.planeY];
        if (!formationPoint) return finalizeSandboxResult(state, { ok: false, kind: SANDBOX_INJECTION_KINDS.FORMATION, error: '舰船需要临近可通航的水域。' });
    }

    // 若投放到中立区且未显式指定势力（或指定中立），扩充地方中立守军兵力
    if (!targetFactionId) {
        const addedMilitia = (profile?.baseStrength ?? 5000) * count;
        territory.army.militia = (Number(territory.army?.militia) || 0) + addedMilitia;
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.FORMATION,
            territoryId: territory.id,
            factionId: null,
            count,
            summary: `${territory.name ?? territory.id} 已补充中立守军 +${addedMilitia.toLocaleString()}`,
        });
    }

    // 显式指定某势力向无主中立领土投兵时，自动让该势力接管地块与定居点以便参战和补给
    const sandbox = state.totalWarSandbox;
    const settlementId = sandbox.settlements?.byTerritoryId?.[territory.id];
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (explicitFaction && !territory.owner) {
        territory.owner = explicitFaction;
        if (settlement) {
            settlement.factionId = explicitFaction;
        }
        const faction = state.factions?.[explicitFaction];
        if (faction) {
            faction.isDefeated = false;
        }
    }

    const existingCount = sandbox.entities.byTerritoryId?.[territory.id]?.length ?? 0;
    const deployedIds = [];
    for (let index = 0; index < count; index += 1) {
        const [localX, localY] = PLAYER_DEPLOY_LOCAL_POSITIONS[
            (existingCount + index) % PLAYER_DEPLOY_LOCAL_POSITIONS.length
        ];
        const ord = existingCount + index + 1;
        let entity = createWorldEntity({
            id: nextSandboxEntityId(state, territory.id, entityType),
            type: entityType,
            factionId: targetFactionId,
            territoryId: territory.id,
            ...(profile ? { hp: profile.hp, maxHp: profile.hp } : {}),
            position: {
                longitude: territory.longitude,
                latitude: territory.latitude,
                localX,
                localY,
            },
            createdAtMs: state.simulationTimeMs ?? 0,
            metadata: {
                source: 'sandbox_god_mode',
                directAction: true,
                deployedAtMs: state.simulationTimeMs ?? 0,
                ...(profile ? {
                    isFormation: true,
                    formationBranch: profile.id,
                    formationName: buildFormationDisplayLabel(ord, profile, 'zh'),
                    formationEnName: buildFormationDisplayLabel(ord, profile, 'en'),
                    formationCode: `${ord}${profile.codePrefix}`,
                    ap: profile.maxAp,
                    maxAp: profile.maxAp,
                    representedCount: profile.baseStrength,
                    role: profile.role,
                    stance: FORMATION_STANCES.DEFEND,
                } : {}),
            },
        });
        if (state.pixelSandboxEnabled) entity = toPixelModeledUnit(entity);
        if (formationPoint) entity.spatial = { planeX: formationPoint[0], planeY: formationPoint[1] };
        sandbox.entities.byId[entity.id] = entity;
        updateWorldEntityInIndexes(sandbox.entities, null, entity);
        markPendingRenderEntityDelta(sandbox.render, entity.id);
        deployedIds.push(entity.id);
    }

    syncTerritoryArmyFromLiveFormations(state, territory.id);
    const factionName = state.factions?.[targetFactionId]?.name ?? targetFactionId;
    const unitLabel = state.pixelSandboxEnabled ? getPixelModeledUnitName(profile, 'zh') : (profile?.zhTitle ?? entityType);
    return finalizeSandboxResult(state, {
        ok: true,
        kind: SANDBOX_INJECTION_KINDS.FORMATION,
        territoryId: territory.id,
        factionId: targetFactionId,
        count,
        entityIds: deployedIds,
        summary: `已在 ${territory.name ?? territory.id} 为 ${factionName} 投放 ${unitLabel} x${count}`,
    });
}

function handleBuildingInjection(state, payload, territory) {
    if (!territory) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.BUILDING,
            error: '目标领土不存在',
            summary: '目标领土不存在，无法建造设施。',
        });
    }

    const buildingType = payload.buildingType || payload.entityType;
    const count = clampCount(payload.count, GOD_MODE_BUILDING_COUNT_MAX);

    if (buildingType === 'rail') {
        territory.hasRail = true;
        territory.rail_level = (Number(territory.rail_level) || 0) + count;
        const cmap = state.campaignMap;
        if (cmap?.tilesById && cmap?.regionsById?.[territory.id] && !Object.isFrozen(cmap)) {
            const adj = cmap.adjacencyById?.[territory.id] || [];
            const existingRails = Array.isArray(cmap.rails) ? [...cmap.rails] : [];
            const existingPairs = new Set(existingRails.map((r) => r.pairKey));
            let addedLinks = 0;
            for (let i = 0; i < adj.length && addedLinks < 2; i += 1) {
                const nbId = adj[i];
                const pk = territory.id < nbId ? `${territory.id}|${nbId}` : `${nbId}|${territory.id}`;
                if (existingPairs.has(pk)) continue;
                existingPairs.add(pk);
                existingRails.push({ fromId: territory.id, toId: nbId, pairKey: pk });
                addedLinks += 1;
            }
            if (addedLinks > 0) {
                const hexRailData = buildHexRailCorridors({
                    regionsById: cmap.regionsById,
                    tilesById: cmap.tilesById,
                    tileAdjacencyById: cmap.tileAdjacencyById || {},
                    rails: existingRails,
                    maxRailHops: 28,
                });
                const railEdgeSet = new Set(hexRailData.railTileEdgeKeys);
                const validPairs = new Set(hexRailData.railPairKeys);
                cmap.rails = hexRailData.rails;
                cmap.railPairKeys = hexRailData.railPairKeys;
                cmap.railTileEdgeKeys = hexRailData.railTileEdgeKeys;
                cmap.railTileIds = hexRailData.railTileIds;
                (cmap.tileBorders || []).forEach((tb) => { tb.isRail = railEdgeSet.has(tb.pairKey); });
                (cmap.borders || []).forEach((b) => { b.isRail = validPairs.has(b.pairKey); });
            }
        }
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.BUILDING,
            territoryId: territory.id,
            factionId: territory.owner ?? null,
            count,
            summary: `${territory.name ?? territory.id} 战略铁路网升级 +${count} 级（当前 Lv.${territory.rail_level}）`,
        });
    }

    let applied = false;
    for (let i = 0; i < count; i += 1) {
        if (applyCampaignFacilityConstruction(state, { targetTerritoryId: territory.id }, buildingType)) {
            applied = true;
        }
    }
    if (!applied) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.BUILDING,
            territoryId: territory.id,
            error: `不支持的设施类型：${buildingType}`,
            summary: `不支持的设施类型：${buildingType}`,
        });
    }

    // 防空网/导弹阵地新扩建后自动补满初始备弹，保证可立即投入作战
    const sandbox = state.totalWarSandbox;
    if (buildingType === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE || buildingType === BUILDING_ENTITY_TYPES.MISSILE_SILO) {
        const anchorId = `facility_anchor:${territory.id}:${buildingType}`;
        const prevAnchor = sandbox.entities?.byId?.[anchorId];
        if (prevAnchor) {
            const level = Math.max(1, Number(prevAnchor.metadata?.facilityLevel) || count);
            const nextMeta = { ...(prevAnchor.metadata || {}) };
            if (buildingType === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE) {
                nextMeta.interceptorAmmo = Math.max(
                    Number(nextMeta.interceptorAmmo) || 0,
                    STRATEGIC_INTERCEPTOR_DEFAULT_AMMO * level,
                );
            } else {
                nextMeta.missileStockpile = Math.max(
                    Number(nextMeta.missileStockpile) || 0,
                    STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE * level,
                );
            }
            const nextAnchor = { ...prevAnchor, metadata: nextMeta };
            sandbox.entities.byId[anchorId] = nextAnchor;
            updateWorldEntityInIndexes(sandbox.entities, prevAnchor, nextAnchor);
            markPendingRenderEntityDelta(sandbox.render, anchorId);
        }
    }

    return finalizeSandboxResult(state, {
        ok: true,
        kind: SANDBOX_INJECTION_KINDS.BUILDING,
        territoryId: territory.id,
        factionId: territory.owner ?? null,
        count,
        summary: `${territory.name ?? territory.id} 已增建 ${SANDBOX_BUILDING_LABELS[buildingType] || buildingType} x${count}`,
    });
}

const SANDBOX_BUILDING_LABELS = Object.freeze({
    [BUILDING_ENTITY_TYPES.MILITARY_FACTORY]: '兵工厂',
    [BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY]: '民工厂',
    [BUILDING_ENTITY_TYPES.SUPPLY_DEPOT]: '补给枢纽',
    [BUILDING_ENTITY_TYPES.FORTIFICATION]: '永备工事',
    [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE]: '防空网',
    [BUILDING_ENTITY_TYPES.MISSILE_SILO]: '导弹阵地',
    [BUILDING_ENTITY_TYPES.AIRBASE]: '空军基地',
    [BUILDING_ENTITY_TYPES.NAVAL_BASE]: '军港',
    [BUILDING_ENTITY_TYPES.SERVER_NODE]: '算力节点',
    [BUILDING_ENTITY_TYPES.PROPAGANDA_TOWER]: '宣传广播塔',
});

function handleResourceInjection(state, payload, territory) {
    if (!territory) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            error: '目标领土不存在',
            summary: '目标领土不存在，无法注入物资或资源。',
        });
    }

    const resourceType = payload.resourceType;
    if (state.pixelSandboxEnabled && resourceType === SANDBOX_RESOURCE_TYPES.POPULATION) {
        return finalizeSandboxResult(state, { ok: false, kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            error: '沙盘人口按活体统计，请通过单位工具投放或移除平民。' });
    }
    const count = clampCount(payload.count, GOD_MODE_RESOURCE_COUNT_MAX);
    const sandbox = state.totalWarSandbox;
    const settlementId = sandbox.settlements?.byTerritoryId?.[territory.id];
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    const econSummary = settlementId ? sandbox.economy?.bySettlementId?.[settlementId] : null;
    const targetFactionId = resolveRequestedFactionId(state, territory, payload.targetFactionId);
    const faction = targetFactionId ? state.factions?.[targetFactionId] : null;

    if (payload.resourceEditMode === 'set' || payload.resourceEditMode === 'delta') {
        const amount = Number(payload.amount);
        if (payload.amount == null || payload.amount === '' || !Number.isFinite(amount)) {
            return finalizeSandboxResult(state, { ok: false, kind: SANDBOX_INJECTION_KINDS.RESOURCE, error: '请输入有效的资源数值。' });
        }
        const next = (previous, max = Number.MAX_SAFE_INTEGER, min = 0) => Math.min(max, Math.max(min, Math.round(
            payload.resourceEditMode === 'set' ? amount : (Number(previous) || 0) + amount,
        )));
        let value;
        if (resourceType === SANDBOX_RESOURCE_TYPES.MONEY && faction) {
            value = faction.money = next(faction.money, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER);
        } else if (resourceType === SANDBOX_RESOURCE_TYPES.COMPUTING_POWER && faction) {
            value = faction.computing_power = next(faction.computing_power);
        } else if (resourceType === SANDBOX_RESOURCE_TYPES.SATISFACTION) {
            value = territory.satisfaction = next(territory.satisfaction, 100);
        } else if (resourceType === SANDBOX_RESOURCE_TYPES.POPULATION) {
            value = territory.population = next(territory.population);
            if (settlement) settlement.population = value;
        } else if (settlement && (MODERN_RESOURCE_SET.has(resourceType) || resourceType === SANDBOX_RESOURCE_TYPES.ALL_SUPPLIES)) {
            const keys = resourceType === SANDBOX_RESOURCE_TYPES.ALL_SUPPLIES ? RESOURCE_TYPE_VALUES : [resourceType];
            settlement.storage = { ...settlement.storage };
            for (const key of keys) settlement.storage[key] = next(settlement.storage[key]);
            value = settlement.storage[keys[0]];
        } else {
            return finalizeSandboxResult(state, { ok: false, kind: SANDBOX_INJECTION_KINDS.RESOURCE, error: '此资源需要匹配的势力或定居点。' });
        }
        return finalizeSandboxResult(state, { ok: true, kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType, territoryId: territory.id,
            factionId: targetFactionId, value, summary: resourceType === SANDBOX_RESOURCE_TYPES.ALL_SUPPLIES
                ? `${territory.name} 各项物资库存已调整。` : `${territory.name} 资源数值已设为 ${value.toLocaleString()}。` });
    }

    if (resourceType === SANDBOX_RESOURCE_TYPES.ALL_SUPPLIES) {
        const gain = 180 * count;
        if (settlement) {
            settlement.storage = { ...(settlement.storage || {}) };
            RESOURCE_TYPE_VALUES.forEach((key) => {
                settlement.storage[key] = (Number(settlement.storage[key]) || 0) + gain;
            });
            settlement.resourceShortages = {};
        }
        if (econSummary) {
            econSummary.shortages = {};
        }
        territory.supply = Math.min(999, (Number(territory.supply) || 0) + 120 * count);
        territory.has_supply_shortage = false;
        territory.supply_shortage_severity = 0;
        territory.is_supplied = true;
        // 同步补充该地块内防空阵地与导弹发射载具弹药库
        (sandbox.entities?.byTerritoryId?.[territory.id] || []).forEach((eid) => {
            const entity = sandbox.entities.byId?.[eid];
            if (!entity) return;
            if (entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE || entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO || entity.type === 'mobile_missile_launcher') {
                const nextEntity = {
                    ...entity,
                    metadata: {
                        ...(entity.metadata || {}),
                        ...(entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE
                            ? { interceptorAmmo: Math.max(Number(entity.metadata?.interceptorAmmo) || 0, STRATEGIC_INTERCEPTOR_DEFAULT_AMMO * 2) }
                            : { missileStockpile: Math.max(Number(entity.metadata?.missileStockpile) || 0, STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE * 2) }),
                    },
                };
                sandbox.entities.byId[eid] = nextEntity;
                updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
                markPendingRenderEntityDelta(sandbox.render, eid);
            }
        });
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            territoryId: territory.id,
            factionId: targetFactionId,
            count,
            summary: `${territory.name ?? territory.id} 全物资储备 +${gain} 并解除补给短缺`,
        });
    }

    if (MODERN_RESOURCE_SET.has(resourceType)) {
        const gain = 150 * count;
        if (settlement) {
            settlement.storage = {
                ...(settlement.storage || {}),
                [resourceType]: (Number(settlement.storage?.[resourceType]) || 0) + gain,
            };
            if (settlement.resourceShortages) {
                const nextShortages = { ...settlement.resourceShortages };
                delete nextShortages[resourceType];
                settlement.resourceShortages = nextShortages;
            }
        }
        if (econSummary?.shortages) {
            const nextEconShortages = { ...econSummary.shortages };
            delete nextEconShortages[resourceType];
            econSummary.shortages = nextEconShortages;
        }
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            territoryId: territory.id,
            factionId: targetFactionId,
            count,
            summary: `${territory.name ?? territory.id} ${resourceType} +${gain}`,
        });
    }

    if (resourceType === SANDBOX_RESOURCE_TYPES.MONEY) {
        if (!faction) {
            return finalizeSandboxResult(state, {
                ok: false,
                kind: SANDBOX_INJECTION_KINDS.RESOURCE,
                territoryId: territory.id,
                error: '中立领土无法注入势力资金，请在工具栏先选择目标势力',
                summary: '请先选择目标势力后再注入资金。',
            });
        }
        const gain = 1000 * count;
        faction.money = Math.round((Number(faction.money) || 0) + gain);
        faction.consecutiveDeficitTicks = 0;
        faction.lastUpkeepDeficit = 0;
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            territoryId: territory.id,
            factionId: faction.id,
            count,
            summary: `${faction.name ?? faction.id} 资金 +$${gain}`,
        });
    }

    if (resourceType === SANDBOX_RESOURCE_TYPES.COMPUTING_POWER) {
        if (!faction) {
            return finalizeSandboxResult(state, {
                ok: false,
                kind: SANDBOX_INJECTION_KINDS.RESOURCE,
                territoryId: territory.id,
                error: '中立领土无法注入势力算力，请先选择目标势力',
                summary: '请先选择目标势力后再注入算力。',
            });
        }
        const gain = 150 * count;
        faction.computing_power = Math.round((Number(faction.computing_power) || 0) + gain);
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            territoryId: territory.id,
            factionId: faction.id,
            count,
            summary: `${faction.name ?? faction.id} 算力 +${gain} CP`,
        });
    }

    if (resourceType === SANDBOX_RESOURCE_TYPES.SATISFACTION) {
        const gain = 25 * count;
        territory.satisfaction = Math.min(100, Math.round((Number(territory.satisfaction) || 0) + gain));
        territory.unrest_ticks = 0;
        territory.is_suppressed = false;
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            territoryId: territory.id,
            factionId: territory.owner ?? null,
            count,
            summary: `${territory.name ?? territory.id} 民心提升至 ${territory.satisfaction}%`,
        });
    }

    if (resourceType === SANDBOX_RESOURCE_TYPES.POPULATION) {
        const gain = 250000 * count;
        territory.population = Math.max(50000, Math.round((Number(territory.population) || 0) + gain));
        if (settlement) {
            settlement.population = territory.population;
        }
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.RESOURCE,
            territoryId: territory.id,
            factionId: territory.owner ?? null,
            count,
            summary: `${territory.name ?? territory.id} 人口 +${gain.toLocaleString()}`,
        });
    }

    return finalizeSandboxResult(state, {
        ok: false,
        kind: SANDBOX_INJECTION_KINDS.RESOURCE,
        territoryId: territory.id,
        error: `未知资源类型：${resourceType}`,
        summary: `未知资源类型：${resourceType}`,
    });
}

function handleTerritoryOwnerChange(state, payload, territory) {
    if (!territory) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.TERRITORY_OWNER,
            error: '目标领土不存在',
            summary: '目标领土不存在，无法调整归属。',
        });
    }

    const prevOwner = territory.owner ?? null;
    const requested = payload.targetFactionId;
    const nextOwner = (
        requested === SANDBOX_TARGET_MODES.NEUTRAL
        || requested === SANDBOX_TARGET_MODES.AUTO
        || !requested
    )
        ? null
        : (state.factions?.[requested] ? requested : null);

    if (prevOwner) {
        cloneOwnedTerritoriesForFaction(state, prevOwner);
    }

    const updatedTerritory = state.territories[territory.id];
    updatedTerritory.owner = nextOwner;
    updatedTerritory.unrest_ticks = 0;
    updatedTerritory.is_suppressed = false;
    if (!nextOwner) {
        updatedTerritory.is_capital = false;
    }

    const sandbox = state.totalWarSandbox;
    const settlementId = sandbox.settlements?.byTerritoryId?.[territory.id];
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (settlement) {
        settlement.factionId = nextOwner;
    }

    if (sandbox.occupation?.byTerritoryId?.[territory.id]) {
        sandbox.occupation = {
            ...sandbox.occupation,
            byTerritoryId: {
                ...sandbox.occupation.byTerritoryId,
                [territory.id]: {
                    ...sandbox.occupation.byTerritoryId[territory.id],
                    ownerId: nextOwner,
                    contested: false,
                    invaders: {},
                },
            },
        };
    }

    if (prevOwner && prevOwner !== nextOwner) {
        reassignCapitalIfLost(state, prevOwner);
    }

    if (nextOwner) {
        const faction = state.factions?.[nextOwner];
        if (faction) {
            faction.isDefeated = false;
        }
        const hasCapital = Object.values(state.territories).some((t) => t?.owner === nextOwner && t.is_capital);
        if (!hasCapital) {
            updatedTerritory.is_capital = true;
        }
    }

    // 六角格战术微地块模式：同步整省全部微地块主权与清除旧交火态，避免地图画布与大省主权脱节
    if (hasTacticalTileMap(state)) {
        const reg = state.campaignMap?.regionsById?.[territory.id];
        if (reg?.tileIds?.length) {
            const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
            reg.tileIds.forEach((tid) => {
                tt.ownerByTileId[tid] = nextOwner;
                delete tt.combatByTileId[tid];
            });
            tt.revision = (Number(tt.revision) || 0) + 1;
            tt.ownerRevision = (Number(tt.ownerRevision) || 0) + 1;
            tt.combatRevision = (Number(tt.combatRevision) || 0) + 1;
            state.tacticalTiles = tt;
            ensureFormationTileAnchors(state);
            syncMacroStatesFromTacticalTiles(state, state.simulationTimeMs ?? 0);
        }
    }

    const ownerName = nextOwner ? (state.factions?.[nextOwner]?.name ?? nextOwner) : '中立区';
    return finalizeSandboxResult(state, {
        ok: true,
        kind: SANDBOX_INJECTION_KINDS.TERRITORY_OWNER,
        territoryId: territory.id,
        factionId: nextOwner,
        summary: `${updatedTerritory.name ?? territory.id} 主权已划归 ${ownerName}`,
    });
}

function handleCrisisTrigger(state, payload) {
    const crisisType = payload.crisisType;
    const nowMs = state.simulationTimeMs ?? 0;

    if (!crisisType || crisisType === 'CLEAR') {
        if (payload.removeZombies && state.pixelSandboxEnabled) {
            const sim = ensureBattlefieldSimulation(state);
            if (sim) {
                for (let i = 0; i < sim.capacity; i += 1) {
                    if (sim.alive[i] && sim.role[i] === BATTLEFIELD_ROLES.ZOMBIE) sim.killUnit(i);
                    sim.infectionBites[i] = 0;
                }
                sim.refreshAfterSandboxEdit(state);
            }
            if (state.activeCrisis?.id !== 'ZOMBIE_OUTBREAK') {
                return finalizeSandboxResult(state, {
                    ok: true,
                    kind: SANDBOX_INJECTION_KINDS.CRISIS,
                    summary: '已清除战场上的丧尸和感染。',
                });
            }
        }
        const prevName = state.activeCrisis?.name || state.activeCrisis?.id || '当前危机';
        state.activeCrisis = null;
        if (state.realtime) {
            state.realtime.lastCrisisEndedAtMs = nowMs;
        }
        queueWorldEvent(state, {
            category: 'economy',
            severity: 'info',
            dedupeKey: `sandbox_crisis_cleared:${nowMs}`,
            watchPriority: 64,
            title: `危机已解除：${prevName}`,
            summary: `沙盒干预已提前结束「${prevName}」。`,
            occurredAtMs: nowMs,
        });
        return finalizeSandboxResult(state, {
            ok: true,
            kind: SANDBOX_INJECTION_KINDS.CRISIS,
            summary: payload.removeZombies ? '已结束丧尸事件，清除战场上的丧尸和感染。' : `已解除 ${prevName}`,
        });
    }

    const profile = getCrisisProfile(crisisType);
    if (!profile) {
        return finalizeSandboxResult(state, {
            ok: false,
            kind: SANDBOX_INJECTION_KINDS.CRISIS,
            error: `未知全球事件剧本：${crisisType}`,
            summary: `未知全球事件剧本：${crisisType}`,
        });
    }

    const created = createActiveCrisisState(profile.id, nowMs, {
        ...(Number.isFinite(Number(payload.duration)) && Number(payload.duration) > 0
            ? { duration: Math.round(Number(payload.duration)), turns_left: Math.round(Number(payload.duration)) }
            : {}),
    });
    state.activeCrisis = created;
    if (profile.id === 'ZOMBIE_OUTBREAK' && state.pixelSandboxEnabled) {
        const bfSim = ensureBattlefieldSimulation(state);
        bfSim?.triggerZombieOutbreak?.(state, { createCrisisState: false, ratio: payload.ratio, minCount: payload.minCount, maxCount: payload.maxCount });
        if (bfSim) state.battlefieldSummary = bfSim.buildSummarySnapshot();
    }
    const anchorT = Object.values(state.territories || {}).find((t) => t?.owner && t?.is_capital)
        || Object.values(state.territories || {}).find((t) => t?.id);
    recordChronicleMilestone(state, {
        dedupeKey: `crisis:${created.id}:${nowMs}`,
        category: CHRONICLE_CATEGORIES.CRISIS,
        severity: created.severity === 'info' ? 'info' : 'warning',
        title: `全球事件触发：${created.name}`,
        summary: created.description,
        territoryId: anchorT?.id ?? null,
        timeMs: nowMs,
    });
    if (anchorT?.id) {
        recordBroadcastBubble(state, {
            factionId: anchorT.owner ?? null,
            territoryId: anchorT.id,
            category: BROADCAST_CATEGORIES.CRISIS,
            priority: 94,
            title: `全球事件：${created.name}`,
            text: created.description,
            createdAtMs: nowMs,
        });
    }
    queueWorldEvent(state, {
        category: 'economy',
        severity: created.severity === 'info' ? 'info' : 'warning',
        dedupeKey: `sandbox_crisis:${created.id}:${nowMs}`,
        watchPriority: 94,
        title: `全球事件触发：${created.name}`,
        summary: created.description,
        occurredAtMs: nowMs,
    });
    return finalizeSandboxResult(state, {
        ok: true,
        kind: SANDBOX_INJECTION_KINDS.CRISIS,
        summary: `已触发全球剧本：${created.name}（持续 ${created.duration} 周期）`,
    });
}

export function applySandboxGodModeInjection(currentState, payload = {}) {
    if (!currentState) return currentState;
    const state = cloneStateForDecision(currentState);
    ensureRealtimeState(state);
    state.territories = { ...(state.territories || {}) };
    state.totalWarSandbox = isTotalWarSandboxStateReady(state.totalWarSandbox)
        ? state.totalWarSandbox
        : normalizeTotalWarSandboxState(state.totalWarSandbox);

    const kind = payload.kind || (payload.entityType ? SANDBOX_INJECTION_KINDS.FORMATION : null);
    if (payload.placementMode === 'challenge' && (!state.pixelSandboxEnabled
        || ![SANDBOX_INJECTION_KINDS.WORLD_EDIT, SANDBOX_INJECTION_KINDS.BUILDING, SANDBOX_INJECTION_KINDS.FORMATION].includes(kind))) {
        return finalizeSandboxResult(state, { ok: false, kind, error: '计费投放仅用于当前沙盘的民生人员与设施。' });
    }
    if (kind === SANDBOX_INJECTION_KINDS.CRISIS) {
        return handleCrisisTrigger(state, payload);
    }

    const pointRegionId = Number.isFinite(payload.planeX) && Number.isFinite(payload.planeY) && state.pixelSandboxEnabled
        ? querySovereigntyAtPlane(state, payload.planeX, payload.planeY).regionId : null;
    const clickedRoadRegion = payload.action === CIVIC_ROAD_TOOL && state.worldSites?.byId?.[payload.siteId]?.regionId;
    let territoryId = clickedRoadRegion || pointRegionId || payload.territoryId;
    if (!territoryId && state.pixelSandboxEnabled && kind === SANDBOX_INJECTION_KINDS.FORMATION
        && getFormationProfile(payload.entityType, { strict: true })?.domain === 'naval'
        && Number.isFinite(payload.planeX) && Number.isFinite(payload.planeY)) {
        let nearest = Infinity;
        const requested = state.factions?.[payload.targetFactionId]?.id;
        for (const region of Object.values(state.campaignMap.regionsById)) {
            const owner = state.territories?.[region.id]?.owner;
            if (!region.isCoast || (requested && owner !== requested)) continue;
            const distance = (region.planeX - payload.planeX) ** 2 + (region.planeY - payload.planeY) ** 2;
            if (distance < nearest) { nearest = distance; territoryId = region.id; }
        }
    }
    let territory = territoryId ? ensureMutableTerritory(state, territoryId) : null;
    if (state.pixelSandboxEnabled) {
        let action = kind === SANDBOX_INJECTION_KINDS.WORLD_EDIT ? payload.action : null;
        if (kind === SANDBOX_INJECTION_KINDS.TERRITORY_OWNER) action = SANDBOX_WORLD_ACTIONS.TRANSFER_REGION;
        if (kind === SANDBOX_INJECTION_KINDS.BUILDING && normalizeSiteKind(payload.buildingType ?? payload.entityType)) {
            action = SANDBOX_WORLD_ACTIONS.PLACE_SITE;
        }
        const unitRole = payload.unitRole ?? GROUND_DEPLOY_ROLE[payload.entityType];
        if (kind === SANDBOX_INJECTION_KINDS.FORMATION && Number.isInteger(unitRole)) action = SANDBOX_WORLD_ACTIONS.PLACE_UNIT;
        if (typeof action === 'string') {
            if (!action.endsWith('_unit')) {
                for (const id of Object.keys(state.territories)) ensureMutableTerritory(state, id);
                territory = state.territories[territoryId] ?? null;
            }
            const changeOwner = action === SANDBOX_WORLD_ACTIONS.TRANSFER_REGION || action === SANDBOX_WORLD_ACTIONS.TRANSFER_SITE;
            const factionId = changeOwner
                ? state.factions?.[payload.targetFactionId]?.id ?? null
                : resolveRequestedFactionId(state, territory, payload.targetFactionId);
            const result = applyPixelSandboxWorldEdit(state, action, { ...payload, unitRole }, territory, factionId);
            const isCivicTool = action === CIVIC_ROAD_TOOL
                || (action === SANDBOX_WORLD_ACTIONS.PLACE_UNIT && Object.hasOwn(CIVIC_UNIT_PRICE, unitRole))
                || (action === SANDBOX_WORLD_ACTIONS.PLACE_SITE && CIVIC_SITE_TYPES.includes(payload.buildingType ?? payload.entityType));
            if (isCivicTool && result.ok) queueWorldEvent(state, {
                category: 'economy', severity: 'info', watchPriority: 5,
                title: action === CIVIC_ROAD_TOOL ? '民用货车生产已排队' : '民用沙盒操作已结算',
                summary: result.summary,
                factionIds: result.factionId ? [result.factionId] : [],
                territoryIds: territoryId ? [territoryId] : [],
                occurredAtMs: state.simulationTimeMs ?? 0,
                dedupeKey: ['civic_placement', action, result.siteId ?? result.unitUids?.[0], state.simulationTimeMs ?? 0].join(':'),
            });
            return finalizeSandboxResult(state, { kind, territoryId, ...result,
                ...(isCivicTool ? { civicPlacement: true, action, factionId:result.factionId ?? factionId,
                    placementMode:payload.placementMode === 'challenge'?'challenge':'creative' } : {}),
            });
        }
    }
    if (payload.placementMode === 'challenge') {
        return finalizeSandboxResult(state, { ok: false, kind, error: '所选类型不可用于计费民生投放。' });
    }
    if (kind === SANDBOX_INJECTION_KINDS.WORLD_EDIT) {
        return finalizeSandboxResult(state, { ok: false, kind, error: '请在动态像素沙盘使用此工具。' });
    }
    if (kind === SANDBOX_INJECTION_KINDS.BUILDING) {
        return handleBuildingInjection(state, payload, territory);
    }
    if (kind === SANDBOX_INJECTION_KINDS.RESOURCE) {
        return handleResourceInjection(state, payload, territory);
    }
    if (kind === SANDBOX_INJECTION_KINDS.TERRITORY_OWNER) {
        return handleTerritoryOwnerChange(state, payload, territory);
    }
    return handleFormationInjection(state, payload, territory);
}
