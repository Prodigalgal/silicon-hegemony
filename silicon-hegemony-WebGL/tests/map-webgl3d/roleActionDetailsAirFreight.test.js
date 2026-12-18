import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { writeFileSync } from 'node:fs';
import { Matrix4 } from 'three';
import { BATTLEFIELD_STEP_DT as STEP } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { captureBattlefieldPresentation, hydrateBattlefieldSnapshot } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { FREIGHT_DETAIL_CLEARANCE_Z } from '../../src/assets/animation/actionDetails/airFreight.js';
import { CONVOY_ASSET_IDS } from '../../src/assets/artAssetContracts.js';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { ERA_IDS } from '@silicon-hegemony/core/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { dispatchSandboxIntercityTransfer } from '@silicon-hegemony/core/game/battlefield/logistics/supplyConvoyDispatch.js';
import { stepSandboxLogistics } from '@silicon-hegemony/core/game/battlefield/sandboxLogistics.js';
import { isPassablePlanePoint } from '@silicon-hegemony/core/game/battlefield/continuousPathfinding.js';
import { movementSpeedMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
const F='faction_1';
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function openFlight(seed, tx, ty) {
    const raw=createInitialGameState([{name:'Blue',isHuman:true},{name:'Red',isHuman:false}],{startMode:'PROCEDURAL_CAMPAIGN',mapSeed:seed,archetype:'continental',regionCount:44,frontierFounding:true,pixelSandbox:true,startingEra:ERA_IDS.MODERN});
    const state=new RealtimeSimulationEngine().initializeState(raw), sim=ensureBattlefieldSimulation(state);
    const dispose=()=>disposeBattlefieldSimulation(state.battlefieldSessionId);
    try {
        const city=Object.values(state.worldSites.byId).find(s=>s.ownerFactionId===F&&s.kind===WORLD_SITE_KINDS.CITY);
        const x=city.planeX,y=city.planeY;
        let arrival=null;
        for(let r=.02;r<.18&&!arrival;r+=.012)for(let n=0;n<24&&!arrival;n++){
            const angle=n/24*Math.PI*2,px=clamp(clamp(x+tx,.12,.88)+Math.cos(angle)*r,.08,.92),py=clamp(clamp(y+ty,.12,.88)+Math.sin(angle)*r,.08,.92);
            if([[0,0],[.015,0],[-.015,0],[0,.015],[0,-.015]].every(([dx,dy])=>isPassablePlanePoint(state.campaignMap,px+dx,py+dy)))arrival=[px,py];
        }
        if(!arrival)throw Error('No legal airport site for '+seed);
        for(const [id,px,py]of [['air-freight-departure',x,y],['air-freight-arrival',...arrival]]) {
            state.worldSites.byId[id]={id,kind:WORLD_SITE_KINDS.AIRBASE,planeX:px,planeY:py,ownerFactionId:F,level:1,status:'operational',hp:400,maxHp:400};
        }
        state.worldSites.revision=(state.worldSites.revision??0)+1;
        sim.buildTransportVehicle(state,F,'air',{count:2,immediate:true,chargeCost:false});
        const result=dispatchSandboxIntercityTransfer(sim,state,F,{originX:x,originY:y,targetX:arrival[0],targetY:arrival[1],mode:'air',cargoKind:'goods'});
        if(!result.ok)throw Error(result.error);
        return { state, sim, craft:result.convoy, dispose, advance(dt) {
            sim.simTimeSec+=dt; ++sim.stepCount; stepSandboxLogistics(sim,state,dt,{deferStateWrites:true});
        }};
    } catch (error) { dispose(); throw error; }
}
const routes=[
 ['BUG1-RUNWAY-01',.11,0], ['BUG1-RUNWAY-01',.44,.07], ['BUG1-RUNWAY-01',-.37,.23],
 ['BUG1-RUNWAY-01',.22,-.34], ['freight-visual-coast-25',.38,.28], ['freight-visual-coast-25',-.45,-.16],
];

const partNames = ['control', 'leftControl', 'rightControl', 'access', 'landingGear', 'articulated'];
// Each world matrix is stored as Float32 before conversion back to a body-local link.
const rotationTolerance = 2e-6;
const F32_ULP = 2 ** -23;
const angleThreshold = .0008;
const layerParts = layer => layer._convoyPartModels[CONVOY_ASSET_IDS.CARGO_PLANE].meshes;
const matrix = mesh => new Matrix4().fromArray(mesh.instanceMatrix.array);
const change = (a, b) => Math.max(...a.elements.map((v, i) => Math.abs(v - b.elements[i])));
const localPart = (root, mesh) => root.clone().invert().multiply(matrix(mesh));
function compareLocalBinding(a, b, high, quiet, name) {
    const h=localPart(a,high).elements, l=localPart(b,quiet).elements;
    const scale=Math.min(...[0,4,8].map(i=>Math.hypot(a.elements[i],a.elements[i+1],a.elements[i+2])));
    const transformRoundoff=4*F32_ULP*Math.max(1,...a.elements.slice(12,15).map(Math.abs))/scale;
    for(let i=0;i<16;i++) assert.ok(Math.abs(h[i]-l[i]) < (i>=12?transformRoundoff:rotationTolerance),
        name + ' maintains its original local transform at component ' + i + ': ' + (h[i]-l[i]));
}
const compareProtectedFrame = (high, quiet) => {
    assert.deepEqual(matrix(high.planeMesh).elements, matrix(quiet.planeMesh).elements);
    for (const part of partNames) {
        assert.ok(layerParts(high)[part]?.count && layerParts(quiet)[part]?.count, part + ' has instantiated geometry');
        assert.deepEqual(matrix(layerParts(high)[part]).elements, matrix(layerParts(quiet)[part]).elements,
            part + ' has exactly the original contact transform');
    }
};
function preferences(t) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const prefs = { civicFxQuality: 'high' };
    Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset: prefs } }, configurable: true });
    t.after(() => {
        if (prior) Object.defineProperty(globalThis, 'document', prior);
        else delete globalThis.document;
    });
    return prefs;
}
function shape(clip) {
    // Check the shape, not the names, durations, overall amplitudes or mirrored sign of a track.
    const coords = [1,2,3,4].map(j => {
        const r = [];
        for (let tick = 1; tick < 30; tick++) {
            const t = tick / 30, i = clip.keys.findIndex(k => k[0] >= t);
            const a = clip.keys[i-1], b = clip.keys[i], u = (t-a[0])/(b[0]-a[0]);
            r.push(a[j]+(b[j]-a[j])*(u*u*(3-2*u)));
        }
        const scale = Math.max(...r.map(Math.abs)), orientation = Math.sign(r.find(x => Math.abs(x) > .0001) ?? 1);
        return scale > .0001 ? r.map(x => Math.round(100 * x * orientation / scale)).join(',') : 'rest';
    });
    return coords.join('|');
}
test('actual air freight routes animate real wings in flight and preserve the ground, gear and cargo-door contracts', t => {
    const prefs = preferences(t), summary = [], reached = new Map();
    for (const [routeIndex,args] of routes.entries()) {
        const f = openFlight(...args), c = f.craft, high = new WebglSandboxConvoysLayer(), quiet = new WebglSandboxConvoysLayer();
        const record = { route: args, contact: 0, rotatingOnRunway: 0, airborne: 0, rollout: 0, unloading: 0, gate: 0, delivered: false, ids: new Set() };
        try {
            assert.equal(c.purpose, 'transfer');
            assert.equal(c.airMissionType, 'hub_transfer');
            assert.ok(c.takeoffRunwayPlan && c.landingRunwayPlan && c.waypoints.length >= 4);
            const frame = { convoys: [c], accumulatorSec: .025 };
            const input = { battlefieldSim: frame, sampleSurfaceElev: () => .65, enabled: true, renderDt: .05 };
            for (let i = 0; i < 4500; i++) {
                f.advance(STEP);
                if (!f.sim.convoys.includes(c)) break;
                // The Worker usually publishes every 95–100 ms, not every 50 ms fixed simulation step.
                if (i % 2 !== routeIndex % 2) continue;
                frame.simTimeSec = f.sim.simTimeSec; frame.stepCount = f.sim.stepCount; input.elapsedSec = frame.simTimeSec;
                prefs.civicFxQuality = 'high'; high.sync(input);
                prefs.civicFxQuality = 'low'; quiet.sync(input);
                if (c.payloadDelivered) record.delivered = true;
                const rollout = c.status === 'enroute' && c.waypointIdx === c.waypoints.length - 1;
                const renderZ = (c.prevZ + c.z) * .5;
                const gearClear = c.z > FREIGHT_DETAIL_CLEARANCE_Z && renderZ > FREIGHT_DETAIL_CLEARANCE_Z;
                if (c.status === 'unloading') {
                    record.unloading++;
                    record.gate = Math.max(record.gate, c.gateProgress ?? 0);
                }
                if (rollout) record.rollout++;
                if (c.status !== 'enroute' || rollout || !gearClear || (c.gateProgress ?? 0) > 0 || (c.prevGateProgress ?? 0) > 0) {
                    record.contact++;
                    if (c.waypointIdx === 1 && c.status === 'enroute' && movementSpeedMetres(c.vx, c.vy) > 1)
                        record.rotatingOnRunway++;
                    compareProtectedFrame(high, quiet);
                    if (c.status === 'returning') break;
                    continue;
                }
                record.airborne++;
                const active = high._airFreightCursors[0];
                const a = matrix(high.planeMesh), b = matrix(quiet.planeMesh);
                const h = layerParts(high), l = layerParts(quiet);
                compareLocalBinding(a,b,h.access,l.access,'cargo door');
                compareLocalBinding(a,b,h.landingGear,l.landingGear,'landing gear');
                if (change(a,b) < 1e-5) continue;
                assert.ok(active?.active && active.clip && frame.simTimeSec - active.since < active.clip.span);
                assert.ok(movementSpeedMetres(c.vx,c.vy) > 4, 'there are no new parking/pivot labels');
                record.ids.add(active.clip.id);
                const evidence = reached.get(active.clip.id) ?? { trigger: active.cue, visibleParts: new Set(), trace: shape(active.clip) };
                for (const part of ['control','leftControl','rightControl']) {
                    if (change(localPart(a,h[part]),localPart(b,l[part])) > angleThreshold) evidence.visibleParts.add(part);
                }
                reached.set(active.clip.id, evidence);
            }
        } finally { high.dispose(); quiet.dispose(); f.dispose(); }
        assert.ok(record.delivered && record.unloading && record.gate > .90);
        assert.ok(record.contact > 20 && record.rotatingOnRunway > 20 && record.rollout > 0 && record.airborne > 30);
        assert.ok(record.ids.size >= 8);
        summary.push({ ...record, ids: [...record.ids] });
    }
    const stats = { routes: summary.map(({ ids, ...r }) => ({ ...r, visible: ids.length })),
        distinct: reached.size, ambient: [...reached.values()].filter(e => e.trigger.startsWith('ambient:')).length };
    t.diagnostic(JSON.stringify(stats));
    assert.ok(reached.size >= 20, [...reached.keys()].join(', '));
    for (const [id, e] of reached) assert.equal(e.visibleParts.size, 3, id + ' changed all three real local control surfaces');
    assert.equal(new Set([...reached.values()].map(e => e.trace)).size, reached.size, 'no renamed, mirrored or sped-up copies');
    if (process.env.ACTION_AIR_FREIGHT_EVIDENCE) writeFileSync(process.env.ACTION_AIR_FREIGHT_EVIDENCE, JSON.stringify({
        summary, reached: Object.fromEntries([...reached].map(([id,e]) => [id,{ trigger:e.trigger, visibleParts:[...e.visibleParts] } ])),
    }, null, 2));
});

test('a real Worker presentation frame holds freight gestures at a paused clock and quiet settings restore the unaccented model', t => {
    const f=openFlight(...routes[0]), prefs=preferences(t), layer=new WebglSandboxConvoysLayer(), quiet=new WebglSandboxConvoysLayer();
    t.after(()=>{layer.dispose();quiet.dispose();f.dispose();});
    const replica=new BattlefieldSimulation({capacity:f.sim.capacity});
    const input={battlefieldSim:replica,sampleSurfaceElev:()=>.65,enabled:true,renderDt:.05,isPaused:false};
    let didPause=false;
    for (let k=0;k<105;k++) {
        f.advance(STEP);
        if (k % 2 === 0) continue;
        // Exact binary format the running Worker sends. Simulated cargo/time already went through Core.
        const { frame }=captureBattlefieldPresentation(f.sim,{includeFootpath:false});
        hydrateBattlefieldSnapshot(replica,frame);
        const copy=replica.convoys.find(c=>c.id===f.craft.id);
        assert.equal(copy.airMissionType,'hub_transfer');
        assert.equal(copy.waypointIdx,f.craft.waypointIdx);
        assert.equal(copy.z,f.craft.z);
        input.elapsedSec=replica.simTimeSec;
        prefs.civicFxQuality='high';layer.sync(input);
        prefs.civicFxQuality='low';quiet.sync(input);
        if (change(matrix(layer.planeMesh),matrix(quiet.planeMesh)) < 1e-5) continue;
        input.isPaused=true;
        prefs.civicFxQuality='high';layer.sync(input);
        prefs.civicFxQuality='low';quiet.sync(input);
        const held=matrix(layer.planeMesh);
        assert.ok(change(held,matrix(quiet.planeMesh))>1e-5);
        prefs.civicFxQuality='high';layer.sync({...input,elapsedSec:input.elapsedSec+90});
        assert.deepEqual(matrix(layer.planeMesh).elements,held.elements);
        prefs.civicFxQuality='low';layer.sync(input);
        compareProtectedFrame(layer, quiet);
        didPause=true;
        break;
    }
    assert.ok(didPause,'a visible gesture was reached in a real captured frame');
});
