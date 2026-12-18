import test from 'node:test';
import assert from 'node:assert/strict';
import { AMMUNITION_RESOURCE_TYPES as bins, RESOURCE_TYPES as R, normalizeResourceStockpile, resolveSettlementStorageCap } from '../../src/game/economyResourceCatalog.js';
import { AMMO_WORKSHOP_TYPES } from '../../src/game/productionLineCatalog.js';
import { calculateSettlementProductionLineSummary as production } from '../../src/game/productionLineSystem.js';
import { transferSettlementResources } from '../../src/game/economyResourceSystem.js';
import { buildInitialSettlement } from '../../src/game/totalWarSandboxInitialEntities.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_ORDER } from '../../src/game/eras/eraIndex.js';
import { translations } from '../../src/i18n/translations.js';
import { hashSettlementEconomyState } from '../../src/game/renderSignatureHash.js';
import { settlementAmmunitionDemand } from '../../src/game/settlementAmmunitionDemand.js';

const territory = { id: 'home', owner: 'p', population: 600000, satisfaction: 80, terrain: 'PLAINS' };
const stock = () => normalizeResourceStockpile({power: 100, fuel: 100, industrial_materials: 100, metal: 100, wood: 100});
function simulate(era, inventory = stock(), levels = { city: 1, military_factory: 2, smelter: 1 }) {
    const state = { pixelSandboxEnabled: true, factions: {p: {id: 'p', era: {index: era}}} };
    const settlement = {id: 'home-city', territoryId: territory.id, population: territory.population, factionId: 'p', storage: inventory};
    return production(state, settlement, territory, inventory, levels);
}

test('era-specific fresh town inventories and workshop budgets match, no pooled SKU', () => {
    for (const era of [0,1,2,3,4]) {
        const eligible = bins.filter(id => era < 2
            ? [R.ARROW_AMMUNITION,R.JAVELIN_AMMUNITION,...(era ? [R.STONE_AMMUNITION] : [])].includes(id)
            : era === 2 ? id !== R.MISSILE_AMMUNITION : true);
        const city = buildInitialSettlement(territory, era);
        assert.deepEqual(bins.filter(id => city.storage[id] > 0), eligible);
        assert.equal(bins.reduce((sum,id) => sum + city.storage[id], 0), 64);
        assert.equal(city.storage.ammunition, undefined);
        const snapshot = simulate(era);
        const lines = snapshot.lines.filter(line => AMMO_WORKSHOP_TYPES.includes(line.type));
        assert.equal(lines.length, eligible.length);
        assert.deepEqual(bins.filter(id => snapshot.production[id] > 0), eligible);
        for (const line of lines) {
            const products = bins.filter(id => line.output[id] > 0);
            assert.ok(products.length <= 1);
            if (products.length) assert.equal(products[0], bins[AMMO_WORKSHOP_TYPES.indexOf(line.type)]);
        }
        const totalSlots = lines.reduce((n,line) => n + line.baseSlots, 0);
        assert.ok(totalSlots > 0 && totalSlots <= (era < 2 ? 0.60 : 2.6), 'all lines share one factory capacity');
    }
});

test('a full bullet bin does not block repeat shell/missile credits or borrow a bullet', () => {
    const inventory = stock();
    const cap = resolveSettlementStorageCap(R.BULLET_AMMUNITION);
    inventory[R.BULLET_AMMUNITION] = cap;
    for (let tick = 0; tick < 3; tick++) {
        const before = {...inventory};
        const result = simulate(3, inventory);
        assert.equal(result.production[R.BULLET_AMMUNITION], 0);
        assert.ok(result.production[R.SHELL_AMMUNITION] > 0 && result.production[R.MISSILE_AMMUNITION] > 0);
        for (const id of Object.keys(inventory)) inventory[id] += result.production[id] - result.inputConsumed[id];
        assert.equal(inventory[R.BULLET_AMMUNITION], cap);
        assert.ok(inventory[R.SHELL_AMMUNITION] > before[R.SHELL_AMMUNITION]);
        assert.ok(inventory[R.MISSILE_AMMUNITION] > before[R.MISSILE_AMMUNITION]);
        assert.ok(result.inputConsumed.metal > 0);
    }
});

test('freight uses only the selected bin and fails closed before mutating for unknown or pooled cargo', () => {
    const source = { id:'a',territoryId:'home',factionId:'p', storage:stock() };
    const target = { id:'b',territoryId:'other',factionId:'p', storage:stock() };
    const state = { territories:{home:territory,other:{}},totalWarSandbox:{ settlements:{byId:{a:source,b:target},byTerritoryId:{home:'a',other:'b'}} } };
    for (const [i,id] of bins.entries()) source.storage[id] = 5+i;
    const freight = resourceType => transferSettlementResources(state, {sourceSettlementId:'a',targetSettlementId:'b',resourceType,amount:2,nowMs:10});
    for (const id of [undefined,'ammunition','early_ammunition','other_item']) {
        const before = structuredClone([source,target]);
        assert.equal(freight(id).ok,false);
        assert.deepEqual([source,target], before);
    }
    for (const id of bins) {
        const before = {...source.storage}, received = {...target.storage};
        assert.equal(freight(id).transferredAmount,2);
        for (const key of bins) {
            assert.equal(source.storage[key], before[key] - (key === id ? 2 : 0));
            assert.equal(target.storage[key], received[key] + (key === id ? 2 : 0));
        }
    }
    source.storage[R.SHELL_AMMUNITION] = 0;
    assert.equal(freight(R.SHELL_AMMUNITION).transferredAmount,0);
    assert.ok(source.storage[R.BULLET_AMMUNITION] > 0);
});

test('garrison upkeep bills only the matching type; civilians, strangers and physical units incur no phantom bill', () => {
    const state={pixelSandboxEnabled:true,factions:{p:{era:{index:3}}},totalWarSandbox:{entities:{byId:{}}}};
    const city={factionId:'p',industry:{military:0}};
    const person={id:'i',type:'infantry',category:'unit',factionId:'p',metadata:{formationBranch:'infantry_division'}};
    const skipped=[{...person,factionId:'other'}, {...person,state:'dead'}, {...person,type:'civilian',metadata:{}},
        {...person,metadata:{...person.metadata,physicalUnit:true}}];
    state.totalWarSandbox.entities.byId.i=person;
    const active=[{factionId:'p',assignedEntityIds:['i']}];
    let result=settlementAmmunitionDemand(state,city,[person,...skipped],active);
    assert.equal(result.forces[R.BULLET_AMMUNITION],0.22);
    assert.equal(result.operations[R.BULLET_AMMUNITION],0.95);
    assert.equal(result.totals[R.MISSILE_AMMUNITION],0);
    assert.equal(result.totals[R.SHELL_AMMUNITION],0);
    state.factions.p.era.index=0;
    result=settlementAmmunitionDemand(state,city,[person],[]);
    assert.equal(result.totals[R.BULLET_AMMUNITION],0);
    assert.equal(Object.values(result.totals).reduce((a,b) => a+b,0),0); // melee roster has no paid projectile
    state.factions.p.era.index=2;
    assert.equal(settlementAmmunitionDemand(state,city,[person],[]).totals[R.PELLET_AMMUNITION],0.22);
});

test('every game SKU has distinct Chinese and English rows and re-renders on a one-bin change', () => {
    const home = { id:'home', storage:stock() };
    const base = hashSettlementEconomyState({home});
    const fingerprints = new Set();
    for (const [i,id] of bins.entries()) {
        for (const lang of ['zh','en']) {
            assert.ok(translations[lang]['resources.'+id]);
            assert.ok(translations[lang]['sandbox.resource.'+id]);
            assert.ok(translations[lang]['productionLines.'+AMMO_WORKSHOP_TYPES[i]+'.name']);
        }
        home.storage[id] = 1;
        const fingerprint = hashSettlementEconomyState({home});
        assert.notEqual(fingerprint,base);
        fingerprints.add(fingerprint);
        home.storage[id] = 0;
    }
    assert.equal(fingerprints.size,bins.length);
    for (const lang of ['zh','en']) assert.equal(new Set(bins.map(id => translations[lang]['resources.'+id])).size,bins.length);
});

test('fresh procedural campaigns seed the owner’s era, never a pooled or locked item', () => {
    for (const [era,startingEra] of ERA_ORDER.entries()) {
        const state=createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}], {
            startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'seven-bin-new-game', archetype:'continental',
            regionCount:32, frontierFounding:true, pixelSandbox:true, startingEra,
        });
        const towns=Object.values(state.totalWarSandbox.settlements.byId).filter(town=>town.factionId==='faction_1');
        assert.ok(towns.length);
        for (const town of towns) {
            assert.equal(town.storage.ammunition,undefined);
            assert.equal(town.storage.early_ammunition,undefined);
            assert.ok(town.storage[R.ARROW_AMMUNITION]>0 && town.storage[R.JAVELIN_AMMUNITION]>0);
            assert.equal(town.storage[R.STONE_AMMUNITION]>0,era>=1);
            for (const id of [R.PELLET_AMMUNITION,R.BULLET_AMMUNITION,R.SHELL_AMMUNITION]) {
                assert.equal(town.storage[id]>0,era>=2);
            }
            assert.equal(town.storage[R.MISSILE_AMMUNITION]>0,era>=3);
        }
    }
});
