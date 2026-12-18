import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PROJECTILE_KINDS as P, IMPACT_SURFACES as S } from '../../src/game/battlefield/projectiles/projectileCatalog.js';
import { applyArcadeWave, hasArcadeWave } from '../../src/game/battlefield/simulation/arcadeShockwave.js';
import { isUnitRecoveringFromImpact } from '../../src/game/battlefield/simulation/ragdollEvents.js';
import { hasMedicalMovementOverride } from '../../src/game/battlefield/simulation/medicalWounds.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';

const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.2,0.2],[0.8,0.2],[0.8,0.8],[0.2,0.8]] };
const state = { campaignMap: { regionsById: { home }, adjacencyById: {} }, worldSites: { byId: {} } };
function setup() {
    const sim = new BattlefieldSimulation({ capacity: 64, seed: 41 });
    const a = sim.registerFaction('a'), b = sim.registerFaction('b');
    sim.warMask[a] = 1 << b; sim.warMask[b] = 1 << a;
    sim._lastStateRef = state; sim.simTimeSec = 4;
    const spawn = (role, x = 0.5, factionId = 'b', eraIndex = 3) => {
        const slot = sim.spawnUnit({factionId, role, x, y: 0.5, eraIndex, exactPosition: true, campaignMap: state.campaignMap});
        assert.ok(slot >= 0); return slot;
    };
    const load = (kind = P.ARTILLERY_SHELL) => {
        const p = sim.projectiles; p.kind[0] = kind; p.factionIdx[0] = a; p.x[0] = p.originX[0] = 0.5;
        p.y[0] = p.originY[0] = 0.5; p.vx[0] = 1; p.vy[0] = 0; p.damage[0] = 3;
        p.splashRadius[0] = 0.02; p.armorPiercing[0] = 1; p.antiVehicleMult[0] = p.antiGroundMult[0] = 1;
        p.attackerIdx[0] = -1; return p;
    };
    return { sim, spawn, load };
}
for (const [name,kind] of [['boulder',P.BOULDER],['shell',P.ARTILLERY_SHELL],['missile',P.DRONE_MISSILE]]) {
    test(name + ': the direct hit pays once, distance reduces HP, allies/outside do not launch', () => {
        const {sim,spawn,load}=setup();
        const centre=spawn(R.WORKER), near=spawn(R.WORKER,0.501), far=spawn(R.WORKER,0.516), outside=spawn(R.WORKER,0.53), ally=spawn(R.WORKER,0.501,'a');
        sim._rebuildSpatialHash(); const p=load(kind); const hp0=[...sim.hp];
        p._applyHitDamage(0,centre,sim,1,false); const directHp=sim.hp[centre]; assert.ok(directHp<hp0[centre]);
        p._detonateSplash(0,sim,state,centre,false,S.UNIT);
        assert.equal(sim.hp[centre],directHp); assert.ok(isUnitRecoveringFromImpact(sim,centre));
        assert.ok(hp0[near]-sim.hp[near] > hp0[far]-sim.hp[far] && hp0[far]>sim.hp[far]);
        assert.equal(sim.hp[outside],hp0[outside]); assert.equal(sim.hp[ally],hp0[ally]);
        assert.ok(isUnitRecoveringFromImpact(sim,near)); assert.equal(isUnitRecoveringFromImpact(sim,outside),false);
        assert.equal(isUnitRecoveringFromImpact(sim,ally),false);
        assert.equal(sim.ragdollEvents.filter(e=>e.uid===sim.unitUid[centre] && !e.fatal).length,1);
    });
}
test('vehicle tiers, occupancy precedence and UID identity are simulation state, not fresh RNG', () => {
    const {sim,spawn,load}=setup(); const light=spawn(R.CHARIOT), heavy=spawn(R.TANK), towed=spawn(R.HOWITZER), mount=spawn(R.TANK,0.505,'b',1);
    const foot=spawn(R.WORKER), medium=spawn(R.AA_VEHICLE), outer=spawn(R.CHARIOT), prone=spawn(R.CIVILIAN);
    for (const slot of [heavy,towed,mount]) assert.equal(applyArcadeWave(sim,slot,0,0,0,0,0),false);
    sim.embarkedFerryId[foot]=4; assert.equal(applyArcadeWave(sim,foot,0,0,0,0,0),false);
    sim.medicalWoundsByUnit.set(prone,{uid:sim.unitUid[prone],inHospital:'home'}); assert.equal(applyArcadeWave(sim,prone,0,1,0,0,0),false);
    sim.embarkedFerryId[foot]=-1; sim.residentialVisits.set(foot,{phase:'inside'}); assert.equal(applyArcadeWave(sim,foot,0,1,0,0,0),false);
    assert.equal(applyArcadeWave(sim,light,0,0,0,0,0),true); assert.equal(applyArcadeWave(sim,medium,.4,1,0,0,0),true);
    assert.equal(applyArcadeWave(sim,outer,.7,-1,0,0,0),true);
    const entry=sim.impactRecoveryByUnit.get(light); assert.equal(entry.tier,'flip'); assert.equal(sim.impactRecoveryByUnit.get(medium).tier,'hop');
    assert.equal(sim.impactRecoveryByUnit.get(outer).tier,'rock');
    assert.equal(applyArcadeWave(sim,light,.4,1,0,0,0),false); assert.equal(sim.impactRecoveryByUnit.get(light),entry);
    assert.ok(hasMedicalMovementOverride(sim,light)); assert.equal(sim.ragdollEvents.length,0);
    const p=load(P.ARROW); assert.equal(hasArcadeWave(p,0),false); p.kind[0]=P.BOULDER;p.splashRadius[0]=0;assert.equal(hasArcadeWave(p,0),false);
});
test('vehicle snapshot/hydration, paused clock, validated landing, and stale/reused slots',()=>{
    const {sim,spawn}=setup(); const slot=spawn(R.CHARIOT); const x=sim.x[slot], y=sim.y[slot];
    assert.ok(applyArcadeWave(sim,slot,.1,1,0,0,0));
    const row=sim.impactRecoveryByUnit.get(slot); assert.ok(row.landing && row.landing[0]>x); assert.ok(isUnitRecoveringFromImpact(sim,slot));
    const copy=new BattlefieldSimulation({capacity:64}); hydrateBattlefieldSnapshot(copy,captureBattlefieldSnapshot(sim));
    assert.deepEqual(copy.impactRecoveryByUnit.get(slot),row); assert.equal(copy.simTimeSec,sim.simTimeSec);
    assert.ok(isUnitRecoveringFromImpact(copy,slot)); assert.equal(copy.x[slot],x); assert.equal(copy.y[slot],y);
    copy.simTimeSec=row.untilSec;assert.equal(isUnitRecoveringFromImpact(copy,slot),false);
    assert.ok(Math.abs(copy.x[slot]-row.landing[0])<1e-6); assert.equal(copy.prevX[slot],copy.x[slot]);
    sim.unitUid[slot]++; sim.simTimeSec=row.untilSec+1; assert.equal(isUnitRecoveringFromImpact(sim,slot),false);assert.equal(sim.x[slot],x);
    sim._lastStateRef=null;assert.ok(applyArcadeWave(sim,slot,0,1,0,0,0));assert.equal(sim.impactRecoveryByUnit.get(slot).landing,null);
    sim.impactRecoveryByUnit.clear();sim._lastStateRef=state;sim.x[slot]=0.999999;assert.ok(applyArcadeWave(sim,slot,0,1,0,0,0));assert.equal(sim.impactRecoveryByUnit.get(slot).landing,null);
});

test('repeat splash commits both HP changes but does not stack movement or settle the same landing twice', () => {
    const { sim, spawn, load } = setup();
    const slot = spawn(R.CHARIOT, 0.502);
    const fromX = sim.x[slot];
    sim._rebuildSpatialHash();
    const p = load();
    const originalHp = sim.hp[slot];
    p._detonateSplash(0, sim, state, -1, false, S.TERRAIN);
    const hpAfterFirst = sim.hp[slot];
    const row = sim.impactRecoveryByUnit.get(slot);
    assert.ok(row?.landing && row.landing[0] > fromX);
    assert.ok(hpAfterFirst < originalHp);
    assert.equal(sim.knockbackX[slot], 0);

    // A second independent detonation through the same damage entry, before
    // the game clock reaches the first recovery's landing time.
    sim.simTimeSec = 4.2;
    p._detonateSplash(0, sim, state, -1, false, S.TERRAIN);
    assert.ok(sim.hp[slot] < hpAfterFirst && sim.alive[slot]);
    assert.equal(sim.impactRecoveryByUnit.get(slot), row);
    assert.equal(sim.x[slot], fromX);
    assert.equal(sim.knockbackX[slot], 0);
    assert.equal(sim.knockbackY[slot], 0);

    sim.simTimeSec = row.untilSec;
    assert.equal(isUnitRecoveringFromImpact(sim, slot), false);
    const completedX = sim.x[slot];
    assert.ok(Math.abs(completedX - row.landing[0]) < 1e-6);
    assert.equal(sim.prevX[slot], completedX);
    assert.equal(sim.knockbackX[slot], 0);
    assert.equal(sim.knockbackY[slot], 0);
    assert.equal(isUnitRecoveringFromImpact(sim, slot), false);
    assert.equal(sim.x[slot], completedX);
    assert.equal(sim.impactRecoveryByUnit.has(slot), false);

    // Once settled, a fresh gameplay hit can start a new recovery.
    p.x[0] = sim.x[slot] - 0.002;
    sim._rebuildSpatialHash();
    p._detonateSplash(0, sim, state, -1, false, S.TERRAIN);
    assert.notEqual(sim.impactRecoveryByUnit.get(slot), row);
    assert.ok(isUnitRecoveringFromImpact(sim, slot));
});

test('expiry consumes stale vehicle motion even for a recovery without a landing; never alters a reused slot', () => {
    const { sim, spawn } = setup();
    const slot = spawn(R.CHARIOT);
    const x = sim.x[slot];
    assert.ok(applyArcadeWave(sim, slot, 0.7, 1, 0, 0, 0));
    const row = sim.impactRecoveryByUnit.get(slot);
    assert.equal(row.landing, null);
    // Simulates a v1 save that already captured an in-flight residual.
    sim.vx[slot] = 0.012;
    sim.knockbackY[slot] = -0.005;
    sim.simTimeSec = row.untilSec;
    assert.equal(isUnitRecoveringFromImpact(sim, slot), false);
    assert.equal(sim.x[slot], x);
    assert.equal(sim.vx[slot], 0);
    assert.equal(sim.knockbackY[slot], 0);

    sim.impactRecoveryByUnit.set(slot, row);
    sim.unitUid[slot] += 1;
    sim.vx[slot] = 0.02;
    sim.knockbackY[slot] = 0.002;
    const detached = [sim.vx[slot], sim.knockbackY[slot]];
    assert.equal(isUnitRecoveringFromImpact(sim, slot), false);
    assert.deepEqual([sim.vx[slot], sim.knockbackY[slot]], detached);
});
