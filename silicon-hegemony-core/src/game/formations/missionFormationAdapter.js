/**
 * @file missionFormationAdapter.js
 * @description 将 Mission 系统与师级编制行动点（AP）及领地融合设施对接，保持原有调度内核不受污染。
 */

import { BUILDING_ENTITY_TYPES, ENTITY_STATES, updateWorldEntityInIndexes } from '../totalWarSandboxSchema.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import {
    canFormationAffordAp,
    consumeFormationAp,
    resolveFormationMissionApCost,
} from './formationApRules.js';
import { getTerritoryGeneral } from '../unifiedModifiers.js';
import { isAirFormation, isFormationEntity, isNavalFormation } from './formationCatalog.js';
import {
    FACILITY_KEYS,
    buildTerritoryFacilitiesSnapshot,
    buildTerritoryFacilityAnchors,
    syncSettlementIndustryFromFacilities,
    syncTerritoryFieldsFromFacilities,
} from './territoryFacilities.js';
import { ensureWorldSiteForTerritoryBuilding } from '../sovereignty/worldSites.js';

const BUILDING_TO_FACILITY_KEY = Object.freeze({
    [BUILDING_ENTITY_TYPES.COMMAND_CENTER]: FACILITY_KEYS.COMMAND_CENTER,
    [BUILDING_ENTITY_TYPES.MILITARY_FACTORY]: FACILITY_KEYS.MILITARY_FACTORY,
    [BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY]: FACILITY_KEYS.CIVILIAN_FACTORY,
    [BUILDING_ENTITY_TYPES.SUPPLY_DEPOT]: FACILITY_KEYS.SUPPLY_DEPOT,
    [BUILDING_ENTITY_TYPES.FORTIFICATION]: FACILITY_KEYS.FORTIFICATION,
    [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE]: FACILITY_KEYS.AIR_DEFENSE,
    [BUILDING_ENTITY_TYPES.MISSILE_SILO]: FACILITY_KEYS.MISSILE_SILO,
    [BUILDING_ENTITY_TYPES.AIRBASE]: FACILITY_KEYS.AIRBASE,
    [BUILDING_ENTITY_TYPES.NAVAL_BASE]: FACILITY_KEYS.NAVAL_BASE,
    [BUILDING_ENTITY_TYPES.SERVER_NODE]: FACILITY_KEYS.SERVER_NODE,
    [BUILDING_ENTITY_TYPES.PROPAGANDA_TOWER]: FACILITY_KEYS.PROPAGANDA_TOWER,
});

export function isCampaignFormationGame(state) {
    return Boolean(state?.campaignMap);
}

export function resolveCampaignMissionAssignment({
    state,
    sandbox,
    factionId,
    sourceTerritoryIds = [],
    targetTerritoryId = null,
    missionType,
    entityPolicy = {},
    defaultCandidates = [],
    isEligible = null,
}) {
    if (!isCampaignFormationGame(state)) {
        return { entityIds: defaultCandidates, error: null, apCost: 0, bypassEntityRequirement: false };
    }

    // 战役模式：设施建设由省级工程体系直接施工，补给车队由后勤枢纽派遣，侦察任务为独立无人机/航空侦察出动，
    // 绝不抓壮丁式地强征前线步兵/装甲军团去跑侦察或修房子，彻底杜绝兵牌漂移进敌境与 AI 行动点死锁。
    if (missionType === 'CONSTRUCT_BUILDING') {
        const engineerOnly = defaultCandidates
            .map((id) => sandbox?.entities?.byId?.[id])
            .filter((entity) => entity && entity.type === 'engineer' && !isFormationEntity(entity));
        return {
            entityIds: engineerOnly.slice(0, 1).map((e) => e.id),
            error: null,
            apCost: 0,
            bypassEntityRequirement: true,
        };
    }

    if (missionType === 'SUPPLY_CONVOY') {
        const truckOnly = defaultCandidates
            .map((id) => sandbox?.entities?.byId?.[id])
            .filter((entity) => entity && entity.type === 'supply_truck' && !isFormationEntity(entity));
        return {
            entityIds: truckOnly.slice(0, 1).map((e) => e.id),
            error: null,
            apCost: 0,
            bypassEntityRequirement: true,
        };
    }

    if (missionType === 'RECON') {
        const alreadyReconning = Object.values(sandbox?.missions?.byId || {}).some((m) => (
            m
            && m.factionId === factionId
            && m.type === 'RECON'
            && m.targetTerritoryId === targetTerritoryId
            && ['queued', 'preparing', 'running', 'paused'].includes(m.status)
        ));
        if (alreadyReconning) {
            return {
                entityIds: [],
                error: `recon mission already active for target: ${targetTerritoryId}`,
                apCost: 0,
                bypassEntityRequirement: false,
            };
        }

        const explicitIds = Array.isArray(entityPolicy?.entityIds) ? entityPolicy.entityIds.filter(Boolean) : [];
        const dedicatedReconPool = (explicitIds.length > 0 ? explicitIds : defaultCandidates)
            .map((id) => sandbox?.entities?.byId?.[id])
            .filter((entity) => (
                entity
                && entity.factionId === factionId
                && entity.state === ENTITY_STATES.IDLE
                && !entity.missionId
                && (
                    entity.metadata?.formationBranch === 'recon_wing'
                    || entity.type === 'recon'
                    || entity.type === 'drone'
                )
            ));
        const affordableRecon = dedicatedReconPool.filter((entity) => (
            !isFormationEntity(entity) || canFormationAffordAp(entity, 1)
        ));
        if (affordableRecon.length > 0) {
            return {
                entityIds: [affordableRecon[0].id],
                error: null,
                apCost: 1,
                bypassEntityRequirement: true,
            };
        }
        // 无专用侦察航空联队空闲时，自动改由战区级无人机/电子侦察网络执行，不占用地面主力兵团编制与行动点
        return {
            entityIds: [],
            error: null,
            apCost: 0,
            bypassEntityRequirement: true,
        };
    }

    const explicitIds = Array.isArray(entityPolicy?.entityIds) ? entityPolicy.entityIds.filter(Boolean) : [];
    const targetTerritory = targetTerritoryId ? state.territories?.[targetTerritoryId] : null;
    const sources = isEligible ? new Set(sourceTerritoryIds) : null;
    const isCompatibleEntity = (entity) => {
        if (!entity || entity.factionId !== factionId || entity.state !== ENTITY_STATES.IDLE || entity.missionId) {
            return false;
        }
        if (isEligible && ((sources.size > 0 && !sources.has(entity.territoryId)) || !isEligible(entity))) return false;
        if (missionType === 'AIR_SORTIE') return isAirFormation(entity);
        if (missionType === 'NAVAL_OPERATION') return isNavalFormation(entity);
        if (missionType === 'ASSAULT_TERRITORY' || missionType === 'AMPHIBIOUS_ASSAULT' || missionType === 'AIRBORNE_DROP') {
            return !isAirFormation(entity) && !isNavalFormation(entity);
        }
        return true;
    };
    const pool = explicitIds.length > 0
        ? explicitIds
            .map((id) => sandbox?.entities?.byId?.[id])
            .filter(isCompatibleEntity)
        : defaultCandidates
            .map((id) => sandbox?.entities?.byId?.[id])
            .filter(isCompatibleEntity);

    if (pool.length === 0) {
        return { entityIds: [], error: `not enough assignable entities for mission: ${missionType}`, apCost: 0, bypassEntityRequirement: false };
    }

    const requiresApCheck = [
        'MOVE_TO_TERRITORY',
        'ASSAULT_TERRITORY',
        'AMPHIBIOUS_ASSAULT',
        'AIRBORNE_DROP',
        'AIR_SORTIE',
        'NAVAL_OPERATION',
        'STRATEGIC_STRIKE',
        'SUPPLY_CONVOY',
        'RECON',
    ].includes(missionType);
    if (!requiresApCheck) {
        return { entityIds: pool.map((e) => e.id), error: null, apCost: 0, bypassEntityRequirement: false };
    }

    const scored = pool.map((entity) => {
        const sourceTerritory = state.territories?.[entity.territoryId]
            || (sourceTerritoryIds[0] ? state.territories?.[sourceTerritoryIds[0]] : null);
        const srcGeneral = sourceTerritory?.id ? getTerritoryGeneral(state, factionId, sourceTerritory.id) : null;
        const tgtGeneral = targetTerritory?.id ? getTerritoryGeneral(state, factionId, targetTerritory.id) : null;
        const hasMountainKing = srcGeneral?.trait === 'MOUNTAIN_KING' || tgtGeneral?.trait === 'MOUNTAIN_KING';
        const costInfo = resolveFormationMissionApCost({
            missionType,
            fromTerritory: sourceTerritory,
            toTerritory: targetTerritory,
            formation: entity,
            campaignMap: state.campaignMap,
            hasMountainKing,
        });
        return {
            entity,
            costInfo,
            canAfford: !isFormationEntity(entity) || canFormationAffordAp(entity, costInfo.apCost),
        };
    });

    const affordable = scored.filter((item) => item.canAfford);
    if (affordable.length === 0) {
        const needed = scored[0]?.costInfo?.apCost ?? 1;
        return {
            entityIds: [],
            error: `formation insufficient movement AP (requires ${needed} AP)`,
            apCost: needed,
            bypassEntityRequirement: false,
        };
    }

    return {
        entityIds: (missionType === 'STRATEGIC_STRIKE' ? affordable.slice(0, 1) : affordable).map((item) => item.entity.id),
        error: null,
        apCost: affordable[0].costInfo.apCost,
        durationMultiplier: affordable[0].costInfo.durationMultiplier ?? 1,
        bypassEntityRequirement: false,
    };
}

export function applyCampaignMissionApDeduction({
    state,
    sandbox,
    missionType,
    assignedEntityIds = [],
    targetTerritoryId = null,
}) {
    if (!isCampaignFormationGame(state) || assignedEntityIds.length === 0) {
        return 0;
    }

    const targetTerritory = targetTerritoryId ? state.territories?.[targetTerritoryId] : null;
    let maxSpent = 0;

    assignedEntityIds.forEach((entityId) => {
        const entity = sandbox?.entities?.byId?.[entityId];
        if (!isFormationEntity(entity)) return;
        const sourceTerritory = state.territories?.[entity.territoryId] || null;
        const srcGeneral = sourceTerritory?.id ? getTerritoryGeneral(state, entity.factionId, sourceTerritory.id) : null;
        const tgtGeneral = targetTerritory?.id ? getTerritoryGeneral(state, entity.factionId, targetTerritory.id) : null;
        const hasMountainKing = srcGeneral?.trait === 'MOUNTAIN_KING' || tgtGeneral?.trait === 'MOUNTAIN_KING';
        const { apCost } = resolveFormationMissionApCost({
            missionType,
            fromTerritory: sourceTerritory,
            toTerritory: targetTerritory,
            formation: entity,
            campaignMap: state.campaignMap,
            hasMountainKing,
        });
        if (apCost > 0) {
            const nextEntity = {
                ...entity,
                metadata: { ...(entity.metadata || {}) },
            };
            consumeFormationAp(nextEntity, apCost);
            sandbox.entities.byId[entityId] = nextEntity;
            updateWorldEntityInIndexes(sandbox.entities, entity, nextEntity);
            markPendingRenderEntityDelta(sandbox.render, entityId);
            maxSpent = Math.max(maxSpent, apCost);
        }
    });

    return maxSpent;
}

export function applyCampaignFacilityConstruction(state, mission, buildingType) {
    const territory = state?.territories?.[mission?.targetTerritoryId];
    const sandbox = state?.totalWarSandbox;
    if (!territory || !sandbox) return false;

    const normalizedBuildingType = BUILDING_TO_FACILITY_KEY[buildingType]
        ? buildingType
        : String(buildingType || '').toLowerCase();
    const facilityKey = BUILDING_TO_FACILITY_KEY[normalizedBuildingType];
    if (!facilityKey) return true;

    const facilities = buildTerritoryFacilitiesSnapshot(territory);
    facilities[facilityKey] = (facilities[facilityKey] || 0) + 1;
    syncTerritoryFieldsFromFacilities(territory, facilities);

    const settlementId = sandbox.settlements?.byTerritoryId?.[territory.id];
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (settlement) {
        syncSettlementIndustryFromFacilities(settlement, facilities);
    }

    // 仅防空网/导弹井/指挥部同步更新单个战略锚点，绝不在地图上堆砌房子或工业小方块
    const anchors = buildTerritoryFacilityAnchors(territory);
    anchors.forEach((anchor) => {
        if (state.pixelSandboxEnabled && anchor.type === BUILDING_ENTITY_TYPES.MISSILE_SILO) return;
        const prev = sandbox.entities.byId[anchor.id] || null;
        if (prev?.metadata) {
            anchor.metadata = {
                ...anchor.metadata,
                interceptorAmmo: prev.metadata.interceptorAmmo,
                missileStockpile: prev.metadata.missileStockpile,
            };
        }
        sandbox.entities.byId[anchor.id] = anchor;
        updateWorldEntityInIndexes(sandbox.entities, prev, anchor);
        markPendingRenderEntityDelta(sandbox.render, anchor.id);
    });

    // 动态像素沙盒模式下：同步生成实体 3D worldSites 建筑并立即投影扩张领土！
    if (state.pixelSandboxEnabled) {
        ensureWorldSiteForTerritoryBuilding(state, {
            territoryId: territory.id,
            factionId: mission?.factionId || territory.owner || null,
            kind: buildingType,
            nowMs: state.simulationTimeMs ?? 0,
            immediateOperational: true,
        });
    }

    return true;
}
