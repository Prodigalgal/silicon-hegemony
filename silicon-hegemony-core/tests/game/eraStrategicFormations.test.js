import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { hasOperationalStrategicCrew } from '../../src/game/battlefield/simulation/strategicEquipmentCrew.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { getUnitProductionPlan } from '../../src/game/eras/unitProductionResearch.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { getSiteConstructionDuration } from '../../src/game/sovereignty/siteConstructionWork.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import {
    advanceArmyProductionQueues, enqueueArmyProduction, getFormationProductionQuote, listTerritoryProductionOrders,
} from '../../src/game/formations/armyProductionSystem.js';
import { FORMATION_BRANCHES, isNavalFormation } from '../../src/game/formations/formationCatalog.js';
import { getActiveTheaterAirControl, isTerritoryCoastal, isWithinAirRange, isWithinNavalRange } from '../../src/game/missions/airNavalMission.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { applyWorkerProgressToSite, constructWorldSiteAtPoint, damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { getStrategicLauncherStockpile } from '../../src/game/strategicCoverage.js';
import { reconcileWorldSiteMissileLaunchers } from '../../src/game/strategicLauncherSites.js';
import { STRATEGIC_WEAPON_TYPES } from '../../src/game/strategicWeaponCatalog.js';
import { advanceTotalWarSandboxMissions, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import {
    BUILDING_ENTITY_TYPES, COMMAND_INTENT_TYPES, ENTITY_STATES, MISSION_STATUSES, MISSION_TYPES, VEHICLE_ENTITY_TYPES,
    createWorldEntity, updateWorldEntityInIndexes,
} from '../../src/game/totalWarSandboxSchema.js';

const PLAYER = 'faction_1';
const RIVAL = 'faction_2';

function setupCampaign(startingEra = ERA_IDS.MODERN, pixelSandbox = true, sessionId) {
    const raw = buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true },
        { name: 'Red', isHuman: false },
    ], { archetype: 'coastal_rim', startingEra, pixelSandbox, mapSeed: 'ERA-ROSTER-SEA', regionCount: 32 });
    const engine = new RealtimeSimulationEngine();
    if (sessionId) raw.battlefieldSessionId = sessionId;
    const state = engine.initializeState(raw);
    state.factions[PLAYER].money = 100_000;
    for (const settlement of Object.values(state.totalWarSandbox.settlements.byId)) {
        if (settlement.factionId === PLAYER) {
            settlement.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = 10_000;
            for (const resource of AMMUNITION_RESOURCE_TYPES) settlement.storage[resource] = 10_000;
            settlement.storage[RESOURCE_TYPES.FUEL] = 10_000;
            settlement.storage[RESOURCE_TYPES.METAL] = 10_000;
            settlement.storage[RESOURCE_TYPES.MACHINE_PARTS] = 10_000;
        }
    }
    const sites = Object.values(state.worldSites?.byId ?? {});
    const city = sites.find((site) => site.kind === WORLD_SITE_KINDS.CITY && site.isCapital && site.ownerFactionId === PLAYER);
    const harbor = sites.find((site) => site.kind === WORLD_SITE_KINDS.NAVAL_BASE && site.ownerFactionId === PLAYER);
    const airbase = sites.find((site) => site.kind === WORLD_SITE_KINDS.AIRBASE && site.ownerFactionId === PLAYER);
    return { state, engine, city, harbor, airbase };
}

function construct(state, city, kind) {
    return constructWorldSiteAtPoint(state, { factionId: PLAYER, kind, planeX: city.planeX, planeY: city.planeY });
}

function produce(engine, state, branch, regionId) {
    const next = engine.submitPlayerOperations(state, PLAYER, [{ type: ACTION_TYPES.PRODUCE_FORMATION, branch, territory_id: regionId }]);
    assert.equal(next.playerOperationFeedback.accepted, 0);
    const queued = enqueueArmyProduction(next, PLAYER, { branch, territoryId: regionId });
    assert.ok(queued.ok, queued.error);
    return next;
}

function finishSite(state, site) {
    assert.ok(applyWorkerProgressToSite(state, site.id, { power: 99, workerFactionId: PLAYER }).ok);
    const limit = Math.ceil(getSiteConstructionDuration(site)) + 2;
    for (let t = 1; t <= limit && site.status === 'constructing'; t += 1) {
        applyWorkerProgressToSite(state, site.id, { mode: 'build_labor', power: 1, nowSec: t, workerFactionId: PLAYER });
    }
    assert.equal(site.status, 'operational');
}

function buildFactory(state, anchor, kind) {
    for (let i = 0; i < 24; i += 1) {
        const angle = i * Math.PI / 12;
        const result = constructWorldSiteAtPoint(state, { factionId: PLAYER, kind,
            planeX: anchor.planeX + 0.018 * Math.cos(angle), planeY: anchor.planeY + 0.018 * Math.sin(angle) });
        if (result.ok && result.site.regionId === anchor.regionId) return result.site;
    }
    assert.fail(`在${anchor.regionId}找不到工厂选址`);
}

function advanceMissionsToEnd(state, result) {
    assert.equal(result.ok, true, result.errors?.join(' '));
    const { prepareUntilMs, durationMs } = result.mission.metadata;
    advanceTotalWarSandboxMissions(state, 0, { nowMs: prepareUntilMs });
    assert.equal(state.totalWarSandbox.missions.byId[result.mission.id].status, MISSION_STATUSES.RUNNING);
    advanceTotalWarSandboxMissions(state, durationMs, { nowMs: prepareUntilMs + durationMs });
    return state.totalWarSandbox.missions.byId[result.mission.id];
}

test('专用兵种按时代、设施和真实队列生产，并从对应设施坐标部署', () => {
    // Initial crew selection also uses the session seed, independently of mapSeed.
    const { engine, city, harbor, airbase, state: initialState } = setupCampaign(ERA_IDS.MODERN, true, 'bf_era_roster_production');
    let state = initialState;
    const quote = (branch, site = harbor) => getFormationProductionQuote(state, PLAYER, site.regionId, branch);
    const { CARRIER, STRATEGIC_SHIP, DESTROYER, SUBMARINE, ANTI_SUBMARINE_SHIP, HELICOPTER_WING, MISSILE_BRIGADE } = FORMATION_BRANCHES;

    assert.ok(harbor && airbase);
    assert.equal(Object.values(state.worldSites.byId).some((site) => site.kind === WORLD_SITE_KINDS.MISSILE_SILO), false);
    assert.match(quote(CARRIER).error, /硅基/);
    assert.match(quote(STRATEGIC_SHIP).error, /硅基/);
    state.factions[PLAYER].era.index = 2;
    for (const branch of [DESTROYER, SUBMARINE, ANTI_SUBMARINE_SHIP, HELICOPTER_WING, MISSILE_BRIGADE]) {
        assert.match(quote(branch).error, /现代/);
    }
    const rejected = engine.submitPlayerOperations(state, PLAYER, [{ type: ACTION_TYPES.DEPLOY_ENTITY, entity_type: VEHICLE_ENTITY_TYPES.HELICOPTER, territory_id: airbase.regionId }]);
    assert.equal(rejected.playerOperationFeedback.accepted, 0);
    assert.match(rejected.playerOperationFeedback.rejectedReasons.join(' '), /战略目标/);
    state.factions[PLAYER].era.index = 3;
    const lockedSilo = engine.submitPlayerOperations(state, PLAYER, [{ type: ACTION_TYPES.DEPLOY_ENTITY, entity_type: BUILDING_ENTITY_TYPES.MISSILE_SILO, territory_id: city.regionId }]);
    assert.equal(lockedSilo.playerOperationFeedback.accepted, 0);
    assert.match(lockedSilo.playerOperationFeedback.rejectedReasons.join(' '), /战略目标/);
    assert.equal(quote(DESTROYER).reason, 'unit_research_required');
    state.factions[PLAYER].industryResearchIds = ['mod_unit_destroyer'];
    assert.match(quote(DESTROYER).error, /造船厂/);
    state.factions[PLAYER].industryResearchIds.push('mod_container_manifests', 'mod_uav_airlift', 'mod_layered_sam', 'mod_unit_missile_brigade');
    const factory = buildFactory(state, city, WORLD_SITE_KINDS.MISSILE_FACTORY);
    const aircraftFactory = buildFactory(state, airbase, WORLD_SITE_KINDS.AIRCRAFT_FACTORY);
    const shipyard = buildFactory(state, harbor, WORLD_SITE_KINDS.SHIPYARD);
    assert.match(quote(MISSILE_BRIGADE, factory).error, /导弹装备厂/);
    for (const site of [factory, aircraftFactory, shipyard]) finishSite(state, site);

    const cases = [
        [DESTROYER, VEHICLE_ENTITY_TYPES.DESTROYER, harbor],
        [SUBMARINE, VEHICLE_ENTITY_TYPES.SUBMARINE, harbor],
        [ANTI_SUBMARINE_SHIP, VEHICLE_ENTITY_TYPES.ANTI_SUBMARINE_SHIP, harbor],
        [HELICOPTER_WING, VEHICLE_ENTITY_TYPES.HELICOPTER, airbase],
        [MISSILE_BRIGADE, VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER, factory],
        [STRATEGIC_SHIP, VEHICLE_ENTITY_TYPES.STRATEGIC_SHIP, harbor],
        [CARRIER, VEHICLE_ENTITY_TYPES.CARRIER, harbor],
    ];
    for (const [branch, type, site] of cases) {
        if (branch === STRATEGIC_SHIP) state.factions[PLAYER].era.index = 4;
        // The preceding factory licenses do not license a different model.
        const project = getUnitProductionPlan(branch, state.factions[PLAYER].era.index);
        if (!state.factions[PLAYER].industryResearchIds.includes(project.id)) {
            assert.equal(quote(branch, site).reason, 'unit_research_required');
            state.factions[PLAYER].industryResearchIds.push(project.id);
        }
        assert.equal(quote(branch, site).ok, true, quote(branch, site).error);
        const entitiesBefore = Object.keys(state.totalWarSandbox.entities.byId);
        if (branch === HELICOPTER_WING) {
            state = engine.submitPlayerOperations(state, PLAYER, [{ type: ACTION_TYPES.DEPLOY_ENTITY, entity_type: type, territory_id: site.regionId }]);
            assert.equal(state.playerOperationFeedback.accepted, 0);
        }
        state = produce(engine, state, branch, site.regionId);
        assert.deepEqual(Object.keys(state.totalWarSandbox.entities.byId), entitiesBefore);
        const [order] = listTerritoryProductionOrders(state.totalWarSandbox, site.regionId);
        const facility = state.worldSites.byId[site.id];
        if (branch === DESTROYER) {
            facility.status = 'constructing';
            assert.equal(advanceArmyProductionQueues(state, order.durationMs, 500).completed.length, 0);
            assert.equal(listTerritoryProductionOrders(state.totalWarSandbox, site.regionId)[0].status, 'paused');
            facility.status = 'operational';
        }
        const created = advanceArmyProductionQueues(state, order.durationMs + 1, order.durationMs + 1).completed
            .find((entity) => entity.factionId === PLAYER && entity.metadata.formationBranch === branch);
        assert.equal(created?.type, type);
        assert.equal(created.metadata.formationBranch, branch);
        assert.equal(created.spatial?.planeX, facility.waterX ?? facility.planeX);
        assert.equal(created.spatial?.planeY, facility.waterY ?? facility.planeY);
        assert.equal(listTerritoryProductionOrders(state.totalWarSandbox, site.regionId).length, 0);
        assert.equal(hasOperationalStrategicCrew(state, created), false);
        if (branch === HELICOPTER_WING) {
            const sim = getBattlefieldSimulation(state.battlefieldSessionId);
            sim._fixedStep(0.05, state);
            const crew = sim.equipmentCrews.get(created.id);
            assert.deepEqual(crew.stations, ['pilot', 'gunner']);
            for (let seat = 0; seat < 2; seat += 1) {
                assert.ok(sim.spawnUnit({ factionId: PLAYER, role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3,
                    x: crew.entry[0] - 0.001, y: crew.entry[1] + 0.0005 * seat, exactPosition: true }) >= 0);
            }
            for (let step = 0; step < 700 && !hasOperationalStrategicCrew(state, created); step += 1) {
                sim._fixedStep(0.05, state);
                state.battlefieldSummary = sim.buildSummarySnapshot();
            }
            assert.equal(hasOperationalStrategicCrew(state, created), true);
            assert.equal(state.battlefieldSummary.strategicCrews[created.id].aboard, 2);
        }
        updateWorldEntityInIndexes(state.totalWarSandbox.entities, created, null);
    }
});

test('轰炸机出厂后优先调往同省有足够跑道的机场组装乘员', () => {
    const { state: initial, engine, airbase } = setupCampaign();
    assert.ok(airbase?.runway && airbase.runway.length <= metresToWorld(240));
    initial.factions[PLAYER].industryResearchIds = ['mod_uav_airlift', 'mod_unit_strike_wing'];
    finishSite(initial, buildFactory(initial, airbase, WORLD_SITE_KINDS.AIRCRAFT_FACTORY));
    const longField = { ...airbase, id: 'site:airbase:long-runway', runway: { ...airbase.runway, length: metresToWorld(420) } };
    initial.worldSites.byId[longField.id] = longField;
    const state = produce(engine, initial, FORMATION_BRANCHES.STRIKE_WING, airbase.regionId);
    const [order] = listTerritoryProductionOrders(state.totalWarSandbox, airbase.regionId);
    const result = advanceArmyProductionQueues(state, order.durationMs + 1, order.durationMs + 1);
    const bomber = result.completed.find((unit) => unit.type === VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT);
    assert.equal(bomber?.metadata.crewAssemblySiteId, longField.id);
});

test('实体沙盘反潜舰压制潜艇，空甲板不授予空中支援，直升机受任务和航程限制', () => {
    const { state, harbor, airbase } = setupCampaign(ERA_IDS.SILICON);
    const nearPort = Object.values(state.territories).find((area) => area.id !== harbor.regionId && area.owner !== PLAYER
        && isTerritoryCoastal(state, area.id) && isWithinNavalRange(state, harbor.regionId, area.id));
    assert.ok(nearPort, '地图种子须包含港口航程内的目标');
    nearPort.owner = RIVAL;
    const entities = state.totalWarSandbox.entities;
    const spawn = (id, type, regionId, factionId) => {
        const entity = createWorldEntity({ id, type, territoryId: regionId, factionId });
        updateWorldEntityInIndexes(entities, null, entity);
        return entity;
    };
    const escort = spawn('asw-tester', VEHICLE_ENTITY_TYPES.ANTI_SUBMARINE_SHIP, harbor.regionId, PLAYER);
    const sub = spawn('sub-tester', VEHICLE_ENTITY_TYPES.SUBMARINE, nearPort.id, RIVAL);
    const carrier = spawn('carrier-tester', VEHICLE_ENTITY_TYPES.CARRIER, harbor.regionId, PLAYER);
    const heli = spawn('heli-tester', VEHICLE_ENTITY_TYPES.HELICOPTER, airbase.regionId, PLAYER);
    const legacyFleet = spawn('legacy-fleet', VEHICLE_ENTITY_TYPES.WARSHIP, harbor.regionId, PLAYER);
    assert.equal(isNavalFormation(legacyFleet), true);

    const naval = (entity, mode, nowMs) => createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.NAVAL_OP, factionId: PLAYER, sourceTerritories: [harbor.regionId], targetTerritory: nearPort.id,
        navalMission: mode, entityPolicy: { entityIds: [entity.id] }, durationMs: 2000,
    }, { nowMs });
    assert.equal(naval(escort, 'shore_bombardment', 0).ok, false);
    const engagement = advanceMissionsToEnd(state, naval(escort, 'sea_control', 0));
    assert.equal(engagement.status, MISSION_STATUSES.COMPLETED);
    assert.equal(engagement.metadata.battleReport.wonSeaZone, true);
    const engagedSub = state.totalWarSandbox.entities.byId[sub.id];
    assert.ok(engagedSub.hp < sub.hp);
    updateWorldEntityInIndexes(state.totalWarSandbox.entities, engagedSub, null);
    const support = advanceMissionsToEnd(state, naval(carrier, 'sea_control', 20_000));
    assert.equal(support.status, MISSION_STATUSES.COMPLETED);
    assert.equal(support.metadata.battleReport.wonSeaZone, true);
    assert.equal(getActiveTheaterAirControl(state, nearPort.id, 40_000), null);
    const classic = { ...state, pixelSandboxEnabled: false, totalWarSandbox: structuredClone(state.totalWarSandbox) };
    const classicOrder = createMissionFromCommandIntent(classic, {
        type: COMMAND_INTENT_TYPES.NAVAL_OP, factionId: PLAYER, sourceTerritories: [harbor.regionId], targetTerritory: nearPort.id,
        navalMission: 'sea_control', entityPolicy: { entityIds: [carrier.id] }, durationMs: 2000,
    }, { nowMs: 30_000 });
    advanceMissionsToEnd(classic, classicOrder);
    assert.equal(getActiveTheaterAirControl(classic, nearPort.id, 40_000)?.mission, 'cas');

    const near = Object.values(state.territories).find((area) => area.id !== airbase.regionId && isWithinAirRange(state, airbase.regionId, area.id, heli));
    const far = Object.values(state.territories).find((area) => isWithinAirRange(state, airbase.regionId, area.id)
        && !isWithinAirRange(state, airbase.regionId, area.id, heli));
    assert.ok(near && far);
    const sortie = (target, airMission) => createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE, factionId: PLAYER, sourceTerritories: [airbase.regionId], targetTerritory: target.id,
        airMission, entityPolicy: { entityIds: [heli.id] }, durationMs: 2000,
    }, { nowMs: 40_000 });
    assert.equal(sortie(far, 'cas').ok, false);
    assert.equal(sortie(near, 'air_superiority').ok, false);
    const air = advanceMissionsToEnd(state, sortie(near, 'cas'));
    assert.equal(air.status, MISSION_STATUSES.COMPLETED);
    assert.equal(air.metadata.battleReport.airMission, 'cas');
});

test('发射井完工后接受补给与真实打击任务，摧毁及易手期间同步弹药和归属', () => {
    const { state: initialState, city, engine } = setupCampaign();
    const siloKind = WORLD_SITE_KINDS.MISSILE_SILO;
    assert.match(construct(initialState, city, siloKind).error, /硅基/);
    initialState.factions[PLAYER].era.index = 4;
    const state = engine.submitPlayerOperations(initialState, PLAYER, [{
        type: ACTION_TYPES.BUILD_AT_POINT, kind: siloKind, plane_x: city.planeX, plane_y: city.planeY,
    }]);
    assert.equal(state.playerOperationFeedback.accepted, 0);
    assert.ok(construct(state, city, siloKind).ok);
    const site = Object.values(state.worldSites.byId).find((entry) => entry.kind === siloKind && entry.ownerFactionId === PLAYER);
    assert.equal(site?.status, 'constructing');
    const siloId = `facility_site:${site.id}`;
    const launcher = () => state.totalWarSandbox.entities.byId[siloId];
    assert.equal(launcher(), undefined);
    finishSite(state, site);
    assert.equal(launcher().state, ENTITY_STATES.IDLE);
    assert.equal(launcher().metadata.worldSiteId, site.id);
    assert.equal(getStrategicLauncherStockpile(launcher()), 0);

    const target = Object.values(state.territories).find((area) => area.owner === RIVAL);
    const targetEntity = createWorldEntity({ id: 'silo-target', type: BUILDING_ENTITY_TYPES.COMMAND_CENTER, territoryId: target.id, factionId: RIVAL, hp: 900 });
    const truck = createWorldEntity({ id: 'strike-truck', type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER, territoryId: site.regionId, factionId: PLAYER });
    updateWorldEntityInIndexes(state.totalWarSandbox.entities, null, targetEntity);
    updateWorldEntityInIndexes(state.totalWarSandbox.entities, null, truck);
    const strike = (id, weaponType, nowMs = 0) => createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE, factionId: PLAYER, sourceTerritories: [site.regionId], targetTerritory: target.id, targetEntityId: targetEntity.id,
        weaponType, entityPolicy: { entityIds: [id] }, interceptionPolicy: 'force_impact', durationMs: 2000,
    }, { nowMs });
    assert.equal(strike(siloId, STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM).ok, false);
    assert.equal(strike(truck.id, STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM).ok, false);

    const launchedTruck = advanceMissionsToEnd(state, strike(truck.id, STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE));
    assert.equal(launchedTruck.status, MISSION_STATUSES.COMPLETED);
    assert.equal(getStrategicLauncherStockpile(state.totalWarSandbox.entities.byId[truck.id]), getStrategicLauncherStockpile(truck) - 1);
    advanceEconomySimulation(state, { nowMs: 15_000 });
    const initialStock = getStrategicLauncherStockpile(launcher());
    assert.ok(initialStock > 0);
    const launchedSilo = advanceMissionsToEnd(state, strike(siloId, STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM, 20_000));
    assert.equal(launchedSilo.status, MISSION_STATUSES.COMPLETED);
    assert.equal(getStrategicLauncherStockpile(launcher()), initialStock - 1);

    const reserved = strike(siloId, STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM, 40_000);
    assert.equal(reserved.ok, true, reserved.errors?.join(' '));
    assert.equal(damageWorldSite(state, site.id, 10_000, { attackerFactionId: RIVAL }).destroyed, true);
    assert.equal(launcher().state, ENTITY_STATES.DEAD);
    assert.equal(applyWorkerProgressToSite(state, site.id, { mode: 'repair', power: 99, workerFactionId: RIVAL }).captured, true);
    assert.equal(launcher().factionId, RIVAL);
    assert.equal(getStrategicLauncherStockpile(launcher()), 0);
    assert.equal(advanceMissionsToEnd(state, reserved).status, MISSION_STATUSES.FAILED);
    assert.equal(launcher().state, ENTITY_STATES.IDLE);
    reconcileWorldSiteMissileLaunchers(state);
    assert.equal(Object.values(state.totalWarSandbox.entities.byId).filter((entity) => entity.metadata?.worldSiteId === site.id).length, 1);
});

test('行省模式发射井完工后才启用，施工期间行省易手会终止任务', () => {
    const { state: initial, engine } = setupCampaign(ERA_IDS.MODERN, false);
    assert.equal(initial.pixelSandboxEnabled, false);
    const capital = Object.values(initial.territories).find((area) => area.owner === PLAYER && area.is_capital);
    const type = BUILDING_ENTITY_TYPES.MISSILE_SILO;
    const launcherId = `facility_anchor:${capital.id}:${type}`;
    const action = { type: ACTION_TYPES.DEPLOY_ENTITY, entity_type: type, territory_id: capital.id };

    const locked = engine.submitPlayerOperations(initial, PLAYER, [action]);
    assert.equal(locked.playerOperationFeedback.accepted, 0);
    assert.match(locked.playerOperationFeedback.rejectedReasons.join(' '), /硅基/);
    initial.factions[PLAYER].era.index = 4;
    const building = engine.submitPlayerOperations(initial, PLAYER, [action]);
    assert.equal(building.playerOperationFeedback.accepted, 1, building.playerOperationFeedback.rejectedReasons.join(' '));
    assert.equal(building.totalWarSandbox.entities.byId[launcherId], undefined);
    const mission = Object.values(building.totalWarSandbox.missions.byId).find((item) => item.type === MISSION_TYPES.CONSTRUCT_BUILDING);
    assert.ok(mission);
    assert.equal(advanceMissionsToEnd(building, { ok: true, mission }).status, MISSION_STATUSES.COMPLETED);
    assert.equal(building.totalWarSandbox.entities.byId[launcherId].factionId, PLAYER);

    const another = engine.submitPlayerOperations(building, PLAYER, [action]);
    assert.equal(another.playerOperationFeedback.accepted, 1, another.playerOperationFeedback.rejectedReasons.join(' '));
    const anotherMission = Object.values(another.totalWarSandbox.missions.byId).find((item) => item.type === MISSION_TYPES.CONSTRUCT_BUILDING && item.id !== mission.id);
    assert.ok(anotherMission);
    another.territories[capital.id] = { ...another.territories[capital.id], owner: RIVAL };
    assert.equal(advanceMissionsToEnd(another, { ok: true, mission: anotherMission }).status, MISSION_STATUSES.FAILED);
    assert.equal(another.territories[capital.id].facilities.missileSilo, 1);
});
