import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { createIndustrySiteBundle } from '../../src/map-webgl3d/models/industrySiteModels.js';
import { civicIndustryDisplayState, civicIndustryPose } from '../../src/map-webgl3d/sites/webglCivicIndustry.js';
import { disposeMedicalOffloadSigns, syncMedicalOffloadSigns } from '../../src/map-webgl3d/units/webglMedicalOffloadSigns.js';

const actor = 'faction_1', region = 'one';
const site = (kind, more = {}) => ({ id: kind, kind, regionId: region,
    ownerFactionId: actor, status: 'operational', hp: 120, maxHp: 120, buildProgress: 1, ...more });
const scene = () => {
    const byId = {
        rail: site('rail_works', { status: 'constructing', buildProgress: .41 }),
        smelter: site('smelter'), machine: site('machine_works'),
    };
    return { pixelSandboxEnabled: true, worldSites: { byId }, territories: { [region]: { owner: actor } },
        factions: { [actor]: { era: { index: 2 }, industryResearchIds: ['ind_high_pressure_rail'] } },
        totalWarSandbox: {
            settlements: { byTerritoryId: { [region]: 'local' }, byId: { local: { factionId: actor } } },
            economy: { bySettlementId: { local: { productionLines: { factoryAssignments: {
                smelter: { output: 2, utilization: .6 }, machine_works: { output: 0, utilization: 0 },
            } } } } },
        } };
};

test('the new rail hall is a different structural model with two bays', () => {
    const rail = createIndustrySiteBundle('rail_works');
    const machine = createIndustrySiteBundle('machine_works');
    assert.ok(rail.natural.getAttribute('position').count > machine.natural.getAttribute('position').count);
    rail.natural.computeBoundingBox();
    assert.ok(rail.natural.boundingBox.max.z > .31);
    rail.natural.dispose();
    rail.accent.dispose();
    machine.natural.dispose();
    machine.accent.dispose();
});

test('mechanisms advance only from civic settlement receipts and stop under reduced motion', () => {
    const data = scene(), { smelter, machine } = data.worldSites.byId;
    const working = civicIndustryDisplayState(data, smelter);
    assert.equal(working.phase, 'working');
    assert.notDeepEqual(civicIndustryPose(smelter, working, 0, false), civicIndustryPose(smelter, working, 1, false));
    assert.deepEqual(civicIndustryPose(smelter, working, 0, true), civicIndustryPose(smelter, working, 1, true));
    assert.equal(civicIndustryDisplayState(data, machine).phase, 'ready');
    smelter.civilDispatch = { mode: 'paused' };
    assert.equal(civicIndustryDisplayState(data, smelter).phase, 'stopped', 'stale receipts cannot animate a paused factory');
});

test('blocked rail construction retains the credited model height and renders a static stop marker', () => {
    const data = scene(), { rail, machine } = data.worldSites.byId;
    const running = civicIndustryDisplayState(data, rail);
    assert.deepEqual(running, { phase: 'building', progress: .41 });
    machine.disabled = true;
    const waiting = civicIndustryDisplayState(data, rail);
    assert.deepEqual(waiting, { phase: 'waiting', progress: .41 });
    assert.equal(civicIndustryPose(rail, waiting, 0, false).stop, true);
    assert.deepEqual(civicIndustryPose(rail, waiting, 0, false), civicIndustryPose(rail, waiting, 101, false));
    machine.disabled = false;
    assert.deepEqual(civicIndustryDisplayState(data, rail), running);
});

test('steady offload badge is local and releases pooled geometry after the passenger action', () => {
    const runtime = { scene: new Scene(), sampleSurfaceElev: () => .7 };
    const car = { id: 1, purpose: 'medical_evacuation', factionId: actor, x: .5, y: .5, medicalStage: 'seek_exit',
        medicalOffload: { revision: '1:1', tried: ['p'] } };
    const sim = { convoys: [car, { ...car, id: 2, factionId: 'faction_2' }, { ...car, id: 3, purpose: 'civilian_freight' }] };
    assert.equal(syncMedicalOffloadSigns(runtime, sim, actor), 1);
    assert.equal(runtime._medicalOffloadSigns.mesh.count, 2);
    car.medicalStage = 'drive';
    assert.equal(syncMedicalOffloadSigns(runtime, sim, actor), 0);
    assert.equal(runtime._medicalOffloadSigns.mesh.visible, false);
    disposeMedicalOffloadSigns(runtime);
    assert.equal(runtime.scene.children.length, 0);
});

