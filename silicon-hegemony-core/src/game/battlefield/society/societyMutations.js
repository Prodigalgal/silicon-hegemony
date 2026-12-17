import { readyAtClaimedWorkFace } from './workerSiteContact.js';
import { civicDecision } from './civicDecisions.js';
import { applyWorkerProgressToSite, consumeLandmineSite, damageWorldSite, reclaimFarmlandAtPoint } from '../../sovereignty/worldSites.js';
import { advanceRailCorridorConstruction, ensureFactionStats, FARM_WORK_REACH_WORLD } from './societySiteJobs.js';
import { computeWorldDistBetweenPlane } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { emitSiteCollapse, getSiteImpactMaterial } from '../projectiles/projectileContact.js';
import { commitHarvestDelivery } from './harvestDelivery.js';
import { readyForConstructionDelivery, stageConstructionBox } from './constructionDelivery.js';
import { sowNewField } from './cropCycle.js';
import { applyGarrisonCoverRequest } from '../simulation/garrisonConstruction.js';
import { applyInfantryFieldWorksRequest } from '../simulation/infantryFieldWorksMutation.js';
import { applyDemolitionLabor } from '../autonomy/strategicWorksites.js';
import { civicProjectPaused } from '../autonomy/civicWorkPolicy.js';
import { commissionMilitia, equipCivilianMilitia } from './militiaEquipment.js';
import { completeWorkforceTraining } from './workforceTraining.js';
import { supplyUnitsAtHub } from '../logistics/unitFieldSupplies.js';
import { deliverConstructionCargo, reserveFieldConvoyCargo, returnFieldCargo } from '../logistics/fieldConvoyCargo.js';
import { reserveConstructionFreight, discardUnpaidFreight } from '../logistics/constructionFreight.js';
import { commitRelayPickup, creditSettlementCargo, getSettlementCargoEndpoint,
    receiveSettlementShipment, settleMaterialReservation } from '../logistics/settlementCargo.js';
import {
    closeWorkerMaterialOrder,
    finishWorkerMaterialProgress,
    getWorkerMaterialsForProgress,
    reserveWorkerMaterialOrder,
    settleWorkerReservation,
} from './workMaterialLedger.js';

export function queueOrApplyMutation(sim, state, mutation, deferStateWrites) {
    if (deferStateWrites) {
        sim.pendingSocietyMutations.push(mutation);
        return;
    }
    applySingleSocietyMutation(sim, state, mutation);
}

function applySingleSocietyMutation(sim, state, m) {
    if (!m || !state) return;
    if (m.type === 'demolition_labor') {
        applyDemolitionLabor(sim, state, m);
        return;
    }
    if (m.type === 'garrison_cover_construction') {
        applyGarrisonCoverRequest(sim, state, m);
        return;
    }
    if (m.type === 'infantry_field_works') {
        applyInfantryFieldWorksRequest(state, m);
        return;
    }
    if (m.type === 'settlement_shipment_closed') {
        receiveSettlementShipment(sim, state, m);
        return;
    }
    if (m.type === 'settlement_relay_picked_up') {
        commitRelayPickup(sim, state, m.convoyId);
        return;
    }
    if (m.type === 'settlement_relay_released') {
        settleMaterialReservation(state, m.hold, true);
        return;
    }
    if (m.type === 'equip_militia') {
        equipCivilianMilitia(sim, state, m);
        return;
    }
    if (m.type === 'commission_militia') {
        commissionMilitia(sim, state, m);
        return;
    }
    if (m.type === 'train_workforce') {
        completeWorkforceTraining(sim, state, m);
        return;
    }
    if (m.type === 'resupply_units') {
        supplyUnitsAtHub(sim, state, m);
        return;
    }
    if (m.type === 'return_field_cargo') {
        returnFieldCargo(sim, state, m.convoyId);
        return;
    }
    if (m.type === 'reserve_field_convoy') {
        const index = sim.convoys.findIndex((convoy) => convoy.id === m.convoyId && convoy.status === 'awaiting_payload');
        if (index < 0) return;
        const convoy = sim.convoys[index];
        const paid = convoy.shipment?.constructionSiteId
            ? reserveConstructionFreight(state, convoy, sim) : reserveFieldConvoyCargo(state, convoy);
        if (paid) {
            convoy.status = convoy.resumeWithPayload;
            delete convoy.resumeWithPayload;
        } else {
            discardUnpaidFreight(sim, state, index);
        }
        sim.summaryRevision += 1;
        return;
    }
    if (m.type === 'deliver_construction_cargo') {
        deliverConstructionCargo(sim, state, m);
        return;
    }
    if (m.type === 'worker_material_reserve') {
        reserveWorkerMaterialOrder(sim, state, m);
        return;
    }
    if (m.type === 'worker_material_picked_up') {
        settleWorkerReservation(state, m);
        return;
    }
    if (m.type === 'worker_material_return') {
        closeWorkerMaterialOrder(sim, state, m);
        return;
    }
    if (m.type === 'worker_site_progress') {
        const rail = m.mode === 'build_rail' ? sim.railCorridors.find((entry) => entry.id === m.siteId) : null;
        const site = rail
            ? { id: rail.id, planeX: rail.headX, planeY: rail.headY, isRailCorridor: true, corridor: rail }
            : state.worldSites?.byId?.[m.siteId];
        if (m.orderId != null && m.mode === 'build') {
            const order = sim.workMaterialOrdersByUnit.get(m.unitIndex);
            if (!order || order.id !== m.orderId || order.stage !== 'committing') return;
            if (civicProjectPaused(sim, site)) {
                // The handoff animation is not a receipt. The owner can still
                // redirect the already paid box after withdrawal.
                order.stage = 'loaded';
                delete order.siteDrop;
                return;
            }
            if (site?.status !== 'constructing' || !readyForConstructionDelivery(sim, order, site)) {
                order.stage = 'returning';
                delete order.siteDrop;
                return;
            }
        }
        if (m.laborSeconds && site?.status === 'constructing' && (site.materialsDelivered ?? 0) >= (site.materialsRequired ?? 1)) {
            applySingleSocietyMutation(sim, state, { ...m, type: 'worker_site_labor', seconds: m.laborSeconds });
            return;
        }
        const materials = getWorkerMaterialsForProgress(sim, state, m, site);
        if (!materials) {
            const waiting = sim.workMaterialOrdersByUnit.get(m.unitIndex);
            if (waiting?.id === m.orderId && waiting?.stage === 'committing') {
                waiting.stage = 'returning';
            }
            return;
        }
        const res = rail ? advanceRailCorridorConstruction(sim, rail, m.power, m.factionId)
            : applyWorkerProgressToSite(state, m.siteId, {
                mode: m.mode,
                power: m.mode === 'build' && site.status === 'constructing' ? 1 : m.power ?? 1,
                workerFactionId: m.factionId,
            });
        if (res.ok && materials.order?.siteDrop) {
            stageConstructionBox(sim, materials.order, res.site);
            civicDecision(sim, m.unitIndex, { reason: 'work_batch_received', next: 'work_at_open_face', targetId: m.siteId });
        }
        finishWorkerMaterialProgress(sim, materials, res.ok);
        if (res.ok && !materials.prepaid) {
            const work = rail ?? res.site;
            const spent = materials.order?.amount ?? Object.values(materials.cargo ?? {}).reduce((sum, amount) => sum + amount, 0);
            work.materialsStockUsed = (work.materialsStockUsed ?? 0) + spent;
        }
        if (!res.ok && materials.endpoint) {
            const source = getSettlementCargoEndpoint(state, materials.endpoint.territory.id);
            if (source?.settlement.id === materials.endpoint.settlement.id && source.territory.owner === m.factionId) {
                creditSettlementCargo(state, source, materials.cargo);
            }
        }
        if (res.ok && m.factionId && !rail) {
            const st = ensureFactionStats(sim, m.factionId);
            st.workerDeliveries += 1;
            if (res.captured) st.ruinsCaptured += 1;
            if (res.completed) st.sitesBuilt += 1;
            if (res.repairedFull) st.sitesRepaired += 1;
            sim.summaryRevision += 1;
        }
        return;
    }
    if (m.type === 'worker_site_labor') {
        const site = state.worldSites?.byId?.[m.siteId];
        if (civicProjectPaused(sim, site) || !sim.alive[m.unitIndex] || sim.unitUid[m.unitIndex] !== m.unitUid
            || sim.factionIds[sim.factionIdx[m.unitIndex]] !== m.factionId
            || !readyAtClaimedWorkFace(sim, state, m.unitIndex, site)) return;
        const work = applyWorkerProgressToSite(state, m.siteId, {
            mode: 'build_labor', power: m.seconds, nowSec: m.nowSec, workerFactionId: m.factionId,
        });
        if (work.completed) {
            ensureFactionStats(sim, m.factionId).sitesBuilt += 1;
            sim.summaryRevision += 1;
        }
        return;
    }
    if (m.type === 'damage_site') {
        const material = getSiteImpactMaterial(state.worldSites?.byId?.[m.siteId], state);
        const res = damageWorldSite(state, m.siteId, m.damage, { attackerFactionId: m.attackerFactionId ?? null });
        if (res?.destroyed && res.site) {
            emitSiteCollapse(sim.projectiles, res.site, material, sim.factionIdxById?.get(m.attackerFactionId) ?? 0);
            sim.summaryRevision += 1;
        }
        return;
    }
    if (m.type === 'reclaim_farmland') {
        const i = m.unitIndex;
        if (i != null && (!sim.alive[i] || sim.unitUid[i] !== m.unitUid || sim.role[i] !== BATTLEFIELD_ROLES.CIVILIAN
            || sim.factionIds[sim.factionIdx[i]] !== m.factionId
            || computeWorldDistBetweenPlane(sim.x[i], sim.y[i], m.planeX, m.planeY) > FARM_WORK_REACH_WORLD)) return;
        const res = reclaimFarmlandAtPoint(state, {
            exactPosition: i != null,
            factionId: m.factionId,
            planeX: m.planeX,
            planeY: m.planeY,
            nowMs: state.simulationTimeMs ?? 0,
        });
        if (res.ok && m.factionId) {
            sowNewField(sim, res.site, state.turn?.season);
            ensureFactionStats(sim, m.factionId).farmlandsReclaimed += 1;
            sim.summaryRevision += 1;
        }
        return;
    }
    if (m.type === 'harvest_delivery') {
        const load = commitHarvestDelivery(sim, state, m);
        if (load) applyGdpCredit(sim, state, load);
        return;
    }
    if (m.type === 'gdp_credit') {
        applyGdpCredit(sim, state, m);
        return;
    }
    if (m.type === 'consume_landmine') {
        const res = consumeLandmineSite(state, m.siteId);
        sim._detonatedLandmineIds?.delete(m.siteId);
        if (res.ok) {
            sim.summaryRevision += 1;
        }
        return;
    }
    if (m.type === 'spend_money') {
        const faction = state.factions?.[m.factionId];
        if (faction && !Object.isFrozen(faction)) {
            faction.money = Math.max(0, Math.round((Number(faction.money) || 0) - (Number(m.amount) || 0)));
        }
    }
}

function applyGdpCredit(sim, state, { factionId, money, isHarvest }) {
    const gain = Number(money) || 0;
    const faction = state.factions?.[factionId];
    if (faction && !Object.isFrozen(faction)) {
        faction.money = Math.max(0, Math.round((Number(faction.money) || 0) + gain));
    }
    const stats = ensureFactionStats(sim, factionId);
    stats.gdpGenerated += gain;
    if (isHarvest) stats.harvestsDelivered += 1;
}

/**
 * 将 60 FPS 渲染帧中由工人/群众/民兵与炮火积累的状态变更原子提交至可变 Redux state（O(M) 顺序消费，零 shift 搬移）。
 */
export function flushPendingSocietyMutations(sim, state) {
    const queue = sim?.pendingSocietyMutations;
    if (!sim || !state || !Array.isArray(queue) || queue.length === 0) {
        return 0;
    }
    const len = queue.length;
    for (let k = 0; k < len; k += 1) {
        applySingleSocietyMutation(sim, state, queue[k]);
    }
    // 若回调期间未追加新项则直接 O(1) 清空；若有追加则切片保留
    if (queue.length === len) {
        queue.length = 0;
    } else {
        queue.splice(0, len);
    }
    return len;
}
