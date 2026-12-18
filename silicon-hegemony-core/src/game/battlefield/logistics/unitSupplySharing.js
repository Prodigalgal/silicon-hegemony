import { unitAmmunitionResource } from './fieldAmmunition.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { BATTLEFIELD_ROLES as ROLE, UNIT_ORDER_MODES as ORDER } from '../battlefieldCatalog.js';
import { PLANE_WIDTH_METRES as WIDTH, PLANE_HEIGHT_METRES as HEIGHT } from '../navigation/planarCourse.js';
import { firstSiteAlongRoute } from '../navigation/siteNavigation.js';
import { hasClearLandLine } from '../navigation/terrainPassability.js';
import { hasMedicalMovementOverride } from '../simulation/medicalWounds.js';
import { movementDistanceMetres } from '../unitLocomotion.js';

const RANGE = 5;
const ROW = Math.ceil(WIDTH / RANGE) + 2;
const COOLDOWN_SEC = 6;
const LOW = 0.15;

export function isSharingSupply(sim, i) {
    if (!sim.supplyShares?.length || !sim.alive[i]) return false;
    const uid = sim.unitUid[i];
    if (sim.supplyShareCooldowns.get(i)?.uid !== uid) return false;
    for (const event of sim.supplyShares) {
        if ((event.from === i && event.fromUid === uid) || (event.to === i && event.toUid === uid)) {
            return sim.simTimeSec < event.startedAt + event.duration;
        }
    }
    return false;
}

function stockKind(sim, i) {
    if (!sim.alive[i] || sim.hp[i] <= 0 || !sim.maxAmmo[i] || sim.embarkedFerryId[i] >= 0
        || sim.orderMode[i] === ORDER.ROUTING || sim.orderMode[i] === ORDER.RETREAT
        || sim.carryKind[i] || sim.passengerTransfersByUnit.has(i) || sim.equipmentCrewByUnit.has(i)
        || sim.residentialVisits.has(i) || sim.cargoHandlingByUnit.has(i)
        || sim.workMaterialOrdersByUnit.has(i) || sim._pioneerUnitSet.has(i)
        || hasMedicalMovementOverride(sim, i)) return null;
    const role = sim.role[i];
    if (role === ROLE.CIVILIAN || role === ROLE.WORKER || role === ROLE.ZOMBIE
        || role === ROLE.MEDIC || role === ROLE.REPAIR_TECHNICIAN) return null;
    const spec = getEraRoleSpec(role, sim.unitEra[i]);
    if (spec.isVehicle || spec.isMelee || spec.isMounted || !spec.maxAmmo) return null;
    const trip = sim.supplyTrips.get(i);
    if (trip?.phase === 'loading' || trip?.phase === 'waiting') return null;
    return spec.weaponKind;
}

function clearPath(sim, state, a, b) {
    const x = sim.x[a], y = sim.y[a], tx = sim.x[b], ty = sim.y[b];
    return !firstSiteAlongRoute(sim._siteNavigation, x, y, tx, ty, 0)
        && (!state?.campaignMap || hasClearLandLine(state.campaignMap, x, y, tx, ty, 0));
}

function available(sim, i) {
    return sim.ammo[i] - Math.ceil(sim.maxAmmo[i] * 0.5);
}

function advanceShares(sim, state) {
    const events = sim.supplyShares;
    let kept = 0;
    for (const event of events) {
        const { from, to, amount, kind, faction } = event;
        // Neither inventory was debited at launch. Losing either participant
        // or receiving another delivery can cancel without a refund mutation.
        if (!Number.isSafeInteger(amount) || amount <= 0 || from === to || !kind
            || sim.unitUid[from] !== event.fromUid || sim.unitUid[to] !== event.toUid
            || sim.factionIdx[from] !== faction || sim.factionIdx[to] !== faction
            || stockKind(sim, from) !== kind || stockKind(sim, to) !== kind
            || !event.resource || unitAmmunitionResource(sim.role[from], sim.unitEra[from]) !== event.resource
            || unitAmmunitionResource(sim.role[to], sim.unitEra[to]) !== event.resource
            || available(sim, from) < amount || sim.ammo[to] + amount > sim.maxAmmo[to]
            || sim.ammo[to] > sim.maxAmmo[to] * LOW
            || movementDistanceMetres(sim.x[from] - sim.x[to], sim.y[from] - sim.y[to]) > RANGE + 1) continue;

        event.x1 = sim.x[to];
        event.y1 = sim.y[to];
        if (sim.simTimeSec < event.startedAt + event.duration) {
            events[kept++] = event;
            continue;
        }
        if (!clearPath(sim, state, from, to)) continue;
        sim.ammo[from] -= amount;
        sim.ammo[to] += amount;
        if (sim.ammo[to] > sim.maxAmmo[to] * 0.2) sim.supplyTrips.delete(to);
        sim.summaryRevision++;
    }
    events.length = kept;
}

function cell(sim, i) {
    return Math.floor(sim.x[i] * WIDTH / RANGE) + ROW * Math.floor(sim.y[i] * HEIGHT / RANGE);
}

function offer(sim, state, buckets, to) {
    const faction = sim.factionIdx[to];
    const kind = stockKind(sim, to);
    const resource = unitAmmunitionResource(sim.role[to], sim.unitEra[to]);
    if (!resource) return;
    const target = Math.ceil(sim.maxAmmo[to] * 0.30);
    const amount = target - sim.ammo[to];
    const center = cell(sim, to);
    let from = -1;
    let distance = RANGE;
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const local = buckets.get(center + dy * ROW + dx);
            if (!local) continue;
            for (const i of local) {
                if (sim.factionIdx[i] !== faction || sim.supplyShareCooldowns.has(i) || available(sim, i) < amount) continue;
                const gap = movementDistanceMetres(sim.x[i] - sim.x[to], sim.y[i] - sim.y[to]);
                if (gap > distance || stockKind(sim, i) !== kind
                    || unitAmmunitionResource(sim.role[i], sim.unitEra[i]) !== resource || !clearPath(sim, state, i, to)) continue;
                from = i;
                distance = gap;
            }
        }
    }
    if (from < 0) return;
    const startedAt = sim.simTimeSec;
    const duration = 0.35 + 0.25 * distance / RANGE;
    sim.supplyShares.push({
        from, to, fromUid: sim.unitUid[from], toUid: sim.unitUid[to], kind, resource, faction, amount,
        x0: sim.x[from], y0: sim.y[from], x1: sim.x[to], y1: sim.y[to], startedAt, duration,
    });
    const until = startedAt + duration + COOLDOWN_SEC;
    sim.supplyShareCooldowns.set(from, { uid: sim.unitUid[from], until });
    sim.supplyShareCooldowns.set(to, { uid: sim.unitUid[to], until });
}

export function stepUnitSupplySharing(sim, state) {
    if (sim.supplyShares.length) advanceShares(sim, state);
    if (sim.stepCount % 10 !== 1) return;
    const cooldowns = sim.supplyShareCooldowns;
    for (const [i, item] of cooldowns) {
        if (item.until <= sim.simTimeSec || item.uid !== sim.unitUid[i] || !sim.alive[i]) cooldowns.delete(i);
    }

    const requests = [];
    for (let a = 0; a < sim.aliveListLen; a++) {
        const i = sim.aliveIndices[a];
        if (sim.maxAmmo[i] && sim.ammo[i] <= sim.maxAmmo[i] * LOW && !cooldowns.has(i) && stockKind(sim, i)) requests.push(i);
    }
    if (!requests.length) return;
    // Use small physical cells: the normal strategic hash spans many hand-off distances.
    const buckets = new Map();
    for (let a = 0; a < sim.aliveListLen; a++) {
        const i = sim.aliveIndices[a];
        if (cooldowns.has(i) || available(sim, i) <= 0 || sim.supplyTrips.has(i)) continue;
        const key = cell(sim, i);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(i);
    }
    requests.sort((a, b) => sim.ammo[a] / sim.maxAmmo[a] - sim.ammo[b] / sim.maxAmmo[b]);
    for (const to of requests) offer(sim, state, buckets, to);
}
