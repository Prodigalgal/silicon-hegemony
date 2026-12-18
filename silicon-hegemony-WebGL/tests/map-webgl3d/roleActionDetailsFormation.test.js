import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import process from 'node:process';

import { Matrix4 } from 'three';

import fs from 'node:fs';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { TACTICAL_UNIT_ASSET_IDS as ASSET } from '../../src/assets/artAssetContracts.js';
import { WebglUnitsLayer } from '../../src/map-webgl3d/webglUnitsLayer.js';
import { toPixelModeledUnit } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { createWorldEntity, indexWorldEntities, MISSION_TYPES, VEHICLE_ENTITY_TYPES as V } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { AIRCRAFT_MOTION_PROFILES as AIR, SHIP_MOTION_PROFILES as SEA } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { deckStand } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';
import { planPhysicalAirMission } from '@silicon-hegemony/core/game/missions/airNaval/airMissionMotion.js';
import { buildNavalVoyage } from '@silicon-hegemony/core/game/missions/airNaval/navalVoyage.js';
import { buildFixedWingFlight } from '@silicon-hegemony/core/game/missions/airNaval/formationFlightPlans.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';


test('genuine flight/voyage routes use measured, distinct accents and actual locally moving surfaces; unqualified bomber stays untouched',t=>{
const region=(id,x0,y0,x1,y1)=>({id,planeX:(x0+x1)/2,planeY:(y0+y1)/2,polygon:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]});
const land={regionsById:{home:region('home',.12,.28,.43,.75),target:region('target',.44,.35,.74,.70)}};
const coast={regionsById:{home:region('home',.08,.42,.22,.58),island:region('island',.43,.26,.57,.74),target:region('target',.8,.42,.94,.58)}};
const runway={id:'airport',kind:WORLD_SITE_KINDS.AIRBASE,status:'operational',ownerFactionId:'blue',regionId:'home',planeX:.29,planeY:.45,runway:{x:.27,y:.52,yaw:0,length:metresToWorld(420),width:metresToWorld(28)}};
function entity(type,x,y){return {...toPixelModeledUnit(createWorldEntity({id:type,type,factionId:'blue',territoryId:'home'})),spatial:{planeX:x,planeY:y}};}
const old=Object.getOwnPropertyDescriptor(globalThis,'document');const doc={documentElement:{dataset:{civicFxQuality:'high'}}};Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document;});
const compare=(l,r,n)=>l && r && Array.from(l.instanceMatrix.array.subarray(0,16)).some((v,i)=>Math.abs(v-r.instanceMatrix.array[i])>n);
const expected=[V.FIGHTER_AIRCRAFT,V.SUBMARINE];
const union=new Map();const evidence={};let unqualifiedFrames=0;
for(const route of [0,1,2,3]){
const ledger={};
const child=(mesh,root)=>new Matrix4().fromArray(root.instanceMatrix.array).invert().multiply(new Matrix4().fromArray(mesh.instanceMatrix.array));
for(const [type,profile] of [...Object.entries(AIR),...Object.entries(SEA)]){
    if(![...expected,V.BOMBER_AIRCRAFT].includes(type))continue;
    const flying=Object.hasOwn(AIR,type),map=flying?land:coast,x=flying?.27:.28,y=flying?.52:.50,ent=entity(type,x,y),target=(flying?[[.59,.525],[.56,.61],[.48,.39],[.68,.64]]:[[.87,.50],[.77,.36],[.72,.76],[.80,.66]])[route];
    runway.runway.yaw=[0,.62,-1.1,1.38][route];
    const original=JSON.stringify(ent.spatial);
    const plan=flying?buildFixedWingFlight(runway,map,target,profile):buildNavalVoyage(map,[x,y],target,profile);
    if(!plan){ledger[type]={reason:'no compatible plan'};continue;}
    const sample={id:ent.id,type:flying?MISSION_TYPES.AIR_SORTIE:MISSION_TYPES.NAVAL_OPERATION,status:'running',targetTerritoryId:'target',assignedEntityIds:[ent.id],progress:0,metadata:{durationMs:plan.totalSec*1000,
       ...(flying?{airFlightPlansById:{[ent.id]:{...plan,launchAfterSec:0}}}:{navalVoyagesById:{[ent.id]:plan}})}};
    const h=new WebglUnitsLayer(),q=new WebglUnitsLayer(),sim=new BattlefieldSimulation({capacity:4,seed:288}),worldSites={byId:{airport:runway},revision:1};
    const input={campaignMap:map,worldSites,sandbox:{entities:indexWorldEntities([ent]),missions:{byId:{[ent.id]:sample}}},
        battlefieldSim:sim,onlySpecialized:true,humanFactionId:'blue',isPaused:false,sampleSurfaceElev:x=>x<.4?.8:2.5,dt:.12,elapsedSec:0};
    const e=ledger[type]={asset:null,seconds:plan.totalSec,ticks:0,events:{},parts:[],phases:[]};const events=new Map(),parts=new Set(),phases=new Set();
    try{for(let t=-17;t<=plan.totalSec+18;t+=.12){
        input.elapsedSec=t+17;sim.simTimeSec=t+17;
        input.sandbox.missions.byId=(t<0||t>plan.totalSec)?{}:{[ent.id]:sample};
        sample.progress=Math.max(0,Math.min(1,t/plan.totalSec));
        doc.documentElement.dataset.civicFxQuality='high';h.sync(input);
        doc.documentElement.dataset.civicFxQuality='low';q.sync(input);
        const b=h.buckets[type],o=q.buckets[type],p=h._poseByUnitId.get(ent.id);
        if(!p||!b||!o)continue;e.asset=b.assetId;e.ticks++;
        if(!expected.includes(type)){unqualifiedFrames++;assert.equal(p.shownDetailId,null);continue;}
        if(p.detailOnPad)assert.equal(p.shownDetailId,null,'the parked/grounded wing keeps known wheel contact');
        const cursor=p.detailCursor;if(p.detailFlightPhase)phases.add(p.detailFlightPhase);
        if(!p.shownDetailId||!cursor||!compare(b.primary,o.primary,2e-6))continue;
        if(!events.has(p.shownDetailId))events.set(p.shownDetailId,new Set());events.get(p.shownDetailId).add(p.shownDetailCue);
        if(b.hasParts)for(const [slot,mesh] of Object.entries(b)){
            const part=mesh?.geometry?.userData?.vehiclePart??mesh?.userData?.vehiclePart;
            if(!part || !['rudder','elevator','aileron','divePlane'].includes(part.channel)|| !mesh.instanceMatrix || !o[slot])continue;
            const hi=child(mesh,b.primary).elements,lo=child(o[slot],o.primary).elements;
            if(hi.some((v,k)=>Math.abs(v-lo[k])>8e-4)){parts.add(part.channel);const by=e.actionParts??={};const list=by[p.shownDetailId]??=[];if(!list.includes(part.channel))list.push(part.channel);}
        }
    }}finally{h.dispose();q.dispose();}
    e.events=Object.fromEntries([...events].map(([k,v])=>[k,[...v]]));e.parts=[...parts];e.phases=[...phases];
    assert.equal(JSON.stringify(ent.spatial),original);if(expected.includes(type)){const summary=union.get(type)??new Set();for(const id of Object.keys(e.events))summary.add(id);union.set(type,summary);assert.ok(e.ticks>0);assert.ok(parts.size>0,'real mounted relative part: '+type);}
}
evidence[route]=ledger;
}
for(const type of expected)assert.ok(union.get(type)?.size>=20,type+' '+[...union.get(type)??[]].join(','));
assert.ok(unqualifiedFrames>100,'still exercises a rendered but unqualified aircraft');
t.diagnostic(JSON.stringify(Object.fromEntries([...union].map(([type,ids])=>[type,ids.size]))));
if(process.env.ACTION_SERVICE_EVIDENCE)fs.writeFileSync(process.env.ACTION_SERVICE_EVIDENCE,JSON.stringify(evidence,null,2));
});

test('real carrier deck launch and recovery preserve negative contact controls and deliver airborne details', t => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const settings = { civicFxQuality: 'high' };
    Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset: settings } }, configurable: true });
    t.after(() => {
        if (prior) Object.defineProperty(globalThis, 'document', prior);
        else delete globalThis.document;
    });
    const target = (x, y) => ({ id: 'target', planeX: x, planeY: y, polygon: [
        [x - .02, y - .04], [x + .02, y - .04], [x + .02, y + .04], [x - .02, y + .04],
    ] });
    const entity = type => toPixelModeledUnit(createWorldEntity({ id: type, type, territoryId: 'home', factionId: 'blue' }));
    const matrix = mesh => new Matrix4().fromArray(mesh.instanceMatrix.array);
    const union = new Map();
    const summaries = [];
    for (const [yaw, x, y] of [[.4,.64,.47], [1.07,.67,.57], [-.85,.76,.29], [2.37,.56,.82], [-2.1,.32,.16], [.91,.19,.76]]) {
        const map = { regionsById: {
            home: { id: 'home', planeX: .22, planeY: .45, polygon: [[.14,.32],[.28,.32],[.28,.58],[.14,.58]] },
            target: target(x, y),
        } };
        const carrier = entity(V.CARRIER);
        carrier.spatial = { planeX: .41, planeY: .51, yaw };
        const fighter = entity(V.CARRIER_FIGHTER);
        fighter.spatial = deckStand({ id: carrier.id, ...carrier.spatial }, 3);
        const berth = JSON.stringify(fighter.spatial);
        const sandbox = { entities: indexWorldEntities([fighter, carrier]), missions: { byId: {} } };
        const worldSites = { byId: {} };
        const state = { campaignMap: map, totalWarSandbox: sandbox, pixelSandboxEnabled: true, worldSites };
        const route = planPhysicalAirMission(state, [fighter.id], 'target');
        assert.ok(route?.flights, route?.error);
        const plan = route.flights[fighter.id];
        assert.equal(plan.stand.carrierId, carrier.id, 'the launch is from an actual deck stand');
        assert.equal((plan.endStand ?? plan.stand).carrierId, carrier.id, 'the return is to an actual deck stand');
        const mission = { id: 'deck-service', type: MISSION_TYPES.AIR_SORTIE, status: 'running', progress: 0,
            targetTerritoryId: 'target', assignedEntityIds: [fighter.id],
            metadata: { durationMs: plan.totalSec * 1000, airFlightPlansById: route.flights } };
        fighter.missionId = mission.id;
        sandbox.missions.byId[mission.id] = mission;
        const high = new WebglUnitsLayer(), low = new WebglUnitsLayer();
        const sim = new BattlefieldSimulation({ capacity: 4, seed: 981 });
        const input = { campaignMap: map, sandbox, worldSites, battlefieldSim: sim, onlySpecialized: true,
            humanFactionId: 'blue', sampleSurfaceElev: () => 1.75, isPaused: false, dt: .08 };
        const summary = { yaw, contactFrames: 0, airborneFrames: 0, airborneProtected: 0, airborneDetails: 0, phases: new Set(), ids: new Set() };
        const slots = ['primary', 'landingGear', 'portWing', 'starboardWing', 'tailHook', 'leftControl', 'rightControl', 'control'];
        const step = time => {
            sim.simTimeSec = time;
            ++sim.stepCount;
            mission.progress = Math.min(1, time / plan.totalSec);
            settings.civicFxQuality = 'high'; assert.equal(high.sync(input), 2);
            settings.civicFxQuality = 'low'; assert.equal(low.sync(input), 2);
            const p = high._poseByUnitId.get(fighter.id), quiet = low._poseByUnitId.get(fighter.id);
            const h = high.buckets[V.CARRIER_FIGHTER], l = low.buckets[V.CARRIER_FIGHTER];
            assert.equal(quiet.shownDetailId, null, 'effective low motion suppresses only the added gestures');
            if (p.detailOnPad) summary.contactFrames++;
            else {
                assert.equal(p.carrierId, carrier.id, 'departure/arrival deck association legitimately persists airborne');
                summary.airborneFrames++;
                if (p.detailSettings?.protectedPose) summary.airborneProtected++;
            }
            if (p.detailOnPad || p.detailFlightContact) {
                assert.equal(p.shownDetailId, null, 'wheel contact and the real near-deck coupling protect their pose');
                for (const slot of slots) {
                    assert.ok(h[slot] && l[slot], 'real mounted carrier part ' + slot);
                    assert.deepEqual(matrix(h[slot]).elements, matrix(l[slot]).elements, slot + ' wheel/deck pose is unchanged');
                }
                return;
            }
            if (!p.shownDetailId) return;
            const primary = matrix(h.primary), baseline = matrix(l.primary);
            if (!primary.elements.some((value, i) => Math.abs(value - baseline.elements[i]) > 2e-6)) return;
            summary.airborneDetails++;
            summary.phases.add(p.detailFlightPhase);
            summary.ids.add(p.shownDetailId);
            const record = union.get(p.shownDetailId) ?? { cues: new Set(), movingParts: new Set() };
            record.cues.add(p.shownDetailCue);
            for (const [slot, label] of [['control', 'elevator'], ['leftControl', 'left aileron'], ['rightControl', 'right aileron']]) {
                const a = primary.clone().invert().multiply(matrix(h[slot])).elements;
                const b = baseline.clone().invert().multiply(matrix(l[slot])).elements;
                if (a.some((v, j) => Math.abs(v - b[j]) > 8e-4)) record.movingParts.add(label);
            }
            union.set(p.shownDetailId, record);
        };
        try {
            for (let time = 0; time < plan.totalSec; time += input.dt) step(time);
            step(plan.totalSec + .16);
            assert.equal(JSON.stringify(fighter.spatial), berth, 'presentation never changes the authoritative berth or itinerary');
        } finally {
            high.dispose();
            low.dispose();
        }
        assert.ok(summary.contactFrames > 50 && summary.airborneFrames > 50);
        summaries.push({ ...summary, phases: [...summary.phases], ids: [...summary.ids] });
    }
    const ambient = [...union.values()].filter(x => [...x.cues].some(cue => cue.startsWith('ambient: '))).length;
    t.diagnostic(JSON.stringify({ flights: summaries.map(({ ids, ...stats }) => ({ ...stats, unique: ids.length })),
        distinct: union.size, ambient }));
    assert.ok(summaries.every(x => x.airborneDetails > 0 && x.airborneProtected > 0 && x.airborneProtected < x.airborneFrames),
        'an aircraft with persistent carrierId must animate only after real deck clearance');
    assert.ok(union.size >= 20, 'actual deck-launched fleet repertoire: ' + [...union.keys()].join(', '));
    for (const [id, x] of union) {
        assert.ok(x.movingParts.has('elevator') && x.movingParts.has('left aileron') && x.movingParts.has('right aileron'),
            id + ' must visibly animate all three actual mounted surfaces relative to the root');
    }
    if (process.env.ACTION_DECK_EVIDENCE) fs.writeFileSync(process.env.ACTION_DECK_EVIDENCE, JSON.stringify({
        flights: summaries, reachable: Object.fromEntries([...union].map(([id, x]) => [id, { cues: [...x.cues], parts: [...x.movingParts] }])),
    }, null, 2));
});

test('live zero control-surface gains apply to the added tracks without disabling the airframe gestures', async t => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const prefs = { civicFxQuality: 'high' };
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { dataset: prefs } } });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'document', previous);
        else delete globalThis.document;
    });
    const type = V.FIGHTER_AIRCRAFT;
    const airport = { id: 'airport', kind: WORLD_SITE_KINDS.AIRBASE, status: 'operational', ownerFactionId: 'blue',
        regionId: 'home', planeX: .29, planeY: .45, runway: { x: .27, y: .52, yaw: .62, length: metresToWorld(420), width: metresToWorld(28) } };
    const map = { regionsById: {
        home: { id: 'home', planeX: .275, planeY: .515, polygon: [[.12,.28],[.43,.28],[.43,.75],[.12,.75]] },
        target: { id: 'target', planeX: .56, planeY: .61, polygon: [[.44,.35],[.74,.35],[.74,.70],[.44,.70]] },
    } };
    const unit = { ...toPixelModeledUnit(createWorldEntity({ id: type, type, factionId: 'blue', territoryId: 'home' })),
        spatial: { planeX: .27, planeY: .52 }, missionId: 'visual-service' };
    const plan = buildFixedWingFlight(airport, map, [.56, .61], AIR[type]);
    assert.ok(plan);
    const mission = { id: unit.missionId, type: MISSION_TYPES.AIR_SORTIE, status: 'running', targetTerritoryId: 'target',
        assignedEntityIds: [unit.id], progress: 0, metadata: { durationMs: plan.totalSec * 1000, airFlightPlansById: { [unit.id]: { ...plan, launchAfterSec: 0 } } } };
    const registry = new ArtAssetRegistry(), high = new WebglUnitsLayer({ assetRegistry: registry }), quiet = new WebglUnitsLayer({ assetRegistry: registry });
    t.after(() => { high.dispose(); quiet.dispose(); registry.dispose(); });
    const sim = new BattlefieldSimulation({ capacity: 4, seed: 192 });
    const input = { campaignMap: map, worldSites: { byId: { airport }, revision: 1 }, battlefieldSim: sim,
        sandbox: { entities: indexWorldEntities([unit]), missions: { byId: { [mission.id]: mission } } },
        humanFactionId: 'blue', onlySpecialized: true, isPaused: false, sampleSurfaceElev: () => .8, dt: .16 };
    const runFlight = () => {
        const stats = { elevator: 0, aileron: 0, accentFrames: 0 };
        for (let time = 0; time < plan.totalSec; time += input.dt) {
            mission.progress = time / plan.totalSec;
            sim.simTimeSec = time;
            ++sim.stepCount;
            prefs.civicFxQuality = 'high'; assert.equal(high.sync(input), 1);
            prefs.civicFxQuality = 'low'; assert.equal(quiet.sync(input), 1);
            const pose = high._poseByUnitId.get(unit.id);
            if (!pose.shownDetailId) continue;
            stats.accentFrames++;
            const h = high.buckets[type], l = quiet.buckets[type];
            const relative = (b, slot) => new Matrix4().fromArray(b.primary.instanceMatrix.array).invert()
                .multiply(new Matrix4().fromArray(b[slot].instanceMatrix.array)).elements;
            for (const [slot, key] of [['control', 'elevator'], ['leftControl', 'aileron'], ['rightControl', 'aileron']]) {
                const a = relative(h, slot), b = relative(l, slot);
                stats[key] = Math.max(stats[key], ...a.map((v, i) => Math.abs(v - b[i])));
            }
        }
        return stats;
    };
    const positive = runFlight();
    assert.ok(positive.accentFrames > 50 && positive.elevator > .008 && positive.aileron > .008, JSON.stringify(positive));
    const original = high.buckets[type].primary.geometry;
    const apply = animation => registry.applyManifestPatch({ unitPresentation: { [ASSET.AIRCRAFT]: { animation } } }, { loadExternalModels: false });
    await apply({ aileron: 0, elevator: 0 });
    assert.equal(high.buckets[type].motion.aileron, 0);
    assert.equal(high.buckets[type].motion.elevator, 0);
    const muted = runFlight();
    t.diagnostic(JSON.stringify({ positive, muted }));
    assert.ok(muted.accentFrames > 50, 'zero local gains do not erase the separate body traces');
    assert.ok(muted.elevator < 1e-5 && muted.aileron < 1e-5, 'zero-gain pieces must keep the same pose relative to the root at both quality levels');
    await apply({ aileron: .8, elevator: .68 });
    const restored = runFlight();
    assert.ok(restored.elevator > .008 && restored.aileron > .008, JSON.stringify(restored));
    assert.equal(high.buckets[type].primary.geometry, original, 'live motion tuning does not rebuild the mesh');
});
