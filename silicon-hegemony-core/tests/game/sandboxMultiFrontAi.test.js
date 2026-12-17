import test from 'node:test';
import assert from 'node:assert/strict';

import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { assessFactionStrategicSituation, SANDBOX_POSTURES } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { stepTacticalDoctrineCoordinator } from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';

const OWN = 'faction_1';
const STRONG = 'faction_2';
const WEAK = 'faction_3';

function createBattlefield() {
    const regionsById = {
        land: {
            id: 'land',
            terrain: 'PLAINS',
            planeX: 0.5,
            planeY: 0.5,
            polygon: [[0.02, 0.02], [0.98, 0.02], [0.98, 0.98], [0.02, 0.98]],
        },
    };
    const state = {
        simulationTimeMs: 3000,
        totalWarSandbox: {},
        campaignMap: { regionIds: ['land'], regionsById },
        factions: {
            [OWN]: { name: '守方', commanderName: 'Defensive Schemer', era: { index: 3 } },
            [STRONG]: { name: '东线', isHuman: true, era: { index: 3 } },
            [WEAK]: { name: '西线', isHuman: true, era: { index: 3 } },
        },
        worldSites: { byId: {} },
    };
    for (const [factionId, planeX] of [[OWN, 0.5], [STRONG, 0.75], [WEAK, 0.25]]) {
        state.worldSites.byId[factionId] = {
            id: factionId,
            ownerFactionId: factionId,
            kind: WORLD_SITE_KINDS.CITY,
            status: 'operational',
            planeX,
            planeY: 0.5,
        };
    }
    return { state, sim: new BattlefieldSimulation({ seed: 389 }) };
}

function spawnRifles(state, sim, factionId, count) {
    const x = state.worldSites.byId[factionId].planeX;
    for (let i = 0; i < count; i += 1) {
        const spawned = sim.spawnUnit({
            factionId,
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x,
            y: 0.5,
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        assert.ok(spawned >= 0);
    }
}

function assess(state, sim) {
    return assessFactionStrategicSituation(state, OWN, sim.buildSummarySnapshot(), sim, {
        includeDirectives: false,
        includeCitySpot: false,
    });
}

test('弱敌加入后仍按全部敌方战力判断休整与防守方向', () => {
    const { state, sim } = createBattlefield();
    spawnRifles(state, sim, OWN, 40);
    spawnRifles(state, sim, STRONG, 160);
    spawnRifles(state, sim, WEAK, 10);

    escalateHostilitiesToWar(state, OWN, STRONG);
    const single = assess(state, sim);
    assert.equal(single.posture, SANDBOX_POSTURES.RECOVERY);
    assert.equal(single.warPowerRatio, 0.25);
    assert.deepEqual(single.priorityTargets.map((target) => target.siteId), [STRONG]);
    assert.equal(single.priorityTargets[0].reserveLooseUnits, undefined);

    escalateHostilitiesToWar(state, OWN, WEAK);
    const multi = assess(state, sim);
    assert.equal(multi.bestWarRatio, 4);
    assert.ok(multi.warPowerRatio < single.warPowerRatio);
    assert.equal(multi.posture, SANDBOX_POSTURES.RECOVERY);
    assert.equal(multi.nearestRival.factionId, STRONG);
    assert.deepEqual(multi.priorityTargets, []);

    sim.simTimeSec = 3;
    stepTacticalDoctrineCoordinator(sim, state);
    assert.ok(sim.buildSummarySnapshot().corps.every((corps) => corps.orderType !== 'assault'));
});

test('多线协同只打有余力的西线，真实征召后东线守军与后备兵力仍在岗', () => {
    const { state, sim } = createBattlefield();
    spawnRifles(state, sim, OWN, 105);
    spawnRifles(state, sim, STRONG, 100);
    spawnRifles(state, sim, WEAK, 20);
    escalateHostilitiesToWar(state, OWN, STRONG);
    escalateHostilitiesToWar(state, OWN, WEAK);

    const guard = sim.issueGarrisonLineOrder(state, OWN, 0.60, 0.47, 0.60, 0.53, { forceRatio: 0.20 });
    assert.ok(guard.ok, guard.error);
    const guardMembers = Array.from(sim.corpsId.keys()).filter((idx) => sim.alive[idx] && sim.corpsId[idx] === guard.corpsId);
    for (const idx of guardMembers) {
        sim.x[idx] = sim.homeX[idx];
        sim.y[idx] = sim.homeY[idx];
    }
    const situation = assess(state, sim);
    assert.equal(situation.posture, SANDBOX_POSTURES.COUNTER_ATTACK);
    assert.deepEqual(situation.priorityTargets.map((target) => target.siteId), [WEAK]);
    const [target] = situation.priorityTargets;
    assert.ok(target.reserveLooseUnits > 0);

    sim.simTimeSec = 3;
    stepTacticalDoctrineCoordinator(sim, state);
    const after = sim.buildSummarySnapshot();
    const [strike] = after.corps.filter((corps) => corps.orderType === 'assault');
    assert.ok(strike);
    assert.ok(Math.hypot(strike.targetX - target.pos[0], strike.targetY - target.pos[1]) < 0.02);
    assert.ok(strike.unitCount >= target.minimumAssaultUnits);
    assert.ok(after.factionTotals[OWN].availableAssaultUnits >= target.reserveLooseUnits);
    assert.ok(guardMembers.every((idx) => sim.corpsId[idx] === guard.corpsId));

    const retry = sim.issueAssaultOrder(state, OWN, ...target.pos, {
        reserveLooseUnits: target.reserveLooseUnits,
        minimumAssaultUnits: target.minimumAssaultUnits,
    });
    assert.equal(retry.reason, 'frontline_reserve_required');
    assert.equal(sim.buildSummarySnapshot(), after);
});

test('多线征召上限也约束各兵种优先配额', () => {
    const { state, sim } = createBattlefield();
    const mix = [
        BATTLEFIELD_ROLES.TANK,
        BATTLEFIELD_ROLES.ARTILLERY,
        BATTLEFIELD_ROLES.AA_VEHICLE,
        BATTLEFIELD_ROLES.SAM_VEHICLE,
        BATTLEFIELD_ROLES.ROCKET_TROOPER,
        BATTLEFIELD_ROLES.VANGUARD,
        BATTLEFIELD_ROLES.MG_TROOPER,
        BATTLEFIELD_ROLES.MG_TROOPER,
    ];
    for (const role of [...mix, ...mix]) {
        assert.ok(sim.spawnUnit({ factionId: OWN, role, x: 0.5, y: 0.5, eraIndex: 3, campaignMap: state.campaignMap }) >= 0);
    }

    const result = sim.issueAssaultOrder(state, OWN, 0.25, 0.5, {
        forceRatio: 0.9,
        reserveLooseUnits: 8,
        minimumAssaultUnits: 8,
    });
    assert.ok(result.ok, result.error);
    assert.equal(sim.buildSummarySnapshot().factionTotals[OWN].availableAssaultUnits, 8);
    assert.equal(result.recruitedCount, 8);
    assert.equal(sim.activeCount, 16);
});
