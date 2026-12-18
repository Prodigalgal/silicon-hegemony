import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { stepRegularUnitAttack } from '../../src/game/battlefield/simulation/battlefieldTargeting.js';
import { getGroundEquipmentMaterials, GROUND_EQUIPMENT_PROFILES } from '../../src/game/battlefield/logistics/groundEquipmentProduction.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { equipmentLacksCrew } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { getBaseMapRaster, querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { createResourceStockpile } from '../../src/game/economyResourceCatalog.js';
import { INDUSTRY_SITE_KINDS as K } from '../../src/game/industryCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { getSiteConstructionDuration } from '../../src/game/sovereignty/siteConstructionWork.js';
import { applyWorkerProgressToSite, constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { createFourFactionSandboxState } from './battlefieldSandboxFixtures.js';

const BLUE = 'faction_1';

test('原始聚落使用木材和金属加工步兵装备，缺少原料则停产', () => {
    const state = { pixelSandboxEnabled: true, factions: { [BLUE]: { id: BLUE, era: { index: 0 } } } };
    const settlement = { id: 'settlement:test', territoryId: 'test', population: 500, factionId: BLUE };
    const territory = { id: 'test', terrain: 'PLAINS' };
    const produce = stock => calculateSettlementProductionLineSummary(state, settlement, territory, createResourceStockpile(stock), { city: 1 });
    const ready = produce({ wood: 20, metal: 20 });
    assert.ok(ready.production.infantry_equipment > 0);
    assert.ok(ready.inputConsumed.wood > 0 && ready.inputConsumed.metal > 0);
    assert.equal(produce({ wood: 20 }).production.infantry_equipment, 0);
});

test('产线按本地库存加工并把同城产出交给下游，缺原料时实际耗用和产出随之归零', () => {
    const state = { pixelSandboxEnabled: true, factions: { [BLUE]: { id: BLUE, era: { index: 3 }, industryResearchIds: ['mod_combined_mechanized'] } } };
    const settlement = { id: 'settlement:test', territoryId: 'test', population: 500000, factionId: BLUE };
    const territory = { id: 'test', terrain: 'PLAINS' };
    const levels = { [K.SAWMILL]: 1, [K.SMELTER]: 1, [K.MASONRY_KILN]: 1, [K.REFINERY]: 1, [K.MACHINE_WORKS]: 1,
        [K.FORESTRY_CAMP]: 1, [K.QUARRY]: 1, [K.COAL_MINE]: 1, civilian_factory: 1, military_factory: 1 };
    const initial = createResourceStockpile({ power: 30, crude_oil: 9, industrial_materials: 10 });
    const summary = calculateSettlementProductionLineSummary(state, settlement, territory, initial, levels);
    assert.ok(summary.production.wood > 0 && summary.production.masonry > 0 && summary.production.fuel > 0);
    assert.equal(summary.production.metal, 0);
    assert.equal(summary.production.machine_parts, 0);
    assert.equal(summary.production.infantry_equipment, 0);
    for (const id of ['bullet_ammunition','shell_ammunition','missile_ammunition']) assert.equal(summary.production[id], 0);
    assert.ok(summary.bottlenecksByResource.ore);
    const withMine = calculateSettlementProductionLineSummary(state, settlement, territory, initial, { ...levels, [K.ORE_MINE]: 3 });
    assert.ok(withMine.production.metal > 0 && withMine.production.machine_parts > 0);
    assert.ok(withMine.inputConsumed.ore > 0 && withMine.inputConsumed.coal > 0);
    for (const [resource, used] of Object.entries(withMine.inputConsumed)) {
        assert.ok(used <= initial[resource] + withMine.production[resource] + 0.011, resource);
    }
});

function findLand(state, city, testPoint) {
    for (const radius of [0.008, 0.015, 0.022, 0.03, 0.04, 0.055]) {
        for (let angle = 0; angle < 20; angle += 1) {
            const x = city.planeX + Math.cos(angle * Math.PI / 10) * radius;
            const y = city.planeY + Math.sin(angle * Math.PI / 10) * radius;
            const probe = querySovereigntyAtPlane(state, x, y);
            if (!probe.isPassable || probe.ownerFactionId !== BLUE || probe.regionId !== city.regionId) continue;
            const value = testPoint(x, y);
            if (value) return value;
        }
    }
    assert.fail('找不到测试工厂可用的卫星地块');
}

test('施工受物资和工时双重限制，坦克出厂后等齐三名实体士兵并可从存档恢复登车', () => {
    const state = createFourFactionSandboxState('INDUSTRIAL-EQUIPMENT-01');
    const faction = state.factions[BLUE];
    faction.era.index = 3;
    faction.money = 10000;
    const city = Object.values(state.worldSites.byId).find((site) => site.ownerFactionId === BLUE && site.kind === 'city');
    const build = (x, y) => constructWorldSiteAtPoint(state, { factionId: BLUE, kind: K.TANK_FACTORY, planeX: x, planeY: y });
    const blocked = build(city.planeX + 0.01, city.planeY);
    assert.match(blocked.error, /科研/);
    faction.industryResearchIds = ['mod_combined_mechanized'];
    const factory = findLand(state, city, (x, y) => {
        const result = build(x, y);
        return result.ok ? result.site : null;
    });
    const sim = new BattlefieldSimulation({ seed: 622 });
    sim.seeded = true;
    assert.equal(sim.buildTransportVehicle(state, BLUE, 'tank', { siteId: factory.id }).ok, false);
    const initialProgress = factory.buildProgress;
    applyWorkerProgressToSite(state, factory.id, { mode: 'build', power: factory.materialsRequired, workerFactionId: BLUE });
    assert.equal(factory.buildProgress, initialProgress);
    const duration = getSiteConstructionDuration(factory);
    for (let second = 1; second <= Math.ceil(duration / 2); second += 1) {
        applyWorkerProgressToSite(state, factory.id, { mode: 'build_labor', power: 1, nowSec: second, workerFactionId: BLUE });
    }
    assert.equal(factory.status, 'constructing');
    for (let second = Math.ceil(duration / 2) + 1; second <= duration + 2; second += 1) {
        applyWorkerProgressToSite(state, factory.id, { mode: 'build_labor', power: 1, nowSec: second, workerFactionId: BLUE });
    }
    assert.equal(factory.status, 'operational');

    state.worldSites.byId = { [factory.id]: factory };
    state.worldSites.structureRevision += 1;
    const loadedStock = getSettlementCargoEndpoint(state, factory.regionId).settlement.storage;
    const materials = getGroundEquipmentMaterials('tank', 3);
    Object.assign(loadedStock, Object.fromEntries(Object.keys(materials).map((type) => [type, 100])));
    const locked = sim.buildTransportVehicle(state, BLUE, 'tank', { siteId: factory.id });
    assert.equal(locked.reason, 'unit_research_required');
    assert.equal(loadedStock.metal, 100);
    faction.industryResearchIds.push('mod_unit_tank');
    loadedStock.machine_parts = 0;
    assert.equal(sim.buildTransportVehicle(state, BLUE, 'tank', { siteId: factory.id }).ok, false);
    assert.equal(loadedStock.metal, 100);
    loadedStock.machine_parts = 100;
    loadedStock.shell_ammunition = 0;
    loadedStock.bullet_ammunition = 50;
    loadedStock.missile_ammunition = 75;
    const initialBalance = state.factions[BLUE].money;
    assert.equal(sim.buildTransportVehicle(state, BLUE, 'tank', { siteId: factory.id }).ok, false);
    assert.equal(loadedStock.metal, 100);
    assert.equal(state.factions[BLUE].money, initialBalance);
    assert.equal(sim.groundEquipmentOrders.length, 0);
    loadedStock.shell_ammunition = 100;
    assert.equal(sim.buildTransportVehicle(state, BLUE, 'tank', { siteId: factory.id }).ok, true);
    const afterOrder = getSettlementCargoEndpoint(state, factory.regionId).settlement.storage;
    for (const [type, amount] of Object.entries(materials)) assert.equal(afterOrder[type], 100 - amount);
    assert.equal(afterOrder.bullet_ammunition, 50);
    assert.equal(afterOrder.missile_ammunition, 75);
    for (let i = 0; i < 555; i += 1) sim._fixedStep(0.05, state);
    const tank = sim.role.findIndex((value, index) => sim.alive[index] && value === BATTLEFIELD_ROLES.TANK);
    assert.ok(tank >= 0);
    assert.equal(equipmentLacksCrew(sim, tank), true);
    const start = [sim.x[tank], sim.y[tank]];
    const spawnCrew = (s, offset) => s.spawnUnit({ factionId: BLUE, role: BATTLEFIELD_ROLES.RIFLEMAN,
        exactPosition: true, x: start[0] + 0.0004 * offset, y: start[1] + 0.0015, orderMode: UNIT_ORDER_MODES.LOOSE_PATROL });
    for (let i = 0; i < 2; i += 1) assert.ok(spawnCrew(sim, i + 1) >= 0);
    const boardingPhases = new Set();
    for (let i = 0; i < 130; i += 1) {
        sim._fixedStep(0.05, state);
        const crew = sim.equipmentCrews.get(tank);
        for (const member of crew.members) if (member) boardingPhases.add(member.phase);
        if (crew.accessOpen > 0) assert.equal(equipmentLacksCrew(sim, tank), true);
    }
    assert.ok(boardingPhases.has('opening'));
    assert.ok(boardingPhases.has('mounting'));
    assert.equal(sim.getUnitDetailSnapshot(tank, state).crew.aboard, 2);
    assert.deepEqual([sim.x[tank], sim.y[tank]], start);
    assert.ok(spawnCrew(sim, 3) >= 0);
    const restored = new BattlefieldSimulation({ seed: 623 });
    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    assert.equal(restored.getUnitDetailSnapshot(tank, state).crew.aboard, 2);
    for (let i = 0; i < 200 && equipmentLacksCrew(restored, tank); i += 1) restored._fixedStep(0.05, state);
    assert.equal(restored.getUnitDetailSnapshot(tank, state).crew.aboard, 3);
    assert.equal(restored.getUnitDetailSnapshot(tank, state).crew.accessOpen, 0);
    assert.equal(new Set(restored.equipmentCrews.get(tank).members.map((member) => member.uid)).size, 3);
    assert.ok(restored.equipmentCrews.get(tank).members.every((member) => restored.embarkedFerryId[member.index] >= 0));
    assert.ok(getBaseMapRaster(state.campaignMap));
});

test('两种牵引炮使用不同岗位和弹道，炮手缺员时不会开火', () => {
    const state = createFourFactionSandboxState('FIELD-ORDNANCE-01');
    const faction = state.factions[BLUE];
    faction.era.index = 3;
    faction.money = 10000;
    faction.industryResearchIds = ['ind_rifled_ordnance', 'mod_unit_anti_tank_gun', 'mod_unit_howitzer'];
    const city = Object.values(state.worldSites.byId).find((site) => site.ownerFactionId === BLUE && site.kind === 'city');
    const factory = findLand(state, city, (x, y) => {
        const result = constructWorldSiteAtPoint(state, { factionId: BLUE, kind: K.ARTILLERY_FACTORY, planeX: x, planeY: y,
            chargeCost: false, immediateOperational: true });
        return result.ok ? result.site : null;
    });
    state.worldSites.byId = { [factory.id]: factory };
    state.worldSites.structureRevision += 1;
    for (const [mode, required] of [['anti_tank_gun', 3], ['howitzer', 5]]) {
        const sim = new BattlefieldSimulation({ seed: 813 });
        sim.seeded = true;
        const profile = GROUND_EQUIPMENT_PROFILES[mode];
        const endpoint = getSettlementCargoEndpoint(state, factory.regionId);
        for (const resource of Object.keys(getGroundEquipmentMaterials(mode, 3))) endpoint.settlement.storage[resource] = 100;
        assert.equal(sim.buildTransportVehicle(state, BLUE, mode, { siteId: factory.id }).ok, true);
        for (let n = 0; n < Math.ceil((profile.duration + 0.3) / 0.05); n += 1) sim._fixedStep(0.05, state);
        const gun = sim.role.findIndex((role, index) => sim.alive[index] && role === profile.role);
        assert.ok(gun >= 0);
        const [x, y] = [sim.x[gun], sim.y[gun]];
        const spawn = (factionId, role, dx, dy) => sim.spawnUnit({
            factionId, role, x: x + dx, y: y + dy, exactPosition: true, eraIndex: 3,
        });
        const enemy = spawn('faction_2', BATTLEFIELD_ROLES.TANK, 0.018, 0);
        const ammo = sim.ammo[gun];
        const attack = () => {
            sim.attackCooldown[gun] = 0;
            sim.vx[gun] = sim.vy[gun] = 0;
            stepRegularUnitAttack(sim, gun, profile.role, 3, getEraRoleSpec(profile.role, 3),
                sim.factionIdx[gun], sim.x[gun], sim.y[gun], 0.05, UNIT_ORDER_MODES.CORPS_HOLD, state, false,
                { nearestHostile: enemy, hasTargetSite: false }, false);
        };
        for (let i = 0; i < required - 1; i += 1) {
            const member = spawn(BLUE, BATTLEFIELD_ROLES.RIFLEMAN, (i - 2) * 0.0007, 0.003);
            assert.ok(member >= 0);
        }
        for (let i = 0; i < 450 && sim.getUnitDetailSnapshot(gun, state).crew.aboard < required - 1; i += 1) sim._fixedStep(0.05, state);
        assert.equal(sim.getUnitDetailSnapshot(gun, state).crew.aboard, required - 1);
        attack();
        assert.equal(sim.ammo[gun], ammo);
        assert.deepEqual([sim.x[gun], sim.y[gun]], [x, y]);
        assert.ok(spawn(BLUE, BATTLEFIELD_ROLES.RIFLEMAN, 0.0014, 0.0032) >= 0);
        for (let i = 0; i < 450 && equipmentLacksCrew(sim, gun); i += 1) sim._fixedStep(0.05, state);
        assert.equal(sim.getUnitDetailSnapshot(gun, state).crew.aboard, required);
        const members = sim.equipmentCrews.get(gun).members;
        assert.ok(members.every(({ index, phase }) => phase === 'stationed' && sim.embarkedFerryId[index] < 0));
        attack();
        assert.equal(sim.ammo[gun], ammo - 1);
        const slot = sim.projectiles.alive.findIndex(Boolean);
        assert.ok(slot >= 0);
        assert.equal(sim.projectiles.kind[slot], mode === 'howitzer' ? PROJECTILE_KINDS.ARTILLERY_SHELL : PROJECTILE_KINDS.TANK_AP);
        sim.killUnit(members[1].index);
        attack();
        assert.equal(sim.ammo[gun], ammo - 1);
    }
});
