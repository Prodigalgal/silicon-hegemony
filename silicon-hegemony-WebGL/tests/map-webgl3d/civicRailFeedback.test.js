import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene, Vector3 } from 'three';
import { buildProceduralCampaignGameState } from '@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js';
import { getCivicConstructionStatus } from '@silicon-hegemony/core/game/civicPrerequisites.js';
import { ownsRegionPoint } from '@silicon-hegemony/core/game/battlefield/autonomy/strategicWorksites.js';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { applyWorkerProgressToSite, constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '@silicon-hegemony/core/game/sovereignty/worldSites.js';
import { civicFxProfile } from '../../src/map-webgl3d/civicFeedbackPolicy.js';
import { disposeCivicFeedback, syncCivicFeedback } from '../../src/map-webgl3d/civicFeedback.js';
import { planeXToWorldX, planeYToWorldZ } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { tacticalAudio } from '../../src/services/tacticalAudio.js';

const OWNER = 'faction_1', REGION = 'sector_002';
const bounds = { minPx: 0, minPy: 0, maxPx: 1, maxPy: 1 };

function startRailWorks() {
    const state = buildProceduralCampaignGameState([{ name: 'Foundry', isHuman: true }, { name: 'Neighbour', isHuman: false }], {
        pixelSandbox: true, startingEra: 'industrial', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    state.turnSeed = 'P2-RAIL-CIVIC-FX-01';
    const city = state.worldSites.byId['site:city:' + REGION], faction = state.factions[OWNER];
    faction.industryResearchIds = ['ind_workshop_gauges', 'ind_laboratory_assay', 'ind_high_pressure_rail'];
    faction.technology.completed.push('civic_materials_standards');
    function site(kind, immediateOperational) {
        const pos = findNonOverlappingSiteSpot(state, {
            factionId: OWNER, kind, desiredX: city.planeX, desiredY: city.planeY,
            existingSites: Object.values(state.worldSites.byId), maxRingWorld: 20,
            acceptSpot: (x, y) => ownsRegionPoint(state, OWNER, REGION, x, y),
        });
        assert.ok(pos, 'no legal location for ' + kind);
        const result = constructWorldSiteAtPoint(state, {
            factionId: OWNER, kind, planeX: pos[0], planeY: pos[1], chargeCost: false, immediateOperational,
        });
        assert.ok(result.ok, result.error);
        return result.site;
    }
    for (const kind of ['masonry_kiln', 'quarry', 'smelter', 'machine_works']) site(kind, true);
    assert.ok(getCivicConstructionStatus(state, OWNER, WORLD_SITE_KINDS.RAIL_WORKS, 2, REGION).ready);
    const works = site(WORLD_SITE_KINDS.RAIL_WORKS, false);
    assert.equal(works.status, 'constructing');
    return { state, works };
}

function fixture(t, { factionId = OWNER, quality = 'low' } = {}) {
    const { state, works } = startRailWorks(), sounds = [];
    const runtime = {
        scene: new Scene(),
        cameraCtrl: { camera: { position: new Vector3(planeXToWorldX(works.planeX), 1, planeYToWorldZ(works.planeY)) } },
    };
    const sim = { isLocalWorkerReplica: true, isRemoteReplica: true };
    t.after(() => disposeCivicFeedback(runtime));
    t.mock.method(tacticalAudio, 'playCivicCue', kind => { sounds.push(kind); return true; });
    function sync(elapsedSec, { level = quality, paused = false, visible = true } = {}) {
        syncCivicFeedback(runtime, {
            sim, state, factionId, bounds, elapsedSec, paused,
            visibility: new Set(visible ? [REGION] : []), profile: civicFxProfile(level),
        });
        return runtime._civicFeedback.pool.filter(marker => marker.visible);
    }
    assert.deepEqual(sync(0), []);
    const materials = applyWorkerProgressToSite(state, works.id, {
        mode: 'build', power: works.materialsRequired, workerFactionId: OWNER,
    });
    assert.ok(materials.ok);
    let finishSec;
    for (let sec = 1; sec <= 250; sec++) {
        state.simulationTimeMs = sec * 1000;
        const progress = applyWorkerProgressToSite(state, works.id, {
            mode: 'build_labor', power: 1, workerFactionId: OWNER, nowSec: sec,
        });
        assert.ok(progress.ok, JSON.stringify(progress));
        if (progress.completed) { finishSec = sec; break; }
    }
    assert.ok(finishSec);
    assert.equal(state.worldSites.byId[works.id].status, 'operational');
    return { sync, sounds, finishSec, runtime };
}

test('a local rail works finishing emits one static Low marker and a single construction tone', t => {
    const { sync, sounds, finishSec, runtime } = fixture(t);
    const markers = sync(finishSec);
    assert.equal(markers.length, 1);
    const [marker] = markers;
    assert.equal(marker.userData.civicKind, 'construction');
    const scale = marker.scale.x, opacity = marker.material.opacity;
    assert.deepEqual(sync(finishSec + .1), [marker]);
    assert.equal(marker.scale.x, scale);
    assert.equal(marker.material.opacity, opacity);
    assert.deepEqual(sync(finishSec + .2, { level: 'off' }), []);
    assert.equal(runtime._civicFeedback.pool.length, 0);
    assert.deepEqual(sync(finishSec + .3), []);
    assert.deepEqual(sounds, ['construction']);
});

test('Off still sounds once for real rail commissioning without allocating any marker', t => {
    const { sync, sounds, finishSec, runtime } = fixture(t, { quality: 'off' });
    assert.deepEqual(sync(finishSec), []);
    assert.deepEqual(sync(finishSec + .1), []);
    assert.equal(runtime._civicFeedback.group, null);
    assert.deepEqual(sounds, ['construction']);
});

for (const [caseName, factionId, conditions] of [
    ['paused', OWNER, { paused: true }],
    ['fogged', OWNER, { visible: false }],
    ['another faction', 'faction_2', {}],
]) {
    test('rail commissioning is not announced or replayed when ' + caseName, t => {
        const { sync, sounds, finishSec } = fixture(t, { factionId });
        assert.deepEqual(sync(finishSec, conditions), []);
        assert.deepEqual(sync(finishSec + .35), []);
        assert.deepEqual(sounds, []);
    });
}