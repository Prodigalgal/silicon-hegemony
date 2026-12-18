import assert from 'node:assert/strict';
import test from 'node:test';
import { BATTLEFIELD_ROLES as ROLE, ATTACK_ANIM_KINDS as KIND } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec, isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getUnitMarchSpeed } from '@silicon-hegemony/core/game/battlefield/unitPerformance.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { getRoadTroopProfile } from '@silicon-hegemony/core/game/battlefield/logistics/roadTroopProfiles.js';
import { getDefaultArtAssetRegistry } from '../../src/assets/index.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS, evaluateVoxelLimbTransform, packAnimModeAndCrouch } from '../../src/assets/rigAssetCatalog.js';
import { ACTION_EQUIPMENT } from '../../src/assets/rig/actionEquipment.js';
import { getInfantryAttackMode, getInfantryManualAction } from '../../src/map-webgl3d/units/infantryWeaponPoses.js';
import { resolveUnitBodyScale } from '../../src/map-webgl3d/units/voxelUnitMatrices.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';

test('every unlocked role and era resolves to geometry with a measurable physical body and movement profile', (t) => {
    const registry = getDefaultArtAssetRegistry();
    const assets = new Set();
    let combinations = 0;
    for (let era = 0; era < 5; era += 1) {
        for (const role of Object.values(ROLE)) {
            if (!isRoleUnlockedForEra(role, era)) continue;
            const context = `role ${role}, era ${era}`;
            const archetype = registry.resolveUnitArchetype(role, era);
            assert.ok(archetype?.assetId && archetype?.rigProfileId, context);
            const bundle = registry.acquireGeometryBundle(archetype.assetId, { clone: false });
            assert.ok(bundle.hull.getAttribute('position').count > 0, context);
            assert.equal(bundle.hull.getAttribute('position').count, bundle.hull.getAttribute('aLimbMeta').count, context);
            const scaled = resolveUnitBodyScale(bundle, archetype, era);
            assert.ok(Number.isFinite(scaled.heightScale) && scaled.heightScale > 0, context);
            assert.equal(scaled.shadowRadius, getGroundUnitDimensions(role, era).radius, context);
            assert.ok(getUnitMarchSpeed(role, era, getEraRoleSpec(role, era)) > 0, context);
            assets.add(archetype.assetId);
            combinations += 1;
        }
    }
    t.diagnostic(`${combinations} playable role-era pairs, ${assets.size} geometry bundles`);
    assert.ok(combinations >= 88);
    assert.equal(assets.size, combinations, 'each playable era gets an independent model asset');
});

test('weapon release poses and manual reloads use distinct joint curves, and engineers only hold the active tool', () => {
    const releaseModes = [
        getInfantryAttackMode('javelin', KIND.JAVELIN_THROW), getInfantryAttackMode('crossbow', KIND.CROSSBOW_RELEASE),
        getInfantryAttackMode('at_rocket', KIND.SHOULDER_LAUNCH), getInfantryAttackMode('mg', KIND.GUN_FIRE),
        getInfantryAttackMode('sniper', KIND.GUN_FIRE), getInfantryAttackMode('musket', KIND.GUN_FIRE),
        getInfantryAttackMode('energy_rifle', KIND.GUN_FIRE), getInfantryAttackMode('breacher_shotgun', KIND.GUN_FIRE),
    ];
    assert.equal(new Set(releaseModes).size, releaseModes.length);
    const shoulder = [0.22, 0.56, 0.045];
    const sample = [0.24, 0.31, 0.08];
    const state = releaseModes.map((mode) => [0.2, 0, 0.83, packAnimModeAndCrouch(mode, 0.25)]);
    const arms = state.map((pose) => evaluateVoxelLimbTransform(sample, shoulder, [LIMB_IDS.RIGHT_ARM, 1, 0, 0], pose, 0));
    assert.equal(new Set(arms.map((arm) => arm.map((value) => value.toFixed(3)).join(','))).size, releaseModes.length);
    assert.equal(getInfantryManualAction('musket', 1, 0.41).mode, MODE.RAMROD_LOAD);
    assert.equal(getInfantryManualAction('crossbow', 1, 0.41).mode, MODE.CROSSBOW_SPAN);
    assert.equal(getInfantryManualAction('rifle', 1, 0.41), null);
    const tool = (tag, mode) => evaluateVoxelLimbTransform(sample, shoulder, [LIMB_IDS.RIGHT_ARM, 1, 0, tag], [0, 0, 0.7, mode], 0);
    assert.deepEqual(tool(ACTION_EQUIPMENT.WORK_TOOL, MODE.GUN_RECOIL), shoulder);
    assert.deepEqual(tool(ACTION_EQUIPMENT.FIREARM, MODE.WORK_HAMMER), shoulder);
    assert.notDeepEqual(tool(ACTION_EQUIPMENT.FIREARM, MODE.GUN_RECOIL), shoulder);
    assert.notDeepEqual(tool(ACTION_EQUIPMENT.WORK_TOOL, MODE.WORK_HAMMER), shoulder);
});

test('each era shows the matching troop coachwork and shared ramp when a road carrier boards', () => {
    const layer = new WebglSandboxConvoysLayer();
    try {
        const convoys = Array.from({ length: 5 }, (_, eraIndex) => {
            const x = 0.32 + eraIndex * 0.06;
            return { id: eraIndex + 1, mode: 'road', eraIndex, factionId: 'blue', purpose: 'road_troops',
                status: 'boarding', x, y: 0.5, yaw: 0, cargoScale: 1, passengerCapacity: getRoadTroopProfile(eraIndex).seats,
                passengerTransfer: { ramp: { deck: [x, 0.498], shore: [x, 0.495], width: 0.1,
                    deckGround: [x, 0.498], deckHeight: 0.08, deployment: 1 } } };
        });
        const render = () => layer.sync({ battlefieldSim: { convoys, airSorties: [], supplyCrates: [], paratrooperDrops: [] },
            factions: { blue: { color: '#3c79c9' } }, sampleSurfaceElev: () => 0.4, renderDt: 0.03, enabled: true });
        render();
        assert.deepEqual(layer.roadTroopCoachwork.map(({ count }) => count), [1, 1, 1, 1, 1]);
        assert.equal(layer.passengerRampMesh.count, 5);
        assert.equal(layer.cartCargoGrainMesh.count, 0);
        assert.equal(layer._cartWheelAttr.array[3], 1);
        assert.equal(new Set(layer.roadTroopCoachwork.map(({ geometry }) => geometry.getAttribute('position').array.join(','))).size, 5);
        const freight = { ...convoys[0], purpose: 'transfer', passengerTransfer: null };
        convoys.splice(0, convoys.length);
        render();
        assert.equal(layer.group.visible, false);
        convoys.push(freight);
        render();
        assert.equal(layer.group.visible, true);
        assert.ok(layer.roadTroopCoachwork.every(({ visible }) => !visible));
    } finally {
        layer.dispose();
    }
});
