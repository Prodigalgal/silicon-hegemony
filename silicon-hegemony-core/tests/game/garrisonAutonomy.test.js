import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPixelSandboxWorldEdit, SANDBOX_WORLD_ACTIONS } from '../../src/engine/realtime/realtimeSandboxWorldEditor.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation, restoreBattlefieldForState } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { getUnitFieldCoverFirePhase, getUnitFieldCoverProtection } from '../../src/game/battlefield/fieldCoverAi.js';
import { FIELD_COVER_FIRE_PHASES } from '../../src/game/battlefield/fieldCoverProfiles.js';
import { stepAutonomousSettlementSupply } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { findLocalWorkStock } from '../../src/game/battlefield/society/workMaterialLedger.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import {
    BUILDABLE_SITE_COST_MAP, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS,
} from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, segmentSiteFootprintHit } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { constructWorldSiteAtPoint, damageWorldSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { unitSupplyGoal } from '../../src/game/battlefield/logistics/unitSupplyTrips.js';
import { movementDistanceMetres } from '../../src/game/battlefield/unitLocomotion.js';
import gameReducer, { gameLoadedFromSave, remoteStateSynced } from '../../src/store/gameSlice.js';

const OWN = 'faction_1';
const ENEMY = 'faction_2';
const SANDBAGS = WORLD_SITE_KINDS.SANDBAG_WALL;
const PHASE = FIELD_COVER_FIRE_PHASES;
const offset = (x, y, dx, dy) => [x + dx / SANDTABLE_WORLD_W, y + dy / SANDTABLE_WORLD_H];

function setup(kind = SANDBAGS, seed = 471) {
    const state = buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], {
        pixelSandbox: true, startingEra: 'modern', mapSeed: 'LEGACY-ROTATION-AUDIT',
        regionCount: 48, archetype: 'coastal_rim', frontierFounding: false,
    });
    state.aiControls = { llmStrategyEnabled: false };
    assert.ok(escalateHostilitiesToWar(state, OWN, ENEMY, { nowMs: 1 }).ok);
    const sim = new BattlefieldSimulation({ seed });
    const city = state.worldSites.byId['site:city:sector_001'];
    const point = findNonOverlappingSiteSpot(state, {
        factionId: OWN, kind, desiredX: city.planeX + 0.018, desiredY: city.planeY,
        modelYaw: 0, existingSites: state.worldSites.byId, allowOccupyFarmland: false,
    });
    assert.ok(point);
    for (const key of state.totalWarSandbox.settlements.byFactionId[OWN]) {
        state.totalWarSandbox.settlements.byId[key].storage.industrial_materials = 80;
    }
    state.factions[OWN].money = 0;
    state.factions[ENEMY].money = 0;
    return { state, sim, x: point[0], y: point[1] };
}

for (const seed of [471, 913]) {
    test(`旧档守备目标在队长损失和留岗补位后完成，单位种子 ${seed}`, (t) => {
        const { state, sim, x, y } = setup(SANDBAGS, seed);
        for (let i = 0; i < 14; i++) spawn(sim, OWN, ...offset(x, y, (i % 7 - 3) * 0.55, 0.9 + Math.floor(i / 7) * 0.7));
        const line = [offset(x, y, -1.35, 0.9), offset(x, y, 1.35, 0.9)];
        assert.equal(executeAutonomyGoal(sim, state, OWN, { kind: 'hold_line', from: line[0], to: line[1] }).ok, false);
        const legacy = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
        const goalId = 'goal_1';
        legacy.state.nextAutonomyGoalId = 2;
        legacy.state.maps.autonomyGoals = [[goalId, {
            id: goalId, factionId: OWN, kind: 'hold_line', line, source: 'player', forceRatio: 0.35,
            priority: 2, status: 'active', reason: 'accepted', createdAtSec: 0, updatedAtSec: 0,
            holdSeconds: 90, deadlineSeconds: 900, attempts: [], moneyUsed: 0, cargoUsed: 0, cargoBudget: 96,
        }]];
        hydrateBattlefieldSnapshot(sim, legacy);
        const goal = sim.autonomyGoals.get(goalId);
        assert.ok(runUntil(sim, state, () => goal.heldSeconds >= 1));
        const corps = sim.corpsById.get(goal.corpsId);
        const captain = corps.captainUid;
        sim.killUnit(corps.captainIdx);
        const post = corps.defense.posts.find(entry => sim.alive[entry.unitIndex]);
        const guard = post.unitIndex;
        const guardUid = post.unitUid;
        const original = [post.x, post.y];
        // Isolate the out-of-post resupply case. A soldier with spare rounds
        // can otherwise complete a near-field handoff before a reserve arrives.
        for (let i = 0; i < sim.capacity; i++) {
            if (sim.alive[i] && sim.factionIds[sim.factionIdx[i]] === OWN) sim.ammo[i] = Math.floor(sim.maxAmmo[i] * 0.48);
        }
        sim.ammo[guard] = 0;
        const site = state.worldSites.byId['site:city:sector_001'];
        const factionAmmo = state.totalWarSandbox.settlements.byId[`settlement:${site.regionId}`].storage;
        factionAmmo.ammunition = 100;
        const spec = getEraRoleSpec(sim.role[guard], sim.unitEra[guard]);
        const pick = unitSupplyGoal(sim, state, guard, spec, false);
        assert.ok(pick?.siteId);
        assert.ok(runUntil(sim, state, () => Number.isInteger(post.relief?.unitUid)), JSON.stringify({
            goal, reinforcements: corps.defense.reinforcements, original: post.unitUid,
            trip: sim.supplyTrips.get(guard), ammo: sim.ammo[guard],
        }));
        assert.equal(post.unitUid, guardUid);
        assert.notEqual(corps.captainUid, captain);
        assert.equal(sim.corpsId[guard], corps.id);
        assert.deepEqual([sim.homeX[guard], sim.homeY[guard]].map(Math.fround), original.map(Math.fround));
        const saved = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
        assert.equal(saved.state.maps.autonomyGoals[0][1].corpsId, corps.id);
        assert.ok(runUntil(sim, state, () => sim.ammo[guard] > 0 && !sim.supplyTrips.has(guard)
            && movementDistanceMetres(sim.x[guard] - post.x, sim.y[guard] - post.y) < 8, 1600),
        JSON.stringify({ trip: sim.supplyTrips.get(guard), ammo: sim.ammo[guard], time: sim.simTimeSec }));
        assert.equal(sim.corpsId[guard], corps.id);
        assert.ok(runUntil(sim, state, () => goal.status === 'completed', 2100));
        assert.equal(goal.reason, 'line_held');
        assert.equal(goal.heldSeconds, 90);
        assert.ok(goal.attempts.some(row => row.action === 'assign_guard'));
        assert.equal(sim.corpsById.has(corps.id), false);
        t.diagnostic(`守线用时 ${sim.simTimeSec.toFixed(2)} 秒，人工补令 0 次`);
    });
}

function spawn(sim, factionId, x, y, role = BATTLEFIELD_ROLES.RIFLEMAN, orderMode = UNIT_ORDER_MODES.LOOSE_PATROL) {
    const index = sim.spawnUnit({ factionId, role, x, y, orderMode, eraIndex: 3 });
    assert.ok(index >= 0);
    sim.attackCooldown[index] = 120;
    return index;
}

function runUntil(sim, state, ready, limit = 700) {
    for (let i = 0; i < limit && !ready(); i += 1) {
        sim._fixedStep(0.05, state, { deferStateWrites: true });
        sim.flushDeferredStateWrites(state);
    }
    return ready();
}

test('守线有人损失后附近预备兵到位，读档与房主接管保留岗位，撤退结束守备', (t) => {
    const { state, sim, x, y } = setup();
    for (let i = 0; i < 6; i += 1) spawn(sim, OWN, ...offset(x, y, (i - 2.5) * 0.43, 0.9));
    const order = sim.issueGarrisonLineOrder(state, OWN, ...offset(x, y, -1.35, 0.9), ...offset(x, y, 1.35, 0.9));
    assert.ok(order.ok, order.error);
    const corps = sim.corpsById.get(order.corpsId);
    assert.equal(corps.defense.posts.length, order.assignedCount);
    const first = corps.defense.posts[1];
    const last = corps.defense.posts.at(-1);
    assert.deepEqual([first.x, first.y], order.lineFrom);
    assert.deepEqual([last.x, last.y], order.lineTo);

    const backup = spawn(sim, OWN, ...offset(first.x, first.y, 0, 0.65));
    const distant = spawn(sim, OWN, ...offset(first.x, first.y, 13, 0));
    const beforeLoss = captureBattlefieldSnapshot(sim);
    const lostUid = first.unitUid;
    sim.killUnit(first.unitIndex);
    assert.ok(runUntil(sim, state, () => first.unitUid !== lostUid));
    assert.equal(first.unitUid, sim.unitUid[backup]);
    assert.equal(sim.corpsId[backup], corps.id);
    assert.equal(sim.corpsId[distant], -1);
    assert.equal(corps.defense.reinforcements, 1);
    assert.ok(runUntil(sim, state, () => Math.hypot(
        (sim.x[backup] - first.x) * SANDTABLE_WORLD_W, (sim.y[backup] - first.y) * SANDTABLE_WORLD_H,
    ) < 0.35));

    const saved = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
    const hostState = { ...state };
    restoreBattlefieldForState(hostState, beforeLoss, { newSession: true });
    const baseline = JSON.parse(JSON.stringify(buildOnlineGameState(hostState)));
    restoreBattlefieldForState(hostState, saved);
    const afterLoss = JSON.parse(JSON.stringify(buildOnlineGameState(hostState)));
    const delta = JSON.parse(JSON.stringify(computeGameStateDelta(baseline, afterLoss)));
    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: hostState } } })));
    disposeBattlefieldSimulation(hostState.battlefieldSessionId);

    const coldState = gameReducer(undefined, gameLoadedFromSave(save)).game;
    const cold = getBattlefieldSimulation(coldState.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(coldState.battlefieldSessionId));
    assert.deepEqual(cold.corpsById.get(corps.id).defense.posts, corps.defense.posts);

    const takeoverState = gameReducer(undefined, remoteStateSynced({
        game: baseline, trailingDeltas: [{ delta }], authoritative: true,
    })).game;
    const takeover = getBattlefieldSimulation(takeoverState.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(takeoverState.battlefieldSessionId));
    assert.equal(takeover.isRemoteReplica, false);
    assert.deepEqual(takeover.corpsById.get(corps.id).defense.posts, corps.defense.posts);
    assert.equal(takeover.getUnitDetailSnapshot(backup, takeoverState).garrisonPost.reinforcedAtSec, first.reinforcedAtSec);
    const retreat = takeover.issueRetreatOrder(takeoverState, OWN, corps.id);
    assert.ok(retreat.ok, retreat.error);
    assert.equal(takeover.orderMode[backup], UNIT_ORDER_MODES.RETREAT);
    assert.equal(takeover.getUnitDetailSnapshot(backup, takeoverState).garrisonPost, null);
    assert.equal(takeover.getUnitDetailSnapshot(backup, takeoverState).coverFirePhase, null);
});

test('掩体缺口等待预算和工兵，实体车补料后按实际朝向下单，撤退能取消未落地请求', (t) => {
    const { state, sim, x, y } = setup();
    for (let i = 0; i < 6; i += 1) spawn(sim, OWN, ...offset(x, y, (i - 2.5) * 0.33, 0.7));
    const order = sim.issueGarrisonLineOrder(state, OWN, ...offset(x, y, -1.15, 0.7), ...offset(x, y, 1.15, 0.7));
    assert.ok(order.ok, order.error);
    const corps = sim.corpsById.get(order.corpsId);
    const firstContact = spawn(sim, ENEMY, ...offset(x, y, 0, -1.65), BATTLEFIELD_ROLES.RIFLEMAN, UNIT_ORDER_MODES.GARRISON_LINE);
    // Keep the fixture present until the explicit removal below. Independent
    // units can otherwise end contact before the material check runs.
    sim.hp[firstContact] = sim.maxHp[firstContact] = 10000;
    const taskStatus = () => corps.defense.coverTask?.status;
    assert.ok(runUntil(sim, state, () => taskStatus() === 'waiting_funds'));
    assert.equal(Object.values(state.worldSites.byId).filter((site) => site.defensiveLineId === corps.id).length, 0);
    state.factions[OWN].money = BUILDABLE_SITE_COST_MAP[WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT];
    assert.ok(runUntil(sim, state, () => taskStatus() === 'waiting_builder'));
    const planned = corps.defense.coverTask;
    const supply = findLocalWorkStock(state, { planeX: planned.x, planeY: planned.y }, OWN);
    assert.ok(supply);
    supply.settlement.storage.industrial_materials = 0;
    const engineer = spawn(sim, OWN, ...offset(x, y, 0, 1.3), BATTLEFIELD_ROLES.PIONEER);
    assert.ok(runUntil(sim, state, () => taskStatus() === 'waiting_materials'));
    assert.equal(sim.alive[firstContact], 1);
    assert.ok(state.factions[OWN].money <= BUILDABLE_SITE_COST_MAP[WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT],
        '等待建材期间不应额外透支预算');
    assert.ok(queueTransportVehicleBuild(sim, state, OWN, 'road', { immediate: true, chargeCost: false }).ok);
    const neededMaterials = corps.defense.coverTask.materialNeed.cargo.industrial_materials;
    stepAutonomousSettlementSupply(sim, state);
    const convoy = sim.convoys.find((entry) => entry.shipment?.targetTerritory === supply.territory.id);
    assert.equal(convoy?.shipment?.cargo.industrial_materials, neededMaterials);
    sim.killUnit(firstContact);
    const delivered = () => sim.settlementShipmentHistory[OWN]?.find((delivery) => delivery.convoyId === convoy.id);
    assert.ok(runUntil(sim, state, () => Boolean(delivered()), 2100));
    assert.equal(delivered()?.deliveredCargo.industrial_materials, neededMaterials);
    assert.equal(Object.values(state.worldSites.byId).some((site) => site.defensiveLineId === corps.id), false);
    assert.equal(taskStatus(), 'cancelled');

    // A second order gets a fresh appropriation. During the longer round trip the
    // settlement can legitimately have spent the cancelled budget on worker training.
    state.factions[OWN].money = BUILDABLE_SITE_COST_MAP[WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT];
    // 敌情重新出现在守军射程内，按已到仓的库存重新提出建设请求。
    const enemy = spawn(sim, ENEMY, ...offset(x, y, 0, -1.65), BATTLEFIELD_ROLES.RIFLEMAN, UNIT_ORDER_MODES.GARRISON_LINE);
    for (let i = 0; i < 150 && taskStatus() !== 'queued'; i += 1) {
        sim._fixedStep(0.05, state, { deferStateWrites: true });
        if (taskStatus() !== 'queued') sim.flushDeferredStateWrites(state);
    }
    assert.equal(taskStatus(), 'queued', JSON.stringify({
        timeSec: sim.simTimeSec,
        task: corps.defense.coverTask,
        delivery: delivered(),
    }));
    const budgetBefore = state.factions[OWN].money;
    const withdrawnState = structuredClone(state);
    const withdrawn = restoreBattlefieldForState(withdrawnState, captureBattlefieldSnapshot(sim), { newSession: true });
    t.after(() => disposeBattlefieldSimulation(withdrawnState.battlefieldSessionId));
    assert.ok(withdrawn.issueRetreatOrder(withdrawnState, OWN, corps.id).ok);
    withdrawn.flushDeferredStateWrites(withdrawnState);
    assert.equal(withdrawnState.factions[OWN].money, budgetBefore);
    assert.equal(Object.values(withdrawnState.worldSites.byId).some((row) => row.defensiveLineId === corps.id), false);

    sim.flushDeferredStateWrites(state);
    assert.equal(taskStatus(), 'constructing');
    const task = corps.defense.coverTask;
    assert.equal(task.builderUid, sim.unitUid[engineer]);
    assert.equal(state.factions[OWN].money, budgetBefore - BUILDABLE_SITE_COST_MAP[WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]);
    const site = state.worldSites.byId[task.siteId];
    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap });
    assert.equal(footprint.sin, Math.sin(site.modelYaw));
    const siteFromEnemy = [(sim.x[enemy] - footprint.x) * SANDTABLE_WORLD_W, (sim.y[enemy] - footprint.y) * SANDTABLE_WORLD_H];
    assert.ok((footprint.sin * siteFromEnemy[0] + footprint.cos * siteFromEnemy[1]) > 0);
    state.battlefieldSummary = sim.buildSummarySnapshot();
    const ownCorps = buildMcpFactionSnapshot(state, OWN).board.pixelSandbox.ownCorps;
    assert.equal(ownCorps.find((entry) => entry.corpsId === corps.id).defense.coverTask.siteId, site.id);
    assert.deepEqual(buildMcpFactionSnapshot(state, ENEMY).board.pixelSandbox.ownCorps, []);

    sim.killUnit(enemy);
    assert.ok(runUntil(sim, state, () => state.worldSites.byId[site.id].status === 'operational', 950));
    assert.ok((state.worldSites.byId[site.id].materialsStockUsed || 0) > 0, '建成野战工事应真实消耗建材库存');
    assert.equal(Object.values(state.worldSites.byId).filter((row) => row.defensiveLineId === corps.id).length, 1);
});

test('碉堡两翼有射界时移动到侧缘射击，受压即缩回，旧掩体毁坏后使用新的墙体', () => {
    const kind = WORLD_SITE_KINDS.CONCRETE_BUNKER;
    const { state, sim, x, y } = setup(kind);
    sim._lastAirSortieSpawnSec = Infinity;
    const build = constructWorldSiteAtPoint(state, {
        factionId: OWN, kind, planeX: x, planeY: y, chargeCost: false, immediateOperational: true,
        placement: { modelYaw: 0, maxRingWorld: 0, onlyNew: true, allowOccupyFarmland: false },
    });
    assert.ok(build.ok, build.error);
    const fort = build.site;
    const defender = spawn(sim, OWN, ...offset(x, y, 0.12, 0.62));
    const enemy = spawn(sim, ENEMY, ...offset(x, y, 0.06, -2.1), BATTLEFIELD_ROLES.RIFLEMAN, UNIT_ORDER_MODES.GARRISON_LINE);
    const phase = () => getUnitFieldCoverFirePhase(sim, defender);
    assert.ok(runUntil(sim, state, () => phase() === PHASE.COVERED));
    const slot = sim._fieldCoverSlots[defender];
    assert.equal(slot.layout.id, fort.id);
    assert.ok(getUnitFieldCoverProtection(sim, defender) > 0);

    const initialShots = sim.projectiles._nextProjId;
    sim.attackCooldown[defender] = 0;
    assert.ok(runUntil(sim, state, () => phase() === PHASE.PEEKING));
    assert.ok(Number.isInteger(slot.fireControl.pointIndex));
    assert.equal(sim.projectiles._nextProjId, initialShots);
    sim.suppression[defender] = 0.89;
    assert.ok(runUntil(sim, state, () => phase() === PHASE.SUPPRESSED));
    assert.equal(slot.fireControl.pointIndex, null);
    assert.equal(sim.projectiles._nextProjId, initialShots);
    sim.suppression[defender] = 0.16;
    assert.ok(runUntil(sim, state, () => sim.projectiles._nextProjId > initialShots));
    assert.equal(phase(), PHASE.EXPOSED);
    assert.equal(segmentSiteFootprintHit(slot.layout.footprint, sim.x[defender], sim.y[defender], sim.x[enemy], sim.y[enemy]), Infinity);

    sim.attackCooldown[defender] = 120;
    // The rotated wall needs dry ground on both sides for this firing scenario.
    const [nx, ny] = offset(x, y, 1.6, 1.5);
    const replacement = constructWorldSiteAtPoint(state, {
        factionId: OWN, kind: SANDBAGS, planeX: nx, planeY: ny, chargeCost: false, immediateOperational: true,
        placement: { modelYaw: Math.PI / 8, maxRingWorld: 0, onlyNew: true, allowOccupyFarmland: false },
    });
    assert.ok(replacement.ok, replacement.error);
    const coverYaw = replacement.site.modelYaw;
    const [newEnemyX, newEnemyY] = offset(replacement.site.planeX, replacement.site.planeY,
        -Math.sin(coverYaw) * 1.25, -Math.cos(coverYaw) * 1.25);
    sim.moveUnitForSandbox(enemy, newEnemyX, newEnemyY);
    sim.orderMode[enemy] = UNIT_ORDER_MODES.GARRISON_LINE;
    sim.homeX[enemy] = newEnemyX;
    sim.homeY[enemy] = newEnemyY;
    sim.goalX[enemy] = newEnemyX;
    sim.goalY[enemy] = newEnemyY;
    const [newDefenderX, newDefenderY] = offset(replacement.site.planeX, replacement.site.planeY,
        Math.sin(coverYaw) * 0.65, Math.cos(coverYaw) * 0.65);
    sim.moveUnitForSandbox(defender, newDefenderX, newDefenderY);
    assert.ok(damageWorldSite(state, fort.id, fort.hp * 3, { attackerFactionId: ENEMY }).ok);
    assert.ok(runUntil(sim, state, () => sim._fieldCoverSlots[defender]?.layout.id === replacement.site.id
        && getUnitFieldCoverProtection(sim, defender) > 0, 650));
    const [px, py] = [sim.x[defender], sim.y[defender]];
    const line = sim.issueGarrisonLineOrder(state, OWN, ...offset(px, py, -0.3, 0), ...offset(px, py, 0.3, 0));
    assert.ok(line.ok, line.error);
    assert.ok(runUntil(sim, state, () => sim._fieldCoverSlots[defender]?.layout.id === replacement.site.id));
    assert.ok(sim.issueRetreatOrder(state, OWN, line.corpsId).ok);
    assert.equal(sim._fieldCoverSlots[defender], null);
});

test('沙盒转移沙包墙归属后，原岗位改用另一朝向的墙体', (t) => {
    const { state, sim, x, y } = setup();
    const build = (px, py, modelYaw) => constructWorldSiteAtPoint(state, {
        factionId: OWN, kind: SANDBAGS, planeX: px, planeY: py, chargeCost: false, immediateOperational: true,
        placement: { modelYaw, maxRingWorld: 0, onlyNew: true, allowOccupyFarmland: false },
    });
    const primary = build(x, y, 0);
    assert.ok(primary.ok, primary.error);
    const guard = spawn(sim, OWN, ...offset(x, y, -0.06, 0.62));
    const threat = spawn(sim, ENEMY, ...offset(x, y, 0.12, -2.1), BATTLEFIELD_ROLES.RIFLEMAN, UNIT_ORDER_MODES.GARRISON_LINE);
    const line = sim.issueGarrisonLineOrder(state, OWN, ...offset(x, y, -0.55, 0.8), ...offset(x, y, 0.55, 0.8));
    assert.ok(line.ok, line.error);
    assert.ok(runUntil(sim, state, () => sim._fieldCoverSlots[guard]?.layout.id === primary.site.id
        && getUnitFieldCoverProtection(sim, guard) > 0));

    const secondary = build(...offset(x, y, 0.3, 1.4), Math.PI / 8);
    assert.ok(secondary.ok, secondary.error);
    sim.seeded = true;
    const restored = restoreBattlefieldForState(state, captureBattlefieldSnapshot(sim), { newSession: true });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const changed = applyPixelSandboxWorldEdit(state, SANDBOX_WORLD_ACTIONS.TRANSFER_SITE, { siteId: primary.site.id }, null, ENEMY);
    assert.ok(changed.ok, changed.error);
    assert.equal(state.worldSites.byId[primary.site.id].ownerFactionId, ENEMY);
    assert.equal(getUnitFieldCoverProtection(restored, guard), 0);
    restored.killUnit(threat);
    const flanker = spawn(restored, ENEMY, ...offset(x, y, 0.1, 2.55), BATTLEFIELD_ROLES.MG_TROOPER);
    const flankLine = restored.issueGarrisonLineOrder(state, ENEMY, ...offset(x, y, 0.1, 2.55), ...offset(x, y, 0.8, 2.55));
    assert.ok(flankLine.ok, flankLine.error);
    restored.attackCooldown[flankLine.captainIdx] = 120;
    assert.ok(runUntil(restored, state, () => restored._fieldCoverSlots[guard]?.layout.id === secondary.site.id
        && getUnitFieldCoverProtection(restored, guard) > 0), JSON.stringify({
        guard: [restored.x[guard], restored.y[guard]],
        threat: [restored.x[flanker], restored.y[flanker]],
        selectedCover: restored._fieldCoverSlots[guard]?.layout.id,
        availableCover: [...restored._fieldCoverLayoutsById.keys()],
        sites: [primary.site, secondary.site].map(({ id, planeX, planeY, ownerFactionId }) => ({ id, planeX, planeY, ownerFactionId })),
    }));
    assert.equal(restored.corpsId[guard], line.corpsId);
});
