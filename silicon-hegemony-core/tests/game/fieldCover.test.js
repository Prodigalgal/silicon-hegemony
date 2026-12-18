import { getGroundUnitDimensions } from '../../src/game/battlefield/groundUnitDimensions.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation, restoreBattlefieldForState } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getUnitFieldCoverFirePhase, getUnitFieldCoverProtection } from '../../src/game/battlefield/fieldCoverAi.js';
import { FIELD_COVER_FIRE_PHASES, FIELD_COVER_PROFILES } from '../../src/game/battlefield/fieldCoverProfiles.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { captureBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { constructWorldSiteAtPoint, damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import { AI_EXECUTION_MODES } from '../../src/services/aiProviders.js';
import gameReducer, { gameLoadedFromSave, remoteDeltasApplied, remoteStateSynced } from '../../src/store/gameSlice.js';

const OWNER = 'faction_1';
const ENEMY = 'faction_2';

function setupCampaign(startingEra = ERA_IDS.MODERN) {
    return buildProceduralCampaignGameState([
        { name: 'Cover Guard', isHuman: true },
        { name: 'Opponent', isHuman: false },
    ], { startingEra, pixelSandbox: true, mapSeed: 'FIELD-COVER-FOCUS', regionCount: 46 }, {}, {});
}

test('三种野战掩体由正常坐标建造入口按时代解锁，创建有占地与施工需求的设施', () => {
    const state = setupCampaign(ERA_IDS.PRIMITIVE);
    const faction = state.factions[OWNER];
    faction.money = 5000;
    const city = Object.values(state.worldSites.byId).find((site) => site.kind === WORLD_SITE_KINDS.CITY && site.ownerFactionId === OWNER);
    const build = (kind) => constructWorldSiteAtPoint(state, { factionId: OWNER, kind, planeX: city.planeX, planeY: city.planeY });
    assert.match(build(WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT).error, /蒸汽工业/);
    assert.match(build(WORLD_SITE_KINDS.CONCRETE_BUNKER).error, /现代机械化/);

    for (const [kind, index] of [[WORLD_SITE_KINDS.TIMBER_BARRICADE, 0], [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT, 2], [WORLD_SITE_KINDS.CONCRETE_BUNKER, 3]]) {
        faction.era.index = index;
        const result = build(kind);
        assert.equal(result.ok, true, result.error);
        assert.equal(result.site.kind, kind);
        assert.equal(result.site.status, 'constructing');
        assert.ok(result.site.materialsRequired > 0);
        assert.ok(getSiteFootprint(result.site, { campaignMap: state.campaignMap, eraIndex: index }));
    }
});

function findOpenPoint(raster) {
    for (let gy = 9; gy < raster.height - 9; gy += 1) {
        for (let gx = 9; gx < raster.width - 9; gx += 1) {
            const i = gy * raster.width + gx;
            if (raster.regionGrid[i] >= 0 && raster.mountainDist[i] > 10 && (!raster.hasSea || raster.seaDist[i] > 10)) {
                return [(gx + 0.5) / raster.width, (gy + 0.5) / raster.height];
            }
        }
    }
    throw new Error('未找到掩体测试的开阔地');
}

function fromCoverLocal({ x, y, cos, sin }, lx, lz) {
    return [x + (cos * lx + sin * lz) / SANDTABLE_WORLD_W, y + (-sin * lx + cos * lz) / SANDTABLE_WORLD_H];
}

test('实地交战会分开绕到掩体空位，来敌换向或摧毁掩体后失去保护', () => {
    const state = setupCampaign();
    const sim = new BattlefieldSimulation({ seed: 751 });
    const [x, y] = findOpenPoint(getBaseMapRaster(state.campaignMap));
    const kind = WORLD_SITE_KINDS.CONCRETE_BUNKER;
    const site = { id: 'cover-midfield', kind, ownerFactionId: OWNER, planeX: x, planeY: y, status: 'operational', hp: 400, maxHp: 400 };
    state.worldSites = { byId: { [site.id]: site }, revision: 1 };
    state.factions[OWNER].money = 0;
    state.factions[ENEMY].money = 0;
    assert.equal(escalateHostilitiesToWar(state, OWNER, ENEMY, { nowMs: 1 }).ok, true);

    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap });
    const spawn = (factionId, lx, lz, mode = UNIT_ORDER_MODES.LOOSE_PATROL) => {
        const point = fromCoverLocal(footprint, lx, lz);
        const idx = sim.spawnUnit({ factionId, role: BATTLEFIELD_ROLES.RIFLEMAN, x: point[0], y: point[1], eraIndex: 3, orderMode: mode });
        sim.attackCooldown[idx] = 100;
        return idx;
    };
    const enemy = spawn(ENEMY, 0, -1.9, UNIT_ORDER_MODES.RETREAT);
    const holders = [spawn(OWNER, -0.52, -0.45), spawn(OWNER, 0.52, -0.45)];
    const marching = spawn(OWNER, 1.15, -0.42, UNIT_ORDER_MODES.CORPS_MARCH);
    // 模拟一个仍在行军的编制，单纯切换空军团会因无队长自动改成巡逻。
    const captain = spawn(OWNER, 4, 0, UNIT_ORDER_MODES.CORPS_MARCH);
    const [targetX, targetY] = fromCoverLocal(footprint, 4, 12);
    sim.corpsById.set(1, {
        id: 1, factionId: OWNER, orderType: 'assault', captainIdx: captain, state: 'advancing',
        targetX, targetY, waypoints: [[targetX, targetY]], unitCount: 2, waypointIdx: 0,
    });
    sim.corpsId[captain] = 1;
    sim.corpsId[marching] = 1;

    let snapshotEnRoute;
    for (let i = 0; i < 500; i += 1) {
        sim._fixedStep(0.05, state);
        if (!snapshotEnRoute && holders.some((idx) => sim._fieldCoverSlots[idx] && getUnitFieldCoverProtection(sim, idx) === 0)) {
            snapshotEnRoute = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
        }
        if (holders.every((idx) => getUnitFieldCoverProtection(sim, idx) > 0)) break;
    }
    assert.ok(snapshotEnRoute);
    const slots = holders.map((idx) => sim._fieldCoverSlots[idx]);
    assert.ok(slots.every(Boolean));
    assert.notEqual(slots[0], slots[1]);
    assert.equal(sim._fieldCoverSlots[marching], null);
    const front = fromCoverLocal(footprint, 0, -3);
    const rear = fromCoverLocal(footprint, 0, 3);
    for (const unit of holders) {
        assert.ok(siteFootprintDistance(footprint, sim.x[unit], sim.y[unit]) > getGroundUnitDimensions(sim.role[unit], sim.unitEra[unit]).radius);
        assert.equal(getUnitFieldCoverProtection(sim, unit, ...front), FIELD_COVER_PROFILES[kind].protection);
        assert.equal(getUnitFieldCoverProtection(sim, unit, ...rear), 0);
    }

    const occupied = { ...state };
    const inTransit = restoreBattlefieldForState(occupied, snapshotEnRoute, { newSession: true });
    assert.ok(snapshotEnRoute.coverAssignments.length > 0);
    assert.deepEqual(captureBattlefieldSnapshot(inTransit).coverAssignments, snapshotEnRoute.coverAssignments);
    assert.ok(snapshotEnRoute.coverAssignments.some(({ unit }) => getUnitFieldCoverProtection(inTransit, unit, ...front) === 0));
    const beforeArrival = JSON.parse(JSON.stringify(buildOnlineGameState(occupied)));

    const snapshot = captureBattlefieldSnapshot(sim);
    restoreBattlefieldForState(occupied, snapshot);
    assert.equal(snapshot.coverAssignments.length, 2);
    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: occupied } } })));
    const joined = JSON.parse(JSON.stringify(buildOnlineGameState(occupied)));
    const delta = JSON.parse(JSON.stringify(computeGameStateDelta(beforeArrival, joined)));
    disposeBattlefieldSimulation(occupied.battlefieldSessionId);
    const verifyRestored = (game, replica) => {
        const restored = getBattlefieldSimulation(game.battlefieldSessionId);
        assert.equal(restored.isRemoteReplica, replica);
        assert.deepEqual(captureBattlefieldSnapshot(restored).coverAssignments, snapshot.coverAssignments);
        for (const unit of holders) {
            assert.equal(getUnitFieldCoverProtection(restored, unit, ...front), FIELD_COVER_PROFILES[kind].protection);
            assert.equal(getUnitFieldCoverProtection(restored, unit, ...rear), 0);
        }
        disposeBattlefieldSimulation(game.battlefieldSessionId);
    };
    verifyRestored(gameReducer(undefined, gameLoadedFromSave(save)).game, false);
    verifyRestored(gameReducer(undefined, remoteStateSynced({ game: joined })).game, true);
    const inTransitGuest = gameReducer(undefined, remoteStateSynced({ game: beforeArrival }));
    verifyRestored(gameReducer(inTransitGuest, remoteDeltasApplied({ delta })).game, true);
    verifyRestored(gameReducer(undefined, remoteStateSynced({
        game: beforeArrival, trailingDeltas: [{ delta }], authoritative: true,
    })).game, false);
    assert.equal(snapshot.state.lists._fieldCoverSlots.length, snapshot.unitLength);
    const legacy = { ...snapshot };
    delete legacy.coverAssignments;
    const legacyState = { ...state };
    const legacySim = restoreBattlefieldForState(legacyState, legacy, { newSession: true });
    assert.ok(holders.every((idx) => legacySim._fieldCoverSlots[idx] === null));
    disposeBattlefieldSimulation(legacyState.battlefieldSessionId);

    function splashLoss(unit, [attackX, attackY]) {
        sim.suppression[unit] = 0;
        sim.coverBonus[unit] = 0;
        const projectile = sim.projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.ARTILLERY_SHELL, factionIdx: sim.factionIdx[enemy],
            x: attackX, y: attackY, z: 0.001, damage: 18, penetrationTier: 3, armorPiercing: 1, maxLifeSec: 1,
        });
        const hp = sim.hp[unit];
        sim.projectiles._applyHitDamage(projectile, unit, sim, 0.6);
        return hp - sim.hp[unit];
    }
    assert.ok(splashLoss(holders[0], front) < splashLoss(holders[0], rear));

    const destroyed = damageWorldSite(state, site.id, 800, { attackerFactionId: ENEMY });
    assert.equal(destroyed.destroyed, true);
    assert.ok(holders.every((idx) => getUnitFieldCoverProtection(sim, idx, ...front) === 0));
    const damagedState = { ...state };
    const damaged = restoreBattlefieldForState(damagedState, snapshot, { newSession: true });
    assert.deepEqual(captureBattlefieldSnapshot(damaged).coverAssignments, []);
    disposeBattlefieldSimulation(damagedState.battlefieldSessionId);
    sim._fixedStep(0.05, state);
    assert.ok(holders.every((idx) => sim._fieldCoverSlots[idx] === null));
});

test('纯本地沙包守线会取消重压打断的探身，压力回落后继续守备射击', () => {
    const state = setupCampaign();
    state.aiConfig = {
        [OWNER]: { aiExecutionMode: AI_EXECUTION_MODES.LOCAL_RULES, llmEnabled: false },
        [ENEMY]: { aiExecutionMode: AI_EXECUTION_MODES.LOCAL_RULES, llmEnabled: false },
    };
    const sim = new BattlefieldSimulation({ seed: 218 });
    const [x, y] = findOpenPoint(getBaseMapRaster(state.campaignMap));
    const kind = WORLD_SITE_KINDS.SANDBAG_WALL;
    const site = { id: 'local-watch', kind, ownerFactionId: OWNER, planeX: x, planeY: y, status: 'operational', hp: 400, maxHp: 400 };
    state.worldSites = { byId: { [site.id]: site }, revision: 1 };
    state.factions[OWNER].money = 0;
    state.factions[ENEMY].money = 0;
    assert.equal(escalateHostilitiesToWar(state, OWNER, ENEMY, { nowMs: 1 }).ok, true);

    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap });
    const spawn = (factionId, lx, lz, orderMode) => {
        const [unitX, unitY] = fromCoverLocal(footprint, lx, lz);
        const idx = sim.spawnUnit({ factionId, role: BATTLEFIELD_ROLES.RIFLEMAN, x: unitX, y: unitY, eraIndex: 3, orderMode });
        sim.attackCooldown[idx] = 100;
        return idx;
    };
    const guard = spawn(OWNER, -0.36, 0.5, UNIT_ORDER_MODES.LOOSE_PATROL);
    const enemy = spawn(ENEMY, 0, -1.65, UNIT_ORDER_MODES.GARRISON_LINE);
    const line = sim.issueGarrisonLineOrder(state, OWNER, ...fromCoverLocal(footprint, -0.95, 0.8), ...fromCoverLocal(footprint, 0.95, 0.8));
    assert.equal(line.ok, true, line.error);
    sim.attackCooldown[line.captainIdx] = 100;
    const phase = () => getUnitFieldCoverFirePhase(sim, guard);
    const tick = () => sim._fixedStep(0.05, state);
    for (let i = 0; i < 80 && phase() !== FIELD_COVER_FIRE_PHASES.COVERED; i += 1) tick();
    const guardSlot = sim._fieldCoverSlots[guard];
    assert.equal(phase(), FIELD_COVER_FIRE_PHASES.COVERED, JSON.stringify({
        guard: [sim.x[guard], sim.y[guard]],
        order: sim.orderMode[guard],
        layoutCount: sim._fieldCoverLayoutsById.size,
        slot: guardSlot && [guardSlot.x, guardSlot.y],
        lockedTarget: sim._lockedHostileIdx[guard],
        enemy: [sim.x[enemy], sim.y[enemy]],
    }));

    sim.attackCooldown[guard] = 0;
    const shotId = sim.projectiles._nextProjId;
    const ammo = sim.ammo[guard];
    tick();
    assert.equal(phase(), FIELD_COVER_FIRE_PHASES.PEEKING);
    assert.equal(sim.projectiles._nextProjId, shotId);
    assert.ok(getUnitFieldCoverProtection(sim, guard, sim.x[enemy], sim.y[enemy]) < FIELD_COVER_PROFILES[kind].protection);

    for (const pressure of [0.90, 0.55]) {
        for (let i = 0; i < 6; i += 1) {
            sim.suppression[guard] = pressure;
            tick();
            assert.equal(phase(), FIELD_COVER_FIRE_PHASES.SUPPRESSED);
            assert.equal(sim.projectiles._nextProjId, shotId);
            assert.equal(sim.ammo[guard], ammo);
        }
    }
    const checkpointState = { ...state };
    const snapshot = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
    const restored = restoreBattlefieldForState(checkpointState, snapshot, { newSession: true });
    try {
        assert.equal(getUnitFieldCoverFirePhase(restored, guard), FIELD_COVER_FIRE_PHASES.SUPPRESSED);
        assert.equal(restored.corpsId[guard], line.corpsId);
    } finally {
        disposeBattlefieldSimulation(checkpointState.battlefieldSessionId);
    }

    sim.suppression[guard] = 0.18;
    tick();
    assert.equal(phase(), FIELD_COVER_FIRE_PHASES.PEEKING);
    assert.equal(sim.projectiles._nextProjId, shotId);
    for (let i = 0; i < 8 && sim.projectiles._nextProjId === shotId; i += 1) tick();
    assert.equal(sim.projectiles._nextProjId, shotId + 1);
    assert.equal(sim.ammo[guard], ammo - 1);
    assert.equal(phase(), FIELD_COVER_FIRE_PHASES.EXPOSED);
    assert.equal(sim.orderMode[guard], UNIT_ORDER_MODES.GARRISON_LINE);
    assert.equal(sim.corpsId[guard], line.corpsId);
});
