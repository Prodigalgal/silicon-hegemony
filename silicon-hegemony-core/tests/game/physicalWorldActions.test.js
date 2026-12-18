import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getSurfaceConvoyBodyScale, ROAD_TRUCK_WHEEL_RADIUS } from '../../src/game/battlefield/battlefieldVehicleBounds.js';
import { startResidentialVisit } from '../../src/game/battlefield/society/residentialVisits.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { updateRoadVehicleMotion, updateUnitStridePhases } from '../../src/game/battlefield/simulation/physicalMotion.js';
import { firstSiteAlongRoute, getSiteNavigation, routeAroundSites } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { isClearRasterSegment } from '../../src/game/battlefield/navigation/rasterSegment.js';
import { getRoadDriveProfile, groundSpeedToPlane, integrateGroundDrive, signedAngle } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { getResidentialEntrance } from '../../src/game/sovereignty/residentialEntrances.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint, siteFootprintsOverlap } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { createFourFactionSandboxState } from './battlefieldSandboxFixtures.js';

test('实体扩建先检查用地，施工开始即更新避障，旧建筑按原始占地读档', () => {
    const state = createFourFactionSandboxState('PHYSICAL-SITE-EXPANSION');
    const factionId = 'faction_1';
    const kind = WORLD_SITE_KINDS.RESIDENTIAL_BLOCK;
    const eraIndex = 3;
    state.factions[factionId].era = { index: eraIndex, id: 'modern' };
    const seed = Object.values(state.worldSites.byId).find((site) => site.isCapital && site.ownerFactionId === factionId);
    const point = findNonOverlappingSiteSpot(state, {
        factionId, kind, desiredX: seed.planeX + 0.023, desiredY: seed.planeY + 0.009,
        existingSites: state.worldSites.byId, modelYaw: 0,
    });
    assert.ok(point);
    const order = { factionId, kind, planeX: point[0], planeY: point[1], chargeCost: false,
        placement: { modelYaw: 0, maxRingWorld: 0 } };
    const placed = constructWorldSiteAtPoint(state, { ...order, immediateOperational: true });
    assert.ok(placed.ok, placed.error);
    const site = placed.site;
    state.worldSites.byId = { [site.id]: site };
    const options = { campaignMap: state.campaignMap, eraIndex };
    const occupied = getSiteFootprint(site, options);
    assert.equal(getSiteFootprint({ ...site, level: 4 }, options).radius, occupied.radius);
    const halfSpan = Math.max(...occupied.shape.corners.map(({ x }) => x)) * occupied.scale;
    const nextParcel = { ...site, id: 'nearby-residence', planeX: site.planeX + 2.05 * halfSpan / SANDTABLE_WORLD_W };
    state.worldSites.byId[nextParcel.id] = nextParcel;
    assert.equal(siteFootprintsOverlap(occupied, getSiteFootprint(nextParcel, options)), false);
    const revision = state.worldSites.structureRevision;
    const blocked = constructWorldSiteAtPoint(state, order);
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /相邻设施占地/);
    assert.equal(state.worldSites.structureRevision, revision);
    assert.equal(state.worldSites.byId[site.id], site);
    delete state.worldSites.byId[nextParcel.id];

    const oldIndex = getSiteNavigation(state);
    const testX = occupied.x + halfSpan * 1.05 / SANDTABLE_WORLD_W;
    const start = [testX, occupied.y - occupied.radius * 1.8 / SANDTABLE_WORLD_H];
    const end = [testX, occupied.y + occupied.radius * 1.8 / SANDTABLE_WORLD_H];
    assert.equal(firstSiteAlongRoute(oldIndex, ...start, ...end, 0), null);
    const upgrade = constructWorldSiteAtPoint(state, order);
    assert.ok(upgrade.ok, upgrade.error);
    assert.equal(upgrade.site.level, site.level + 1);
    assert.equal(upgrade.site.status, 'constructing');
    const grown = getSiteFootprint(upgrade.site, options);
    assert.ok(Math.abs(grown.radius / occupied.radius - 1.10) < 1e-9);
    assert.ok(Math.abs(grown.height / occupied.height - 1.075) < 1e-9);
    const index = getSiteNavigation(state);
    assert.notEqual(index, oldIndex);
    const obstruction = firstSiteAlongRoute(index, ...start, ...end, 0);
    assert.equal(obstruction?.id, site.id);
    const detour = routeAroundSites(index, ...start, ...end, 0, obstruction);
    assert.ok(detour?.length > 2);
    for (let i = 1; i < detour.length; i += 1) {
        assert.equal(firstSiteAlongRoute(index, ...detour[i - 1], ...detour[i], 0), null);
    }
});

test('陆路和水路均拒绝从两个不通行栅格之间切对角', () => {
    const from = [0.25, 0.25];
    const to = [0.75, 0.75];
    const raster = { width: 2, height: 2, regionGrid: new Int16Array([0, -1, -1, 0]) };
    assert.equal(isClearRasterSegment(raster, ...from, ...to), false);
    raster.regionGrid = new Int16Array([-1, 0, 0, -1]);
    assert.equal(isClearRasterSegment(raster, ...from, ...to, 0, true), false);
    raster.regionGrid[1] = raster.regionGrid[2] = -1;
    assert.equal(isClearRasterSegment(raster, ...from, ...to, 0, true), true);
});

test('轮式车辆用轴距限制转弯，位移沿圆弧中点切线，停车前先连续制动', () => {
    const drive = getRoadDriveProfile(3);
    const dt = 0.10;
    const previous = { x: 0.5, y: 0.5, yaw: 0.1, speed: 7 };
    const [vx, vy] = groundSpeedToPlane(14, Math.PI / 2);
    const turn = integrateGroundDrive({ ...previous, vx, vy, drive, dt });
    const angle = signedAngle(turn.yaw - previous.yaw);
    const tangent = Math.atan2((turn.x - previous.x) * SANDTABLE_WORLD_W, (turn.y - previous.y) * SANDTABLE_WORLD_H);
    assert.ok(angle > 0);
    assert.ok(Math.abs(tangent - (previous.yaw + angle / 2)) < 1e-9);
    assert.ok(angle <= ((previous.speed + turn.speed) / 2) * dt * Math.tan(drive.steerLimit) / drive.wheelbase + 1e-9);
    const braking = integrateGroundDrive({ ...turn, vx: 0, vy: 0, drive, dt });
    assert.ok(Math.abs(braking.speed - (turn.speed - drive.brake * dt)) < 1e-9);
    assert.ok(Math.hypot(braking.x - turn.x, braking.y - turn.y) > metresToWorld(0.5) / SANDTABLE_WORLD_W);
});

test('居民依序走到门边、开门、进屋、休息和出门，室内存档能接续离开', () => {
    const state = createFourFactionSandboxState('METRIC-HUT-AND-DOOR');
    const raster = getBaseMapRaster(state.campaignMap);
    const cell = raster.regionGrid.findIndex((id, i) => id >= 0 && raster.mountainDist[i] > 7 && raster.seaDist[i] > 7);
    assert.ok(cell >= 0);
    const site = {
        id: 'housing:door-test',
        kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
        status: 'operational',
        ownerFactionId: 'faction_1',
        planeX: ((cell % raster.width) + 0.5) / raster.width,
        planeY: (Math.floor(cell / raster.width) + 0.5) / raster.height,
        modelYaw: 0,
        hp: 250,
        maxHp: 250,
    };
    state.worldSites = { revision: 1, byId: { [site.id]: site } };
    const faction = state.factions.faction_1;
    faction.era = { index: 0, id: 'primitive' };
    const entrance = getResidentialEntrance(site, state.campaignMap, 0);
    const sim = new BattlefieldSimulation({ seed: 91, capacity: 32 });
    const index = sim.spawnUnit({ factionId: faction.id, role: BATTLEFIELD_ROLES.CIVILIAN,
        eraIndex: 0, x: entrance.exterior[0], y: entrance.exterior[1] });
    assert.ok(startResidentialVisit(sim, state, index, site, 1.4));
    const initialUid = sim.unitUid[index];
    const phases = new Set();
    for (let step = 0; step < 340; step += 1) {
        sim._fixedStep(0.05, state);
        const visit = sim.residentialVisits.get(index);
        phases.add(visit?.phase);
        if (visit?.phase === 'inside') break;
    }
    assert.deepEqual([...phases], ['walkToDoor', 'alignToEnter', 'open', 'enter', 'stepAside', 'inside']);
    const saved = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
    const resumed = new BattlefieldSimulation({ seed: 91, capacity: 32 });
    hydrateBattlefieldSnapshot(resumed, saved);
    assert.equal(resumed.unitUid[index], initialUid);
    assert.equal(resumed.residentialVisits.get(index).phase, 'inside');
    const exit = new Set();
    // 1.4 s of rest, door swings and 5 m of indoor walking with short-step deceleration.
    for (let step = 0; step < 360 && resumed.residentialVisits.has(index); step += 1) {
        resumed._fixedStep(0.05, state);
        exit.add(resumed.residentialVisits.get(index)?.phase);
    }
    for (const phase of ['faceExit', 'walkToInnerLatch', 'settleInside', 'openToExit', 'walkToExitLine', 'exit', 'faceLatch', 'close', 'releaseLatch', 'faceAway', 'walkAway']) assert.ok(exit.has(phase), phase);
    assert.equal(resumed.residentialVisits.has(index), false);
    assert.equal(resumed.alive[index], 1);
});

test('车轮转角由实走距离和轴距决定，刹停后停止转动并回正', () => {
    const halfTurn = 0.025;
    const chord = ROAD_TRUCK_WHEEL_RADIUS * Math.sin(halfTurn) / halfTurn;
    const c = { eraIndex: 3, mode: 'road', yaw: 1.2, prevYaw: 1.15,
        prevX: 0.5, x: 0.5 + chord * Math.sin(1.175) / SANDTABLE_WORLD_W,
        prevY: 0.5, y: 0.5 + chord * Math.cos(1.175) / SANDTABLE_WORLD_H };
    updateRoadVehicleMotion(c, 0.05);
    assert.ok(Math.abs(c.wheelAngle - 1) < 1e-8);
    assert.ok(c.steerAngle > 0);
    const [left, right, leftFront, rightFront] = c.axleAngles;
    assert.ok(left > 1 && right < 1);
    assert.ok(leftFront > left && rightFront > right);
    assert.ok(Math.abs((left + right) / 2 - c.wheelAngle) < 1e-8);
    const stopped = c.axleAngles.slice();
    c.prevYaw = c.yaw;
    c.prevX = c.x;
    c.prevY = c.y;
    for (let step = 0; step < 12; step += 1) updateRoadVehicleMotion(c, 0.05);
    assert.ok(c.steerAngle < 0.0001);
    assert.deepEqual(c.axleAngles, stopped);
    assert.ok(Math.abs(c.wheelAngle - 1) < 1e-8);
});

test('五个时代的运兵车按实际车轮半径反转倒车', () => {
    for (let eraIndex = 0; eraIndex < 5; eraIndex += 1) {
        const convoy = { eraIndex, mode: 'road', purpose: 'road_troops', yaw: 0, prevYaw: 0, x: 0.5, prevX: 0.5, prevY: 0.5 };
        const radius = getSurfaceConvoyBodyScale(convoy) * (eraIndex <= 1 ? 0.23 : 0.065);
        convoy.y = convoy.prevY - radius / SANDTABLE_WORLD_H;
        updateRoadVehicleMotion(convoy, 0.05);
        assert.ok(Math.abs(convoy.wheelAngle + 1) < 1e-8, `era ${eraIndex}`);
        assert.equal(convoy.axleAngles.length, eraIndex <= 1 ? 2 : 4);
        assert.ok(convoy.axleAngles.every(angle => Math.abs(angle + 1) < 1e-8));
        convoy.eraIndex = eraIndex <= 1 ? 3 : 0;
        convoy.prevX = convoy.x;
        convoy.prevY = convoy.y;
        updateRoadVehicleMotion(convoy, 0.05);
        assert.equal(convoy.axleAngles.length, convoy.eraIndex <= 1 ? 2 : 4);
        assert.deepEqual(convoy.prevAxleAngles, convoy.axleAngles);
        assert.ok(convoy.axleAngles.every(angle => Math.abs(angle + 1) < 1e-8));
    }
});

test('坦克掉头与倒车累计独立履带位移，并兼容旧存档', () => {
    const sim = new BattlefieldSimulation({ seed: 7, capacity: 32 });
    const index = sim.spawnUnit({ factionId: 'red', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5, y: 0.5 });
    sim._rebuildSpatialHash();
    sim.prevYaw[index] = Math.PI - 0.02;
    sim.yaw[index] = -Math.PI + 0.03;
    updateUnitStridePhases(sim);
    assert.ok(Math.abs(sim.groundTurn[index] - 0.05) < 1e-6);
    assert.equal(sim.groundTravel[index], 0);
    sim.prevYaw[index] = sim.yaw[index] = 0;
    sim.y[index] -= metresToWorld(0.45) / SANDTABLE_WORLD_H;
    updateUnitStridePhases(sim);
    assert.ok(Math.abs(sim.groundTravel[index] + metresToWorld(0.45)) < 4e-6);
    const snapshot = captureBattlefieldSnapshot(sim);
    const resumed = new BattlefieldSimulation({ seed: sim.seed, capacity: sim.capacity });
    hydrateBattlefieldSnapshot(resumed, snapshot);
    assert.equal(resumed.groundTurn[index], sim.groundTurn[index]);
    assert.equal(resumed.groundTravel[index], sim.groundTravel[index]);
    delete snapshot.units.groundTurn;
    delete snapshot.units.prevGroundTurn;
    hydrateBattlefieldSnapshot(resumed, snapshot);
    assert.equal(resumed.groundTurn[index], 0);
    assert.equal(resumed.groundTravel[index], sim.groundTravel[index]);
});
