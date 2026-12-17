import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { stepEquipmentCrews } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { assignTransportCrew, waitForTransportCrew } from '../../src/game/battlefield/logistics/transportCrew.js';
import { CART_BENCH } from '../../src/game/battlefield/logistics/cartBench.js';
import { METRES_PER_WORLD_UNIT } from '../../src/game/physicalScale.js';

const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
const state = { pixelSandboxEnabled: true, campaignMap: { regionsById: { home }, adjacencyById: {} },
    worldSites: { byId: {} }, factions: { blue: { id: 'blue', era: { index: 1 } } } };

function fixture(eraIndex, side, yaw, purpose) {
    const sim = new BattlefieldSimulation({ capacity: 16, seed: 55 });
    sim.seeded = true;
    const index = sim.spawnUnit({ role: eraIndex ? R.WORKER : R.CIVILIAN, eraIndex, factionId: 'blue',
        x: 0.5 + (side * 5 * Math.cos(yaw) - 1.7 * Math.sin(yaw)) / W,
        y: 0.5 + (-side * 5 * Math.sin(yaw) - 1.7 * Math.cos(yaw)) / H, exactPosition: true });
    const c = { id: 9, x: 0.5, y: 0.5, yaw, mode: 'road', eraIndex, purpose, status: 'enroute',
        factionId: 'blue', factionIdx: sim.factionIdx[index] };
    sim.convoys.push(c);
    assignTransportCrew(sim, c, true, null);
    sim._syncSiteSpatialCache(state);
    sim._rebuildSpatialHash();
    return { sim, c, index };
}

function tick(sim) {
    sim.simTimeSec += dt;
    stepEquipmentCrews(sim, state, dt);
    return !waitForTransportCrew(sim, state, sim.convoys[0]);
}

for (const era of [0, 1]) test('车夫从可达的一侧上车，存档中途恢复后本人接缰才准动车，时代 ' + era, () => {
    for (const side of [-1, 1]) for (const yaw of [0, 1.24, -2.56]) for (const purpose of ['transfer', 'road_troops']) {
        let { sim, c, index } = fixture(era, side, yaw, purpose);
        const uid = sim.unitUid[index];
        let boarded = 0, restored = false;
        for (let step = 0; step < 280; step++) {
            const dx = sim.x[index], dy = sim.y[index];
            const ready = tick(sim);
            const crew = sim.equipmentCrews.get(c.crewKey);
            const driver = crew.members[0];
            assert.equal(driver?.uid, uid);
            assert.equal(crew.entrySide, side);
            assert.equal(sim.equipmentCrewByUnit.get(index), driver);
            assert.ok(Math.hypot((sim.x[index] - dx) * W, (sim.y[index] - dy) * H) < dt * 4.1);
            if (driver.phase === 'mounting' || ready) boarded += dt;
            if (ready) {
                assert.equal(sim.embarkedFerryId[index], crew.cabinId);
                assert.ok(boarded >= CART_BENCH.seconds && boarded <= CART_BENCH.seconds + 2 * dt);
                break;
            }
            assert.equal(sim.embarkedFerryId[index], -1);
            if (!restored && driver.progress > 0.42) {
                const copy = new BattlefieldSimulation({ seed: 11, capacity: sim.capacity });
                hydrateBattlefieldSnapshot(copy, captureBattlefieldSnapshot(sim));
                sim = copy;
                c = sim.convoys[0];
                restored = true;
            }
        }
        assert.ok(restored);
        c.yaw += 0.6;
        c.x += 1.35 / W;
        assert.ok(tick(sim));
        const crew = sim.equipmentCrews.get(c.crewKey);
        const seat = CART_BENCH.seatZ * crew.cartScale * METRES_PER_WORLD_UNIT;
        assert.ok(Math.abs((sim.x[index] - c.x) * W - Math.sin(c.yaw) * seat) < 0.004);
        assert.ok(Math.abs((sim.y[index] - c.y) * H - Math.cos(c.yaw) * seat) < 0.004);
    }
});

test('车夫未接缰时移动车身会释放旧站位，再从当前位置征召', () => {
    const { sim, c, index } = fixture(0, -1, 0, 'transfer');
    for (let i = 0; i < 160 && !(sim.equipmentCrewByUnit.get(index)?.progress > 0.36); i++) tick(sim);
    assert.equal(sim.equipmentCrewByUnit.get(index)?.phase, 'mounting');
    const x = sim.x[index];
    c.x -= 8 / W;
    assert.ok(!tick(sim));
    assert.equal(sim.x[index], x);
    assert.equal(sim.equipmentCrewByUnit.has(index), false);
    for (let i = 0; i < 300 && !tick(sim); i++);
    assert.equal(sim.equipmentCrewByUnit.get(index)?.phase, 'seated');
});
