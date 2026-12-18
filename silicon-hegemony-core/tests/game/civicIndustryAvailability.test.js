import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { indexOperationalProductionSites } from '../../src/game/industrialProducers.js';
import { getCivicConstructionForFaction, getCivicResearchFacilityStatus } from '../../src/game/civicPrerequisites.js';
import { applyCivilFactoryDispatch } from '../../src/game/civilFactoryDispatch.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';

const kinds=['forestry_camp','ore_mine','quarry','coal_mine','oil_well','sawmill','masonry_kiln','smelter',
    'machine_works','power_plant','refinery','civilian_factory','server_node','farmstead','farmland','granary'];
const factionId='faction_1';
function state() {
    return {pixelSandboxEnabled:true,territories:{town:{owner:factionId}},factions:{[factionId]:{id:factionId,era:{index:4},isHuman:true}},
        worldSites:{byId:Object.fromEntries(kinds.map(kind=>[kind,{id:kind,kind,regionId:'town',ownerFactionId:factionId,
            hp:100,maxHp:100,level:1,eraTier:4,buildProgress:1,status:'operational'}]))}};
}

test('the production migration matrix keeps every civic site, but stops physical or administrative outages',()=>{
    const s=state();
    const original=indexOperationalProductionSites(s).get('town');
    for(const kind of kinds)assert.equal(original[kind],1,kind);
    for(const change of [{disabled:true},{operational:false},{status:'constructing'},{buildProgress:.6},
        {blueprint:true},{hp:0},{status:'ruined'},{decommission:{draining:true}}]){
        const cold=JSON.parse(JSON.stringify(s));
        for(const site of Object.values(cold.worldSites.byId))Object.assign(site,change);
        const indexed=indexOperationalProductionSites(cold).get('town')??{};
        for(const kind of kinds)assert.equal(indexed[kind],undefined,'phantom output at '+kind+': '+JSON.stringify(change));
    }
});

test('industrial rail supporting mills cannot advertise production while unavailable to actual railway research',()=>{
    const s=state(); const f=s.factions[factionId];f.era.index=2;f.industryResearchIds=['ind_high_pressure_rail'];
    const machine=s.worldSites.byId.machine_works;machine.hp=49;
    assert.equal(getCivicResearchFacilityStatus(s,factionId,'ind_high_pressure_rail').ready,false);
    assert.equal(getCivicConstructionForFaction(s,factionId,'rail_works','town').ready,false);
    assert.equal(indexOperationalProductionSites(s).get('town').machine_works,undefined);
    machine.hp=100;
    assert.equal(indexOperationalProductionSites(s).get('town').machine_works,1);
    assert.equal(getCivicConstructionForFaction(s,factionId,'rail_works','town').ready,true);
});

test('real dispatch may resume a willing factory, not one physically stopped; legacy non-sandbox economy is unchanged',()=>{
    const s=state(), mill=s.worldSites.byId.sawmill;
    assert.equal(applyCivilFactoryDispatch(s,factionId,{siteId:mill.id,mode:'paused',expectedRevision:0}).ok,true);
    assert.equal(indexOperationalProductionSites(s).get('town').sawmill,undefined);
    assert.equal(applyCivilFactoryDispatch(s,factionId,{siteId:mill.id,mode:'normal',expectedRevision:1}).ok,true);
    s.worldSites.byId.sawmill.disabled=true;
    assert.equal(applyCivilFactoryDispatch(s,factionId,{siteId:mill.id,mode:'priority',expectedRevision:2}).ok,false);
    assert.equal(indexOperationalProductionSites(s).get('town').sawmill,undefined);
    s.pixelSandboxEnabled=false;
    assert.equal(indexOperationalProductionSites(s).get('town').sawmill,1);
});


test('real settlement cycles stop and restore smelter output without phantom input spending',t=>{
    const s=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState(
        [{name:'A',isHuman:true},{name:'B'}],
        {pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    t.after(()=>disposeBattlefieldSimulation(s.battlefieldSessionId));
    const city=Object.values(s.worldSites.byId).find(x=>x.kind==='city'&&x.ownerFactionId===factionId);
    assert.ok(city);
    const town=s.totalWarSandbox.settlements.byId[s.totalWarSandbox.settlements.byTerritoryId[city.regionId]];
    town.population=0;town.industry={civilian:0,power:0};
    const smelter=s.worldSites.byId['civic-test-smelter']={...city,id:'civic-test-smelter',kind:'smelter',level:2,
        hp:100,maxHp:100,eraTier:3,buildProgress:1,status:'operational',disabled:true};
    const tick=(nowMs)=>{
        Object.assign(town.storage,{metal:0,ore:60,power:45,fuel:30,coal:30,industrial_materials:80});
        advanceEconomySimulation(s,{nowMs});
        return s.totalWarSandbox.economy.bySettlementId[town.id];
    };
    const stopped=tick(10000);
    assert.equal(stopped.productionLines.factoryAssignments?.[smelter.id],undefined);
    assert.equal(stopped.production.metal??0,0);
    assert.equal(stopped.stockpileAfter.ore,stopped.stockpileBefore.ore);
    smelter.disabled=false;
    const operating=tick(20000);
    const receipt=operating.productionLines.factoryAssignments[smelter.id];
    assert.ok(receipt.output>0);
    const metal=operating.productionLines.lines.find(l=>l.type==='metal_smelting');
    assert.ok(metal.inputConsumed.ore>0);
    assert.ok(Math.abs(operating.stockpileAfter.ore-(operating.stockpileBefore.ore-metal.inputConsumed.ore))<.01);
    assert.ok(Math.abs(operating.stockpileAfter.metal-(operating.stockpileBefore.metal+receipt.output))<.01);
});