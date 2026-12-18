import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { SANDBOX_INJECTION_KINDS } from '../../src/engine/realtime/realtimeSandboxGodMode.js';
import { SANDBOX_WORLD_ACTIONS } from '../../src/engine/realtime/realtimeSandboxWorldEditor.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { BATTLEFIELD_ROLES, SANDBOX_NEUTRAL_FACTION_ID, ZOMBIE_FACTION_ID } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { refitBattlefieldUnit } from '../../src/game/battlefield/unitEraRefit.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE } from '../../src/game/strategicCoverage.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { WORLD_SITE_KINDS, computeWorldDistBetweenPlane, hasPhysicalWorldSiteBuilding } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint, syncSovereigntyFromWorldSites } from '../../src/game/sovereignty/worldSites.js';

function fixture() {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], { archetype: 'continental', mapSeed: 'GOD-WORLD-EDIT', regionCount: 30, pixelSandbox: true, startingEra: ERA_IDS.PRIMITIVE }));
    state.isPaused = true;
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const city = Object.values(state.worldSites.byId).find((site) => site.kind === WORLD_SITE_KINDS.CITY && site.ownerFactionId === 'faction_1' && site.isCapital);
    const raster = getBaseMapRaster(state.campaignMap);
    const sites = Object.values(state.worldSites.byId).filter(hasPhysicalWorldSiteBuilding);
    const points = [];
    for (let i = 0; i < raster.regionGrid.length; i += 1) {
        if (raster.mountainMask[i] || raster.regionIds[raster.regionGrid[i]] !== city.regionId) continue;
        const planeX = (i % raster.width + 0.5) / raster.width;
        const planeY = (Math.floor(i / raster.width) + 0.5) / raster.height;
        if (sites.some((site) => computeWorldDistBetweenPlane(site.planeX, site.planeY, planeX, planeY) < 3.0)) continue;
        points.push({ planeX, planeY });
    }
    assert.ok(points.length >= 2);
    const edit = (game, action, input = {}) => {
        const next = engine.applySandboxInjection(game, { kind: SANDBOX_INJECTION_KINDS.WORLD_EDIT, action, ...input });
        assert.equal(next.lastSandboxFeedback.ok, true, next.lastSandboxFeedback.error);
        return next;
    };
    return { engine, state, sim, city, points, edit };
}

test('上帝工具暂停时按坐标投放、恢复、移动、转属和移除真实像素单位', () => {
    const { state, sim, points, edit } = fixture();
    const initialStep = sim.stepCount;
    const { PLACE_UNIT, RESTORE_UNIT, MOVE_UNIT, TRANSFER_UNIT, REMOVE_UNIT } = SANDBOX_WORLD_ACTIONS;
    let now = edit(state, PLACE_UNIT, { ...points[0], unitRole: BATTLEFIELD_ROLES.ARTILLERY, eraIndex: 0, targetFactionId: 'faction_1', count: 2 });
    const [unitUid, otherUid] = now.lastSandboxFeedback.unitUids;
    assert.ok(unitUid > 0 && otherUid > 0 && unitUid !== otherUid);
    const index = sim.findUnitIdxByUid(unitUid);
    assert.ok(index >= 0);
    assert.equal(sim.unitEra[index], 0);
    assert.equal(sim.x[index], Math.fround(points[0].planeX));
    assert.equal(sim.y[index], Math.fround(points[0].planeY));

    sim.hp[index] = 1;
    sim.ammo[index] = 0;
    sim.infectionBites[index] = 2;
    now = edit(now, RESTORE_UNIT, { unitUid });
    assert.equal(sim.hp[index], sim.maxHp[index]);
    assert.equal(sim.ammo[index], sim.maxAmmo[index]);
    assert.equal(sim.infectionBites[index], 0);
    now = edit(now, MOVE_UNIT, { unitUid, ...points.at(-1) });
    assert.equal(sim.x[index], Math.fround(points.at(-1).planeX));
    assert.equal(sim.x[index], sim.prevX[index]);
    now = edit(now, TRANSFER_UNIT, { unitUid, targetFactionId: 'faction_2' });
    assert.equal(sim.factionIds[sim.factionIdx[index]], 'faction_2');
    now = edit(now, REMOVE_UNIT, { unitUid });
    assert.equal(sim.findUnitIdxByUid(unitUid), -1);
    assert.ok(sim.findUnitIdxByUid(otherUid) >= 0);
    now = edit(now, PLACE_UNIT, {
        ...points[0], unitRole: BATTLEFIELD_ROLES.ARCHER, eraIndex: 0, targetFactionId: '__NEUTRAL__',
    });
    const archer = sim.findUnitIdxByUid(now.lastSandboxFeedback.unitUids[0]);
    assert.equal(sim.factionIds[sim.factionIdx[archer]], SANDBOX_NEUTRAL_FACTION_ID);
    assert.equal(sim.getUnitDetailSnapshot(archer, now).factionName, '中立');
    assert.equal(refitBattlefieldUnit(sim, archer, 1), false);
    assert.equal(sim.unitEra[archer], 0);
    assert.equal(now.isPaused, true);
    assert.equal(sim.stepCount, initialStep);
});

test('上帝工具跨时代免费建成实体，修复、改归属和拆除同步地图与发射设施', () => {
    const { engine, state, city, edit } = fixture();
    const kind = WORLD_SITE_KINDS.MISSILE_SILO;
    const point = { planeX: city.planeX, planeY: city.planeY };
    assert.match(constructWorldSiteAtPoint(state, { factionId: 'faction_1', kind, ...point }).error, /硅基/);
    let next = engine.applySandboxInjection(state, { kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: kind, ...point, targetFactionId: 'faction_1' });
    assert.equal(next.lastSandboxFeedback.ok, true, next.lastSandboxFeedback.error);
    const siteId = next.lastSandboxFeedback.siteId;
    assert.equal(state.worldSites.byId[siteId], undefined);
    assert.equal(next.worldSites.byId[siteId].status, 'operational');
    assert.equal(next.factions.faction_1.money, state.factions.faction_1.money);
    const launcherId = `facility_site:${siteId}`;
    assert.equal(next.totalWarSandbox.entities.byId[launcherId].factionId, 'faction_1');
    assert.equal(next.totalWarSandbox.entities.byId[launcherId].metadata.missileStockpile, STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE);

    next.worldSites.byId[siteId].hp = 1;
    next = edit(next, SANDBOX_WORLD_ACTIONS.RESTORE_SITE, { siteId });
    assert.equal(next.worldSites.byId[siteId].hp, next.worldSites.byId[siteId].maxHp);
    next = edit(next, SANDBOX_WORLD_ACTIONS.TRANSFER_SITE, { siteId, targetFactionId: 'faction_2' });
    assert.equal(next.worldSites.byId[siteId].ownerFactionId, 'faction_2');
    assert.equal(next.totalWarSandbox.entities.byId[launcherId].factionId, 'faction_2');
    next = edit(next, SANDBOX_WORLD_ACTIONS.REMOVE_SITE, { siteId });
    assert.equal(next.worldSites.byId[siteId], undefined);
    assert.equal(next.totalWarSandbox.entities.byId[launcherId], undefined);

    next = edit(next, SANDBOX_WORLD_ACTIONS.PLACE_SITE, {
        ...point, buildingType: WORLD_SITE_KINDS.MISSILE_SILO, targetFactionId: '__NEUTRAL__',
    });
    const neutralId = next.lastSandboxFeedback.siteId;
    assert.equal(next.worldSites.byId[neutralId].ownerFactionId, null);
    assert.equal(next.totalWarSandbox.entities.byId[`facility_site:${neutralId}`], undefined);
    next = edit(next, SANDBOX_WORLD_ACTIONS.RESTORE_SITE, { siteId: neutralId });
    assert.equal(next.worldSites.byId[neutralId].ownerFactionId, null);
});

test('暂停中划转省域、更改地形及设值资源，结果保留在权威地图上', () => {
    const { engine, state, city, points, edit } = fixture();
    const territoryId = city.regionId;
    let next = engine.applySandboxInjection(state, { kind: SANDBOX_INJECTION_KINDS.TERRITORY_OWNER, territoryId, targetFactionId: 'faction_2' });
    assert.equal(next.lastSandboxFeedback.ok, true);
    assert.equal(state.territories[territoryId].owner, 'faction_1');
    assert.equal(next.territories[territoryId].owner, 'faction_2');
    syncSovereigntyFromWorldSites(next);
    assert.equal(querySovereigntyAtPlane(next, points[0].planeX, points[0].planeY).ownerFactionId, 'faction_2');

    const point = points[0];
    next = edit(next, SANDBOX_WORLD_ACTIONS.PAINT_TERRAIN, { ...point, radius: 1.5, terrainKind: 'mountain' });
    assert.equal(querySovereigntyAtPlane(next, point.planeX, point.planeY).isMountain, true);
    next = edit(next, SANDBOX_WORLD_ACTIONS.PAINT_TERRAIN, { ...point, radius: 1.5, terrainKind: 'water' });
    assert.equal(querySovereigntyAtPlane(next, point.planeX, point.planeY).isLand, false);
    next = edit(next, SANDBOX_WORLD_ACTIONS.PAINT_TERRAIN, { ...point, radius: 1.5, terrainKind: 'restore' });
    assert.equal(querySovereigntyAtPlane(next, point.planeX, point.planeY).isPassable, true);
    assert.equal(next.campaignMap.sandboxTerrainRevision, 3);
    assert.equal(Object.keys(next.campaignMap.sandboxTerrainByCell).length, 0);
    assert.equal(state.campaignMap.sandboxTerrainRevision, undefined);

    const changeMoney = (game, resourceEditMode, amount) => engine.applySandboxInjection(game, {
        kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: 'money', territoryId,
        targetFactionId: 'faction_2', resourceEditMode, amount,
    });
    next = changeMoney(next, 'set', 1550);
    assert.equal(next.factions.faction_2.money, 1550);
    next = changeMoney(next, 'delta', -550);
    assert.equal(next.lastSandboxFeedback.value, 1000);
    assert.equal(next.factions.faction_2.money, 1000);
});

test('一键清除丧尸和感染保留当前的其他全球事件', () => {
    const { engine, state, sim, points, edit } = fixture();
    let next = edit(state, SANDBOX_WORLD_ACTIONS.PLACE_UNIT, { ...points[0], unitRole: BATTLEFIELD_ROLES.ZOMBIE });
    next = engine.applySandboxInjection(next, { kind: SANDBOX_INJECTION_KINDS.CRISIS, crisisType: 'FORAGE_DROUGHT' });
    assert.equal(sim.countFactionUnits(ZOMBIE_FACTION_ID), 1);
    const soldier = sim.alive.findIndex((alive, i) => alive && sim.role[i] === BATTLEFIELD_ROLES.RIFLEMAN);
    assert.ok(soldier >= 0);
    sim.infectionBites[soldier] = 2;
    next = engine.applySandboxInjection(next, { kind: SANDBOX_INJECTION_KINDS.CRISIS, crisisType: 'CLEAR', removeZombies: true });
    assert.equal(sim.countFactionUnits(ZOMBIE_FACTION_ID), 0);
    assert.equal(sim.infectionBites[soldier], 0);
    assert.equal(next.activeCrisis.id, 'FORAGE_DROUGHT');
});
