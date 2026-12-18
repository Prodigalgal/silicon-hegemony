import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    SOCIETY_TASK_STATES,
} from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import {
    CONVOY_ASSET_IDS,
    UNIT_ASSET_IDS,
    getDefaultArtAssetRegistry,
} from '../../src/assets/index.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { commitCorpsStandards, createCorpsStandards, disposeCorpsStandards } from '../../src/map-webgl3d/units/corpsStandards.js';
import {
    ANIM_ACTION_MODES,
    LIMB_IDS,
    evaluateVoxelLimbTransform,
    packAnimModeAndCrouch,
} from '../../src/map-webgl3d/units/voxelLimbRig.js';

function collectBundleLimbStats(bundle) {
    const limbCounts = new Map();
    let kneeVertexCount = 0;
    const samplesByLimb = new Map();

    for (const [slotName, geo] of Object.entries(bundle)) {
        const pos = geo.getAttribute('position');
        const pv = geo.getAttribute('aLimbPivot');
        const meta = geo.getAttribute('aLimbMeta');
        const joint = geo.getAttribute('aLimbJoint');
        assert.ok(pos && pv && meta, `${slotName} must have position, aLimbPivot, aLimbMeta`);
        assert.equal(pv.count, pos.count, `${slotName} aLimbPivot count must match position count`);
        assert.equal(meta.count, pos.count, `${slotName} aLimbMeta count must match position count`);

        for (let i = 0; i < pos.count; i += 1) {
            const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
            const pivot = [pv.getX(i), pv.getY(i), pv.getZ(i)];
            const m = [meta.getX(i), meta.getY(i), meta.getZ(i), meta.getW(i)];
            for (const v of [...pivot, ...m]) {
                assert.ok(Number.isFinite(v), `${slotName} limb attribute must be finite`);
            }
            const id = Math.round(m[0]);
            limbCounts.set(id, (limbCounts.get(id) || 0) + 1);
            if (m[3] > 0.001) kneeVertexCount += 1;

            // 记录每个 limbId 距枢轴最远的末端采样顶点（例如脚底/马蹄/旗尾/矛尖）
            const dist = Math.hypot(p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]);
            const prev = samplesByLimb.get(id);
            if (!prev || dist > prev.dist) {
                const local = joint ? [joint.getX(i), joint.getY(i), joint.getZ(i), joint.getW(i)] : undefined;
                samplesByLimb.set(id, { pos: p, pivot, meta: m, joint: local, dist });
            }
        }
    }

    return { limbCounts, kneeVertexCount, samplesByLimb };
}

test('全部 25 套兵种与木马车几何体均完整烘焙关节枢轴，步兵双腿屈膝摆臂、战马/战车/马车四腿 4 拍奔腾且车轮 360° 滚动', () => {
    const registry = getDefaultArtAssetRegistry();

    // 1. 全部 18 套人形步兵/工人/平民/民兵/指挥官/丧尸：必有左右二段屈膝腿 + 双臂
    const bipedUnitIds = [
        UNIT_ASSET_IDS.RIFLEMAN_MODERN,
        UNIT_ASSET_IDS.MG_TROOPER_MODERN,
        UNIT_ASSET_IDS.PIONEER_MODERN,
        UNIT_ASSET_IDS.CAPTAIN_MODERN,
        UNIT_ASSET_IDS.WORKER_MODERN,
        UNIT_ASSET_IDS.CIVILIAN_MODERN,
        UNIT_ASSET_IDS.MILITIA_MODERN,
        UNIT_ASSET_IDS.SNIPER_MODERN,
        UNIT_ASSET_IDS.ROCKET_TROOPER_MODERN,
        UNIT_ASSET_IDS.BREACHER_MODERN,
        UNIT_ASSET_IDS.SPEARMAN_ANCIENT,
        UNIT_ASSET_IDS.ARCHER_ANCIENT,
        UNIT_ASSET_IDS.CLUB_MILITIA_ANCIENT,
        UNIT_ASSET_IDS.TRIBAL_CHIEF_ANCIENT,
        UNIT_ASSET_IDS.JAVELIN_ANCIENT,
        UNIT_ASSET_IDS.SHIELDBEARER_ANCIENT,
        UNIT_ASSET_IDS.ZOMBIE_HORDE,
    ];

    for (const assetId of bipedUnitIds) {
        const bundle = registry.acquireGeometryBundle(assetId);
        try {
            const { limbCounts, kneeVertexCount, samplesByLimb } = collectBundleLimbStats(bundle);
            assert.ok((limbCounts.get(LIMB_IDS.LEFT_LEG) || 0) > 0, `${assetId} missing LEFT_LEG`);
            assert.ok((limbCounts.get(LIMB_IDS.RIGHT_LEG) || 0) > 0, `${assetId} missing RIGHT_LEG`);
            assert.ok(kneeVertexCount > 0, `${assetId} must have articulated lower-leg knee vertices`);

            const hasArms = assetId === UNIT_ASSET_IDS.ZOMBIE_HORDE
                ? (limbCounts.get(LIMB_IDS.ZOMBIE_ARM_L) > 0 && limbCounts.get(LIMB_IDS.ZOMBIE_ARM_R) > 0)
                : ((limbCounts.get(LIMB_IDS.LEFT_ARM) || limbCounts.get(LIMB_IDS.SHIELD_ARM) || 0) > 0
                    && (limbCounts.get(LIMB_IDS.RIGHT_ARM) || limbCounts.get(LIMB_IDS.BOW_DRAW_ARM) || 0) > 0);
            assert.ok(hasArms, `${assetId} missing articulated left/right arms`);

            // 验证行走中（phase = PI/2, moveBlend = 1）：左腿明显前迈、右腿明显后蹬
            const lFoot = samplesByLimb.get(LIMB_IDS.LEFT_LEG);
            const rFoot = samplesByLimb.get(LIMB_IDS.RIGHT_LEG);
            const lMoved = evaluateVoxelLimbTransform(lFoot.pos, lFoot.pivot, lFoot.meta, [Math.PI * 0.5, 1.0, 0, 0], 0);
            const rMoved = evaluateVoxelLimbTransform(rFoot.pos, rFoot.pivot, rFoot.meta, [Math.PI * 0.5, 1.0, 0, 0], 0);
            assert.ok(lMoved[2] > lFoot.pos[2] + 0.08, `${assetId} left foot should step forward at phase=PI/2`);
            assert.ok(rMoved[2] < rFoot.pos[2] - 0.08, `${assetId} right foot should push backward at phase=PI/2`);
        } finally {
            Object.values(bundle).forEach((g) => g?.dispose?.());
        }
    }

    // 2. 全部骑乘与马拉单位（重骑兵 / 古战车 / 木马车）：必有独立 4 条二段奔腾马腿 + 马首 + 马尾
    for (const assetId of [UNIT_ASSET_IDS.CAVALRY_ANCIENT, UNIT_ASSET_IDS.CHARIOT_ANCIENT, CONVOY_ASSET_IDS.WOODEN_CART]) {
        const bundle = registry.acquireGeometryBundle(assetId);
        try {
            const { limbCounts, kneeVertexCount, samplesByLimb } = collectBundleLimbStats(bundle);
            for (const legId of [LIMB_IDS.HORSE_FL, LIMB_IDS.HORSE_FR, LIMB_IDS.HORSE_BL, LIMB_IDS.HORSE_BR]) {
                assert.ok((limbCounts.get(legId) || 0) > 0, `${assetId} missing horse leg ${legId}`);
            }
            assert.ok(kneeVertexCount > 0, `${assetId} horse legs must include knee/hock lower segments`);
            assert.ok((limbCounts.get(LIMB_IDS.HORSE_HEAD) || 0) > 0, `${assetId} missing HORSE_HEAD`);
            assert.ok((limbCounts.get(LIMB_IDS.HORSE_TAIL) || 0) > 0, `${assetId} missing HORSE_TAIL`);

            // 验证四足奔腾步态：静止时零位移，奔跑时四蹄形成明显前后大步幅且相位错开
            const fl = samplesByLimb.get(LIMB_IDS.HORSE_FL);
            const fr = samplesByLimb.get(LIMB_IDS.HORSE_FR);
            const bl = samplesByLimb.get(LIMB_IDS.HORSE_BL);
            const flIdle = evaluateVoxelLimbTransform(fl.pos, fl.pivot, fl.meta, [1.2, 0.0, 0, 0], 0);
            assert.ok(Math.hypot(flIdle[0] - fl.pos[0], flIdle[1] - fl.pos[1], flIdle[2] - fl.pos[2]) < 1e-5, `${assetId} parked horse leg must stay completely still`);

            const flRun = evaluateVoxelLimbTransform(fl.pos, fl.pivot, fl.meta, [1.25, 1.0, 0, 0], 0);
            const frRun = evaluateVoxelLimbTransform(fr.pos, fr.pivot, fr.meta, [1.25, 1.0, 0, 0], 0);
            const blRun = evaluateVoxelLimbTransform(bl.pos, bl.pivot, bl.meta, [1.25, 1.0, 0, 0], 0);
            const flDz = flRun[2] - fl.pos[2];
            const frDz = frRun[2] - fr.pos[2];
            const blDz = blRun[2] - bl.pos[2];
            assert.ok(Math.abs(flDz) > 0.08, `${assetId} FL horse hoof must gallop with visible stride, got dz=${flDz.toFixed(4)}`);
            assert.ok(Math.abs(flDz - frDz) > 0.04, `${assetId} FL and FR legs must lead asymmetrically (4-beat gallop)`);
            assert.ok(flDz * blDz < 0, `${assetId} front-left and hind-left hooves must oppose each other during gallop stretch`);
        } finally {
            Object.values(bundle).forEach((g) => g?.dispose?.());
        }
    }

    // 3. 全部轮式载具与木轮车：必有可 360° 转动车轮
    for (const assetId of [
        UNIT_ASSET_IDS.CHARIOT_ANCIENT,
        UNIT_ASSET_IDS.CATAPULT_ANCIENT,
        UNIT_ASSET_IDS.IFV_MODERN,
        UNIT_ASSET_IDS.AA_VEHICLE_MODERN,
        UNIT_ASSET_IDS.SAM_VEHICLE_MODERN,
        UNIT_ASSET_IDS.TANK_MODERN,
        UNIT_ASSET_IDS.ARTILLERY_MODERN,
        CONVOY_ASSET_IDS.WOODEN_CART,
    ]) {
        const bundle = registry.acquireGeometryBundle(assetId);
        try {
            const { limbCounts, samplesByLimb } = collectBundleLimbStats(bundle);
            const type = limbCounts.has(LIMB_IDS.ROAD_WHEEL) ? LIMB_IDS.ROAD_WHEEL : LIMB_IDS.WHEEL;
            const rim = samplesByLimb.get(type);
            assert.ok(rim, `${assetId} missing spinning wheel vertices`);
            const spun = evaluateVoxelLimbTransform(rim.pos, rim.pivot, rim.meta, [1.1, 1.0, 0, 0], 0,
                { joint: rim.joint, rig: [0, 0, 0.23, 0] });
            const delta = Math.hypot(spun[0] - rim.pos[0], spun[1] - rim.pos[1], spun[2] - rim.pos[2]);
            assert.ok(delta > 0.04, `${assetId} wheel rim must rotate around axle, got delta=${delta.toFixed(4)}`);
        } finally {
            Object.values(bundle).forEach((g) => g?.dispose?.());
        }
    }
});

test('坦克炮管独立升降，舱盖跟随炮塔并绕自己的铰链开合', () => {
    const bundle = getDefaultArtAssetRegistry().acquireGeometryBundle(UNIT_ASSET_IDS.TANK_MODERN);
    try {
        const { samplesByLimb } = collectBundleLimbStats(bundle);
        const pose = (part, elev, access, yaw = 0) => evaluateVoxelLimbTransform(part.pos, part.pivot,
            part.meta, [0, 0, 0, 0], 0, { joint: part.joint, rig: [yaw, elev, 0, access] });
        const turret = samplesByLimb.get(LIMB_IDS.TURRET);
        const barrel = samplesByLimb.get(LIMB_IDS.BARREL);
        const hatch = samplesByLimb.get(LIMB_IDS.ACCESS_X);
        assert.ok(pose(barrel, 0.6, 0)[1] - pose(barrel, 0, 0)[1] > 0.20);
        assert.deepEqual(pose(turret, 0.6, 1), pose(turret, 0, 0));
        assert.ok(pose(hatch, 0, 1)[1] - pose(hatch, 0, 0)[1] > 0.12);
        assert.ok(Math.abs(pose(hatch, 0, 1, Math.PI / 2)[0] - pose(hatch, 0, 1)[0]) > 0.06);
    } finally {
        Object.values(bundle).forEach((geo) => geo.dispose());
    }
});

test('专项动作与渲染层同步：长矛突刺、投石机绕轴甩臂、军旗迎风飘动、死尸停腿与木马车/伞兵 GPU 属性全链路', (t) => {
    const registry = getDefaultArtAssetRegistry();

    // 1. 投石机绕扭力横梁轴心向前上方甩臂抛射巨石
    const catBundle = registry.acquireGeometryBundle(UNIT_ASSET_IDS.CATAPULT_ANCIENT);
    try {
        const { samplesByLimb } = collectBundleLimbStats(catBundle);
        const stone = samplesByLimb.get(LIMB_IDS.CATAPULT_ARM);
        assert.ok(stone, 'catapult must have CATAPULT_ARM vertices');
        const whipped = evaluateVoxelLimbTransform(
            stone.pos,
            stone.pivot,
            stone.meta,
            [0, 0, 0.45, packAnimModeAndCrouch(ANIM_ACTION_MODES.CATAPULT_THROW, 0)],
            0,
        );
        assert.ok(whipped[2] > stone.pos[2] + 0.55, `catapult arm must whip forward along +Z, got z ${stone.pos[2].toFixed(2)} -> ${whipped[2].toFixed(2)}`);
    } finally {
        Object.values(catBundle).forEach((g) => g?.dispose?.());
    }

    // 2. 战旗迎风波浪飘动（旗尾摆动，旗杆根部锚定）
    const standards = createCorpsStandards(new THREE.Group());
    t.after(() => disposeCorpsStandards(standards));
    standards.count = 1;
    const vertices = standards.cloth.geometry.attributes.position;
    const edge = Array.from({ length: vertices.count }, (_, i) => i).find(i => vertices.getX(i) === 0);
    commitCorpsStandards(standards, 0.35);
    const tailAtFirstTime = vertices.getZ(0);
    assert.equal(vertices.getZ(edge) || 0, 0);
    commitCorpsStandards(standards, 0.85);
    assert.ok(Math.abs(vertices.getZ(0) - tailAtFirstTime) > 0.04, 'banner tail must flutter visibly over time');
    assert.equal(vertices.getZ(edge) || 0, 0);

    // 3. 实时渲染层：移动骑兵与搬箱工人写入对应 GPU aAnimState，阵亡单位残骸归零停止摆腿，所有材质均挂载 GPU 骨骼着色器
    const sim = new BattlefieldSimulation({ seed: 99, capacity: 32 });
    const cavIdx = sim.spawnUnit({ factionId: 'red', role: BATTLEFIELD_ROLES.TANK, eraIndex: 1, x: 0.45, y: 0.50 });
    const wrkIdx = sim.spawnUnit({ factionId: 'red', role: BATTLEFIELD_ROLES.WORKER, eraIndex: 3, x: 0.48, y: 0.50 });
    const spmIdx = sim.spawnUnit({ factionId: 'red', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 0, x: 0.51, y: 0.50 });
    sim.vx[cavIdx] = 0.025;
    sim.stridePhase[cavIdx] = sim.prevStridePhase[cavIdx] = 1.7;
    sim.vx[wrkIdx] = 0.012;
    sim.carryKind[wrkIdx] = CARRY_KINDS.MATERIALS;
    sim.taskState[wrkIdx] = SOCIETY_TASK_STATES.IDLE;
    sim.attackAnimKind[spmIdx] = ATTACK_ANIM_KINDS.THRUST;
    sim.attackAnimPhase[spmIdx] = 0.55;

    const unitLayer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    const convoyLayer = new WebglSandboxConvoysLayer({ assetRegistry: registry });
    try {
        // 确认标准材质已挂载 GPU limb shader 且能成功编译补丁
        const cavBucket = unitLayer.ancientBuckets[BATTLEFIELD_ROLES.TANK];
        assert.equal(cavBucket.hullMesh.material.userData.limbRigEnabled, true);
        const mockShader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader };
        cavBucket.hullMesh.material.onBeforeCompile(mockShader, null);
        assert.ok(mockShader.vertexShader.includes('applyVoxelLimbToPosAndNormal'), 'compiled vertex shader must inject GPU limb rig');
        assert.ok(mockShader.uniforms.uLimbTime, 'compiled shader must bind uLimbTime uniform');

        // 连续推进数帧以平滑建立 moveBlend
        for (let f = 0; f < 10; f += 1) {
            unitLayer.sync({
                battlefieldSim: sim,
                sampleSurfaceElev: () => 0.4,
                elapsedSec: f * 0.03,
                renderDt: 0.03,
                isPaused: false,
                enabled: true,
            });
        }

        // 重骑兵 moveBlend > 0.5 且沿用模拟层的步态相位
        const cavAnim = cavBucket.animStateAttr.array;
        assert.ok(cavAnim[1] > 0.5, `galloping cavalry moveBlend must be > 0.5, got ${cavAnim[1]}`);
        assert.ok(Math.abs(cavAnim[0] - 1.7) < 1e-5, `galloping cavalry must use simulation phase, got ${cavAnim[0]}`);

        // 搬箱工人触发 CARRY_CRATE 模式
        const wrkBucket = unitLayer.buckets[BATTLEFIELD_ROLES.WORKER];
        const wrkMode = Math.floor(wrkBucket.animStateAttr.array[3] + 0.0001);
        assert.equal(wrkMode, ANIM_ACTION_MODES.CARRY_CRATE, 'carrying worker must activate CARRY_CRATE arm pose');

        // 矛兵触发 MELEE_THRUST 模式
        const spmBucket = unitLayer.ancientBuckets[BATTLEFIELD_ROLES.RIFLEMAN];
        const spmMode = Math.floor(spmBucket.animStateAttr.array[3] + 0.0001);
        assert.equal(spmMode, ANIM_ACTION_MODES.MELEE_THRUST, 'thrusting spearman must activate MELEE_THRUST arm pose');

        // 击杀重骑兵后，残骸槽位 aAnimState 必须归零，不再继续奔跑摆腿！
        sim.killUnit(cavIdx);
        sim.stepCount = (sim.stepCount || 0) + 1;
        unitLayer.sync({
            battlefieldSim: sim,
            sampleSurfaceElev: () => 0.4,
            elapsedSec: 0.40,
            renderDt: 0.03,
            isPaused: false,
            enabled: true,
        });
        assert.equal(cavBucket.liveCount, 0);
        assert.equal(cavBucket.cursor, 1, 'killed cavalry should render in wreck slot 0');
        assert.equal(cavBucket.animStateAttr.array[1], 0, 'fallen cavalry wreck must zero out moveBlend');

        // 木马车行驶 vs 停靠卸货 + 伞兵高空垂腿 GPU 状态验证
        convoyLayer.sync({
            battlefieldSim: {
                convoys: [
                    { id: 1, mode: 'road', eraIndex: 0, factionId: 'red', status: 'enroute', moveSpeedRatio: 1.0, x: 0.42, y: 0.5, yaw: 0, cargoScale: 1.0 },
                    { id: 2, mode: 'road', eraIndex: 0, factionId: 'red', status: 'unloading', moveSpeedRatio: 0.0, x: 0.46, y: 0.5, yaw: 0, cargoScale: 1.0 },
                ],
                airSorties: [],
                supplyCrates: [],
                paratrooperDrops: [
                    { id: 10, factionId: 'red', x: 0.52, y: 0.5, z: 0.03 },
                ],
            },
            factions: { red: { color: '#dc2626' } },
            sampleSurfaceElev: () => 0.4,
            elapsedSec: 1.0,
            renderDt: 0.03,
            isPaused: false,
            enabled: true,
        });
        assert.equal(convoyLayer._cartAnimAttr.array[1], 1.0, 'moving wooden cart must set moveBlend=1');
        assert.equal(convoyLayer._cartAnimAttr.array[5], 0.0, 'unloading wooden cart must set moveBlend=0');
        assert.equal(
            Math.floor(convoyLayer._paraAnimAttr.array[3] + 0.0001),
            ANIM_ACTION_MODES.PARACHUTE_DANGLE,
            'paratrooper drop must set PARACHUTE_DANGLE limb pose',
        );
    } finally {
        unitLayer.dispose();
        convoyLayer.dispose();
    }
});
