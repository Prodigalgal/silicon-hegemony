import { getUnitProductionResearch } from '../../eras/unitProductionResearch.js';
import { isAtWar } from '../../diplomacySystem.js';
import { getFactionEraIndex, isSiteKindUnlockedForEra } from '../../eraCatalog.js';
import { getIndustryResearchStatus } from '../../industryCatalog.js';
import { hasCivicConstructionRequirements, listMissingCivicSupportProjects } from '../../civicPrerequisites.js';
import { getFormationProfile, isFormationUnlockedInEra, listPlayerDeployableFormationProfiles } from '../../formations/formationCatalog.js';
import { isPixelFormationProfile } from '../../formations/pixelFormationRules.js';
import { enqueueArmyProduction, getFormationProductionQuote } from '../../formations/armyProductionSystem.js';
import { createMissionFromCommandIntent } from '../../totalWarSandboxMissionSystem.js';
import { COMMAND_INTENT_TYPES, MISSION_STATUSES } from '../../totalWarSandboxSchema.js';
import { getAiMissionIntentActionPointCost } from '../../aiCommandIntentAdapter.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { BUILDABLE_SITE_COST_MAP, WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { hasClearLandLine } from '../continuousPathfinding.js';
import { GROUND_EQUIPMENT_PROFILES, getGroundEquipmentMaterials } from '../logistics/groundEquipmentProduction.js';
import { FOUND_CITY_MONEY_COST } from '../logistics/logisticsFacilities.js';
import { planDirectSandboxRailCorridor } from '../logistics/railCorridors.js';
import { getTransportVehicleProfile, TRANSPORT_MODES } from '../transportFleet.js';
import { getBattlefieldSiteContacts } from '../simulation/battlefieldFactionIntel.js';
import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal, recordAutonomyAttempt } from './autonomyGoalPolicy.js';
import { readProductionGoalScope } from './productionObjectives.js';
import {
    FORTIFICATION_KINDS, STRATEGIC_BUILDING_KINDS, getRegionAnchors, ownsRegionPoint, selectFortificationKind,
} from './strategicWorksites.js';

export const REGIONAL_GUARD_GOALS = new Set([GOAL.HOLD_REGION, GOAL.PATROL_REGION]);
export const REGIONAL_WORK_GOALS = new Set([GOAL.BUILD_STRUCTURES, GOAL.FORTIFY_REGION, GOAL.DEMOLISH_STRUCTURES]);
export const AREA_SUPPORT_GOALS = new Set([GOAL.AIR_PATROL_REGION, GOAL.NAVAL_PATROL_REGION, GOAL.RECON_REGION]);
export const MODELED_EQUIPMENT_PROFILES = Object.freeze(listPlayerDeployableFormationProfiles().filter(isPixelFormationProfile));
const OWNED_MULTI_REGION = new Set([...REGIONAL_WORK_GOALS, GOAL.PRODUCTION_TARGET, GOAL.EQUIPMENT_TARGET]);
const NEUTRAL_OR_HOSTILE = new Set([GOAL.ASSAULT_REGION, GOAL.WITHDRAW_REGION, GOAL.FOUND_SETTLEMENT, ...AREA_SUPPORT_GOALS]);
const BLOCK = error => ({ error });

export function readRegionalObjective(sim, state, factionId, command) {
    const { kind } = command;
    const owned = Object.values(state.territories ?? {}).filter(row => row.owner === factionId
        && (kind !== GOAL.PRODUCTION_TARGET || state.totalWarSandbox?.settlements?.byTerritoryId?.[row.id])).map(row => row.id);
    const ids = command.regionIds ?? (command.territoryId ? [command.territoryId] : OWNED_MULTI_REGION.has(kind) ? owned : []);
    if (!Array.isArray(ids) || !ids.length || (!OWNED_MULTI_REGION.has(kind) && ids.length !== 1)
        || ids.some(id => typeof id !== 'string' || !Object.hasOwn(state.territories ?? {}, id)
            || !Object.hasOwn(state.campaignMap?.regionsById ?? {}, id))) return BLOCK('请选择可用的目标区域。');
    const regionIds = [...new Set(ids)].sort();
    if (command.territoryId && (regionIds.length !== 1 || regionIds[0] !== command.territoryId)) {
        return BLOCK('指令中的区域参数不一致。');
    }
    if (!NEUTRAL_OR_HOSTILE.has(kind) && regionIds.some(id => state.territories[id].owner !== factionId)) {
        return BLOCK('此目标只能部署在己方区域。');
    }
    const scope = { territoryId: regionIds.length === 1 ? regionIds[0] : null, regionIds };
    let details = {};
    if (REGIONAL_WORK_GOALS.has(kind)) {
        const era = getFactionEraIndex(state.factions[factionId], 3);
        const siteKind = command.siteKind ?? (kind === GOAL.FORTIFY_REGION ? selectFortificationKind(era) : null);
        const count = command.count;
        if (!STRATEGIC_BUILDING_KINDS.includes(siteKind) || (kind === GOAL.FORTIFY_REGION && !FORTIFICATION_KINDS.includes(siteKind))
            || !Number.isInteger(count) || count < 1 || count > 30) return BLOCK('请选择合法建筑类型和 1 至 30 座。');
        if (kind !== GOAL.DEMOLISH_STRUCTURES) {
            if (!isSiteKindUnlockedForEra(siteKind, era)) return BLOCK('当前时代尚未解锁该建筑。');
            if (!hasCivicConstructionRequirements(siteKind) && !getIndustryResearchStatus(state.factions[factionId], siteKind, era).unlocked) return BLOCK('尚未完成该建筑的前置研究。');
        }
        details = { siteKind, count, completedCount: 0, pendingCount: 0, siteIds: [] };
    } else if (kind === GOAL.PRODUCTION_TARGET) {
        if (regionIds.some(id => !state.totalWarSandbox?.settlements?.byTerritoryId?.[id])) {
            return BLOCK('产量目标须包含已有定居点的区域。');
        }
        details = readProductionGoalScope(state, command, regionIds);
        if (!details) return BLOCK('请选择材料与有效的绝对产量或增减量。');
        if (details.error) return details;
    } else if (kind === GOAL.EQUIPMENT_TARGET) {
        const { equipmentKind, count } = command;
        if ((!Object.hasOwn(GROUND_EQUIPMENT_PROFILES, equipmentKind) && !TRANSPORT_MODES.includes(equipmentKind)
                && !MODELED_EQUIPMENT_PROFILES.some(profile => profile.id === equipmentKind))
            || !Number.isInteger(count) || count < 1 || count > 30) return BLOCK('请选择合法装备类型和 1 至 30 台。');
        const faction = state.factions[factionId];
        const era = getFactionEraIndex(faction, 3);
        const ground = GROUND_EQUIPMENT_PROFILES[equipmentKind];
        const profile = MODELED_EQUIPMENT_PROFILES.find(row => row.id === equipmentKind);
        if ((ground && era < ground.minEra) || (profile && !isFormationUnlockedInEra(profile, era))
            || (TRANSPORT_MODES.includes(equipmentKind) && !getTransportVehicleProfile(equipmentKind, era))) {
            return BLOCK('当前时代尚未解锁该装备。');
        }
        if (ground || profile) {
            const license = getUnitProductionResearch(faction, equipmentKind);
            if (!license.ok) return BLOCK(license.error);
        }
        if (ground && !getIndustryResearchStatus(faction, ground.kind, era).unlocked) return BLOCK('尚未完成该装备的前置研究。');
        details = { equipmentKind, count, completedCount: 0, pendingCount: 0 };
    } else if (kind === GOAL.ASSAULT_REGION) {
        const target = state.territories[regionIds[0]].owner;
        if (target && !isAtWar(state, factionId, target)) return BLOCK('进攻区域必须处于交战状态或无人控制。');
    } else if (kind === GOAL.FOUND_SETTLEMENT) {
        if (Object.values(state.worldSites?.byId ?? {}).some(site => site.kind === SITE.CITY && site.regionId === regionIds[0]
            && site.status !== 'unbuilt' && site.status !== 'ruined')) return BLOCK('目标区域已有城市。');
        const owner = state.territories[regionIds[0]].owner;
        if (owner && owner !== factionId) return BLOCK('仅可向无人控制或己方区域开拓。');
    }
    const overlaps = [...sim.autonomyGoals.values()].some(goal => goal.factionId === factionId && isActiveAutonomyGoal(goal)
        && (goal.regionIds ?? []).some(id => regionIds.includes(id))
        && (REGIONAL_GUARD_GOALS.has(kind) ? REGIONAL_GUARD_GOALS.has(goal.kind)
            : REGIONAL_WORK_GOALS.has(kind) ? REGIONAL_WORK_GOALS.has(goal.kind) && goal.siteKind === details.siteKind
                : goal.kind === kind && goal.resourceType === details.resourceType && goal.equipmentKind === details.equipmentKind));
    if (overlaps) return BLOCK('该地域已有同类或冲突目标，请修改或撤回现有目标。');
    return { ...scope, ...details };
}

export function defaultObjectiveBudget(state, factionId, command, scope) {
    if (command.kind === GOAL.BUILD_STRUCTURES || command.kind === GOAL.FORTIFY_REGION) {
        const base = (BUILDABLE_SITE_COST_MAP[scope.siteKind] ?? 0) * scope.count;
        if (!hasCivicConstructionRequirements(scope.siteKind)) return base;
        const era = getFactionEraIndex(state.factions[factionId], 3);
        const siteCosts = regionId => listMissingCivicSupportProjects(state, factionId, scope.siteKind, era, regionId)
            .reduce((sum, kind) => sum + (BUILDABLE_SITE_COST_MAP[kind] ?? 0), 0);
        return base + Math.min(...scope.regionIds.map(siteCosts));
    }
    if (command.kind === GOAL.FOUND_SETTLEMENT) return FOUND_CITY_MONEY_COST;
    if (command.kind === GOAL.EQUIPMENT_TARGET) {
        const era = getFactionEraIndex(state.factions[factionId], 3);
        return (GROUND_EQUIPMENT_PROFILES[scope.equipmentKind]?.money
            ?? (TRANSPORT_MODES.includes(scope.equipmentKind) ? getTransportVehicleProfile(scope.equipmentKind, era)?.cost : null)
            ?? getFormationProfile(scope.equipmentKind, { strict: true })?.deployCostMoney ?? 0) * scope.count;
    }
    return 0;
}

export function planRegionalGuardLine(state, goal) {
    const anchors = getRegionAnchors(state, goal.factionId, goal.territoryId).slice(0, 8);
    const validPoint = (x, y) => ownsRegionPoint(state, goal.factionId, goal.territoryId, x, y);
    for (const { planeX, planeY } of anchors) {
        for (const half of [2.4, 1.5, 0.8]) {
            for (const [dx, dy] of [[1, 0], [0, 1], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]]) {
                const x = half * dx / SANDTABLE_WORLD_W;
                const y = half * dy / SANDTABLE_WORLD_H;
                const from = [planeX - x, planeY - y];
                const to = [planeX + x, planeY + y];
                if ([-1, -0.5, 0, 0.5, 1].every(t => validPoint(planeX + t * x, planeY + t * y))
                    && hasClearLandLine(state.campaignMap, ...from, ...to, { clearanceCells: 0.9 })) return [from, to];
            }
        }
    }
    return null;
}

export function stepRegionalMovement(sim, state, goal) {
    const { territoryId, factionId, kind } = goal;
    const region = state.campaignMap.regionsById[territoryId];
    const owner = state.territories[territoryId]?.owner;
    if (kind === GOAL.ASSAULT_REGION) {
        if (owner === factionId) return ['completed', 'area_secured'];
        if (owner && !isAtWar(state, factionId, owner)) return ['failed', 'hostilities_ended'];
        if (sim.corpsById.has(goal.corpsId)) return ['active', 'deploying_into_region'];
        const objective = getBattlefieldSiteContacts(state.battlefieldSummary, factionId).find(site => site.regionId === territoryId
            && site.kind === SITE.CITY && site.observationStatus === 'observed') ?? region;
        const result = sim.issueAssaultOrder(state, factionId, objective.planeX, objective.planeY, { reserveLooseUnits: true });
        if (!result.ok) return ['blocked', 'no_reserves_or_route'];
        goal.corpsId = result.corpsId;
        sim.corpsById.get(result.corpsId).autonomyGoalId = goal.id;
        return ['active', 'deploying_into_region'];
    }
    const active = [...sim.corpsById.values()].filter(corps => corps.factionId === factionId && corps.captainIdx >= 0
        && querySovereigntyAtPlane(state, sim.x[corps.captainIdx], sim.y[corps.captainIdx]).regionId === territoryId);
    if (!active.length) return ['completed', 'region_withdrawn'];
    let awaiting = false;
    for (const corps of active) {
        if (corps.orderType === 'retreat') continue;
        const result = sim.issueRetreatOrder(state, factionId, corps.id);
        if (!result.ok) awaiting = true;
    }
    return awaiting ? ['blocked', 'no_reserves_or_route'] : ['active', 'withdrawing_from_region'];
}

export function stepRegionalInfrastructure(sim, state, goal) {
    const region = state.campaignMap.regionsById[goal.territoryId];
    if (goal.kind === GOAL.FOUND_SETTLEMENT) {
        if (Object.values(state.worldSites?.byId ?? {}).some(site => site.regionId === goal.territoryId
            && site.kind === SITE.CITY && site.ownerFactionId === goal.factionId && site.status === 'operational')) {
            return ['completed', 'settlement_founded'];
        }
        if (goal.pioneerId && sim.pioneerMissions?.some(mission => mission.id === goal.pioneerId)) return ['active', 'pioneer_en_route'];
        if (goal.moneyBudget - goal.moneyUsed < FOUND_CITY_MONEY_COST) return ['blocked', 'construction_budget_exhausted'];
        const result = sim.dispatchPioneerCity(state, goal.factionId, region.planeX, region.planeY, { chargeCost: true });
        if (!result.ok) {
            recordAutonomyAttempt(sim, goal, 'found_settlement', result.error);
            return ['blocked', 'no_settlement_site_or_route'];
        }
        goal.pioneerId = result.mission.id;
        goal.moneyUsed += FOUND_CITY_MONEY_COST;
        return ['active', 'pioneer_en_route'];
    }
    if (goal.railId) {
        const route = sim.railCorridors.find(row => row.id === goal.railId);
        if (route?.status === 'operational') return ['completed', 'region_connected'];
        if (route) return ['active', 'rail_under_construction'];
    }
    const result = planDirectSandboxRailCorridor(sim, state, goal.factionId, region.planeX, region.planeY, {
        targetRegionId: goal.territoryId, materialBudget: goal.cargoBudget - goal.cargoUsed,
    });
    if (!result.ok) {
        recordAutonomyAttempt(sim, goal, 'connect_rail', result.error);
        return ['blocked', 'no_rail_corridor'];
    }
    goal.railId = result.corridor.id;
    goal.cargoUsed += result.corridor.materialsRequired * 3;
    return ['active', 'rail_under_construction'];
}

export function stepRegionalSupport(sim, state, goal) {
    const sandbox = state.totalWarSandbox;
    const mission = goal.missionId ? sandbox.missions?.byId?.[goal.missionId] : null;
    if (mission?.status === MISSION_STATUSES.COMPLETED) return ['completed', 'region_support_completed'];
    if (mission && [MISSION_STATUSES.RUNNING, MISSION_STATUSES.PREPARING, MISSION_STATUSES.PAUSED].includes(mission.status)) {
        return ['active', 'region_support_underway'];
    }
    if (goal.missionId) return ['failed', 'region_support_interrupted'];
    const type = goal.kind === GOAL.AIR_PATROL_REGION ? COMMAND_INTENT_TYPES.AIR_SORTIE
        : goal.kind === GOAL.NAVAL_PATROL_REGION ? COMMAND_INTENT_TYPES.NAVAL_OP : COMMAND_INTENT_TYPES.RECON;
    const faction = state.factions[goal.factionId];
    const intent = {
        type, factionId: goal.factionId, targetTerritory: goal.territoryId,
        sourceTerritories: Object.values(state.territories).filter(row => row.owner === goal.factionId).map(row => row.id),
        entityPolicy: { count: 1, assignment: 'auto' },
        ...(type === COMMAND_INTENT_TYPES.AIR_SORTIE ? { airMission: 'air_superiority' } : {}),
        ...(type === COMMAND_INTENT_TYPES.NAVAL_OP ? { navalMission: 'sea_control' } : {}),
    };
    const points = getAiMissionIntentActionPointCost(intent);
    if ((faction.actionPoints ?? 0) < points) return ['blocked', 'waiting_command_capacity'];
    const result = createMissionFromCommandIntent(state, intent, { nowMs: state.simulationTimeMs, createdBy: 'objective' });
    if (!result.ok) {
        goal.worldRetryAtSec = sim.simTimeSec + 16;
        recordAutonomyAttempt(sim, goal, 'arrange_region_support', result.errors.join('，'), goal.territoryId);
        return ['blocked', 'no_regional_support_route'];
    }
    faction.actionPoints -= points;
    goal.missionId = result.mission.id;
    return ['active', 'region_support_underway'];
}

export function stepEquipmentObjective(sim, state, goal) {
    if (goal.completedCount >= goal.count) return ['completed', 'equipment_count_reached'];
    if (goal.pendingCount) return ['active', 'equipment_in_production'];
    const faction = state.factions[goal.factionId];
    const era = getFactionEraIndex(faction, 3);
    const ground = GROUND_EQUIPMENT_PROFILES[goal.equipmentKind];
    const transport = TRANSPORT_MODES.includes(goal.equipmentKind) ? getTransportVehicleProfile(goal.equipmentKind, era) : null;
    if (!ground && !transport && MODELED_EQUIPMENT_PROFILES.some(profile => profile.id === goal.equipmentKind)) {
        return stepModeledEquipmentObjective(sim, state, goal);
    }
    const money = ground?.money ?? transport?.cost;
    const kit = ground ? getGroundEquipmentMaterials(goal.equipmentKind, era) : transport?.materials;
    if (money == null || !kit) return ['blocked', 'waiting_building_era'];
    const materials = Object.values(kit).reduce((sum, n) => sum + n, 0);
    if (money > goal.moneyBudget - goal.moneyUsed) return ['blocked', 'construction_budget_exhausted'];
    if (materials > goal.cargoBudget - goal.cargoUsed) return ['blocked', 'cargo_budget_exhausted'];
    const available = Object.values(state.worldSites?.byId ?? {}).filter(site => site.ownerFactionId === goal.factionId
        && site.status === 'operational' && goal.regionIds.includes(site.regionId) && !site.decommission
        && (!ground || site.kind === ground.kind));
    for (const site of available) {
        const result = sim.buildTransportVehicle(state, goal.factionId, goal.equipmentKind, { count: 1, siteId: site.id, goalId: goal.id });
        if (!result.ok) continue;
        goal.moneyUsed += money;
        goal.cargoUsed += materials;
        goal.pendingCount++;
        recordAutonomyAttempt(sim, goal, 'queue_equipment', 'planned', site.id);
        return ['active', 'equipment_in_production'];
    }
    return ['blocked', 'waiting_equipment_factory_or_materials'];
}

function stepModeledEquipmentObjective(sim, state, goal) {
    for (const territoryId of goal.regionIds) {
        if (state.territories[territoryId]?.owner !== goal.factionId) continue;
        const quote = getFormationProductionQuote(state, goal.factionId, territoryId, goal.equipmentKind);
        if (!quote.ok) {
            recordAutonomyAttempt(sim, goal, 'queue_equipment', quote.error, territoryId);
            continue;
        }
        const materials = Object.values(quote.cargoCost ?? {}).reduce((sum, n) => sum + n, 0);
        if (quote.moneyCost > goal.moneyBudget - goal.moneyUsed) return ['blocked', 'construction_budget_exhausted'];
        if (materials > goal.cargoBudget - goal.cargoUsed) return ['blocked', 'cargo_budget_exhausted'];
        const result = enqueueArmyProduction(state, goal.factionId, {
            territoryId, branch: goal.equipmentKind, createdBy: 'objective', nowMs: state.simulationTimeMs, goalId: goal.id,
        });
        if (!result.ok) continue;
        goal.moneyUsed += quote.moneyCost;
        goal.cargoUsed += materials;
        goal.pendingCount++;
        recordAutonomyAttempt(sim, goal, 'queue_equipment', 'planned', result.order.id);
        return ['active', 'equipment_in_production'];
    }
    return ['blocked', 'waiting_equipment_factory_or_materials'];
}
