import { isWorldAutonomyEnabled } from '../../../ai/policy/aiControlSwitches.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import {
    BUILDABLE_SITE_COST_MAP, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS,
} from '../../sovereignty/worldSiteCatalog.js';
import { getConstructionCargoTotal, getSiteConstructionPlan } from '../../sovereignty/siteConstructionProfiles.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../sovereignty/worldSites.js';
import { BATTLEFIELD_ROLES, SOCIETY_TASK_STATES, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { hasClearLandLine } from '../continuousPathfinding.js';
import { FIELD_COVER_PROFILES } from '../fieldCoverProfiles.js';
import { findLocalWorkStock } from '../society/workMaterialLedger.js';
import { canSpendSettlementCargo } from '../logistics/settlementCargo.js';
import { isHoldingDefensiveLine, isOccupiedGarrisonPost } from './garrisonPosts.js';
import { isActiveAutonomyGoal, recordAutonomyAttempt } from '../autonomy/autonomyGoalPolicy.js';

const GAP_OBSERVATION_SEC = 1.25;

/** 守备部队按时代构筑相称的野战工事：原始木栅、古典沙包墙、蒸汽起挖战壕。 */
function coverKindForEra(eraIndex) {
    if (eraIndex >= 2) return WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT;
    if (eraIndex >= 1) return WORLD_SITE_KINDS.SANDBAG_WALL;
    return WORLD_SITE_KINDS.TIMBER_BARRICADE;
}
const RECHECK_SEC = 2;
const BUILDER_RANGE_WORLD = 8;

function findAvailableBuilder(sim, state, factionId, x, y) {
    let nearest = -1;
    let bestDistance = BUILDER_RANGE_WORLD;
    for (let i = 0; i < sim.aliveListLen; i += 1) {
        const unit = sim.aliveIndices[i];
        if (!sim.alive[unit] || sim.factionIds[sim.factionIdx[unit]] !== factionId
            || sim.orderMode[unit] !== UNIT_ORDER_MODES.LOOSE_PATROL || sim.corpsId[unit] >= 0
            || sim.embarkedFerryId[unit] >= 0 || sim.suppression[unit] > 0.45
            || sim.taskState[unit] !== SOCIETY_TASK_STATES.IDLE || sim.taskTargetSiteId[unit]
            || sim._pioneerUnitSet.has(unit) || sim.workMaterialOrdersByUnit.has(unit)
            || sim.cargoHandlingByUnit.has(unit)) continue;
        const role = sim.role[unit];
        if (role !== BATTLEFIELD_ROLES.PIONEER && role !== BATTLEFIELD_ROLES.WORKER) continue;
        const distance = Math.hypot((sim.x[unit] - x) * SANDTABLE_WORLD_W, (sim.y[unit] - y) * SANDTABLE_WORLD_H);
        if (distance >= bestDistance || !hasClearLandLine(state.campaignMap, sim.x[unit], sim.y[unit], x, y)) continue;
        nearest = unit;
        bestDistance = distance;
    }
    return nearest;
}

function hasNearbyCoverWork(state, factionId, x, y) {
    return Object.values(state.worldSites?.byId ?? {}).some((site) => site?.ownerFactionId === factionId
        && FIELD_COVER_PROFILES[site.kind] && site.status === 'constructing'
        && Math.hypot((site.planeX - x) * SANDTABLE_WORLD_W, (site.planeY - y) * SANDTABLE_WORLD_H) < 2);
}

function checkConstruction(state, sim, corps, task) {
    const { x, y } = task;
    const factionId = corps.factionId;
    const eraIndex = getFactionEraIndex(state.factions?.[factionId], 3);
    const coverKind = coverKindForEra(eraIndex);
    const goal = sim.autonomyGoals?.get(corps.autonomyGoalId);
    const moneyCost = BUILDABLE_SITE_COST_MAP[coverKind];
    if (isActiveAutonomyGoal(goal) && goal.moneyBudget - goal.moneyUsed < moneyCost) return { reason: 'cover_budget_exhausted' };
    if (hasNearbyCoverWork(state, factionId, x, y)) return { reason: 'nearby_work' };
    if ((state.factions?.[factionId]?.money ?? 0) < moneyCost) return { reason: 'waiting_funds' };
    const builderIndex = findAvailableBuilder(sim, state, factionId, x, y);
    if (builderIndex < 0) return { reason: 'waiting_builder' };
    const stock = findLocalWorkStock(state, { planeX: x, planeY: y }, factionId);
    if (!stock) return { reason: 'blocked_position' };
    const { constructionRecipe, materialsRequired } = getSiteConstructionPlan(coverKind, eraIndex);
    const cargo = getConstructionCargoTotal(constructionRecipe, materialsRequired);
    if (!canSpendSettlementCargo(stock, cargo)) {
        const amount = Object.values(cargo).reduce((total, units) => total + units, 0);
        return { reason: 'waiting_materials', materialNeed: { territoryId: stock.territory.id, amount, cargo } };
    }
    return { builderIndex, moneyCost, goal };
}

function updateBlockedRequest(sim, task, check, previous) {
    task.status = check.reason;
    if (check.materialNeed) {
        const { territoryId } = check.materialNeed;
        task.materialNeed = {
            ...check.materialNeed,
            createdAtSec: previous?.materialNeed?.territoryId === territoryId ? previous.materialNeed.createdAtSec : sim.simTimeSec,
            expiresAtSec: sim.simTimeSec + RECHECK_SEC + 0.3,
        };
    }
}

export function proposeGarrisonCover(sim, state, corps) {
    const defense = corps.defense;
    if (!defense || !isWorldAutonomyEnabled(state) || sim.simTimeSec < (defense.nextCoverCheckSec ?? 0)) return null;
    defense.nextCoverCheckSec = sim.simTimeSec + RECHECK_SEC;
    const previous = defense.coverTask;
    if (previous?.status === 'queued') return null;
    if (previous?.siteId) {
        const active = state.worldSites?.byId?.[previous.siteId];
        if (active?.ownerFactionId === corps.factionId && active.status === 'constructing') return null;
        previous.status = active?.ownerFactionId === corps.factionId && active.status === 'operational' ? 'completed' : 'lost';
    }
    const postIndex = defense.posts.findIndex((post) => post.coverGap && isOccupiedGarrisonPost(sim, corps, post)
        && sim.simTimeSec - post.coverGap.observedAtSec < 0.6 && sim.simTimeSec - post.coverGap.sinceSec >= GAP_OBSERVATION_SEC);
    if (postIndex < 0) {
        if (previous && !previous.siteId) {
            previous.status = 'cancelled';
            delete previous.materialNeed;
        }
        return null;
    }

    const post = defense.posts[postIndex];
    const dx = (post.coverGap.threatX - post.x) * SANDTABLE_WORLD_W;
    const dy = (post.coverGap.threatY - post.y) * SANDTABLE_WORLD_H;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.25) return null;
    const x = post.x + (dx / distance) * 0.72 / SANDTABLE_WORLD_W;
    const y = post.y + (dy / distance) * 0.72 / SANDTABLE_WORLD_H;
    const modelYaw = Math.atan2(dx, dy);
    const spot = findNonOverlappingSiteSpot(state, {
        factionId: corps.factionId,
        kind: coverKindForEra(getFactionEraIndex(state.factions?.[corps.factionId], 3)),
        desiredX: x,
        desiredY: y,
        modelYaw,
        existingSites: state.worldSites?.byId,
        allowOccupyFarmland: false,
        startRingWorld: 0.75,
        maxRingWorld: 1.5,
    });
    const task = {
        id: `${corps.id}:${sim.stepCount}`,
        postIndex,
        x: spot?.[0] ?? x,
        y: spot?.[1] ?? y,
        modelYaw,
        reason: post.coverSiteId ? 'lost_cover' : 'repeated_exposure',
        status: 'queued',
    };
    defense.coverTask = task;
    const check = spot ? checkConstruction(state, sim, corps, task) : { reason: 'blocked_position' };
    if (check.reason) {
        updateBlockedRequest(sim, task, check, previous);
        return null;
    }
    return { type: 'garrison_cover_construction', corpsId: corps.id, taskId: task.id };
}

export function applyGarrisonCoverRequest(sim, state, mutation) {
    const corps = sim.corpsById.get(mutation.corpsId);
    const task = corps?.defense?.coverTask;
    if (!task || task.id !== mutation.taskId || task.status !== 'queued') return;
    const post = corps.defense.posts[task.postIndex];
    if (!isHoldingDefensiveLine(corps) || !isWorldAutonomyEnabled(state) || !post?.coverGap
        || !isOccupiedGarrisonPost(sim, corps, post) || sim.simTimeSec - post.coverGap.observedAtSec >= 0.6) {
        task.status = 'cancelled';
        return;
    }
    const check = checkConstruction(state, sim, corps, task);
    if (check.reason) {
        updateBlockedRequest(sim, task, check);
        return;
    }
    const result = constructWorldSiteAtPoint(state, {
        factionId: corps.factionId,
        kind: coverKindForEra(getFactionEraIndex(state.factions?.[corps.factionId], 3)),
        planeX: task.x,
        planeY: task.y,
        nowMs: state.simulationTimeMs ?? 0,
        placement: { modelYaw: task.modelYaw, maxRingWorld: 0, onlyNew: true, allowOccupyFarmland: false },
    });
    if (!result.ok) {
        task.status = 'blocked_position';
        task.error = result.error;
        return;
    }
    result.site.defensiveLineId = corps.id;
    if (isActiveAutonomyGoal(check.goal)) {
        check.goal.moneyUsed += check.moneyCost;
        recordAutonomyAttempt(sim, check.goal, 'build_cover', 'assigned', result.site.id);
    }
    task.siteId = result.site.id;
    task.status = 'constructing';
    const unit = check.builderIndex;
    task.builderUid = sim.unitUid[unit];
    sim.taskTargetSiteId[unit] = task.siteId;
    sim.taskTimer[unit] = 0;
    if (sim.role[unit] === BATTLEFIELD_ROLES.WORKER) sim.taskState[unit] = SOCIETY_TASK_STATES.WORKER_FETCH_MAT;
    sim.summaryRevision += 1;
}
