import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { LIMB_IDS } from '../../src/assets/rig/rigConstants.js';

const GROUND_Y = 0.4;

/**
 * Measure exact rendered local-aligned dimensions (width X, height Y, length Z)
 * of a multi-mesh instance assembly relative to meshes[0]'s position and rotation.
 */
function measureAssemblyDimensions(meshes, instanceIdx = 0) {
    const rootMat = new THREE.Matrix4();
    meshes[0].getMatrixAt(instanceIdx, rootMat);
    const rootPos = new THREE.Vector3();
    const rootQuat = new THREE.Quaternion();
    const rootScale = new THREE.Vector3();
    rootMat.decompose(rootPos, rootQuat, rootScale);

    const invRootBasis = new THREE.Matrix4()
        .makeRotationFromQuaternion(rootQuat.clone().invert())
        .multiply(new THREE.Matrix4().makeTranslation(-rootPos.x, -rootPos.y, -rootPos.z));

    const instMat = new THREE.Matrix4();
    const localMat = new THREE.Matrix4();
    const pt = new THREE.Vector3();

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let headY = -Infinity;
    let soleY = Infinity;

    for (const mesh of meshes) {
        if (!mesh || mesh.count <= instanceIdx) continue;
        mesh.getMatrixAt(instanceIdx, instMat);
        localMat.multiplyMatrices(invRootBasis, instMat);
        const posAttr = mesh.geometry?.getAttribute?.('position');
        const limbAttr = mesh.geometry?.getAttribute?.('aLimbMeta');
        if (!posAttr) continue;
        for (let i = 0; i < posAttr.count; i += 1) {
            pt.fromBufferAttribute(posAttr, i).applyMatrix4(localMat);
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > maxY) maxY = pt.y;
            if (pt.z < minZ) minZ = pt.z;
            if (pt.z > maxZ) maxZ = pt.z;
            const limb = limbAttr?.getX(i);
            if (limb === LIMB_IDS.HEAD) headY = Math.max(headY, pt.y);
            if (limb === LIMB_IDS.LEFT_LEG || limb === LIMB_IDS.RIGHT_LEG) soleY = Math.min(soleY, pt.y);
        }
    }

    return {
        width: maxX - minX,
        height: maxY - minY,
        standingHeight: headY > soleY ? headY - soleY : null,
        length: maxZ - minZ,
    };
}

function measureUnitRole(role, eraIndex, withStandard = false) {
    const sim = new BattlefieldSimulation({ seed: 42 });
    const layer = new WebglVoxelUnitsLayer();
    try {
        const idx = sim.spawnUnit({ factionId: 'red', role, eraIndex, x: 0.5, y: 0.5 });
        assert.ok(idx >= 0, `failed to spawn role=${role} era=${eraIndex}`);
        if (withStandard) {
            sim.corpsId[idx] = 1;
            sim.corpsById.set(1, { id: 1, factionId: 'red', captainIdx: idx });
        }
        layer.sync({
            battlefieldSim: sim,
            sampleSurfaceElev: () => GROUND_Y,
            detailScale: 1,
            elapsedSec: 0,
            isPaused: true,
            enabled: true,
        });
        const bucket = layer.getUnitBucket(role, eraIndex);
        assert.ok(bucket, `missing bucket for role=${role} era=${eraIndex}`);
        assert.equal(bucket.liveCount, 1, `expected live instance for role=${role} era=${eraIndex}`);
        const meshes = [bucket.hullMesh, bucket.accentMesh, bucket.darkMesh];
        if (withStandard) {
            meshes.push(layer.group.getObjectByName('corps-standard-poles'), layer.group.getObjectByName('corps-standard-cloth'));
        }
        return measureAssemblyDimensions(meshes, 0);
    } finally {
        layer.dispose();
    }
}

test('所有常规步兵/平民/工兵/民兵/丧尸跨时代保持统一人体身高，指挥官与特化旗手比例合理', () => {
    // 常规无羽冠/无旗杆人形单位（全 5 时代 0/1/2/3/4 全覆盖校准！）
    const regularHumanCases = [
        { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 0, label: 'spearman.e0' },
        { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 1, label: 'hoplite.e1' },
        { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 2, label: 'rifleman.e2' },
        { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, label: 'rifleman.e3' },
        { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 4, label: 'exo_rifleman.e4' },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, eraIndex: 0, label: 'archer_mg.e0' },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, eraIndex: 1, label: 'crossbow.e1' },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, eraIndex: 2, label: 'maxim_mg.e2' },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, eraIndex: 3, label: 'mg.e3' },
        { role: BATTLEFIELD_ROLES.MG_TROOPER, eraIndex: 4, label: 'gauss_mg.e4' },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, eraIndex: 0, label: 'javelin.e0' },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, eraIndex: 1, label: 'peltast.e1' },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, eraIndex: 2, label: 'at_grenadier.e2' },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, eraIndex: 3, label: 'rocket.e3' },
        { role: BATTLEFIELD_ROLES.ROCKET_TROOPER, eraIndex: 4, label: 'plasma_at.e4' },
        { role: BATTLEFIELD_ROLES.ARCHER, eraIndex: 0, label: 'archer.e0' },
        { role: BATTLEFIELD_ROLES.ARCHER, eraIndex: 1, label: 'longbow.e1' },
        { role: BATTLEFIELD_ROLES.ARCHER, eraIndex: 2, label: 'sharpshooter.e2' },
        { role: BATTLEFIELD_ROLES.ARCHER, eraIndex: 3, label: 'sniper.e3' },
        { role: BATTLEFIELD_ROLES.ARCHER, eraIndex: 4, label: 'laser_sniper.e4' },
        { role: BATTLEFIELD_ROLES.VANGUARD, eraIndex: 2, label: 'stormtrooper.e2' },
        { role: BATTLEFIELD_ROLES.VANGUARD, eraIndex: 3, label: 'breacher.e3' },
        { role: BATTLEFIELD_ROLES.WORKER, eraIndex: 0, label: 'worker.e0' },
        { role: BATTLEFIELD_ROLES.WORKER, eraIndex: 1, label: 'mason.e1' },
        { role: BATTLEFIELD_ROLES.WORKER, eraIndex: 2, label: 'worker.e2' },
        { role: BATTLEFIELD_ROLES.WORKER, eraIndex: 3, label: 'worker.e3' },
        { role: BATTLEFIELD_ROLES.WORKER, eraIndex: 4, label: 'worker.e4' },
        { role: BATTLEFIELD_ROLES.CIVILIAN, eraIndex: 0, label: 'civilian.e0' },
        { role: BATTLEFIELD_ROLES.CIVILIAN, eraIndex: 1, label: 'peasant.e1' },
        { role: BATTLEFIELD_ROLES.CIVILIAN, eraIndex: 2, label: 'civilian.e2' },
        { role: BATTLEFIELD_ROLES.CIVILIAN, eraIndex: 3, label: 'civilian.e3' },
        { role: BATTLEFIELD_ROLES.CIVILIAN, eraIndex: 4, label: 'civilian.e4' },
        { role: BATTLEFIELD_ROLES.MILITIA, eraIndex: 0, label: 'club_militia.e0' },
        { role: BATTLEFIELD_ROLES.MILITIA, eraIndex: 1, label: 'levy_militia.e1' },
        { role: BATTLEFIELD_ROLES.MILITIA, eraIndex: 2, label: 'militia.e2' },
        { role: BATTLEFIELD_ROLES.MILITIA, eraIndex: 3, label: 'militia.e3' },
        { role: BATTLEFIELD_ROLES.MILITIA, eraIndex: 4, label: 'militia.e4' },
        { role: BATTLEFIELD_ROLES.ZOMBIE, eraIndex: 0, label: 'zombie.e0' },
        { role: BATTLEFIELD_ROLES.ZOMBIE, eraIndex: 3, label: 'zombie.e3' },
    ];

    const heights = [];
    for (const { role, eraIndex, label } of regularHumanCases) {
        const dim = measureUnitRole(role, eraIndex);
        heights.push({ label, height: dim.standingHeight });
        assert.ok(
            Math.abs(dim.standingHeight - metresToWorld(1.70)) < 0.0001,
            `${label} boot-to-head height=${dim.standingHeight.toFixed(4)} does not match 1.70 m`,
        );
    }

    // 古代盾兵/神盾卫士羽冠与全 5 时代开拓工兵测绘旗允许略高但仍处于步兵量级
    for (const { role, eraIndex, label } of [
        { role: BATTLEFIELD_ROLES.VANGUARD, eraIndex: 0, label: 'shieldbearer.e0' },
        { role: BATTLEFIELD_ROLES.VANGUARD, eraIndex: 1, label: 'tower_shield.e1' },
        { role: BATTLEFIELD_ROLES.VANGUARD, eraIndex: 4, label: 'aegis_vanguard.e4' },
        { role: BATTLEFIELD_ROLES.PIONEER, eraIndex: 0, label: 'pioneer.e0' },
        { role: BATTLEFIELD_ROLES.PIONEER, eraIndex: 1, label: 'sapper.e1' },
        { role: BATTLEFIELD_ROLES.PIONEER, eraIndex: 2, label: 'pioneer.e2' },
        { role: BATTLEFIELD_ROLES.PIONEER, eraIndex: 3, label: 'pioneer.e3' },
        { role: BATTLEFIELD_ROLES.PIONEER, eraIndex: 4, label: 'pioneer.e4' },
    ]) {
        const dim = measureUnitRole(role, eraIndex);
        assert.ok(
            dim.height >= metresToWorld(1.70) - 0.0001 && dim.height <= metresToWorld(2.40),
            `${label} height=${dim.height.toFixed(4)} outside human-and-gear envelope`,
        );
    }

    // 指挥职务在原步兵模型上挂旗，人体高度与未任命的步兵一致。
    for (const eraIndex of [0, 1, 2, 3, 4]) {
        const captain = measureUnitRole(BATTLEFIELD_ROLES.RIFLEMAN, eraIndex, true);
        assert.ok(Math.abs(captain.standingHeight - metresToWorld(1.70)) < 0.0001);
        assert.ok(
            captain.height >= metresToWorld(2.25) && captain.height <= metresToWorld(2.65),
            `captain era=${eraIndex} height=${captain.height.toFixed(4)} outside human-and-banner envelope`,
        );
    }

    const minH = Math.min(...heights.map((h) => h.height));
    const maxH = Math.max(...heights.map((h) => h.height));
    const spreadRatio = maxH / minH;
    assert.ok(
        spreadRatio <= 1.18,
        `human height spread too wide: min=${minH.toFixed(4)}, max=${maxH.toFixed(4)}, ratio=${spreadRatio.toFixed(3)}`,
    );
});

test('步兵 < 马车/卡车/战车/重骑/装甲车 < 火车机车 保持严格写实微缩沙盘层级，且伞兵与空投箱比例贴合', () => {
    const rifleman = measureUnitRole(BATTLEFIELD_ROLES.RIFLEMAN, 3);
    const spearman = measureUnitRole(BATTLEFIELD_ROLES.RIFLEMAN, 0);
    const maxSoldierW = Math.max(rifleman.width, spearman.width);
    const maxSoldierH = Math.max(rifleman.height, spearman.height);
    const maxSoldierL = Math.max(rifleman.length, spearman.length);

    // 1. 载具、骑兵与攻城器械均明显大于普通步兵
    const vehicleCases = [
        { role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, label: 'modern tank' },
        { role: BATTLEFIELD_ROLES.CHARIOT, eraIndex: 3, label: 'modern ifv' },
        { role: BATTLEFIELD_ROLES.ARTILLERY, eraIndex: 3, label: 'modern artillery' },
        { role: BATTLEFIELD_ROLES.AA_VEHICLE, eraIndex: 3, label: 'aa vehicle' },
        { role: BATTLEFIELD_ROLES.SAM_VEHICLE, eraIndex: 3, label: 'sam vehicle' },
        { role: BATTLEFIELD_ROLES.CHARIOT, eraIndex: 0, label: 'ancient chariot' },
        { role: BATTLEFIELD_ROLES.ARTILLERY, eraIndex: 0, label: 'ancient catapult' },
    ];
    for (const { role, eraIndex, label } of vehicleCases) {
        const dim = measureUnitRole(role, eraIndex);
        assert.ok(dim.width > maxSoldierW * 1.5, `${label} width ${dim.width.toFixed(3)} must exceed 1.5x soldier ${maxSoldierW.toFixed(3)}`);
        assert.ok(dim.height > maxSoldierH, `${label} height ${dim.height.toFixed(3)} must exceed soldier ${maxSoldierH.toFixed(3)}`);
        assert.ok(dim.length > maxSoldierL * 1.4, `${label} length ${dim.length.toFixed(3)} must exceed 1.4x soldier ${maxSoldierL.toFixed(3)}`);
    }

    const cavalry = measureUnitRole(BATTLEFIELD_ROLES.TANK, 0);
    assert.ok(cavalry.height > spearman.height * 1.45, `cavalry height ${cavalry.height.toFixed(3)} must tower over spearman ${spearman.height.toFixed(3)}`);
    assert.ok(cavalry.length > spearman.length * 1.6, `cavalry length ${cavalry.length.toFixed(3)} must exceed spearman ${spearman.length.toFixed(3)}`);

    // 2. 马车与卡车：严格大于步兵（宽/高/长三轴），且严格小于火车机车（三轴）
    const convoyLayer = new WebglSandboxConvoysLayer();
    try {
        convoyLayer.sync({
            battlefieldSim: {
                convoys: [
                    { id: 1, mode: 'road', eraIndex: 0, factionId: 'red', status: 'enroute', x: 0.42, y: 0.5, yaw: 0, cargoScale: 1.0 },
                    { id: 2, mode: 'road', eraIndex: 3, factionId: 'red', status: 'enroute', x: 0.48, y: 0.5, yaw: 0, cargoScale: 1.0 },
                    { id: 3, mode: 'rail', eraIndex: 3, factionId: 'red', status: 'enroute', x: 0.54, y: 0.5, yaw: 0, cargoScale: 1.0 },
                ],
                airSorties: [],
                supplyCrates: [
                    { id: 0, factionId: 'red', status: 'landed', cargoKind: 'grain', x: 0.60, y: 0.5, z: 0 },
                ],
                paratrooperDrops: [
                    { id: 0, factionId: 'red', x: 0.64, y: 0.5, z: 0.025 },
                ],
            },
            factions: { red: { color: '#dc2626' } },
            sampleSurfaceElev: () => GROUND_Y,
            elapsedSec: 0,
            isPaused: true,
            enabled: true,
        });

        const cart = measureAssemblyDimensions([
            convoyLayer.cartMesh,
            convoyLayer.cartTrimMesh,
            convoyLayer.cartAccentMesh,
            convoyLayer.cartHorseLegsAMesh,
            convoyLayer.cartHorseLegsBMesh,
        ], 0);
        const truck = measureAssemblyDimensions([
            convoyLayer.truckMesh,
            convoyLayer.truckTrimMesh,
            convoyLayer.truckAccentMesh,
        ], 0);
        const loco = measureAssemblyDimensions([
            convoyLayer.trainMesh,
            convoyLayer.trainTrimMesh,
            convoyLayer.trainAccentMesh,
        ], 0);
        const crate = measureAssemblyDimensions([convoyLayer.supplyCrateMesh], 0);
        const paratrooper = measureAssemblyDimensions([
            convoyLayer.paratrooperHullMesh,
            convoyLayer.paratrooperAccentMesh,
            convoyLayer.paratrooperDarkMesh,
        ], 0);

        // 马车 > 步兵（三轴）
        assert.ok(cart.width > maxSoldierW, `cart width ${cart.width.toFixed(3)} must exceed soldier ${maxSoldierW.toFixed(3)}`);
        assert.ok(cart.height > maxSoldierH, `cart height ${cart.height.toFixed(3)} must exceed soldier ${maxSoldierH.toFixed(3)}`);
        assert.ok(cart.length > maxSoldierL * 2.0, `cart length ${cart.length.toFixed(3)} must exceed 2x soldier ${maxSoldierL.toFixed(3)}`);

        // 卡车 > 步兵（三轴）
        assert.ok(truck.width > maxSoldierW, `truck width ${truck.width.toFixed(3)} must exceed soldier ${maxSoldierW.toFixed(3)}`);
        assert.ok(truck.height > maxSoldierH, `truck height ${truck.height.toFixed(3)} must exceed soldier ${maxSoldierH.toFixed(3)}`);
        assert.ok(truck.length > maxSoldierL * 2.0, `truck length ${truck.length.toFixed(3)} must exceed 2x soldier ${maxSoldierL.toFixed(3)}`);

        // 马车 & 卡车 < 火车机车（三轴）
        assert.ok(cart.width < loco.width && cart.height < loco.height && cart.length < loco.length, `cart ${JSON.stringify(cart)} must be smaller than locomotive ${JSON.stringify(loco)}`);
        assert.ok(truck.width < loco.width && truck.height < loco.height && truck.length < loco.length, `truck ${JSON.stringify(truck)} must be smaller than locomotive ${JSON.stringify(loco)}`);

        // 伞兵与地面步兵 1:1 等高（±8%）
        const paraHeightErr = Math.abs(paratrooper.height - rifleman.height) / rifleman.height;
        assert.ok(
            paraHeightErr <= 0.08,
            `paratrooper height ${paratrooper.height.toFixed(4)} must match ground rifleman ${rifleman.height.toFixed(4)} within 8%`,
        );

        // 空投箱紧凑合理（不大于建筑）
        assert.ok(
            crate.width >= 0.10 && crate.width <= 0.22
            && crate.height >= 0.10 && crate.height <= 0.22
            && crate.length >= 0.10 && crate.length <= 0.22,
            `airdrop crate ${JSON.stringify(crate)} must stay within compact supply crate bounds [0.10, 0.22]`,
        );
    } finally {
        convoyLayer.dispose();
    }
});
