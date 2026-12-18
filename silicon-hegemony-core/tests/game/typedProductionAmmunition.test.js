import test from 'node:test';
import assert from 'node:assert/strict';
import { AMMUNITION_RESOURCE_TYPES as BINS, createResourceStockpile, RESOURCE_PROFILES, RESOURCE_TYPES as R } from '../../src/game/economyResourceCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getGroundEquipmentMaterials, GROUND_EQUIPMENT_PROFILES, queueGroundEquipmentProduction } from '../../src/game/battlefield/logistics/groundEquipmentProduction.js';
import { FORMATION_BRANCH_PROFILES } from '../../src/game/formations/formationCatalog.js';
import { getStrategicProductionAmmunitionResource } from '../../src/game/formations/formationAmmunitionResource.js';
import { getStrategicMaterialCost } from '../../src/game/battlefield/logistics/equipmentFactoryRules.js';
import { canSpendSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { getMilitiaEquipment } from '../../src/game/battlefield/society/militiaEquipment.js';

const bins = recipe => Object.fromEntries(Object.entries(recipe).filter(([key]) => BINS.includes(key)));
const assertRegistered = recipe => {
    assert.ok(recipe);
    for (const [resource, count] of Object.entries(recipe)) {
        assert.ok(Object.hasOwn(RESOURCE_PROFILES, resource), resource);
        assert.ok(Number.isFinite(count) && count > 0, resource);
    }
    assert.equal(Object.hasOwn(recipe, 'ammunition'), false);
};

test('every ground factory recipe uses named positive stock, with era-dependent inventory families', () => {
    for (const [mode, profile] of Object.entries(GROUND_EQUIPMENT_PROFILES)) {
        for (let era = profile.minEra; era < 5; era++) {
            const recipe = getGroundEquipmentMaterials(mode, era);
            assertRegistered(recipe);
            assert.equal(Object.keys(bins(recipe)).length, mode === 'chariot' && era < 2 ? 0 : 1, mode);
        }
    }
    assert.deepEqual(bins(getGroundEquipmentMaterials('artillery', 1)), { [R.STONE_AMMUNITION]: 5 });
    assert.deepEqual(bins(getGroundEquipmentMaterials('artillery', 2)), { [R.SHELL_AMMUNITION]: 5 });
    assert.deepEqual(bins(getGroundEquipmentMaterials('aa_vehicle', 3)), { [R.BULLET_AMMUNITION]: 5 });
    assert.deepEqual(bins(getGroundEquipmentMaterials('sam_vehicle', 3)), { [R.MISSILE_AMMUNITION]: 7 });
});

test('a classical factory requires the stone bin; arrows, javelins and pellets cannot substitute', () => {
    const binTotals = { [R.ARROW_AMMUNITION]: 19, [R.JAVELIN_AMMUNITION]: 17, [R.PELLET_AMMUNITION]: 13, [R.BULLET_AMMUNITION]: 7 };
    const storage = createResourceStockpile({ ...binTotals, [R.METAL]: 20, [R.WOOD]: 15, [R.INDUSTRIAL_MATERIALS]: 18 });
    const state = {
        factions: { blue: { id: 'blue', era: { index: 1 }, money: 1_000,
            industryResearchIds: ['clas_torsion_siege', 'clas_unit_artillery'] } },
        territories: { home: { id: 'home', owner: 'blue' } },
        worldSites: { byId: { workshop: { id: 'workshop', kind: 'artillery_factory', status: 'operational', ownerFactionId: 'blue', regionId: 'home' } } },
        totalWarSandbox: { settlements: { byTerritoryId: { home: 'hall' }, byId: { hall: { id: 'hall', factionId: 'blue', storage } } } },
    };
    const sim = { groundEquipmentOrders: [], nextGroundEquipmentOrderId: 1, summaryRevision: 0 };
    const queue = () => queueGroundEquipmentProduction(sim, state, 'blue', 'artillery', 1, 'workshop');
    assert.equal(queue().ok, false);
    assert.equal(state.factions.blue.money, 1_000);
    assert.equal(storage[R.METAL], 20);
    assert.equal(sim.groundEquipmentOrders.length, 0);
    const required = getGroundEquipmentMaterials('artillery', 1)[R.STONE_AMMUNITION];
    assert.equal(required, 5);
    storage[R.STONE_AMMUNITION] = required;
    assert.equal(queue().ok, true);
    const after = state.totalWarSandbox.settlements.byId.hall.storage;
    for (const [kind, amount] of Object.entries(binTotals)) assert.equal(after[kind], amount, kind);
    assert.equal(after[R.STONE_AMMUNITION], 0);
    assert.equal(sim.groundEquipmentOrders.length, 1);
});

test('every paid formation budget maps to one inventory family, while zero-ammo production works with a strict ledger', () => {
    for (const profile of Object.values(FORMATION_BRANCH_PROFILES)) {
        for (let era = profile.minEraIndex ?? 0; era < 5; era++) {
            const ammunition = profile.ammoCost ?? 0;
            const recipe = getStrategicMaterialCost(profile, era, { materials: 10, fuel: 0, ammunition });
            assertRegistered(recipe);
            const key = getStrategicProductionAmmunitionResource(profile, era);
            assert.deepEqual(bins(recipe), ammunition > 0 && key ? { [key]: ammunition } : {}, profile.id);
            assert.equal(Object.hasOwn(recipe, R.FUEL), false);
        }
    }
    assert.equal(getStrategicProductionAmmunitionResource('infantry_division', 0), null);
    assert.equal(getStrategicProductionAmmunitionResource('infantry_division', 1), null);
    assert.equal(getStrategicProductionAmmunitionResource('infantry_division', 2), R.PELLET_AMMUNITION);
    assert.equal(getStrategicProductionAmmunitionResource('artillery_brigade', 1), R.STONE_AMMUNITION);
    const inputs = { materials: 10, fuel: 4, ammunition: 0 };
    const zero = getStrategicMaterialCost({ id: 'heavy_event_carrier' }, 3, inputs);
    assertRegistered(zero);
    assert.deepEqual(bins(zero), {});
    assert.equal(canSpendSettlementCargo({ settlement: { storage: zero } }, zero), true);
    assert.equal(getStrategicMaterialCost({ id: 'unregistered_piece' }, 3, { ...inputs, ammunition: 1 }), null);
});

test('recruiting draws the trained role’s economy kit, never a pooled budget', () => {
    assert.deepEqual(bins(getMilitiaEquipment(0)), {});
    assert.deepEqual(bins(getMilitiaEquipment(1, ROLE.ARCHER)), {});
    assert.deepEqual(bins(getMilitiaEquipment(2)), { [R.PELLET_AMMUNITION]: 2 });
    assert.deepEqual(bins(getMilitiaEquipment(3)), { [R.BULLET_AMMUNITION]: 2 });
    assert.deepEqual(bins(getMilitiaEquipment(3, ROLE.PIONEER)), { [R.BULLET_AMMUNITION]: 2 });
    assert.deepEqual(bins(getMilitiaEquipment(3, ROLE.ROCKET_TROOPER)), { [R.MISSILE_AMMUNITION]: 2 });
    for (const kit of [getMilitiaEquipment(3), getMilitiaEquipment(3, ROLE.ROCKET_TROOPER)]) assertRegistered(kit);
});
