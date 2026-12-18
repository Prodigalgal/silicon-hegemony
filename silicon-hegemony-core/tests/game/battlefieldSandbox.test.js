import test from 'node:test';
import { RESOURCE_TYPES as SKU } from '../../src/game/economyResourceCatalog.js';
import { createFourFactionSandboxState, setWarBetween } from './battlefieldSandboxFixtures.js';
import assert from 'node:assert/strict';
import { getBaseMapRaster, querySovereigntyAtPlane, SOVEREIGNTY_MOUNTAIN_SLOT } from '../../src/game/sovereignty/sovereigntyField.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { findContinuousLandPath, isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { paintSovereigntyFromBattlefield } from '../../src/game/battlefield/sovereigntyPainter.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { findNearbyWildernessCitySpot, stepTacticalDoctrineCoordinator } from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import { buildAiDecisionRules } from '../../src/game/aiDecisionRules.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { computeRegularUnitDesiredVelocity } from '../../src/game/battlefield/simulation/battlefieldUnitMovement.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { knockDownUnit } from '../../src/game/battlefield/simulation/ragdollEvents.js';

test('军团队长阵亡时由前线附近成员接任，保存并继续执行原进攻路线', () => {
    const sim = new BattlefieldSimulation({ capacity: 16 });
    const factionId = 'faction_1';
    const spawn = (role, x) => sim.spawnUnit({ factionId, role, eraIndex: 3, x, y: 0.5, exactPosition: true });
    const reserve = spawn(BATTLEFIELD_ROLES.RIFLEMAN, 0.40);
    const captain = spawn(BATTLEFIELD_ROLES.CAPTAIN, 0.50);
    const successor = spawn(BATTLEFIELD_ROLES.MG_TROOPER, 0.48);
    const vanguard = spawn(BATTLEFIELD_ROLES.RIFLEMAN, 0.57);
    const waypoints = [[0.44, 0.5], [0.67, 0.5]];
    const corps = { id: 1, factionId, captainIdx: captain, orderType: 'assault', state: 'advancing',
        unitCount: 4, targetX: 0.67, targetY: 0.5, waypoints, waypointIdx: 1 };
    sim.corpsById.set(corps.id, corps);
    for (const i of [reserve, captain, successor, vanguard]) {
        sim.corpsId[i] = corps.id;
        sim.orderMode[i] = UNIT_ORDER_MODES.CORPS_MARCH;
    }
    sim.hp[successor] *= 0.6;
    const hp = sim.hp[successor];
    const maxHp = sim.maxHp[successor];
    knockDownUnit(sim, captain, 1);
    sim._stepCorpsState(corps, 0.05, {});
    assert.equal(corps.captainIdx, captain);
    const restored = new BattlefieldSimulation({ capacity: 16 });
    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    assert.equal(restored.role[captain], BATTLEFIELD_ROLES.RIFLEMAN);
    assert.equal(restored.corpsById.get(corps.id).captainIdx, captain);
    sim.killUnit(captain, -1);
    assert.equal(corps.captainIdx, successor);
    assert.equal(corps.captainUid, sim.unitUid[successor]);
    assert.equal(sim.role[successor], BATTLEFIELD_ROLES.MG_TROOPER);
    assert.equal(sim.hp[successor], hp);
    assert.equal(sim.maxHp[successor], maxHp);
    assert.equal(corps.waypoints, waypoints);
    assert.equal(corps.waypointIdx, 1);

    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    const resumed = restored.corpsById.get(corps.id);
    assert.deepEqual(resumed.marchAnchor, { x: 0.5, y: 0.5 });
    assert.equal(resumed.captainUid, restored.unitUid[successor]);
    restored.yaw[successor] = -Math.PI / 2;
    restored._steerViaUnitPath = (_map, _i, _x, _y, tx, ty) => [tx, ty];
    const marchSpeed = () => {
        const out = {};
        computeRegularUnitDesiredVelocity(restored, vanguard, BATTLEFIELD_ROLES.RIFLEMAN,
            getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 3), 0, 0, UNIT_ORDER_MODES.CORPS_MARCH,
            restored.x[vanguard], restored.y[vanguard], 0, 0, 0.05, {}, {},
            { nearestHostile: -1, hasTargetSite: false, assaultSiteIdx: -1 }, false, () => true, out);
        return out.vx;
    };
    assert.ok(marchSpeed() > 0, '前锋不折返找仍在后方的继任者');
    restored.x[successor] = 0.51;
    restored._stepCorpsState(resumed, 0.05, {});
    assert.ok(marchSpeed() > 0, '新队长追上后队伍也继续向前');
    restored.moveUnitForSandbox(successor, 0.32, 0.51);
    assert.equal(resumed.captainIdx, vanguard);
    assert.equal(resumed.state, 'advancing');
    assert.deepEqual(resumed.waypoints, waypoints);
    restored.x[vanguard] = 0.67;
    restored._stepCorpsState(resumed, 0.05, {});
    assert.equal(resumed.state, 'holding');
    assert.equal(restored.orderMode[reserve], UNIT_ORDER_MODES.CORPS_HOLD);
});

test('进攻中的暂时低士气会恢复，持续缺弹仍能触发全军撤退', () => {
    const sim = new BattlefieldSimulation({ capacity: 16 });
    const factionId = 'faction_1';
    const captainIdx = sim.spawnUnit({ factionId, role: BATTLEFIELD_ROLES.CAPTAIN, x: 0.5, y: 0.5, exactPosition: true });
    const corps = { id: 1, factionId, captainIdx, orderType: 'assault', state: 'advancing', unitCount: 8,
        initialUnitCount: 8, moraleRatio: 0.28, ammoRatio: 1, inCombat: true,
        waypoints: [[0.5, 0.5], [0.65, 0.5]], waypointIdx: 1 };
    sim.corpsId[captainIdx] = corps.id;
    sim.corpsById.set(corps.id, corps);
    let retreats = 0;
    sim.issueRetreatOrder = () => { retreats += 1; return { ok: true }; };
    sim._stepCorpsState(corps, 1, {});
    assert.equal(retreats, 0);
    corps.moraleRatio = 0.55;
    sim._stepCorpsState(corps, 1, {});
    assert.equal(corps.lowReadinessSec, 0);
    corps.ammoRatio = 0.12;
    for (let i = 0; i < 3; i++) sim._stepCorpsState(corps, 1, {});
    assert.equal(retreats, 1);
    assert.equal(corps.phaseDecision.reason, 'low_ammunition');
});

test('Phase 1: continuous tectonic mountain ridges stay <=10.5% land and block ownership & building', () => {
    const state = createFourFactionSandboxState('MTN-CONTINUOUS-77');
    assert.equal(state.pixelSandboxEnabled, true);
    assert.ok(state.sovereigntyField?.chunks);

    const raster = getBaseMapRaster(state.campaignMap);
    assert.ok(raster);
    assert.ok(raster.landCellCount > 1000);
    assert.ok(raster.mountainCellCount > 20);
    assert.ok(raster.mountainRatio <= 0.105, `mountainRatio=${raster.mountainRatio}`);

    let mGx = -1;
    let mGy = -1;
    for (let i = 0; i < raster.mountainMask.length; i += 1) {
        if (raster.mountainMask[i]) {
            mGx = i % raster.width;
            mGy = (i - mGx) / raster.width;
            break;
        }
    }
    assert.ok(mGx >= 0);
    const mPx = (mGx + 0.5) / raster.width;
    const mPy = (mGy + 0.5) / raster.height;

    const probe = querySovereigntyAtPlane(state, mPx, mPy);
    assert.equal(probe.isLand, true);
    assert.equal(probe.isMountain, true);
    assert.equal(probe.isPassable, false);
    assert.equal(probe.ownerSlot, SOVEREIGNTY_MOUNTAIN_SLOT);
    assert.equal(probe.ownerFactionId, null);

    const buildRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: 'military_factory',
        planeX: mPx,
        planeY: mPy,
    });
    assert.equal(buildRes.ok, false);
    assert.match(buildRes.error, /山脉/);
});

test('Phase 1: continuous A* pathfinding strictly detours around mountain ridges and ocean', () => {
    const state = createFourFactionSandboxState('ASTAR-DETOUR-88');
    const raster = getBaseMapRaster(state.campaignMap);

    let pair = null;
    for (let gy = 10; gy < raster.height - 10 && !pair; gy += 3) {
        for (let gx = 10; gx < raster.width - 10 && !pair; gx += 3) {
            if (!raster.mountainMask[gy * raster.width + gx]) continue;
            const ax = (gx - 9 + 0.5) / raster.width;
            const ay = (gy + 0.5) / raster.height;
            const bx = (gx + 9 + 0.5) / raster.width;
            const by = (gy + 0.5) / raster.height;
            if (isPassablePlanePoint(state.campaignMap, ax, ay) && isPassablePlanePoint(state.campaignMap, bx, by)) {
                pair = { ax, ay, bx, by };
            }
        }
    }
    assert.ok(pair);

    const res = findContinuousLandPath(state.campaignMap, pair.ax, pair.ay, pair.bx, pair.by);
    assert.equal(res.ok, true);
    assert.ok(res.waypoints.length >= 2);
    assert.equal(res.detouredMountain, true);

    for (let i = 0; i < res.waypoints.length; i += 1) {
        const [wx, wy] = res.waypoints[i];
        assert.equal(isPassablePlanePoint(state.campaignMap, wx, wy), true);
    }
});

test('Phase 1: 20Hz SoA battlefield runs Captain rally, combined-arms march, live sovereignty painting, and 800-unit scale', () => {
    const state = createFourFactionSandboxState('BATTLEFIELD-SIM-99');
    const sim = new BattlefieldSimulation({ seed: 99123 });
    const spawned = sim.seedInitialArmies(state);

    assert.ok(spawned >= 160);
    assert.equal(sim.activeCount, spawned);

    const f1SummaryBefore = sim.buildSummarySnapshot().factionTotals.faction_1;
    assert.ok(f1SummaryBefore.rifleman > 10);
    assert.ok(f1SummaryBefore.tank > 0);
    assert.ok(f1SummaryBefore.artillery > 0);

    const raster = getBaseMapRaster(state.campaignMap);
    const capId = Object.keys(state.territories).find((tid) => state.territories[tid].owner === 'faction_1' && state.territories[tid].is_capital);
    const capReg = state.campaignMap.regionsById[capId];
    let targetPt = null;
    for (let r = 18; r <= 38 && !targetPt; r += 4) {
        for (let a = 0; a < 16 && !targetPt; a += 1) {
            const ang = (a / 16) * Math.PI * 2;
            const px = capReg.planeX + (Math.cos(ang) * r) / raster.width;
            const py = capReg.planeY + (Math.sin(ang) * r) / raster.height;
            const pr = querySovereigntyAtPlane(state, px, py);
            if (pr.isPassable && pr.ownerFactionId === null) {
                targetPt = [px, py];
            }
        }
    }
    assert.ok(targetPt);

    const roleBefore = sim.role.slice();
    const strengthBefore = sim.activeCount;
    const assaultRes = sim.issueAssaultOrder(state, 'faction_1', targetPt[0], targetPt[1], { forceRatio: 0.65 });
    assert.equal(assaultRes.ok, true);
    assert.ok(assaultRes.recruitedCount >= 8);
    const corps = sim.corpsById.get(assaultRes.corpsId);
    assert.equal(corps.state, 'rallying');
    assert.equal(sim.activeCount, strengthBefore);
    assert.equal(sim.role[corps.captainIdx], roleBefore[corps.captainIdx]);
    assert.equal(sim.getUnitDetailSnapshot(corps.captainIdx).isCorpsCaptain, true);

    const revBefore = state.sovereigntyField.revision;
    for (let s = 0; s < 40; s += 1) {
        sim.advance(0.25, state);
        paintSovereigntyFromBattlefield(sim, state);
    }
    assert.ok(corps.state === 'advancing' || corps.state === 'holding');
    // 严格遵守“仅建筑扩大领土”规则：单纯部队行军踩地不会变更主权网格！
    assert.equal(state.sovereigntyField.revision, revBefore, 'marching troops alone must NOT expand territory');

    for (let i = 0; i < sim.capacity; i += 1) {
        if (!sim.alive[i]) continue;
        assert.equal(isPassablePlanePoint(state.campaignMap, sim.x[i], sim.y[i]), true);
    }

    const garRes = sim.issueGarrisonLineOrder(
        state,
        'faction_2',
        capReg.planeX - 0.05,
        capReg.planeY - 0.04,
        capReg.planeX + 0.05,
        capReg.planeY + 0.04,
        { forceRatio: 0.5 },
    );
    assert.equal(garRes.ok, true);
    assert.ok(garRes.assignedCount >= 5);

    const fIds = ['faction_1', 'faction_2', 'faction_3', 'faction_4'];
    for (let fi = 0; fi < fIds.length; fi += 1) {
        const fid = fIds[fi];
        const anchors = sim._collectFactionCityAnchors(state, fid);
        if (!anchors.length) continue;
        for (let k = 0; k < 150; k += 1) {
            sim.spawnUnit({
                factionId: fid,
                role: k % 7 === 0 ? BATTLEFIELD_ROLES.TANK : BATTLEFIELD_ROLES.RIFLEMAN,
                x: anchors[0][0] + ((k % 11) - 5) * 0.003,
                y: anchors[0][1] + (Math.floor(k / 11) - 5) * 0.003,
                campaignMap: state.campaignMap,
            });
        }
    }
    assert.ok(sim.activeCount >= 700, `activeCount=${sim.activeCount}`);
    const t0 = performance.now();
    sim.advance(0.25, state);
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 400, `20Hz batch step took ${elapsedMs}ms`);
});

test('Phase 1: the engine accepts a region goal instead of a direct sector order and advances the battlefield', () => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createFourFactionSandboxState('ENGINE-SANDBOX-11'));
    assert.ok(state.battlefieldSummary?.totalAlive > 100);

    const capId = Object.keys(state.territories).find((tid) => state.territories[tid].owner === 'faction_1' && state.territories[tid].is_capital);
    const capReg = state.campaignMap.regionsById[capId];

    state = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.SANDBOX_ASSAULT_SECTOR,
        target_plane_x: Math.min(0.92, capReg.planeX + 0.06),
        target_plane_y: Math.min(0.92, capReg.planeY + 0.03),
        force_ratio: 0.6,
    }]);
    assert.equal(state.playerOperationFeedback.accepted, 0);
    assert.equal(state.battlefieldSummary.corps.length, 0);
    state = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'hold_region', territoryId: capId,
    }]);
    assert.equal(state.playerOperationFeedback.accepted, 1);
    assert.equal(state.battlefieldSummary.autonomyGoals[0].kind, 'hold_region');

    for (let t = 0; t < 6; t += 1) {
        state = engine.advanceSimulation(state, 250);
    }
    const sim = ensureBattlefieldSimulation(state);
    assert.ok(state.battlefieldSummary.corps.some(item => item.factionId === 'faction_1'));
    assert.ok(sim.simTimeSec >= 1.0, `simTimeSec=${sim.simTimeSec}`);
    assert.ok(state.battlefieldSummary.totalAlive > 100);
});

test('Phase 2: combined-arms combat fires real physical projectiles, parabolic artillery shells, explosions & ammo drain', () => {
    const state = createFourFactionSandboxState('PHASE2-PROJECTILES-01');
    setWarBetween(state, 'faction_1', 'faction_2');

    const sim = new BattlefieldSimulation({ seed: 202602 });
    const capId = Object.keys(state.territories).find((tid) => state.territories[tid].owner === 'faction_1' && state.territories[tid].is_capital);
    const capReg = state.campaignMap.regionsById[capId];
    const raster = getBaseMapRaster(state.campaignMap);

    // Find a clean open plain pair separated by ~0.022 (within rifle, tank, and artillery range)
    let ax = capReg.planeX;
    let ay = capReg.planeY;
    let bx = null;
    let by = null;
    for (let a = 0; a < 24 && bx === null; a += 1) {
        const ang = (a / 24) * Math.PI * 2;
        const cx = ax + Math.cos(ang) * 0.022;
        const cy = ay + Math.sin(ang) * 0.022;
        const midX = (ax + cx) * 0.5;
        const midY = (ay + cy) * 0.5;
        if (
            isPassablePlanePoint(state.campaignMap, cx, cy)
            && isPassablePlanePoint(state.campaignMap, midX, midY)
            && raster.mountainMask[Math.floor(midY * raster.height) * raster.width + Math.floor(midX * raster.width)] === 0
        ) {
            bx = cx;
            by = cy;
        }
    }
    assert.ok(bx !== null && by !== null);

    // Spawn faction_1 combined-arms squad (riflemen + tank + artillery)
    const f1Units = [];
    for (let i = 0; i < 6; i += 1) {
        f1Units.push(sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: ax + (i - 2.5) * 0.0012, y: ay, campaignMap: state.campaignMap }));
    }
    f1Units.push(sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.TANK, x: ax, y: ay + 0.002, campaignMap: state.campaignMap }));
    const artyIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.ARTILLERY, x: ax - 0.004, y: ay, campaignMap: state.campaignMap });
    f1Units.push(artyIdx);

    // Spawn faction_2 defenders
    const f2Units = [];
    for (let i = 0; i < 8; i += 1) {
        f2Units.push(sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, x: bx + (i - 3.5) * 0.0012, y: by, campaignMap: state.campaignMap }));
    }
    f2Units.push(sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.TANK, x: bx, y: by - 0.002, campaignMap: state.campaignMap }));

    const initialAmmoTotal = f1Units.reduce((acc, idx) => acc + sim.ammo[idx], 0);
    const initialF2Hp = f2Units.reduce((acc, idx) => acc + sim.hp[idx], 0);

    let sawActiveProjectiles = false;
    let sawArtilleryShell = false;
    let sawImpacts = false;

    for (let step = 0; step < 30; step += 1) {
        sim.advance(0.1, state);
        if (sim.projectiles.activeCount > 0) {
            sawActiveProjectiles = true;
            for (let p = 0; p < sim.projectiles.maxProjectiles; p += 1) {
                if (sim.projectiles.alive[p] && sim.projectiles.kind[p] === PROJECTILE_KINDS.ARTILLERY_SHELL) {
                    sawArtilleryShell = true;
                }
            }
        }
        if (sim.projectiles.impactActiveCount > 0) {
            sawImpacts = true;
        }
    }

    const finalAmmoTotal = f1Units.reduce((acc, idx) => acc + (sim.alive[idx] ? sim.ammo[idx] : 0), 0);
    const finalF2Hp = f2Units.reduce((acc, idx) => acc + (sim.alive[idx] ? sim.hp[idx] : 0), 0);

    assert.equal(sawActiveProjectiles, true, 'expected real physical projectiles in flight');
    assert.equal(sawArtilleryShell, true, 'expected parabolic artillery shells to be fired');
    assert.equal(sawImpacts, true, 'expected muzzle/hit/explosion impact visuals');
    assert.ok(finalAmmoTotal < initialAmmoTotal, `expected ammo consumption (${finalAmmoTotal} < ${initialAmmoTotal})`);
    assert.ok(finalF2Hp < initialF2Hp, `expected real projectile damage (${finalF2Hp} < ${initialF2Hp})`);
});

test('Phase 2: tri-modal supply convoys refill front ammo & pioneers found Main City on open wilderness only', () => {
    const state = createFourFactionSandboxState('PHASE2-LOGISTICS-02');
    state.factions.faction_1.money = 1200;
    const sim = new BattlefieldSimulation({ seed: 202603 });
    sim.seedInitialArmies(state);

    // 1. Drain ammo of faction_1 units and dispatch airlift supply convoy with cargoScale=1.8
    const anchors = sim._collectFactionCityAnchors(state, 'faction_1');
    assert.ok(anchors.length >= 1);
    const targetX = anchors[0][0];
    const targetY = anchors[0][1];

    // Give the drop zone its own receiving squad so capital geometry and
    // autonomous patrol placement cannot select receivers already leaving it.
    const drainedUnits = Array.from({ length: 4 }, (_, i) => {
        const unit = sim.spawnUnit({
            factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: targetX + (i - 1.5) * 0.002, y: targetY + 0.009,
            orderMode: UNIT_ORDER_MODES.GARRISON_LINE, campaignMap: state.campaignMap,
        });
        assert.ok(sim.alive[unit] && sim.maxAmmo[unit] > 8);
        sim.ammo[unit] = 1;
        sim.wanderTimer[unit] = 60;
        return unit;
    });
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });

    const airRes = sim.dispatchSupplyConvoy(state, 'faction_1', {
        targetX,
        targetY,
        mode: 'air',
        cargoScale: 1.8,
        ammoResource: SKU.BULLET_AMMUNITION,
    });
    assert.equal(airRes.ok, true);
    assert.equal(airRes.convoy.mode, 'air');
    assert.equal(airRes.convoy.cargoScale, 1.8);

    // Isolate the airlift. Otherwise the city can satisfy this assertion
    // while the aircraft is still en route, before a single crate lands.
    for (const settlement of Object.values(state.totalWarSandbox.settlements.byId)) {
        if (settlement.factionId === 'faction_1') settlement.storage[SKU.BULLET_AMMUNITION] = 0;
    }
    let sawCrates = false;
    for (let s = 0; s < 300; s += 1) {
        sim.advance(0.2, state);
        if (!airRes.convoy.droppedCrates) assert.ok(drainedUnits.every(idx => sim.ammo[idx] <= 1));
        if (sim.supplyCrates.length > 0) sawCrates = true;
        if (sawCrates && !sim.supplyCrates.length) break;
    }
    assert.ok(airRes.convoy.droppedCrates && sawCrates);
    const refilledCount = drainedUnits.filter((idx) => sim.alive[idx] && sim.ammo[idx] > 4).length;
    assert.ok(refilledCount >= Math.min(3, drainedUnits.length), `expected ammo refill, refilled=${refilledCount}`);

    // 2. Pioneer city founding must reject mountains
    const raster = getBaseMapRaster(state.campaignMap);
    let mPx = null;
    let mPy = null;
    for (let i = 0; i < raster.mountainMask.length; i += 1) {
        if (raster.mountainMask[i]) {
            const gx = i % raster.width;
            const gy = (i - gx) / raster.width;
            mPx = (gx + 0.5) / raster.width;
            mPy = (gy + 0.5) / raster.height;
            break;
        }
    }
    assert.ok(mPx !== null);
    const mReject = sim.dispatchPioneerCity(state, 'faction_1', mPx, mPy);
    assert.equal(mReject.ok, false);
    assert.match(mReject.error, /山脉/);

    // 3. Pioneer city founding succeeds on valid unclaimed wilderness and creates ★ Main City + paints territory + spawns garrison
    const wildSpot = findNearbyWildernessCitySpot(state, anchors[0][0], anchors[0][1]);
    assert.ok(wildSpot, 'expected an eligible unclaimed wilderness spot');
    const citiesBefore = Object.values(state.worldSites.byId).filter((s) => s.kind === WORLD_SITE_KINDS.CITY).length;
    const activeBefore = sim.activeCount;
    const revBefore = state.sovereigntyField.revision;

    const pioneerRes = sim.dispatchPioneerCity(state, 'faction_1', wildSpot[0], wildSpot[1], { chargeCost: true });
    assert.equal(pioneerRes.ok, true);
    assert.equal(sim.pioneerMissions.length, 1);

    // Advance long enough for pioneer to march around any mountains and complete the 2.6s construction
    for (let s = 0; s < 1800 && sim.pioneerMissions.length > 0; s += 1) {
        sim.advance(0.25, state);
    }
    assert.equal(sim.pioneerMissions.length, 0, 'expected pioneer mission to complete');

    const citiesAfter = Object.values(state.worldSites.byId).filter((s) => s.kind === WORLD_SITE_KINDS.CITY);
    assert.equal(citiesAfter.length, citiesBefore + 1);
    const foundedCity = citiesAfter.find((c) => c.isMainCity && c.ownerFactionId === 'faction_1');
    assert.ok(foundedCity, 'expected newly founded city to carry isMainCity=true');
    assert.ok(state.sovereigntyField.revision > revBefore, 'expected organic territory stamp on sovereigntyField');
    assert.ok(sim.activeCount >= activeBefore + 5, 'expected starter garrison units spawned around new Main City');
});

test('Phase 3: TacticalDoctrineCoordinator, LLM pixelSandbox briefing, and strategic goals', () => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createFourFactionSandboxState('PHASE3-AI-COMMANDER-03'));
    state.factions.faction_2.actionPoints = 100;
    state.factions.faction_2.money = 1200;

    // 1. Verify the strategic briefing contract in both languages.
    const board = buildAiBoardContext(state, state.factions.faction_2);
    assert.equal(board.map.mode, 'dynamic_pixel_sandbox');
    assert.ok(board.pixelSandbox, 'expected Board.pixelSandbox briefing');
    assert.ok(board.pixelSandbox.ownForce.totalUnits >= 20);
    const f2Cities = board.pixelSandbox.cities.filter((c) => c.owner === 'faction_2');
    assert.ok(f2Cities.length >= 1);

    for (const language of ['zh', 'en']) {
        const rules = buildAiDecisionRules(language, { pixelSandbox: true, faction: state.factions.faction_2 });
        assert.deepEqual(Object.keys(rules.commandIntentFields), ['AUTONOMY_GOAL']);
        assert.ok(rules.goalKinds.includes('hold_region'));
        assert.ok(!rules.goalKinds.includes('hold_line'));
    }

    // 2. Legacy coordinate orders must not execute, even on the LLM path.
    const simPre = ensureBattlefieldSimulation(state);
    simPre.buildTransportVehicle(state, 'faction_2', 'road', { count: 2, immediate: true, chargeCost: false });
    simPre.buildTransportVehicle(state, 'faction_2', 'air', { count: 2, immediate: true, chargeCost: false });
    const ownCity = f2Cities[0];
    const targetX = Math.min(0.92, ownCity.pos[0] + 0.05);
    const targetY = Math.min(0.92, ownCity.pos[1] + 0.03);

    state = engine.submitAiDecision(state, 'faction_2', {
        reasoningSummary: '作为最高统帅，命令前锋军团集结突击东翼，同时沿北线铺开防线并派遣补给车队。',
        strategicOrders: [
            { type: 'ASSAULT_SECTOR', target: [targetX, targetY], forceRatio: 0.45 },
            {
                type: 'GARRISON_FRONTLINE',
                from: [Math.max(0.06, ownCity.pos[0] - 0.04), Math.max(0.06, ownCity.pos[1] - 0.03)],
                to: [Math.min(0.94, ownCity.pos[0] + 0.04), Math.max(0.06, ownCity.pos[1] - 0.03)],
                forceRatio: 0.3,
            },
            { type: 'PATROL_AREA', center: ownCity.pos, radius: 0.04, forceRatio: 0.2 },
            { type: 'DISPATCH_LOGISTICS', mode: 'air', cargoScale: 1.5 },
        ],
    }, { source: 'llm', model: 'test-supreme-commander' });

    assert.equal(simPre.corpsById.size, 0);
    assert.equal(simPre.convoys.length, 0);
    const record = state.aiDecisionRecords[state.aiStates.faction_2.lastDecisionRecordId];
    assert.equal(record.status, 'rejected');
    const territoryId = Object.values(state.territories).find(area => area.owner === 'faction_2' && area.is_capital).id;
    state = engine.submitAiDecision(state, 'faction_2', {
        commandIntents: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId }],
    }, { source: 'llm', model: 'test-supreme-commander' });
    const sim = ensureBattlefieldSimulation(state);
    assert.equal(sim.autonomyGoals.size, 1);
    for (let i = 0; i < 8 && !sim.corpsById.size; ++i) state = engine.advanceSimulation(state, 250);
    const f2Corps = [...sim.corpsById.values()].filter((c) => c.factionId === 'faction_2');
    assert.ok(f2Corps.length >= 1, 'the local coordinator should assign a corps to the accepted regional goal');

    // 3. Verify TacticalDoctrineCoordinator automatically dispatches emergency supply when corps ammo drops below 48%
    const trackedCorps = f2Corps[0];
    trackedCorps.ammoRatio = 0.22;
    sim.convoys = sim.convoys.filter((cv) => cv.corpsId !== trackedCorps.id);
    sim.simTimeSec += 2.0;
    stepTacticalDoctrineCoordinator(sim, state);
    assert.ok(
        sim.convoys.some((cv) => cv.factionId === 'faction_2' && cv.corpsId === trackedCorps.id),
        'expected TacticalDoctrineCoordinator to auto-dispatch resupply convoy for low-ammo corps',
    );

    // 4. Verify TacticalDoctrineCoordinator autonomously rallies local AI war assault corps (faction_3 vs faction_1)
    setWarBetween(state, 'faction_1', 'faction_3');
    const f3CorpsBefore = [...sim.corpsById.values()].filter((c) => c.factionId === 'faction_3').length;
    sim.simTimeSec += 2.5;
    stepTacticalDoctrineCoordinator(sim, state);
    const f3CorpsAfter = [...sim.corpsById.values()].filter((c) => c.factionId === 'faction_3');
    assert.ok(
        f3CorpsAfter.length > f3CorpsBefore && f3CorpsAfter.some((c) => c.orderType === 'assault'),
        `expected local AI faction_3 to autonomously rally war assault corps, got ${f3CorpsAfter.length}`,
    );
});
