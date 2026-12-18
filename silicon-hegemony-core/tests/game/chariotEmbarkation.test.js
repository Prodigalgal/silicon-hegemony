import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PLANE_WIDTH_METRES as W, PLANE_HEIGHT_METRES as H } from '../../src/game/battlefield/navigation/planarCourse.js';
import { attachGroundEquipmentCrew, describeEquipmentCrew, detachEquipmentCrew, equipmentLacksCrew,
    stepEquipmentCrews } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { CHARIOT_DECKS } from '../../src/game/battlefield/logistics/chariotDeck.js';

function fixture(era, yaw) {
    const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
    const state = { campaignMap: { regionsById: { home }, adjacencyById: {} }, worldSites: { byId: {} },
        factions: { red: { id: 'red', era: { index: era } } } };
    const sim = new BattlefieldSimulation({ seed: 48, capacity: 16 });
    const make = (role, side, fore) => sim.spawnUnit({ role, eraIndex: era, factionId: 'red', exactPosition: true,
        x: 0.5 + (Math.cos(yaw) * side + Math.sin(yaw) * fore) / W,
        y: 0.5 + (Math.cos(yaw) * fore - Math.sin(yaw) * side) / H });
    const driver = make(R.RIFLEMAN, -0.38, -4.3);
    const car = make(R.CHARIOT, 0, 0);
    const passenger = make(R.ARCHER, 0.4, -6.1);
    sim.yaw[car] = sim.prevYaw[car] = yaw;
    sim._rebuildSpatialHash();
    sim._syncSiteSpatialCache(state);
    attachGroundEquipmentCrew(sim, car, null);
    return { sim, state, car, driver, passenger };
}

function tick(sim, state) {
    sim.simTimeSec += dt;
    stepEquipmentCrews(sim, state, dt);
    sim._resolveSolidCollisions(state);
}

test('战车被移走后必须重新接近，登车途中不会隔空跟随', () => {
    for (const era of [0, 1]) {
        const { sim, state, car, driver } = fixture(era, 0);
        const crew = sim.equipmentCrews.get(car);
        for (let n = 0; n < 140 && !(crew.members[0]?.progress >= 0.45); n++) tick(sim, state);
        assert.equal(crew.members[0].phase, 'mounting');
        const x = sim.x[driver];
        sim.x[car] += 10 / W;
        tick(sim, state);
        assert.equal(crew.members[0], null);
        assert.equal(sim.equipmentCrewByUnit.has(driver), false);
        assert.equal(sim.embarkedFerryId[driver], -1);
        assert.ok(Math.abs(sim.x[driver] - x) * W < 0.05);
        for (let n = 0; n < 300 && equipmentLacksCrew(sim, car); n++) tick(sim, state);
        assert.ok(!equipmentLacksCrew(sim, car));
    }
});

test('两代战车从尾板分侧上车，半途存读档后仍须两人实际就位', () => {
    for (const era of [0, 1]) for (const yaw of [0, 1.71, -3.02]) {
        const { sim, state, car, driver, passenger } = fixture(era, yaw);
        const deck = CHARIOT_DECKS[era];
        let restored = null, single = 0;
        const elapsed = [0, 0];
        const members = sim.equipmentCrews.get(car).members;
        for (let n = 0; n < 170 && equipmentLacksCrew(sim, car); n++) {
            tick(sim, state);
            if (restored) {
                tick(restored, state);
                assert.deepEqual(describeEquipmentCrew(restored, car), describeEquipmentCrew(sim, car));
                for (const id of [driver, passenger]) assert.deepEqual([sim.x[id], sim.y[id]], [restored.x[id], restored.y[id]]);
            }
            for (const member of members) {
                assert.ok(member);
                const { seat, index, phase } = member;
                if (phase === 'approach') continue;
                const x = (sim.x[index] - sim.x[car]) * W, z = (sim.y[index] - sim.y[car]) * H;
                const side = x * Math.cos(yaw) - z * Math.sin(yaw);
                const fore = x * Math.sin(yaw) + z * Math.cos(yaw);
                assert.ok(Math.abs(side - (seat === 0 ? -1 : 1) * deck.stance) < 0.002);
                if (phase === 'mounting') {
                    if (!elapsed[seat]) assert.ok(Math.abs(fore - deck.approach) < 0.002);
                    if (member.stowProgress < 1) {
                        assert.equal(member.progress, 0);
                        assert.ok(Math.abs(fore - deck.approach) < 0.002);
                        assert.equal(sim.vx[index], 0);
                        assert.equal(sim.vy[index], 0);
                    }
                    assert.ok(fore >= deck.approach - 0.002 && fore <= deck.fore + 0.002);
                    assert.equal(sim.embarkedFerryId[index], -1);
                    elapsed[seat] += dt;
                } else {
                    assert.ok(Math.abs(fore - deck.fore) < 0.002);
                    assert.equal(sim.embarkedFerryId[index], sim.equipmentCrews.get(car).cabinId);
                }
            }
            if (describeEquipmentCrew(sim, car).aboard === 1) {
                single++;
                assert.equal(equipmentLacksCrew(sim, car), true);
            }
            if (!restored && (era ? members[0].progress >= 0.53 : members[0].stowProgress >= 0.4)) {
                restored = new BattlefieldSimulation({ seed: 48, capacity: 16 });
                hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
                restored._syncSiteSpatialCache(state);
            }
        }
        assert.ok(restored && single > 0 && elapsed.every(sec => sec >= deck.duration + deck.stowSeconds - 0.001));
        assert.deepEqual(members.map(member => member.index), [driver, passenger]);
        assert.equal(equipmentLacksCrew(sim, car), false);
        detachEquipmentCrew(sim, state, car);
        for (const id of [driver, passenger]) {
            assert.equal(sim.embarkedFerryId[id], -1);
            assert.ok(!sim.equipmentCrewByUnit.has(id));
        }
    }
});
