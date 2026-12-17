import { isWorldAutonomyEnabled } from '../../../ai/policy/aiControlSwitches.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { isCorpsEligibleRole, SOCIETY_TASK_STATES, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { findContinuousLandPath, hasClearLandLine } from '../continuousPathfinding.js';
import { releaseFieldCoverSlot } from '../../../ai/tactics/fieldCoverAi.js';
import { hasMedicalMovementOverride } from './medicalWounds.js';
import { equipmentLacksCrew } from './equipmentCrew.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { isActiveAutonomyGoal } from '../autonomy/autonomyGoalPolicy.js';

const REINFORCEMENT_INTERVAL_SEC = 0.9;
const REINFORCEMENT_RANGE_WORLD = 11;
export const POST_COVER_RADIUS_WORLD = 3.6;

export function isHoldingDefensiveLine(corps) {
    return corps?.state === 'holding' && (corps.orderType === 'garrison' || corps.orderType === 'patrol');
}

export function getGarrisonMaterialNeed(sim, corps, factionId) {
    if (corps.factionId !== factionId || !isHoldingDefensiveLine(corps)) return null;
    const task = corps.defense?.coverTask;
    const need = task?.materialNeed;
    const gap = corps.defense?.posts?.[task?.postIndex]?.coverGap;
    return task?.status === 'waiting_materials' && need?.expiresAtSec > sim.simTimeSec
        && gap && sim.simTimeSec - gap.observedAtSec < 0.6 ? need : null;
}

export function isOccupiedGarrisonPost(sim, corps, post) {
    const unit = post.unitIndex;
    return sim.alive[unit] && sim.unitUid[unit] === post.unitUid && sim.corpsId[unit] === corps.id
        && sim.factionIds[sim.factionIdx[unit]] === corps.factionId;
}

export function getAssignedGarrisonPost(sim, corps, unit) {
    return corps?.defense?.posts?.find(post => (post.unitIndex === unit && isOccupiedGarrisonPost(sim, corps, post))
        || (post.relief?.unitIndex === unit && isOccupiedGarrisonPost(sim, corps, post.relief))) ?? null;
}

export function reportGarrisonCover(sim, corps, unit, slot, threatX, threatY) {
    if ((sim.stepCount + unit) % 5 !== 0 || !isHoldingDefensiveLine(corps)) return;
    const post = getAssignedGarrisonPost(sim, corps, unit);
    if (!post) return;
    if (slot) {
        post.coverSiteId = slot.layout.id;
        post.coverGap = null;
        return;
    }
    if (!Number.isFinite(threatX) || !Number.isFinite(threatY)) return;
    const distance = Math.hypot((sim.x[unit] - post.x) * SANDTABLE_WORLD_W, (sim.y[unit] - post.y) * SANDTABLE_WORLD_H);
    if (distance > POST_COVER_RADIUS_WORLD) return;
    const previous = post.coverGap;
    post.coverGap = {
        sinceSec: previous && sim.simTimeSec - previous.observedAtSec < 0.75 ? previous.sinceSec : sim.simTimeSec,
        observedAtSec: sim.simTimeSec,
        threatX,
        threatY,
    };
}

export function bindGarrisonPost(sim, corpsId, post, unit) {
    const { x, y } = post;
    post.unitIndex = unit;
    post.unitUid = sim.unitUid[unit];
    releaseFieldCoverSlot(sim, unit);
    sim.corpsId[unit] = corpsId;
    sim.orderMode[unit] = UNIT_ORDER_MODES.GARRISON_LINE;
    sim.taskTargetSiteId[unit] = null;
    sim.taskState[unit] = SOCIETY_TASK_STATES.IDLE;
    sim.taskTimer[unit] = 0;
    sim.homeX[unit] = sim.goalX[unit] = x;
    sim.homeY[unit] = sim.goalY[unit] = y;
    sim.wanderTimer[unit] = 0.5;
    sim._unitPatrolPath.delete(unit);
    sim._societyPathByUnit?.delete(unit);
}

export function sampleGarrisonPost(waypoints, index, count) {
    const last = waypoints.length - 1;
    const sample = count > 1 ? (index / (count - 1)) * last : last / 2;
    const a = waypoints[Math.floor(sample)];
    const b = waypoints[Math.ceil(sample)];
    const progress = sample % 1;
    return [a[0] + (b[0] - a[0]) * progress, a[1] + (b[1] - a[1]) * progress];
}

function restoreLegacyPosts(sim, corps) {
    const posts = [];
    for (let i = 0; i < sim.aliveListLen; i += 1) {
        const unitIndex = sim.aliveIndices[i];
        if (sim.corpsId[unitIndex] !== corps.id) continue;
        posts.push({ x: sim.homeX[unitIndex], y: sim.homeY[unitIndex], unitIndex, unitUid: sim.unitUid[unitIndex] });
    }
    const route = corps.waypoints?.length ? corps.waypoints : [[corps.targetX, corps.targetY]];
    const intended = Math.max(posts.length, corps.initialUnitCount || 0);
    for (let i = posts.length; i < intended; i += 1) {
        const [x, y] = sampleGarrisonPost(route, i, intended);
        if (Number.isFinite(x) && Number.isFinite(y)) posts.push({ x, y, unitIndex: -1, unitUid: null });
    }
    return posts;
}

function findPostReinforcement(sim, state, corps, post) {
    const candidates = [];
    const minX = Math.max(0, Math.floor((post.x - REINFORCEMENT_RANGE_WORLD / SANDTABLE_WORLD_W) * HASH_W));
    const minY = Math.max(0, Math.floor((post.y - REINFORCEMENT_RANGE_WORLD / SANDTABLE_WORLD_H) * HASH_H));
    const maxX = Math.min(HASH_W - 1, Math.floor((post.x + REINFORCEMENT_RANGE_WORLD / SANDTABLE_WORLD_W) * HASH_W));
    const maxY = Math.min(HASH_H - 1, Math.floor((post.y + REINFORCEMENT_RANGE_WORLD / SANDTABLE_WORLD_H) * HASH_H));
    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            for (let unit = sim.cellHead[y * HASH_W + x]; unit >= 0; unit = sim.nextUnit[unit]) {
                if (!sim.alive[unit] || sim.factionIds[sim.factionIdx[unit]] !== corps.factionId || sim.corpsId[unit] >= 0
                    || !isCorpsEligibleRole(sim.role[unit]) || sim.orderMode[unit] !== UNIT_ORDER_MODES.LOOSE_PATROL
                    || sim.embarkedFerryId[unit] >= 0 || sim.suppression[unit] >= 0.5 || sim.morale[unit] < 0.42
                    || hasMedicalMovementOverride(sim, unit) || sim.equipmentCrewByUnit.has(unit) || equipmentLacksCrew(sim, unit)
                    || sim.hp[unit] < sim.maxHp[unit] * 0.45 || (sim.maxAmmo[unit] > 0 && sim.ammo[unit] <= 1)) continue;
                const distance = Math.hypot((sim.x[unit] - post.x) * SANDTABLE_WORLD_W, (sim.y[unit] - post.y) * SANDTABLE_WORLD_H);
                if (distance <= REINFORCEMENT_RANGE_WORLD) candidates.push({ unit, distance });
            }
        }
    }
    candidates.sort((a, b) => a.distance - b.distance || a.unit - b.unit);
    for (const { unit } of candidates.slice(0, 4)) {
        const x = sim.x[unit];
        const y = sim.y[unit];
        if (hasClearLandLine(state.campaignMap, x, y, post.x, post.y)
            || findContinuousLandPath(state.campaignMap, x, y, post.x, post.y, { maxExpansions: 1200 }).ok) return unit;
    }
    return -1;
}

function awayFromPost(sim, post) {
    const unit = post.unitIndex;
    const trip = sim.supplyTrips.get(unit);
    return (trip?.uid === post.unitUid && Boolean(trip.siteId || trip.convoyId != null))
        || sim.orderMode[unit] === UNIT_ORDER_MODES.ROUTING || hasMedicalMovementOverride(sim, unit)
        || sim.embarkedFerryId[unit] >= 0;
}

function releaseRelief(sim, corps, post) {
    const relief = post.relief;
    if (!relief) return;
    if (isOccupiedGarrisonPost(sim, corps, relief)) {
        const i = relief.unitIndex;
        releaseFieldCoverSlot(sim, i);
        sim.corpsId[i] = -1;
        sim.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
        sim.homeX[i] = sim.goalX[i] = relief.homeX;
        sim.homeY[i] = sim.goalY[i] = relief.homeY;
        sim._unitPatrolPath.delete(i);
    }
    delete post.relief;
    sim.summaryRevision++;
}

export function stepGarrisonReinforcements(sim, state, corps) {
    corps.defense ??= { posts: restoreLegacyPosts(sim, corps) };
    const defense = corps.defense;
    const explicitGoal = isActiveAutonomyGoal(sim.autonomyGoals?.get(corps.autonomyGoalId));
    if (sim.simTimeSec < (defense.nextReinforcementAtSec ?? 0) || (!explicitGoal && !isWorldAutonomyEnabled(state))) return;
    defense.nextReinforcementAtSec = sim.simTimeSec + REINFORCEMENT_INTERVAL_SEC;
    let checks = 0;
    for (let i = 0; i < defense.posts.length && checks < 3; i += 1) {
        const index = ((defense.nextVacancyIndex ?? 0) + i) % defense.posts.length;
        const post = defense.posts[index];
        const held = isOccupiedGarrisonPost(sim, corps, post);
        const needsRelief = explicitGoal && held && awayFromPost(sim, post);
        if (post.relief && isOccupiedGarrisonPost(sim, corps, post.relief)) {
            if (!held) {
                post.unitIndex = post.relief.unitIndex;
                post.unitUid = post.relief.unitUid;
                delete post.relief;
                sim.summaryRevision++;
            } else if (!needsRelief && corps.captainIdx !== post.relief.unitIndex
                && movementDistanceMetres(sim.x[post.unitIndex] - post.x, sim.y[post.unitIndex] - post.y) < 8) {
                releaseRelief(sim, corps, post);
            }
            continue;
        }
        delete post.relief;
        if (held && !needsRelief) continue;
        checks += 1;
        const unit = findPostReinforcement(sim, state, corps, post);
        if (checks === 3 || unit >= 0) defense.nextVacancyIndex = (index + 1) % defense.posts.length;
        if (unit < 0) continue;
        if (needsRelief) {
            post.relief = { x: post.x, y: post.y, homeX: sim.homeX[unit], homeY: sim.homeY[unit] };
            bindGarrisonPost(sim, corps.id, post.relief, unit);
        } else bindGarrisonPost(sim, corps.id, post, unit);
        post.coverGap = null;
        post.reinforcedAtSec = sim.simTimeSec;
        defense.reinforcements = (defense.reinforcements ?? 0) + 1;
        sim._recomputeCorpsCounts(corps);
        sim.summaryRevision += 1;
        return;
    }
}
