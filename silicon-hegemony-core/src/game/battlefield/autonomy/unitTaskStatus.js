import { ROLE_KEY_BY_CODE, SOCIETY_TASK_STATES as TASK, UNIT_ORDER_MODES as MODE } from '../battlefieldCatalog.js';
import { currentHarvest } from '../society/harvestLoads.js';
import { getMedicalWound, medicalCarePhase } from '../simulation/medicalWounds.js';
import { visibleAidRouteBlock } from '../simulation/medicalTriage.js';
import { getGroundRepairJob } from '../simulation/repairDamage.js';
import { getAssignedGarrisonPost } from '../simulation/garrisonPosts.js';
import { unitThreatContact } from './unitThreatMemory.js';
import { isActiveAutonomyGoal } from './autonomyGoalPolicy.js';
import { civicFoodDirective, civicWorkDirective } from './civicWorkPolicy.js';
import { currentCivicDecision } from '../society/civicDecisions.js';
import { activeCivilianRefuge } from '../society/civilianShelters.js';

const SOCIETY_ACTION = {
    [TASK.WORKER_FETCH_MAT]: 'fetch_materials',
    [TASK.WORKER_HAUL_TO_SITE]: 'haul_materials',
    [TASK.WORKER_BUILD_OR_REPAIR]: 'site_work',
    [TASK.CIV_FARMING]: 'farm',
    [TASK.CIV_LIGHT_DUTY]: 'civil_light_duty',
    [TASK.CIV_HAUL_HARVEST]: 'haul_harvest',
    [TASK.CIV_ENLIST_MILITIA]: 'enlist',
    [TASK.MILITIA_DEFEND_ENGAGE]: 'local_defense',
    [TASK.MILITIA_UPGRADE_REGULAR]: 'train',
    [TASK.CIV_RECLAIM_FARM]: 'reclaim_farmland',
    [TASK.CIV_TRAIN_WORKER]: 'train',
    [TASK.WORKER_TRAIN_PIONEER]: 'train',
    [TASK.CIV_REST_HOME]: 'rest',
    [TASK.SOCIAL_GATHER]: 'socialize',
    [TASK.MILITIA_SALUTE]: 'local_defense',
    [TASK.CIV_FLEE_REFUGE]: 'seek_shelter',
    [TASK.WORKER_HANDLING_CARGO]: 'handle_cargo',
    [TASK.CIV_UNLOAD_HARVEST]: 'unload_harvest',
    [TASK.CIV_LIFT_HARVEST]: 'lift_harvest',
};

export function describeUnitTask(sim, state, i) {
    if (!sim.alive[i]) return null;
    const uid = sim.unitUid[i];
    const factionId = sim.factionIds[sim.factionIdx[i]];
    const corps = sim.corpsById.get(sim.corpsId[i]);
    const cover = sim._fieldCoverSlots[i];
    const post = getAssignedGarrisonPost(sim, corps, i);
    const wound = getMedicalWound(sim, i);
    const medicalPhase = medicalCarePhase(sim, i, wound);
    const medic = sim.medicalResponders.get(i);
    const technician = sim.repairTechnicians.get(i);
    const repair = getGroundRepairJob(sim, i) ?? (technician?.uid === uid && technician.target != null
        ? getGroundRepairJob(sim, technician.target) : null);
    const crew = sim.equipmentCrewByUnit.get(i);
    const order = sim.workMaterialOrdersByUnit.get(i);
    const storedTask = sim.suspendedWorkerJobs.get(i);
    const workSiteId = order?.unitUid === uid ? order.targetSiteId : sim.taskTargetSiteId[i];
    const targetSite = state?.worldSites?.byId?.[workSiteId];
    const harvest = currentHarvest(sim, i);
    const movingHarvest = harvest && (sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST || sim.taskState[i] === TASK.CIV_HAUL_HARVEST);
    const workGoal = !movingHarvest && targetSite?.ownerFactionId === factionId ? civicWorkDirective(sim, targetSite) : null;
    const foodGoal = movingHarvest && targetSite?.ownerFactionId === factionId ? civicFoodDirective(sim, factionId, targetSite.regionId) : null;
    const assignedGoal = sim.autonomyGoals.get(corps?.autonomyGoalId) ?? workGoal ?? foodGoal;
    const activeGoal = isActiveAutonomyGoal(assignedGoal) ? assignedGoal : null;
    const trip = sim.supplyTrips.get(i);
    const society = SOCIETY_ACTION[sim.taskState[i]];
    const role = ROLE_KEY_BY_CODE[sim.role[i]];
    const civic = role === 'worker' || role === 'civilian' || role === 'repair_technician';
    const movement = corps ? corps.orderType : sim.orderMode[i] === MODE.RETREAT ? 'retreat' : civic ? 'idle_civic' : 'patrol';
    const duty = crew?.uid === uid ? 'operate_equipment' : medic?.uid === uid ? 'medical_duty'
        : technician?.uid === uid ? 'maintain_equipment' : null;
    const task = activeGoal?.kind ?? duty ?? (corps ? movement : workSiteId ? (society ?? 'site_work') : society ?? movement);
    const view = { uid, role, task, action: society ?? duty ?? movement,
        goalId: activeGoal?.id ?? null, corpsId: corps?.id ?? null, targetId: workSiteId ?? null,
        blockedReason: null, phase: null };
    if (storedTask?.uid === uid && storedTask.factionId === factionId) view.resumeSiteId = storedTask.siteId;
    if (order?.unitUid === uid) {
        view.phase = order.stage;
        view.targetId = order.stage === 'returning' ? order.returnSiteId ?? null
            : ['reserved', 'reserving'].includes(order.stage) ? order.warehouseId ?? order.targetSiteId : order.targetSiteId;
        if (order.stage === 'waiting') view.blockedReason = 'waiting_construction_materials';
        if (order.stage === 'returning' && !order.returnSiteId) view.blockedReason = 'waiting_reachable_storage';
        if (order.stage === 'returning') view.action = 'return_materials';
    }
    if (movingHarvest) {
        const bay = harvest.bayKey && sim.receivingBays.get(harvest.bayKey);
        view.sourceId = harvest.siteId ?? null;
        view.phase = bay?.phase ?? (harvest.approach?.waiting ? 'waiting_at_door'
            : sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST ? 'unloading' : view.targetId ? 'in_transit' : 'waiting_storage');
        if (!view.targetId) view.blockedReason = 'waiting_reachable_storage';
        else if (harvest.approach?.waiting) view.blockedReason = 'waiting_warehouse_door';
    }
    if (civic && sim.taskState[i] === TASK.CIV_LIGHT_DUTY && wound?.lightDuty) {
        view.phase = wound.lightDuty.phase === 'working' ? 'assist_town_registry' : 'walk_to_light_duty';
        view.targetId = wound.lightDuty.siteId;
    }
    const refuge = civic && activeCivilianRefuge(sim, i);
    if (refuge) {
        view.action = refuge.phase === 'indoors' || refuge.phase === 'assembly' ? 'wait_in_refuge'
            : refuge.phase === 'leaving' ? 'leave_refuge' : 'seek_shelter';
        view.phase = refuge.phase;
        view.targetId = refuge.siteId ?? null;
        view.resumeSiteId = refuge.suspended?.siteId ?? null;
        view.blockedReason = refuge.siteId ? null : 'no_safe_building';
    }
    if (post?.relief?.unitUid === uid) view.action = 'relieve_post';
    if (cover) {
        view.action = 'use_cover';
        view.phase = cover.fireControl?.phase ?? null;
        view.targetId = cover.layout.id;
    }
    if (trip?.uid === uid) {
        view.action = trip.paused ? 'pause_resupply' : 'resupply';
        view.phase = trip.phase;
        view.targetId = trip.convoyId ?? trip.siteId ?? null;
        view.blockedReason = trip.paused ? 'under_pressure'
            : trip.phase === 'waiting' ? 'waiting_ammunition' : trip.phase === 'search' ? 'unreachable_or_empty' : null;
    }
    if (sim.orderMode[i] === MODE.ROUTING) view.action = 'withdraw_under_pressure';
    if (crew?.uid === uid) {
        view.action = 'crew_duty';
        view.phase = crew.phase;
        view.targetId = typeof crew.equipment === 'number' ? sim.unitUid[crew.equipment] : crew.equipment;
    }
    if (repair) {
        view.action = technician ? 'repair_work' : 'receive_repair';
        view.phase = repair.phase;
        view.targetId = repair.resupplySiteId ?? repair.siteId ?? repair.convoyId ?? (technician ? repair.uid : null);
        if (view.targetId === repair.uid) view.targetKind = 'unit';
        view.blockedReason = repair.blockedReason ?? (repair.phase === 'awaiting' ? 'waiting_mechanic' : null);
    }
    if (medic?.uid === uid && (medic.job || medic.assist != null || medic.resupplyTrip)) {
        view.action = medic.job ? 'rescue_patient' : medic.assist != null ? 'assist_rescue' : 'restock_medic';
        view.phase = medic.job?.phase ?? (medic.assist != null ? 'assist' : 'resupply');
        view.targetId = medic.job?.hospitalId ?? medic.job?.patientUid ?? medic.resupplyTrip?.id ?? null;
        view.targetKind = medic.job?.hospitalId || medic.resupplyTrip ? 'site' : medic.job?.patientUid != null ? 'unit' : null;
        view.blockedReason = medic.job?.blockedReason ?? null;
        if (medic.job?.phase === 'approach' && medic.job.triage) view.triage = { ...medic.job.triage };
        if (medic.job?.previousHospitalId) view.previousTargetId = medic.job.previousHospitalId;
    } else if (medicalPhase && medicalPhase !== 'stabilized' && medicalPhase !== 'discharged') {
        view.action = medicalPhase;
        view.phase = null;
        view.targetId = wound.inHospital ?? null;
        view.targetKind = wound.inHospital ? 'site' : null;
        view.blockedReason = medicalPhase === 'wait_for_aid' && visibleAidRouteBlock(sim, state, wound) ? 'aid_route_unreachable'
            : medicalPhase === 'awaiting_transport' || medicalPhase === 'hospital_treatment' ? wound.careBlock ?? null : null;
    }
    const walk = sim._societyPathByUnit.get(i);
    const staleWalk = walk?.terrainRevision != null && walk.terrainRevision !== (state?.campaignMap?.sandboxTerrainRevision ?? 0);
    if (!view.blockedReason && (sim._unitPatrolPath.get(i)?.unreachable || (walk?.unreachable && !staleWalk))) {
        view.blockedReason = 'route_unreachable';
    }
    const siteLabel = id => state?.worldSites?.byId?.[id]?.name || id || null;
    const lastDecision = civic && currentCivicDecision(sim, i);
    if (lastDecision) {
        const { uid: _uid, ...decision } = lastDecision;
        const related = decision.targetId === view.targetId || (view.targetId == null && view.blockedReason === decision.reason);
        const current = related && view.action !== 'idle_civic' && !wound?.inHospital;
        view.decision = { ...decision, current,
            targetLabel: decision.targetKind === 'unit' ? null : siteLabel(decision.targetId),
            previousTargetLabel: siteLabel(decision.previousTargetId) };
        if (current && decision.reason === 'waiting_work_face') view.blockedReason = decision.reason;
    }
    if (civic || repair || wound?.inHospital || medic?.job || medic?.resupplyTrip) {
        if (view.targetKind !== 'unit') view.targetLabel = siteLabel(view.targetId);
        if (view.resumeSiteId) view.resumeSiteLabel = siteLabel(view.resumeSiteId);
    }
    const contact = unitThreatContact(sim, i, corps);
    if (contact) view.intel = {
        source: contact.uid !== uid ? 'squad_report' : sim.unitUid[sim._lockedHostileIdx[i]] === contact.targetUid ? 'observed' : 'last_seen',
        atSec: contact.atSec,
    };
    return view;
}

export function factionUnitTaskStatus(sim, state, factionId) {
    if (!sim || sim.isRemoteReplica) return [];
    const factionIdx = sim.factionIdxById.get(factionId);
    if (factionIdx == null) return [];
    const rows = [];
    for (let index = 0; index < sim.capacity; index++) {
        if (sim.alive[index] && sim.factionIdx[index] === factionIdx) rows.push(describeUnitTask(sim, state, index));
    }
    return rows.sort((a, b) => a.uid - b.uid);
}
