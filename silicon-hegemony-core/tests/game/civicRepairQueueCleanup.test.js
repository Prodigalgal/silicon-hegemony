import assert from 'node:assert/strict';
import test from 'node:test';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getAssignedMechanic } from '../../src/game/battlefield/simulation/repairDamage.js';
import { stepRepairService } from '../../src/game/battlefield/simulation/repairService.js';

// Queue-only fixtures. No vehicle is spawned and no damage/repair operation is performed.
const fixture = (job, technician = null) => ({
    simTimeSec: 20, alive: Uint8Array.of(Number(Boolean(technician)), 0),
    role: Uint8Array.of(ROLE.REPAIR_TECHNICIAN, 0), unitUid: Uint32Array.of(310, 0),
    repairTechnicians: technician ? new Map([[0, technician]]) : new Map(),
    groundRepairByVehicle: new Map([[1, { uid: 17, factionIdx: 0, ...job }]]),
    _repairSurveyAt: 999, _workshopStaffAt: 999,
});
const tick = sim => stepRepairService(sim, {}, .05, true);

test('a nonexistent subject drops its unassigned queue ticket without dereferencing an empty mechanic', () => {
    for (const empty of [{}, { mechanic: null, mechanicUid: null }, { mechanic: 0 }]) {
        const sim = fixture({ phase: 'awaiting', ...empty });
        tick(sim);
        assert.equal(sim.groundRepairByVehicle.size, 0);
        assert.equal(sim.repairTechnicians.size, 0);
        tick(sim);
        assert.equal(sim.groundRepairByVehicle.size, 0);
    }
});

test('cleanup releases a surviving matching technician once, without charging or refunding any other kit', () => {
    for (const reserved of [true, false]) {
        const tech = { uid: 310, kits: 2, target: 1, path: {} };
        const sim = fixture({ phase: 'field', kitReserved: reserved, mechanic: 0, mechanicUid: 310 }, tech);
        tick(sim);
        assert.deepEqual(tech, { uid: 310, kits: reserved ? 3 : 2, target: null, path: null });
        assert.equal(sim.groundRepairByVehicle.size, 0);
        tick(sim);
        assert.equal(tech.kits, reserved ? 3 : 2);
    }
});

test('a reused technician slot and a mismatched target keep their own current assignment, path and kits', () => {
    for (const [ticketUid, target] of [[220, 1], [310, 2]]) {
        const tech = { uid: 310, kits: 2, target, path: { id: 'live' } };
        const sim = fixture({ phase: 'field', kitReserved: true, mechanic: 0, mechanicUid: ticketUid }, tech);
        tick(sim);
        assert.deepEqual(tech, { uid: 310, kits: 2, target, path: { id: 'live' } });
        assert.equal(sim.groundRepairByVehicle.size, 0);
    }
});

test('the shared lookup returns null for missing or partial assignment and preserves a valid link', () => {
    const matching = { uid: 310, target: 1 };
    const sim = {
        alive: Uint8Array.of(1, 1), factionIdx: Uint8Array.of(0, 0),
        unitUid: Uint32Array.of(310, 17), repairTechnicians: new Map(),
    };
    const ticket = { uid: 17, mechanic: 0, mechanicUid: 310 };
    assert.equal(getAssignedMechanic(sim, 1, ticket), null);
    assert.equal(getAssignedMechanic(sim, 1, { uid: 17, mechanic: 0 }), null);
    sim.repairTechnicians.set(0, matching);
    assert.equal(getAssignedMechanic(sim, 1, ticket), matching);
});
