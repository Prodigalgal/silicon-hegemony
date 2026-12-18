import { hasUnitProductionResearch } from '../../eras/unitProductionResearch.js';
import { RESOURCE_TYPES as RESOURCE } from '../../economyResourceCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS, ROLE_SPEC_BY_CODE, SOCIETY_TASK_STATES as TASK, UNIT_INTENT_KINDS, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { canSpendSettlementCargo, getOperationalSettlementWarehouse, spendSettlementCargo } from '../logistics/settlementCargo.js';
import { IMPACT_KINDS } from '../projectilePool.js';
import { getMilitiaEquipment } from './militiaEquipment.js';
import { ensureFactionStats } from './societySiteJobs.js';

const training = {
    [TASK.CIV_TRAIN_WORKER]: { from: ROLE.CIVILIAN, to: ROLE.WORKER, cost: 15, stat: 'workersTrained' },
    [TASK.WORKER_TRAIN_PIONEER]: { from: ROLE.WORKER, to: ROLE.PIONEER, cost: 60, stat: 'pioneersTrained' },
};

function trainingSupplies(state, factionId, siteId, rule) {
    const faction = state.factions?.[factionId];
    if (!faction || (rule.to === ROLE.PIONEER && !hasUnitProductionResearch(faction, ROLE.PIONEER)) || (Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0) < rule.cost) return null;
    const endpoint = getOperationalSettlementWarehouse(state, siteId, factionId);
    const era = getFactionEraIndex(faction, 3);
    const toolMaterial = era < 2 ? RESOURCE.WOOD : RESOURCE.INDUSTRIAL_MATERIALS;
    const cargo = { [toolMaterial]: 1 };
    if (rule.to === ROLE.PIONEER) Object.assign(cargo, getMilitiaEquipment(era, rule.to));
    return canSpendSettlementCargo(endpoint, cargo) ? { faction, endpoint, cargo } : null;
}

export function canTrainWorkforceAt(state, factionId, site, task) {
    const rule = training[task];
    return Boolean(rule && trainingSupplies(state, factionId, site?.id, rule));
}

export function completeWorkforceTraining(sim, state, { unitIndex: i, unitUid, factionId, siteId, task }) {
    const rule = training[task];
    if (!rule || !sim.alive[i] || sim.unitUid[i] !== unitUid || sim.role[i] !== rule.from
        || sim.taskState[i] !== task || sim.taskTargetSiteId[i] !== siteId
        || sim.factionIds[sim.factionIdx[i]] !== factionId) return false;

    sim.taskState[i] = TASK.IDLE;
    sim.taskTargetSiteId[i] = null;
    const era = getFactionEraIndex(state.factions?.[factionId], 3);
    if (rule.to === ROLE.PIONEER && sim.unitEraLocked?.[i] && sim.unitEra[i] !== era) return false;
    const supplies = trainingSupplies(state, factionId, siteId, rule);
    if (!supplies || !spendSettlementCargo(state, supplies.endpoint, supplies.cargo)) return false;
    const { faction } = supplies;
    if (Object.isFrozen(faction) || Object.isFrozen(state.factions)) {
        state.factions = { ...state.factions, [factionId]: { ...faction, money: faction.money - rule.cost } };
    } else {
        faction.money -= rule.cost;
    }
    const spec = ROLE_SPEC_BY_CODE[rule.to];
    sim.role[i] = rule.to;
    sim.hp[i] = sim.maxHp[i] = spec.hp;
    sim.ammo[i] = sim.maxAmmo[i] = spec.maxAmmo;
    if (rule.to === ROLE.PIONEER) {
        sim.morale[i] = 1;
        if (sim.unitEra && !sim.unitEraLocked?.[i]) sim.unitEra[i] = era;
    }
    sim.corpsId[i] = -1;
    sim.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.wanderTimer[i] = rule.to === ROLE.WORKER ? 0.2 : 0.25;
    ensureFactionStats(sim, factionId)[rule.stat] += 1;
    sim.emitIntent?.(i, UNIT_INTENT_KINDS.RALLY_PROMOTE, rule.to === ROLE.WORKER ? 2 : 2.2, true);
    sim.projectiles?.spawnImpact({
        kind: IMPACT_KINDS.RESUPPLY, factionIdx: sim.factionIdx[i], x: sim.x[i], y: sim.y[i],
        z: 0.004, duration: 0.5, radius: 0.006,
    });
    sim.summaryRevision += 1;
    return true;
}
