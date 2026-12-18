import assert from 'node:assert/strict';
import test from 'node:test';
import { AMMUNITION_RESOURCE_TYPES as BINS, RESOURCE_TYPES as R, resolveUnreservedStorageCap } from '../../src/game/economyResourceCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { unitAmmunitionResource as resource, ammunitionIn, ammunitionTotal, packAmmunition, setFieldPayload,
    currentFieldPayload, takeFieldUnits, splitFieldCrates, FIELD_UNITS_PER_CRATE as FACTOR } from '../../src/game/battlefield/logistics/fieldAmmunition.js';
import { planFieldConvoyCargo, reserveFieldConvoyCargo, returnFieldCargo } from '../../src/game/battlefield/logistics/fieldConvoyCargo.js';
import { stepSupplyCrates } from '../../src/game/battlefield/logistics/fieldSupplyCrates.js';
import { dispatchSandboxSupplyConvoy } from '../../src/game/battlefield/logistics/supplyConvoyDispatch.js';
import { finishSupplyReturn } from '../../src/game/battlefield/logistics/surfaceSupplyStop.js';
import { settlementFreightCapacity } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';

const { BULLET_AMMUNITION: bullet, SHELL_AMMUNITION: shell, MISSILE_AMMUNITION: missile,
    ARROW_AMMUNITION: arrow, JAVELIN_AMMUNITION: javelin, STONE_AMMUNITION: stone, PELLET_AMMUNITION: pellet } = R;

test('all 7 inventory labels are distinct and follow playable role variants, not the faction age', () => {
    assert.equal(new Set(BINS).size, 7);
    assert.ok(BINS.every(kind => typeof kind === 'string' && kind !== 'ammunition' && kind !== 'early_ammunition'));
    const examples = [
        [ROLE.ARCHER, [arrow, arrow, bullet, bullet, bullet]], [ROLE.CHARIOT, [arrow, arrow, shell, shell, shell]],
        [ROLE.ROCKET_TROOPER, [javelin, javelin, shell, missile, missile]],
        [ROLE.MG_TROOPER, [null, arrow, bullet, bullet, bullet]], [ROLE.ARTILLERY, [null, stone, shell, shell, missile]],
        ...[ROLE.MILITIA, ROLE.RIFLEMAN, ROLE.CAPTAIN, ROLE.PIONEER].map(role => [role, [null, null, pellet, bullet, bullet]]),
        [ROLE.TANK, [null, null, shell, shell, shell]], [ROLE.SAM_VEHICLE, [null, null, null, missile, missile]],
        ...[ROLE.WORKER, ROLE.CIVILIAN, ROLE.MEDIC, ROLE.REPAIR_TECHNICIAN, ROLE.ZOMBIE, 999].map(role => [role, Array(5).fill(null)]),
    ];
    for (const [role, expected] of examples) assert.deepEqual(expected.map((_, i) => resource(role, i)), expected);
    for (const bad of [-1, 5, undefined, NaN, '3']) assert.equal(resource(ROLE.ARCHER, bad), null);
});

test('a mixed game load uses one shared capacity and cannot mint named stocks from old scalar or unknown labels', () => {
    const stock = Object.fromEntries(BINS.map(kind => [kind, 50]));
    stock[bullet] = 1.9;
    stock.ammunition = 500;
    stock.early_ammunition = 500;
    const mixed = packAmmunition(stock, 11);
    assert.equal(ammunitionTotal(mixed), 11);
    assert.ok(BINS.every(kind => ammunitionIn(mixed,kind) >= 1 && mixed[kind] <= stock[kind]));
    assert.deepEqual(packAmmunition(stock, 3, javelin), { [javelin]: 3 });
    assert.deepEqual(packAmmunition(stock, 3, 'early_ammunition'), {});
    assert.equal(ammunitionTotal(packAmmunition(stock, Number.MAX_SAFE_INTEGER)), 301);
    assert.deepEqual(packAmmunition(stock, Infinity), {});
    assert.equal(takeFieldUnits({ ammoPayload: 500 }, arrow, 1), 0);
    const c = {};
    setFieldPayload(c, { [arrow]: 8, [javelin]: 2, ammunition: 500 });
    assert.deepEqual(c.ammoPayloadByResource, { [arrow]: 8, [javelin]: 2 });
    assert.equal(takeFieldUnits(c, pellet, 1), 0);
    assert.equal(takeFieldUnits(c, arrow, 3), 3);
    c.ammoPayload = 2;
    const restored = JSON.parse(JSON.stringify(c));
    assert.equal(ammunitionTotal(currentFieldPayload(restored)), 2);
    assert.equal(takeFieldUnits(restored,arrow,100) + takeFieldUnits(restored,javelin,100), 2);
    assert.equal(restored.ammoPayload, 0);

    for (const mode of ['road','air','rail','sea']) {
        assert.ok(BINS.every(k => settlementFreightCapacity(mode,k) === settlementFreightCapacity(mode,bullet)));
    }
    const bins = Object.fromEntries(BINS.map((kind,n) => [kind,n+1]));
    const crates = splitFieldCrates(bins, 3);
    assert.ok(crates.length <= 4 && crates.length >= 2);
    for (const kind of BINS) assert.equal(crates.reduce((n,cargo) => n + ammunitionIn(cargo,kind),0), bins[kind]);
    assert.deepEqual(splitFieldCrates({ammunition:99}, 4), []);
    assert.deepEqual(splitFieldCrates({[stone]:1},4), [{[stone]:1}]);
});

function accountingState(stock) {
    const t = {id:'A',owner:'F'};
    const s = {id:'town',factionId:'F',storage:{...stock}};
    const port = {id:'terminal',regionId:'A',ownerFactionId:'F',status:'operational'};
    const state = {territories:{A:t},worldSites:{byId:{terminal:port}},
        totalWarSandbox:{settlements:{byId:{town:s},byTerritoryId:{A:'town'}}}};
    return { state, port, territory:t, town:() => state.totalWarSandbox.settlements.byId.town };
}

test('reservation is atomic and exact by family; partial returns wait for their own shelf without duplicate credit', () => {
    const initial = { [arrow]: 12, [javelin]: 3, [stone]: 4, [pellet]: 1, [bullet]: 3, [shell]: 2, [missile]: 0, [R.MACHINE_PARTS]: 9 };
    const {state,port,town,territory} = accountingState(initial);
    const plan = (kind=null) => planFieldConvoyCargo(state,'F','A','supply',1,null,null,18,kind);
    assert.equal(plan(missile), null);
    assert.equal(plan('ammunition'), null);
    assert.equal(plan('early_ammunition'), null);
    const c = {id:4,factionId:'F',mode:'road',purpose:'supply',status:'returning',returnParkingSiteId:port.id,fieldCargo:plan()};
    assert.equal(c.fieldCargo.amount,18);
    const bad = structuredClone(c);
    bad.fieldCargo.cargo.ammunition = 1;
    assert.equal(reserveFieldConvoyCargo(state,bad), false);
    assert.deepEqual(town().storage, initial);
    territory.owner = 'G';
    assert.equal(reserveFieldConvoyCargo(state,c),false);
    territory.owner = 'F';
    assert.ok(reserveFieldConvoyCargo(state,c));
    assert.ok(reserveFieldConvoyCargo(state,c));
    const issued = {};
    for (const kind of BINS) {
        const paid = c.fieldCargo.cargo[kind] ?? 0;
        assert.equal(town().storage[kind], initial[kind] - paid);
        assert.equal(ammunitionIn(currentFieldPayload(c),kind), paid * FACTOR);
        issued[kind] = takeFieldUnits(c,kind,kind===javelin?3:kind===arrow?1:0);
    }
    const sim = {convoys:[c],simTimeSec:1,summaryRevision:0};
    const park = () => { c.returnCargoPending=true; returnFieldCargo(sim,state,c.id); };
    const pre = {...town().storage};
    port.decommission = true;
    park();
    assert.deepEqual(town().storage,pre);
    delete port.decommission;
    port.ownerFactionId='G';
    park();
    assert.deepEqual(town().storage,pre);
    port.ownerFactionId='F';
    const capped = resolveUnreservedStorageCap(stone,town(),territory);
    town().storage[stone]=capped;
    park();
    assert.deepEqual(Object.keys(currentFieldPayload(c)),[stone]);
    assert.equal(town().storage[stone],capped);
    for (const kind of BINS.filter(k=>k!==stone)) assert.equal(town().storage[kind],initial[kind]-issued[kind]/FACTOR);
    // Other activity makes a little room later. Only the held stone balance may return.
    town().storage[stone]=pre[stone];
    park();
    park();
    assert.equal(sim.convoys.length,0);
    for (const kind of BINS) assert.equal(town().storage[kind],initial[kind]-issued[kind]/FACTOR);
    assert.equal(town().storage[R.MACHINE_PARTS],9);
});

test('landed mixed boxes issue only matching pieces, preserve overflow, and do not create ammunition from goods', () => {
    const crate = {id:4,status:'landed',x:0.4,y:0.4,z:0,cargoKind:'ammo',ammoValue:10,ammoPayloadByResource:{[javelin]:8,[pellet]:2},
        factionIdx:0,factionId:'F',claimedByUnitIdx:-1,raiderUnitIdx:-1,ageSec:0};
    const sim = {
        supplyCrates:[crate],capacity:3,alive:[1,1,1],aliveListLen:0,stepCount:0,simTimeSec:0,summaryRevision:0,
        factionIds:['F'],factionIdx:[0,0,0],x:[0.4,0.4,0.4],y:[0.4,0.4,0.4],role:[ROLE.ARCHER,ROLE.ROCKET_TROOPER,ROLE.MILITIA],
        unitEra:[1,1,2],maxAmmo:[10,4,5],ammo:[0,0,0],hp:[1,1,1],maxHp:[1,1,1],morale:[1,1,1],
    };
    for (let i=0;i<3;i++) stepSupplyCrates(sim,{},0.05);
    assert.deepEqual(sim.ammo,[0,4,2]);
    assert.equal(crate.ammoValue,4);
    assert.equal(ammunitionIn(crate.ammoPayloadByResource,javelin),4);
    sim.unitEra[1]=3;
    sim.ammo[1]=0;
    stepSupplyCrates(sim,{},0.05);
    assert.deepEqual(sim.ammo,[0,0,2]);
    assert.equal(crate.ammoValue,4);
    sim.unitEra[1]=1;
    stepSupplyCrates(sim,{},0.05);
    assert.equal(sim.supplyCrates.length,0);
    assert.deepEqual(sim.ammo,[0,4,2]);
    sim.supplyCrates=[{...crate,id:5,cargoKind:'materials',ammoValue:0,ammoPayloadByResource:{},ageSec:0}];
    stepSupplyCrates(sim,{},0.05);
    assert.deepEqual(sim.ammo,[0,4,2]);
});

test('invalid, ambiguous or raw cargo requests do not dispatch; an unlabelled summary cannot reserve a return', () => {
    const state = {campaignMap:{}};
    const sim = {convoys:[],summaryRevision:0,_collectFactionCityAnchors:() => [{}]};
    for (const options of [{cargoKind:'ammunition'}, {ammoResource:'early_ammunition'}, {cargoKind:arrow,ammoResource:javelin}]) {
        const result = dispatchSandboxSupplyConvoy(sim,state,'F',options);
        assert.equal(result.ok,false);
        assert.equal(result.reason,'invalid_ammunition_resource');
        assert.equal(sim.convoys.length,0);
    }
    const empty = {fieldCargo:{reserved:true},ammoPayload:99};
    sim.convoys.push(empty);
    finishSupplyReturn(sim,state,empty,0,true);
    assert.equal(sim.convoys.length,0);
    assert.equal(empty.returnCargoPending,undefined);
});
