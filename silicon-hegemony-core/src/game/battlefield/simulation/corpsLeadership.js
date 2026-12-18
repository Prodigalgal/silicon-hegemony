import { BATTLEFIELD_ROLES, isCorpsEligibleRole, UNIT_ORDER_MODES as MODE } from '../battlefieldCatalog.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { hasMedicalMovementOverride } from './medicalWounds.js';

export function setCorpsPhase(corps, phase, reason, now) {
    if (corps.state === phase && corps.phaseDecision?.reason === reason) return;
    corps.state = phase;
    corps.phaseDecision = { phase, reason, atSec: now, waypointIndex: corps.waypointIdx ?? 0 };
}

export function isCorpsMarching(corps) {
    return corps.state === 'advancing' || corps.state === 'engaging' || corps.state === 'retreating';
}

export function corpsMemberOrder(corps) {
    if (!corps) return MODE.LOOSE_PATROL;
    if (corps.state === 'rallying') return MODE.RALLY_TO_CAPTAIN;
    if (corps.state === 'retreating') return MODE.RETREAT;
    if (corps.state === 'holding') {
        return corps.orderType === 'garrison' || corps.orderType === 'patrol' ? MODE.GARRISON_LINE : MODE.CORPS_HOLD;
    }
    return MODE.CORPS_MARCH;
}

export function hasCorpsCaptain(sim, corps) {
    const i = corps.captainIdx;
    return sim.alive[i] && sim.corpsId[i] === corps.id && sim.factionIds[sim.factionIdx[i]] === corps.factionId
        && (corps.captainUid == null || corps.captainUid === sim.unitUid[i]);
}

export function isCorpsCaptain(sim, unit) {
    const id = sim.corpsId?.[unit];
    const corps = id >= 0 ? sim.corpsById?.get(id) : null;
    return corps?.captainIdx === unit && hasCorpsCaptain(sim, corps);
}

function captainFit(sim, i, x, y, ferryId) {
    const spec = getEraRoleSpec(sim.role[i], sim.unitEra[i]);
    const unavailable = sim.orderMode[i] === MODE.ROUTING || hasMedicalMovementOverride(sim, i)
        || (ferryId != null ? sim.embarkedFerryId[i] !== ferryId : sim.embarkedFerryId[i] >= 0);
    const distance = movementDistanceMetres(sim.x[i] - x, sim.y[i] - y);
    const equipmentPenalty = spec.isVehicle ? 55 : spec.isMounted ? 30 : 0;
    return Math.min(distance, 10000) + (unavailable ? 20000 : 0) + equipmentPenalty - 2 * sim.veteranRank[i];
}

export function selectInitialCorpsCaptain(sim, selected, x, y) {
    let captain = selected[0].idx;
    let best = Infinity;
    for (const { idx } of selected) {
        const score = captainFit(sim, idx, x, y);
        if (score < best) {
            captain = idx;
            best = score;
        }
    }
    return captain;
}

export function replaceCorpsCaptain(sim, corps, lastX, lastY) {
    if (hasCorpsCaptain(sim, corps)) return true;
    const x = corps.marchAnchor?.x ?? lastX ?? corps._captainX ?? corps.rallyX ?? corps.targetX ?? 0.5;
    const y = corps.marchAnchor?.y ?? lastY ?? corps._captainY ?? corps.rallyY ?? corps.targetY ?? 0.5;
    const faction = sim.factionIdxById.get(corps.factionId);
    const ferryId = corps.state === 'ferrying' ? corps.ferryPlan?.ferryConvoyId : null;
    let successor = -1;
    let best = Infinity;
    for (let i = 0; i < sim.capacity; i++) {
        if (!sim.alive[i] || sim.corpsId[i] !== corps.id || sim.factionIdx[i] !== faction) continue;
        const role = sim.role[i];
        if (!isCorpsEligibleRole(role) && role !== BATTLEFIELD_ROLES.CAPTAIN) continue;
        const score = captainFit(sim, i, x, y, ferryId);
        if (score < best) {
            successor = i;
            best = score;
        }
    }
    if (successor < 0) {
        corps.state = 'dispersed';
        corps.captainIdx = -1;
        sim.corpsById.delete(corps.id);
        sim.summaryRevision += 1;
        return false;
    }
    corps.captainIdx = successor;
    corps.captainUid = sim.unitUid[successor];
    corps._captainX = sim.x[successor];
    corps._captainY = sim.y[successor];
    corps._stallSec = 0;
    corps._lastCapX = corps._captainX;
    corps._lastCapY = corps._captainY;
    if (isCorpsMarching(corps)) corps.marchAnchor = { x, y };
    if (corps.state !== 'airborne' && corps.state !== 'ferrying' && sim.orderMode[successor] !== MODE.ROUTING) {
        sim.orderMode[successor] = corpsMemberOrder(corps);
    }
    sim._unitPatrolPath.delete(successor);
    sim.summaryRevision += 1;
    return true;
}
