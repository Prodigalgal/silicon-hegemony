import { getEraRoleSpec } from '../../eraCatalog.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../battlefieldCatalog.js';
import { getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { medicalRouteRevision } from './medicalRoutes.js';
import { activeAdmissionDestinations } from './medicalAdmissionCommitments.js';

const MAX_EVENTS_PER_FACTION = 48;
const RECOVERY_SAMPLE_SECONDS = 12;
const MAX_RECOVERY_SAMPLES = 20;
const WORKING = new Set([TASK.WORKER_FETCH_MAT, TASK.WORKER_HAUL_TO_SITE, TASK.WORKER_BUILD_OR_REPAIR,
    TASK.CIV_FARMING, TASK.CIV_LIFT_HARVEST, TASK.CIV_HAUL_HARVEST, TASK.CIV_UNLOAD_HARVEST, TASK.WORKER_HANDLING_CARGO]);
const CIVILIANS = new Set([ROLE.CIVILIAN, ROLE.WORKER, ROLE.REPAIR_TECHNICIAN]);
const CASE_TOTALS = ['injured', 'stabilized', 'evacuated', 'admitted', 'recovered', 'deceased'];
const COST_TOTALS = ['admissionMedicine', 'admissionFood', 'evacuationFuel'];
const blank = () => Object.fromEntries(CASE_TOTALS.map(k => [k, 0]));
const bucket = territoryId => ({ territoryId, civilians: blank(), responders: blank(), soldiers: blank(),
    admissionMedicine: 0, admissionFood: 0, evacuationFuel: 0 });

function atTerritory(sim, unit, state) {
    const raster = getBaseMapRaster(state?.campaignMap);
    if (!raster || unit == null) return null;
    const x = Math.max(0, Math.min(raster.width - 1, Math.floor(sim.x[unit] * raster.width)));
    const y = Math.max(0, Math.min(raster.height - 1, Math.floor(sim.y[unit] * raster.height)));
    const index = raster.regionGrid[y * raster.width + x];
    return index >= 0 ? raster.regionIds[index] ?? null : null;
}

function sheetFor(sim, factionId) {
    if (!factionId || !sim.humanCostByFaction || sim.isRemoteReplica) return null;
    let sheet = sim.humanCostByFaction.get(factionId);
    if (!sheet) {
        sheet = { totals: bucket(null), regions: Object.create(null), recent: [], nextEventId: 1 };
        sim.humanCostByFaction.set(factionId, sheet);
    }
    return sheet;
}

function pushMedicalEvent(sim, sheet, territoryId, changes, row) {
    changes(sheet.totals);
    if (territoryId) {
        if (!Object.hasOwn(sheet.regions, territoryId)) {
            Object.defineProperty(sheet.regions, territoryId, { value: bucket(territoryId), enumerable: true });
        }
        changes(sheet.regions[territoryId]);
    }
    sheet.recent.push({ id: sheet.nextEventId++, atSec: Math.round(sim.simTimeSec * 10) / 10, territoryId, ...row });
    if (sheet.recent.length > MAX_EVENTS_PER_FACTION) sheet.recent.shift();
    sim.summaryRevision++;
}

export function recordHumanCare(sim, unit, kind, { state = sim._lastStateRef, wound = null, territoryId = null } = {}) {
    if (!CASE_TOTALS.includes(kind) || !sim.alive[unit]) return false;
    const role = sim.role[unit], spec = getEraRoleSpec(role, sim.unitEra[unit]);
    if (role === ROLE.ZOMBIE || spec.isVehicle || spec.isMounted) return false;
    const sheet = sheetFor(sim, sim.factionIds[sim.factionIdx[unit]]);
    if (!sheet) return false;
    // An interruption or change of route is not another evacuation. A
    // subsequent physical re-admission is a separate actual hospital visit.
    if (wound && kind !== 'admitted') {
        const counted = wound.historyRecorded ??= {};
        if (counted[kind]) return false;
        counted[kind] = true;
    }
    const group = CIVILIANS.has(role) ? 'civilians' : role === ROLE.MEDIC ? 'responders' : 'soldiers';
    const area = territoryId ?? atTerritory(sim, unit, state);
    pushMedicalEvent(sim, sheet, area, target => { target[group][kind] += 1; }, { kind, group });
    return true;
}

export function recordHumanCareCost(sim, factionId, territoryId, values) {
    const costs = Object.fromEntries(COST_TOTALS.filter(key => Number.isFinite(values[key]) && values[key] > 0).map(key => [key, values[key]]));
    if (!Object.keys(costs).length) return false;
    const sheet = sheetFor(sim, factionId);
    if (!sheet) return false;
    pushMedicalEvent(sim, sheet, territoryId, target => {
        for (const key of Object.keys(costs)) target[key] += costs[key];
    }, { kind: 'resources', ...costs });
    return true;
}

function activeHospitalCapacity(sim, state, factionId, territoryId) {
    const sites = state.worldSites?.byId ?? {}, hubs = Object.create(null);
    for (const site of Object.values(sites)) {
        if (site.kind !== WORLD_SITE_KINDS.HOSPITAL || site.ownerFactionId !== factionId
            || (territoryId && territoryId !== site.regionId)) continue;
        const node = hubs[site.regionId] ??= { open: 0, beds: 0, occupied: 0, incoming: 0, medicine: 0, food: 0 };
        if (site.status === 'operational' && site.hp > 0 && !site.decommission) {
            node.open++;
            node.beds += (site.level ?? 1) * 3;
        }
    }
    for (const [region, node] of Object.entries(hubs)) {
        const endpoint = getSettlementCargoEndpoint(state, region);
        if (endpoint?.territory?.owner === factionId) {
            node.medicine = endpoint.settlement.storage[R.MEDICINE] ?? 0;
            node.food = endpoint.settlement.storage[R.FOOD] ?? 0;
        }
    }
    for (const [i, wound] of sim.medicalWoundsByUnit ?? []) {
        if (!sim.alive[i] || sim.unitUid[i] !== wound.uid || sim.factionIds[sim.factionIdx[i]] !== factionId) continue;
        const site = sites[wound.inHospital];
        const hub = site?.ownerFactionId === factionId ? hubs[site.regionId] : null;
        if (hub) hub.occupied++;
    }
    for (const hospital of activeAdmissionDestinations(sim, state)) {
        if (hospital.ownerFactionId === factionId && hubs[hospital.regionId]) hubs[hospital.regionId].incoming++;
    }
    return hubs;
}

function currentAftermath(sim, state, factionId, territoryId) {
    const aid = { waiting: 0, unreachable: 0, waitingAdmission: 0, evacuating: 0 };
    const refuge = { leavingWork: 0, indoors: 0, assembly: 0, leavingRefuge: 0 };
    const sites = state.worldSites?.byId ?? {};
    const insideScope = (i, uid, siteId = null) => sim.alive[i] && sim.unitUid[i] === uid
        && sim.factionIds[sim.factionIdx[i]] === factionId
        && (!territoryId || (sites[siteId]?.regionId ?? atTerritory(sim, i, state)) === territoryId);
    for (const [i, wound] of sim.medicalWoundsByUnit ?? []) {
        if (!insideScope(i, wound.uid, wound.inHospital)) continue;
        if (wound.inHospital) continue;
        if (wound.roadTransportId != null || wound.carriedBy != null || wound.awaitingLift) aid.evacuating++;
        else if (wound.careBlock) aid.waitingAdmission++;
        else if (wound.aidRequest || wound.requested) {
            aid.waiting++;
            if (wound.approachBlock?.until > sim.simTimeSec && wound.approachBlock.rev === medicalRouteRevision(state)) aid.unreachable++;
        }
    }
    for (const [i, claim] of sim.civilianRefuges ?? []) {
        if (!insideScope(i, claim.uid, claim.siteId) || claim.factionId !== factionId) continue;
        if (claim.phase === 'indoors') refuge.indoors++;
        else if (claim.phase === 'assembly') refuge.assembly++;
        else if (claim.phase === 'leaving') refuge.leavingRefuge++;
        else refuge.leavingWork++;
    }
    return { aid, refuge };
}

// Sample existing authoritative production, stocks and labor. No second
// population counter, economy tick, or duplicate billing is introduced.
export function sampleRegionalRecovery(sim, state) {
    if (sim.isRemoteReplica || !state?.pixelSandboxEnabled || !sim.humanCostByFaction?.size) return;
    const atSec = Math.floor(sim.simTimeSec / RECOVERY_SAMPLE_SECONDS) * RECOVERY_SAMPLE_SECONDS;
    if (sim._lastRegionalRecoverySample === atSec) return;
    sim._lastRegionalRecoverySample = atSec;
    const focal = new Map();
    const sites = state.worldSites?.byId ?? {};
    for (const [factionId, sheet] of sim.humanCostByFaction) {
        if (sheet.recoveryAtSec === atSec) continue;
        sheet.recoveryAtSec = atSec;
        const rows = new Map();
        for (const id of Object.keys(sheet.regions ?? {}).sort().slice(0, 24)) {
            if (state.territories?.[id]?.owner !== factionId) continue;
            const endpoint = getSettlementCargoEndpoint(state, id);
            if (!endpoint || endpoint.territory.owner !== factionId) continue;
            const town = endpoint.settlement;
            const economy = state.totalWarSandbox?.economy?.bySettlementId?.[town.id];
            rows.set(id, { atSec, population: 0, working: 0, unavailable: 0, housingLevels: 0,
                food: town.storage?.[R.FOOD] ?? 0, medicine: town.storage?.[R.MEDICINE] ?? 0,
                foodOutput: economy?.production?.[R.FOOD] ?? null,
                harvestDelivered: economy?.harvestReceipts?.food ?? null });
        }
        if (rows.size) focal.set(factionId, { rows, sheet });
    }
    if (!focal.size) return;
    for (const site of Object.values(sites)) {
        const row = focal.get(site.ownerFactionId)?.rows.get(site.regionId);
        if (row && site.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK && site.status === 'operational' && site.hp > 0 && !site.decommission) {
            row.housingLevels += site.level ?? 1;
        }
    }
    for (let n = 0; n < sim.aliveListLen; n++) {
        const i = sim.aliveIndices[n];
        if (!sim.alive[i] || !CIVILIANS.has(sim.role[i])) continue;
        const fid = sim.factionIds[sim.factionIdx[i]];
        const rows = focal.get(fid)?.rows;
        if (!rows) continue;
        const home = sites[sim.homeSiteId?.[i]];
        const row = rows.get(home?.ownerFactionId === fid ? home.regionId : atTerritory(sim, i, state));
        if (!row) continue;
        row.population++;
        const wound = sim.medicalWoundsByUnit?.get(i);
        const refuge = sim.civilianRefuges?.get(i);
        const affected = (wound?.uid === sim.unitUid[i] && (wound.inHospital || wound.requested || wound.aidRequest || wound.roadTransportId != null))
            || (refuge?.uid === sim.unitUid[i] && refuge.factionId === fid);
        if (affected) row.unavailable++;
        else if (WORKING.has(sim.taskState[i]) || (sim.taskState[i] === TASK.CIV_LIGHT_DUTY && wound?.uid === sim.unitUid[i] && wound.lightDuty?.phase === 'working')) row.working++;
    }
    for (const { rows, sheet } of focal.values()) {
        sheet.recovery ??= Object.create(null);
        for (const [id, row] of rows) {
            let history = Object.hasOwn(sheet.recovery, id) ? sheet.recovery[id] : null;
            if (!history) Object.defineProperty(sheet.recovery, id, { value: history = [], enumerable: true, configurable: true });
            history.push(row);
            if (history.length > MAX_RECOVERY_SAMPLES) history.shift();
        }
    }
    sim.summaryRevision++;
}

// Keep an earlier delivery when a replacement later turns into a ruin: its
// own new loss then reopens one gap, rather than bringing back both footprints.
function countUncoveredHousing(row) {
    let missing = 0;
    for (const event of row.housingEvents.sort((a, b) => a.at - b.at || b.loss - a.loss)) {
        if (event.loss) missing++;
        else if (missing) missing--;
    }
    return missing;
}

export function districtRecoveryNeeds(sim,state,factionId,territoryId = null) {
    if (!sim || !state?.pixelSandboxEnabled || !state.factions?.[factionId]
        || (sim.isRemoteReplica && !sim.isLocalWorkerReplica)) return [];
    const clinics = activeHospitalCapacity(sim,state,factionId,territoryId);
    const rows = new Map();
    const add = id => {
        if (!id || (territoryId && id !== territoryId) || state.territories?.[id]?.owner !== factionId) return null;
        let row = rows.get(id);
        if (!row) rows.set(id,row={id,openHomes:0,housingEvents:[],buildingHomes:0,ruinedClinics:0,buildingClinics:0});
        return row;
    };
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (site.ownerFactionId !== factionId && site.formerOwnerFactionId !== factionId) continue;
        if (site.kind !== WORLD_SITE_KINDS.RESIDENTIAL_BLOCK && site.kind !== WORLD_SITE_KINDS.HOSPITAL) continue;
        const row=add(site.regionId);
        if (!row) continue;
        const ruined=site.status==='ruined' || site.hp<=0 || site.decommission;
        if (site.kind===WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) {
            const own = site.ownerFactionId === factionId;
            const lost = Number.isFinite(site.housingLostAtMs);
            const failed = site.status === 'ruined' || site.hp <= 0;
            const ready = own && site.status === 'operational' && !ruined;
            const openedAt = site.housingOpenedAtMs ?? site.builtAtMs;
            // Existing homes do not satisfy a subsequent loss. With an older
            // snapshot, count the build time only for a site known to be open.
            if ((ready || (lost && site.housingOpenedAtMs != null))
                && Number.isFinite(openedAt) && openedAt > 0
                && (site.civilPlan?.factionId ?? site.ownerFactionId ?? site.formerOwnerFactionId) === factionId) {
                row.housingEvents.push({ at: openedAt, loss: 0 });
            }
            if (failed || (lost && ready)) {
                row.housingEvents.push({ at: site.housingLostAtMs ?? site.updatedAtMs ?? site.builtAtMs ?? 0, loss: 1 });
            }
            if (ready && lost && site.capturedAtMs >= site.housingLostAtMs) {
                row.housingEvents.push({ at: site.capturedAtMs, loss: 0 });
            }
            if (own && !ruined && site.status === 'constructing') row.buildingHomes++;
            if (ready) row.openHomes++;
        } else if (ruined) row.ruinedClinics++;
        else if (site.status==='constructing') row.buildingClinics++;
    }
    const sheet=sim.humanCostByFaction?.get(factionId);
    for (const id of Object.keys(sheet?.regions ?? {})) add(id);
    for (const [unit,wound] of sim.medicalWoundsByUnit ?? []) {
        if (sim.alive[unit] && sim.unitUid[unit]===wound.uid && sim.factionIds[sim.factionIdx[unit]]===factionId
            && (wound.requested || wound.aidRequest || wound.careBlock)) add(atTerritory(sim,unit,state));
    }
    for (const [unit,refuge] of sim.civilianRefuges ?? []) {
        if (sim.alive[unit] && sim.unitUid[unit]===refuge.uid && refuge.factionId===factionId) {
            add(state.worldSites?.byId?.[refuge.siteId]?.regionId ?? atTerritory(sim,unit,state));
        }
    }
    const needs=[];
    for (const row of rows.values()) {
        const id=row.id, clinic=clinics[id];
        const {aid,refuge}=currentAftermath(sim,state,factionId,id);
        const queued=aid.waiting+aid.waitingAdmission;
        const sheltering=refuge.indoors+refuge.assembly+refuge.leavingWork;
        const returning=refuge.leavingRefuge;
        if (!clinic?.open && !row.buildingClinics && (queued >= 2 || (queued > 0 && row.ruinedClinics > 0))) {
            needs.push({ territoryId:id, kind:'build_structures', siteKind:WORLD_SITE_KINDS.HOSPITAL,
                count:1, priority:3, reason:'recovery_restore_clinic', score:40+queued*6 });
        }
        const uncovered = countUncoveredHousing(row);
        if (!row.buildingHomes && (uncovered > 0 || sheltering > row.openHomes*4+2)) {
            const damaged=Math.min(4,uncovered);
            needs.push({ territoryId:id, kind:'build_structures', siteKind:WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
                count:1, priority:sheltering>=3?3:2,
                reason:sheltering>=3?'recovery_expand_refuge':'recovery_rebuild_housing', score:14+damaged*4+sheltering*2+returning });
        }
    }
    const active = new Set();
    for (const goal of sim.autonomyGoals?.values() ?? []) {
        if (goal.factionId!==factionId || !['active','blocked'].includes(goal.status)
            || goal.kind!=='build_structures' || !goal.siteKind) continue;
        for (const id of goal.regionIds ?? [goal.territoryId]) active.add(`${id}:${goal.siteKind}`);
    }
    return needs.filter(need=>!active.has(`${need.territoryId}:${need.siteKind}`))
        .sort((a,b)=>b.score-a.score||a.territoryId.localeCompare(b.territoryId)||a.siteKind.localeCompare(b.siteKind));
}

export function regionalMedicalPriority(sim, state, factionId) {
    if (!sim || (sim.isRemoteReplica && !sim.isLocalWorkerReplica) || !state?.pixelSandboxEnabled) return null;
    const hubs = activeHospitalCapacity(sim, state, factionId);
    let best = null;
    for (const [territoryId, clinic] of Object.entries(hubs).sort(([a], [b]) => a.localeCompare(b))) {
        if (!clinic.open || state.territories?.[territoryId]?.owner !== factionId) continue;
        const care = currentAftermath(sim, state, factionId, territoryId);
        const waiting = care.aid.waiting + care.aid.waitingAdmission + clinic.incoming;
        if (!waiting) continue;
        const intake = Math.min(clinic.beds, Math.max(1, waiting));
        const medicineTarget = intake * 2 + 2, foodTarget = intake * 2 + 4;
        const shortages = [[R.MEDICINE, medicineTarget, clinic.medicine], [R.FOOD, foodTarget, clinic.food]];
        for (const [resourceType, stockTarget, actual] of shortages) {
            const score = waiting * 3 + Math.max(0, stockTarget - actual);
            if (actual < stockTarget && (!best || score > best.score)) best = { territoryId, resourceType, stockTarget, score };
        }
    }
    return best;
}

export function humanCareSnapshot(sim, state, factionId, territoryId = null) {
    if (!sim || (sim.isRemoteReplica && !sim.isLocalWorkerReplica) || !state?.pixelSandboxEnabled || !state.factions?.[factionId]) return null;
    if (territoryId && state.territories?.[territoryId]?.owner !== factionId) return null;
    const sheet = sim.humanCostByFaction?.get(factionId);
    const row = territoryId ? sheet?.regions?.[territoryId] : sheet?.totals;
    const entries = territoryId ? {} : Object.fromEntries(Object.entries(sheet?.regions ?? {})
        .filter(([id]) => state.territories?.[id]?.owner === factionId));
    const recovery = territoryId ? { [territoryId]: sheet?.recovery?.[territoryId] ?? [] }
        : Object.fromEntries(Object.entries(sheet?.recovery ?? {}).filter(([id]) => state.territories?.[id]?.owner === factionId));
    const clone = target => ({ ...target, civilians: { ...target.civilians }, responders: { ...target.responders }, soldiers: { ...target.soldiers } });
    return { ...clone(row ?? bucket(territoryId)), regions: Object.fromEntries(Object.entries(entries)
        .map(([id, value]) => [id, clone(value)])), clinics: activeHospitalCapacity(sim, state, factionId, territoryId),
        ...currentAftermath(sim, state, factionId, territoryId),
        needs: districtRecoveryNeeds(sim,state,factionId,territoryId).slice(0,8).map(({score:_score,...need})=>need),
        recovery: Object.fromEntries(Object.entries(recovery).map(([id, rows]) => [id, rows.map(row => ({...row}))])),
        recent: (sheet?.recent ?? []).filter(event => territoryId ? event.territoryId === territoryId
            : !event.territoryId || state.territories?.[event.territoryId]?.owner === factionId).slice(-16).map(event => ({ ...event })) };
}
