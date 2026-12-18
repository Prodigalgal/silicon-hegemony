import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT as dt } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { LEG_JOINT } from '../../src/assets/rig/bipedAnatomy.js';
import { evaluatePlantedLeg } from '../../src/assets/rig/bipedFootIK.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { assignTransportCrew, waitForTransportCrew } from '@silicon-hegemony/core/game/battlefield/logistics/transportCrew.js';
import { CART_BENCH } from '@silicon-hegemony/core/game/battlefield/logistics/cartBench.js';
import { stepEquipmentCrews } from '@silicon-hegemony/core/game/battlefield/simulation/equipmentCrew.js';
import { driverGrips } from '../../src/assets/animation/cartBoarding.js';
function soleAt(b, j, side, matrix) {
    const leg = b.legs[side];
    const attr = side ? b.rightFootAttr : b.leftFootAttr;
    const point = evaluatePlantedLeg([leg.ankle[0], leg.sole, leg.ankle[2]], leg.hip, [...leg.ankle, LEG_JOINT.BOOT],
        leg.hip[1] - leg.knee, attr.array.subarray(j * 4, j * 4 + 4), b.rigStateAttr.array[4 * j + 2 + side],
        new Vector3().setFromMatrixScale(matrix).toArray());
    return new Vector3(...point).applyMatrix4(matrix);
}

const slope = (x, y) => (x - 0.5) * W * 0.06 + (y - 0.5) * H * 0.084;

const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
const state = { campaignMap: { regionsById: { home }, adjacencyById: {} }, worldSites: { byId: {} } };

for (const era of [0, 1]) test('横纵坡上的马车，车夫保留本人外观，踩踏板并双手接缰，时代 ' + era, t => {
    const traffic = new WebglSandboxConvoysLayer(), layer = new WebglVoxelUnitsLayer();
    t.after(() => { layer.dispose(); traffic.dispose(); });
    const sim = new BattlefieldSimulation({ seed: 4, capacity: 12 });
    const role = era ? R.WORKER : R.CIVILIAN;
    const i = sim.spawnUnit({ role, factionId: 'blue', eraIndex: era, exactPosition: true,
        x: 0.5 + (era ? 3 : -3) * m / W, y: 0.5 });
    const c = { id: 5, x: 0.5, y: 0.5, yaw: 0.21, factionId: 'blue', factionIdx: sim.factionIdx[i],
        mode: 'road', status: 'enroute', purpose: era ? 'road_troops' : 'transfer', eraIndex: era };
    sim.convoys.push(c);
    assignTransportCrew(sim, c, true, null);
    sim._rebuildSpatialHash();
    const crew = sim.equipmentCrews.get(c.crewKey);
    const bucket = layer.ensureUnitEraBucket(role, era);
    const config = { battlefieldSim: sim, enabled: true, sampleSurfaceElev: slope, detailScale: 3, renderDt: dt };
    const matrix = new Matrix4(), chassis = new Matrix4(), hands = [new Vector3(), new Vector3()];
    let grip = 0, shoe = 0, stepError = 0, seated = 0, steps = 0, jump = 0, prev;
    for (let j = 0; j < 250 && seated < 35; j++) {
        sim.simTimeSec += dt;
        sim.prevX[i] = sim.x[i];
        sim.prevY[i] = sim.y[i];
        sim.prevYaw[i] = sim.yaw[i];
        stepEquipmentCrews(sim, state, dt);
        if (!waitForTransportCrew(sim, state, c)) {
            c.prevYaw = c.yaw;
            c.prevY = c.y;
            c.y += 0.095 * m / H;
            c.yaw += 0.023;
            c.moveSpeedRatio = 0.78;
            c.prevWheelAngle = c.wheelAngle ?? 0;
            c.wheelAngle = c.prevWheelAngle + 0.19;
            seated++;
        }
        sim.accumulatorSec = 0.68 * dt;
        traffic.sync(config);
        layer.sync(config);
        const driver = crew.members[0];
        assert.ok(driver);
        if (driver.phase === 'approach') continue;
        assert.equal(bucket.liveCount, 1);
        assert.equal(bucket.unitUids[0], driver.uid);
        bucket.hullMesh.getMatrixAt(0, matrix);
        traffic.cartMesh.getMatrixAt(0, chassis);
        const anim = traffic._cartAnimAttr.array;
        assert.ok(anim[2] >= 2, 'hide built-in driver');
        const p = new Vector3().setFromMatrixPosition(matrix);
        if (prev) jump = Math.max(jump, p.distanceTo(prev) / m);
        prev = p;
        if (!seated && driver.progress > 0.53 && driver.progress < 0.55) {
            for (const hand of [0, 1]) {
                const boot = soleAt(bucket, 0, hand, matrix).applyMatrix4(chassis.clone().invert());
                stepError = Math.max(stepError, Math.abs(boot.y - CART_BENCH.stepY) * crew.cartScale / m);
                steps++;
            }
        }
        if (!seated) continue;
        assert.ok(sampleHandPositions(bucket, 0, sim.simTimeSec, ...hands));
        for (const k of [0, 1]) {
            const target = new Vector3();
            driverGrips(target, null, 0, { t: 1, scale: 1, side: crew.entrySide, anim }, k);
            grip = Math.max(grip, hands[k].distanceTo(target.applyMatrix4(chassis)) / m);
            const foot = new Vector3((k ? 1 : -1) * 0.061, CART_BENCH.footY, CART_BENCH.footZ).applyMatrix4(chassis);
            shoe = Math.max(shoe, soleAt(bucket, 0, k, matrix).distanceTo(foot) / m);
        }
    }
    t.diagnostic(JSON.stringify({ grip, shoe, stepError, jump, steps, seated }));
    assert.ok(steps && seated === 35);
    assert.ok(grip < 0.03 && shoe < 0.025 && stepError < 0.04 && jump < 0.16);
});
