import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, restoreBattlefieldForState } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { executeStrategicDirective } from '../../src/game/battlefield/doctrine/strategicDirectives.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { CORPS_CONTACT_RETENTION_SEC, SITE_CONTACT_RETENTION_SEC } from '../../src/game/battlefield/simulation/battlefieldFactionIntel.js';
import { captureBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { VEHICLE_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';
import { createFourFactionSandboxState, setWarBetween } from './battlefieldSandboxFixtures.js';

const OWN = 'faction_1';
const ENEMY = 'faction_2';
const THIRD = 'faction_3';

test('本地参谋、AI 简报和 MCP 共用军团、设施与实体飞机的目击记录', () => {
    const state = createFourFactionSandboxState('INTEL-CONTACTS-01');
    setWarBetween(state, OWN, ENEMY);
    const sim = new BattlefieldSimulation({ seed: 174 });
    const raster = getBaseMapRaster(state.campaignMap);
    const flat = raster.regionGrid.findIndex((region, i) => region >= 0 && !raster.mountainMask[i]);
    assert.ok(flat >= 0);
    const x = (flat % raster.width + 0.4) / raster.width;
    const y = (Math.floor(flat / raster.width) + 0.4) / raster.height;
    const distantX = x < 0.5 ? 0.93841 : 0.06159;
    const spotter = sim.spawnUnit({ factionId: OWN, role: BATTLEFIELD_ROLES.RIFLEMAN, x, y });
    const captain = sim.spawnUnit({ factionId: ENEMY, role: BATTLEFIELD_ROLES.CAPTAIN, x: distantX, y });
    const soldier = sim.spawnUnit({ factionId: ENEMY, role: BATTLEFIELD_ROLES.RIFLEMAN, x: distantX, y });
    state.worldSites = { byId: {
        watch: { id: 'watch', kind: WORLD_SITE_KINDS.CITY, planeX: x, planeY: y, ownerFactionId: OWN, status: 'operational', hp: 400 },
        depot: { id: 'depot', kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, planeX: distantX, planeY: y,
            regionId: raster.regionIds[raster.regionGrid[flat]], ownerFactionId: ENEMY, status: 'operational' },
    }, revision: 1 };
    const enemyCapital = Object.values(state.territories).find((territory) => territory.owner === ENEMY && territory.is_capital);
    const capitalId = `site:city:${enemyCapital.id}`;
    state.worldSites.byId[capitalId] = {
        id: capitalId,
        kind: WORLD_SITE_KINDS.CITY,
        planeX: distantX,
        planeY: y,
        ownerFactionId: ENEMY,
        regionId: enemyCapital.id,
        status: 'operational',
    };
    const home = Object.values(state.territories).find((territory) => territory.owner === OWN);
    const aircraft = {
        id: 'incoming-aircraft', category: 'vehicle', type: VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT,
        state: 'deployed', hp: 100, factionId: ENEMY, territoryId: home.id,
        spatial: { planeX: distantX, planeY: y },
        metadata: { formationBranch: FORMATION_BRANCHES.FIGHTER_WING, isFormation: true, physicalUnit: true },
    };
    state.totalWarSandbox.entities = { byId: { [aircraft.id]: aircraft }, byTerritoryId: { [home.id]: [aircraft.id] } };
    sim.corpsById.set(1, { id: 1, factionId: ENEMY, captainIdx: captain, unitCount: 2, orderType: 'assault', state: 'advancing' });
    sim.corpsId[captain] = 1;
    sim.corpsId[soldier] = 1;
    sim._lastStateRef = state;

    const sample = (timeSec, battlefield = sim) => {
        battlefield.simTimeSec = timeSec;
        state.battlefieldSummary = battlefield.buildSummarySnapshot();
    };
    const readBriefing = (factionId = OWN) => buildAiBoardContext(state, state.factions[factionId]).pixelSandbox;
    const readMcp = () => buildMcpFactionSnapshot(state, OWN);
    const readHomeAircraft = () => readMcp().visibleTerritoriesById[home.id].physicalUnits.find((entry) => entry.id === aircraft.id);
    const requestSite = (siteId) => executeStrategicDirective({
        issueAssaultOrder: (_state, _faction, targetX, targetY) => ({ ok: true, pos: [targetX, targetY] }),
    }, state, OWN, { type: 'ASSAULT_SECTOR', siteId });
    sample(0);
    const beforeHiddenReinforcements = assessFactionStrategicSituation(state, OWN);
    const hidden = [];
    for (let i = 0; i < 30; i++) {
        hidden.push(sim.spawnUnit({ factionId: ENEMY, role: BATTLEFIELD_ROLES.RIFLEMAN, x: distantX, y }));
    }
    sample(0.8);
    const afterHiddenReinforcements = assessFactionStrategicSituation(state, OWN);
    assert.equal(afterHiddenReinforcements.posture, beforeHiddenReinforcements.posture);
    assert.deepEqual(afterHiddenReinforcements.warEnemies, beforeHiddenReinforcements.warEnemies);
    assert.equal(afterHiddenReinforcements.warEnemies.find(rival => rival.factionId === ENEMY).forceIntel.source, 'estimate');
    for (const unit of hidden) sim.killUnit(unit);
    sample(0);
    assert.equal(state.battlefieldSummary.corps.length, 1);
    assert.deepEqual(readBriefing().visibleEnemyCorps, []);
    assert.deepEqual(assessFactionStrategicSituation(state, OWN).homelandThreats, []);
    assert.deepEqual(readBriefing().visibleSites, []);
    assert.equal(buildMcpFactionSnapshot(state, OWN).worldSites.some((site) => site.id === 'depot'), false);
    assert.equal(assessFactionStrategicSituation(state, OWN).priorityTargets.some((target) => target.siteId === 'depot'), false);
    assert.equal(requestSite('depot').ok, false);
    assert.equal(requestSite(capitalId).ok, false);
    assert.deepEqual(readBriefing().visibleEnemyFormations, []);
    assert.equal(readHomeAircraft(), undefined);

    sim.x[soldier] = x + 0.1 / raster.width;
    state.worldSites.byId.depot.planeX = sim.x[soldier];
    aircraft.spatial.planeX = sim.x[soldier];
    sample(1);
    assert.ok(sim.alive[spotter]);
    const contact = readBriefing().visibleEnemyCorps[0];
    assert.equal(contact.corpsId, 1);
    assert.equal(contact.units, 1);
    assert.deepEqual(contact.pos, [sim.x[soldier], sim.y[soldier]]);
    assert.notEqual(contact.pos[0], sim.x[captain]);
    assert.equal(contact.observedAtSec, 1);
    assert.deepEqual(buildMcpFactionSnapshot(state, OWN).board.pixelSandbox.visibleEnemyCorps, [contact]);
    assert.deepEqual(readBriefing(THIRD).visibleEnemyCorps, []);
    const threat = assessFactionStrategicSituation(state, OWN).homelandThreats[0];
    assert.equal(threat.enemyCorpsId, 1);
    assert.equal(threat.enemyUnits, 1);
    assert.equal(assessFactionStrategicSituation(state, OWN).warEnemies.find(rival => rival.factionId === ENEMY).forceIntel.observedUnits, 1);
    const observedDepot = readBriefing().visibleSites.find((site) => site.id === 'depot');
    assert.equal(observedDepot.observedAtSec, 1);
    assert.equal(observedDepot.planeX, sim.x[soldier]);
    assert.equal(buildMcpFactionSnapshot(state, OWN).worldSites.find((site) => site.id === 'depot')?.planeX, observedDepot.planeX);
    assert.equal(readBriefing(THIRD).visibleSites.some((site) => site.id === 'depot'), false);
    assert.ok(assessFactionStrategicSituation(state, OWN).priorityTargets.some((target) => target.siteId === 'depot'));
    assert.equal(requestSite('depot').ok, false, '目击情报不赋予对具体设施下令的权限');
    const observedAircraft = readBriefing().visibleEnemyFormations.find((entry) => entry.id === aircraft.id);
    assert.equal(observedAircraft.observedAtSec, 1);
    assert.deepEqual(readHomeAircraft(), observedAircraft);
    assert.equal(readBriefing(THIRD).visibleEnemyFormations.some((entry) => entry.id === aircraft.id), false);

    sim.x[soldier] = distantX;
    state.worldSites.byId.depot.planeX = distantX;
    aircraft.spatial.planeX = distantX;
    sample(2);
    assert.deepEqual(readBriefing().visibleEnemyCorps, []);
    assert.deepEqual(assessFactionStrategicSituation(state, OWN).homelandThreats, []);
    const lastSeen = { ...contact, observationStatus: 'last_seen' };
    assert.deepEqual(readBriefing().lastSeenEnemyCorps, [lastSeen]);
    assert.deepEqual(buildMcpFactionSnapshot(state, OWN).board.pixelSandbox.lastSeenEnemyCorps, [lastSeen]);
    const lastSeenDepot = readBriefing().lastSeenSites.find((site) => site.id === 'depot');
    assert.deepEqual(lastSeenDepot, { ...observedDepot, observationStatus: 'last_seen' });
    assert.equal(buildMcpFactionSnapshot(state, OWN).worldSites.find((site) => site.id === 'depot')?.planeX, lastSeenDepot.planeX);
    assert.equal(assessFactionStrategicSituation(state, OWN).priorityTargets.some((target) => target.siteId === 'depot'), false);
    assert.equal(requestSite('depot').ok, false);
    const lastSeenAircraft = { ...observedAircraft, observationStatus: 'last_seen' };
    assert.equal(readHomeAircraft(), undefined);
    assert.deepEqual(readMcp().board.pixelSandbox.lastSeenEnemyFormations, [lastSeenAircraft]);

    const saved = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
    const restored = restoreBattlefieldForState(state, saved, { newSession: true });
    try {
        sample(2, restored);
        assert.deepEqual(readBriefing().lastSeenEnemyCorps, [lastSeen]);
        assert.deepEqual(readBriefing().lastSeenSites, [lastSeenDepot]);
        assert.deepEqual(readBriefing().lastSeenEnemyFormations, [lastSeenAircraft]);
        sample(1 + CORPS_CONTACT_RETENTION_SEC, restored);
        assert.deepEqual(readBriefing().lastSeenEnemyCorps, []);
        assert.deepEqual(readBriefing().lastSeenEnemyFormations, []);
        sample(1 + SITE_CONTACT_RETENTION_SEC, restored);
        assert.deepEqual(readBriefing().lastSeenSites, []);
    } finally {
        disposeBattlefieldSimulation(state.battlefieldSessionId);
    }
});
