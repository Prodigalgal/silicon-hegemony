// node scripts/measure-economy.mjs HARBOR-04 modern 2 3300
// Pin the map, crisis clock and local AI. Only the simulation clock advances.
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../src/game/battlefield/battlefieldRegistry.js';
import { createLocalRuleCommandDecision } from '../src/game/localCommandPlanner.js';
import { getFactionVehicleAvailability } from '../src/game/battlefield/transportFleet.js';
import { UNIT_ORDER_MODES as MODE } from '../src/game/battlefield/battlefieldCatalog.js';
import { getVehicleFuelCapacity } from '../src/game/battlefield/logistics/unitFieldSupplies.js';

const [mapSeed = 'HARBOR-04', startingEra = 'modern', players = '2', seconds = '3300', clock = '20261214'] = process.argv.slice(2);
const names = ['Amber', 'Blue', 'Copper', 'Pearl', 'Green', 'Red', 'Indigo', 'Clay'];
assert.ok(Number.isInteger(+players) && +players >= 2 && +players <= names.length);
assert.ok(Number.isInteger(+seconds) && +seconds >= 10 && +seconds % 10 === 0);
assert.ok(Number.isSafeInteger(+clock) && +clock > 0);
const engine = new RealtimeSimulationEngine();
const raw = buildProceduralCampaignGameState(names.slice(0, +players).map(name => ({ name, isHuman: false })),
    { pixelSandbox: true, startingEra, frontierFounding: true, mapSeed });
raw.turnSeed = +clock;
raw.battlefieldSessionId = 'bf_opening_A1';
let state = engine.initializeState(raw);
const sim = getBattlefieldSimulation(state.battlefieldSessionId);
const ids = Object.keys(state.factions);
const important = ['food', 'fuel', 'industrial_materials', 'power', 'metal'];
const projects = new Map();
const trips = new Map();
const results = new Map(ids.map(id => [id, {
    minimum: {}, emptySeconds: {}, completed: [], slowest: null, firstWar: null, firstVehicle: null,
    fuelAtFirstWar: null, patrolSecondsOnLowFuel: 0, orderedSecondsOnLowFuel: 0,
}]));
const round = n => Math.round(n * 100) / 100;

function sample(t) {
    const summary = sim.buildSummarySnapshot().factionTotals;
    for (const id of ids) {
        const faction = summary[id];
        if (faction) assert.equal(faction.grainHarvested, faction.grainStored + faction.grainLost + faction.grainInTransit, 'grain ledger ' + id);
        const row = results.get(id);
        const town = Object.values(state.totalWarSandbox.settlements.byId).find(s => s.factionId === id);
        if (!town) continue;
        for (const key of important) {
            const amount = town.storage[key];
            assert.ok(Number.isFinite(amount) && amount >= -1e-6, id + ' invalid ' + key);
            row.minimum[key] = Math.min(row.minimum[key] ?? Infinity, round(amount));
            if (amount < 0.01 && t > 0) row.emptySeconds[key] = (row.emptySeconds[key] || 0) + 10;
        }
        const fidx = sim.factionIdxById.get(id);
        if (sim.warMask[fidx] && row.firstWar == null) {
            row.firstWar = t;
            row.fuelAtFirstWar = round(town.storage.fuel);
        }
        const vehicles = getFactionVehicleAvailability(sim, id, 'road');
        if (vehicles.total && row.firstVehicle == null) row.firstVehicle = t;
        if (town.storage.fuel < 32) {
            for (let a = 0; a < sim.aliveListLen; a++) {
                const i = sim.aliveIndices[a];
                if (sim.factionIdx[i] !== fidx || !getVehicleFuelCapacity(sim.role[i], sim.unitEra[i])) continue;
                if (Math.hypot(sim.vx[i], sim.vy[i]) < 0.00001) continue;
                if (sim.orderMode[i] === MODE.LOOSE_PATROL || sim.orderMode[i] === MODE.GARRISON_LINE) row.patrolSecondsOnLowFuel += 10;
                else row.orderedSecondsOnLowFuel += 10;
            }
        }
        if (t % 900 === 0 || t === +seconds) console.log(t, id, ...important.map(k => round(town.storage[k])), 'vehicles', vehicles.total);
    }
    for (const site of Object.values(state.worldSites.byId)) {
        if (!results.has(site.ownerFactionId) || site.kind === 'farmland' || !(site.builtAtMs > 0)) continue;
        const previous = projects.get(site.id);
        const project = previous?.since === site.builtAtMs ? previous : { since: site.builtAtMs, start: t, kind: site.kind };
        projects.set(site.id, project);
        if (site.status !== 'operational' || project.done != null) continue;
        project.done = t;
        const row = results.get(site.ownerFactionId);
        const duration = t - project.start;
        row.completed.push(site.kind + '@' + t + '(' + duration + ')');
        if (!row.slowest || row.slowest.duration < duration) row.slowest = { kind: site.kind, duration };
    }
}

console.log({ mapSeed, startingEra, players, seconds, clock }, important);
try {
    for (let step = 0; step <= +seconds * 4; step++) {
        if (step % 40 === 0) sample(step / 4);
        if (step === +seconds * 4) break;
        if (step % 4 === 0) {
            for (const id of ids) {
                if ((state.aiStates[id]?.cooldownUntilMs ?? 0) > state.simulationTimeMs) continue;
                state = engine.submitAiDecision(state, id, createLocalRuleCommandDecision(id, state), { source: 'local_rule' });
            }
            for (const c of sim.convoys) {
                if (!c.shipment?.constructionSiteId) continue;
                const trip = trips.get(c.id) ?? { id: c.id, faction: c.factionId, start: step / 4, stages: {} };
                trip.stages[c.status] ??= step / 4;
                trips.set(c.id, trip);
            }
        }
        state = engine.advanceSimulation(state, 250);
    }
    for (const [id, row] of results) {
        const active = Object.values(state.worldSites.byId).filter(s => s.ownerFactionId === id && s.status === 'constructing');
        row.active = active.map(s => [s.kind, s.buildProgress, s.materialsDelivered, s.materialsRequired]);
        row.roadJobs = [...trips.values()].filter(job => job.faction === id).map(job => {
            const receipt = sim.settlementShipmentHistory?.[id]?.find(h => h.convoyId === job.id);
            return [job.id, receipt?.status ?? 'unsettled', receipt?.reason ?? '', job.stages];
        });
        console.log(id, JSON.stringify(row));
    }
} finally {
    disposeBattlefieldSimulation(state.battlefieldSessionId);
}
