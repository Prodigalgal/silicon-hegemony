import { hasUnitProductionResearch } from '../../eras/unitProductionResearch.js';
import { RESOURCE_TYPES as RESOURCE } from '../../economyResourceCatalog.js';
import { getEraRoleSpec, getFactionEraIndex } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS, SOCIETY_TASK_STATES as TASK, UNIT_INTENT_KINDS, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { unitAmmunitionResource } from '../logistics/fieldAmmunition.js';
import { canSpendSettlementCargo, getOperationalSettlementWarehouse, spendSettlementCargo } from '../logistics/settlementCargo.js';
import { ensureFactionStats } from './societySiteJobs.js';

export const REGULAR_RECRUIT_ROLES = Object.freeze([ROLE.RIFLEMAN, ROLE.ARCHER, ROLE.VANGUARD, ROLE.ROCKET_TROOPER, ROLE.MG_TROOPER]);
export const MILITIA_ENLIST_COST_MONEY = 45;
export const MILITIA_ENLIST_MIN_TREASURY = 150;
// Keep one reserve group and the same minimum food buffer as automatic supply.
const PEACE_EQUIPMENT_BUFFER = 4;
const PEACE_FOOD_BUFFER = 12;

export function getMilitiaEquipment(era, role = ROLE.MILITIA) {
    const resource = era >= 2 ? unitAmmunitionResource(role, era) : null;
    return {
        [RESOURCE.INFANTRY_EQUIPMENT]: 1,
        [RESOURCE.FOOD]: 1,
        ...(resource ? { [resource]: 2 } : {}),
    };
}

function canIssueEquipment(endpoint, equipment, atWar) {
    if (!canSpendSettlementCargo(endpoint, equipment)) return false;
    if (atWar) return true;
    const stock = endpoint.settlement.storage;
    return stock[RESOURCE.INFANTRY_EQUIPMENT] - equipment[RESOURCE.INFANTRY_EQUIPMENT] >= PEACE_EQUIPMENT_BUFFER
        && stock[RESOURCE.FOOD] - equipment[RESOURCE.FOOD] >= PEACE_FOOD_BUFFER;
}

export function canIssueMilitiaKitAt(state, factionId, site, atWar = false, role = ROLE.MILITIA) {
    const era = getFactionEraIndex(state.factions?.[factionId], 3);
    return canIssueEquipment(getOperationalSettlementWarehouse(state, site?.id, factionId), getMilitiaEquipment(era, role), atWar);
}

export function canEquipMilitiaAt(state, factionId, site, atWar = false) {
    return hasUnitProductionResearch(state.factions?.[factionId], ROLE.MILITIA) && canIssueMilitiaKitAt(state, factionId, site, atWar);
}

export function equipCivilianMilitia(sim, state, { unitIndex: i, unitUid, factionId, siteId }) {
    if (!sim.alive[i] || sim.unitUid[i] !== unitUid || sim.role[i] !== ROLE.CIVILIAN
        || sim.taskState[i] !== TASK.CIV_ENLIST_MILITIA || sim.taskTargetSiteId[i] !== siteId
        || sim.factionIds[sim.factionIdx[i]] !== factionId) return false;
    const faction = state.factions?.[factionId];
    const era = getFactionEraIndex(faction, 3);
    const endpoint = getOperationalSettlementWarehouse(state, siteId, factionId);
    const equipment = getMilitiaEquipment(era);
    const atWar = Boolean(sim.warMask?.[sim.factionIdx[i]]);
    const available = (Number(faction?.money) || 0) - (Number(faction?.reservedMoney) || 0);
    if ((sim.unitEraLocked?.[i] && sim.unitEra[i] !== era) || !hasUnitProductionResearch(faction, ROLE.MILITIA) || available < MILITIA_ENLIST_COST_MONEY + (atWar ? 0 : MILITIA_ENLIST_MIN_TREASURY)
        || !canIssueEquipment(endpoint, equipment, atWar) || !spendSettlementCargo(state, endpoint, equipment)) {
        sim.taskState[i] = TASK.IDLE;
        sim.taskTargetSiteId[i] = null;
        return false;
    }
    if (Object.isFrozen(faction) || Object.isFrozen(state.factions)) {
        state.factions = { ...state.factions, [factionId]: { ...faction, money: faction.money - MILITIA_ENLIST_COST_MONEY } };
    } else {
        faction.money -= MILITIA_ENLIST_COST_MONEY;
    }
    const spec = getEraRoleSpec(ROLE.MILITIA, era);
    sim.role[i] = ROLE.MILITIA;
    if (!sim.unitEraLocked?.[i]) sim.unitEra[i] = era;
    sim.hp[i] = sim.maxHp[i] = spec.hp;
    sim.ammo[i] = sim.maxAmmo[i] = spec.maxAmmo;
    sim.corpsId[i] = -1;
    sim.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
    sim.taskState[i] = TASK.IDLE;
    sim.taskTargetSiteId[i] = null;
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.emitIntent?.(i, UNIT_INTENT_KINDS.RALLY_PROMOTE, 2, true);
    ensureFactionStats(sim, factionId).militiaEnlisted += 1;
    sim.summaryRevision += 1;
    return true;
}

export function commissionMilitia(sim, state, { unitIndex: i, unitUid, factionId, siteId, role, cost }) {
    if (!sim.alive[i] || sim.unitUid[i] !== unitUid || sim.role[i] !== ROLE.MILITIA
        || sim.taskState[i] !== TASK.MILITIA_UPGRADE_REGULAR || sim.taskTargetSiteId[i] !== siteId
        || sim.factionIds[sim.factionIdx[i]] !== factionId) return false;
    const faction = state.factions?.[factionId];
    const era = getFactionEraIndex(faction, 3);
    const endpoint = getOperationalSettlementWarehouse(state, siteId, factionId);
    sim.taskState[i] = TASK.IDLE;
    sim.taskTargetSiteId[i] = null;
    const equipment = getMilitiaEquipment(era, role);
    const available = (Number(faction?.money) || 0) - (Number(faction?.reservedMoney) || 0);
    if ((sim.unitEraLocked?.[i] && sim.unitEra[i] !== era) || !REGULAR_RECRUIT_ROLES.includes(role)
        || !hasUnitProductionResearch(faction, role) || available < cost + 220
        || !canIssueEquipment(endpoint, equipment, Boolean(sim.warMask?.[sim.factionIdx[i]]))
        || !spendSettlementCargo(state, endpoint, equipment)) return false;
    state.factions = { ...state.factions, [factionId]: { ...faction, money: faction.money - cost } };

    const spec = getEraRoleSpec(role, era);
    sim.role[i] = role;
    if (!sim.unitEraLocked?.[i]) sim.unitEra[i] = era;
    sim.hp[i] = sim.maxHp[i] = spec.hp;
    sim.ammo[i] = sim.maxAmmo[i] = spec.maxAmmo;
    sim.morale[i] = 1;
    sim.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.wanderTimer[i] = 0.2;
    sim.emitIntent?.(i, UNIT_INTENT_KINDS.RALLY_PROMOTE, 2.2, true);
    ensureFactionStats(sim, factionId).regularsPromoted += 1;
    sim.summaryRevision += 1;
    return true;
}
