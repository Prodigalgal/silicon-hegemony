import * as THREE from 'three';
import {
    CAMPFIRE_FLAME_FRAG,
    CAMPFIRE_FLAME_VERT,
    CLOTH_FLAG_FRAG,
    CLOTH_FLAG_VERT,
    createCrossedFlameTongueGeometry,
    createOctagonalHoloFrameGeometry,
} from './webglSiteMaterials.js';
import { SITE_TURRET_ASSET_IDS } from '../../assets/index.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';
import { battlefieldPoseAlpha } from '../units/unitMechanicalPose.js';
import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';

function normalizeAngleDiff(rad) {
    let a = rad;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
}

export function initAnimMeshes(siteLayer) {
    const makeDyn = (geo, mat, maxN, order = 7) => {
        const m = new THREE.InstancedMesh(geo, mat, maxN);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.frustumCulled = false;
        m.renderOrder = order;
        m.count = 0;
        return m;
    };

    // 1. 工厂与主城烟囱轻盈蒸汽烟羽（GPU 粒子未接入时兜底）
    siteLayer._chimneySmokeMesh = makeDyn(
        new THREE.DodecahedronGeometry(0.068, 0),
        new THREE.MeshBasicMaterial({ color: 0xf1f5f9, transparent: true, opacity: 0.44, depthWrite: false }),
        240,
        7,
    );
    // 2. 受损建筑与废墟袅袅战火黑烟
    siteLayer._smolderSmokeMesh = makeDyn(
        new THREE.DodecahedronGeometry(0.082, 0),
        new THREE.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.50, depthWrite: false }),
        180,
        7,
    );
    // 3. 悬浮旋转动态警示/废墟占领信标晶体
    siteLayer._beaconMesh = makeDyn(
        new THREE.OctahedronGeometry(0.11, 0),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92 }),
        96,
        8,
    );
    // 4. 施工工地飞舞建筑火花/木屑光点
    siteLayer._constructSparkMesh = makeDyn(
        new THREE.BoxGeometry(0.032, 0.032, 0.032),
        new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.88, depthWrite: false }),
        120,
        8,
    );
    // 5. 算力节点/防空塔/硅基光塔旋转八角全息棱柱框（彻底替换旧版圆形 RingGeometry！）
    const holoFrameGeo = createOctagonalHoloFrameGeometry();
    siteLayer._spireRingMesh = makeDyn(
        holoFrameGeo,
        new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.78,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        }),
        96,
        8,
    );
    // 6. 原始部落首都 3D 扭曲跃动多瓣篝火舌（自定义 GLSL 火焰扭曲着色器，彻底告别圆球！）
    const flameTongueGeo = createCrossedFlameTongueGeometry();
    siteLayer._campfireFlameMat = new THREE.ShaderMaterial({
        vertexShader: CAMPFIRE_FLAME_VERT,
        fragmentShader: CAMPFIRE_FLAME_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 } },
    });
    siteLayer._campfireGlowMesh = makeDyn(flameTongueGeo, siteLayer._campfireFlameMat, 32, 9);

    // 8. 全建筑迎风波浪飘动 3D 势力布旗（单 DrawCall 顶点波纹，首都/城池/要塞/兵营全覆盖！）
    const flagGeo = new THREE.PlaneGeometry(0.46, 0.24, 6, 2);
    flagGeo.translate(0.23, 0, 0); // x=0 紧贴旗杆，向右展开飘扬
    siteLayer._clothFlagMat = new THREE.ShaderMaterial({
        vertexShader: CLOTH_FLAG_VERT,
        fragmentShader: CLOTH_FLAG_FRAG,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: { uTime: { value: 0 } },
    });
    siteLayer._clothFlagMesh = makeDyn(flagGeo, siteLayer._clothFlagMat, 192, 7);
    // 7. 农庄 60 FPS 持续旋转风车十字翼
    const bladeGeo = new THREE.BoxGeometry(0.42, 0.052, 0.025);
    const bladeGeo2 = new THREE.BoxGeometry(0.052, 0.42, 0.025);
    const posA = bladeGeo.attributes.position.array;
    const posB = bladeGeo2.attributes.position.array;
    const mergedPos = new Float32Array(posA.length + posB.length);
    mergedPos.set(posA, 0);
    mergedPos.set(posB, posA.length);
    const normA = bladeGeo.attributes.normal.array;
    const normB = bladeGeo2.attributes.normal.array;
    const mergedNorm = new Float32Array(normA.length + normB.length);
    mergedNorm.set(normA, 0);
    mergedNorm.set(normB, normA.length);
    const idxA = bladeGeo.index.array;
    const idxB = bladeGeo2.index.array;
    const vertOff = posA.length / 3;
    const mergedIdx = new Uint16Array(idxA.length + idxB.length);
    mergedIdx.set(idxA, 0);
    for (let k = 0; k < idxB.length; k += 1) mergedIdx[idxA.length + k] = idxB[k] + vertOff;
    const windmillGeo = new THREE.BufferGeometry();
    windmillGeo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    windmillGeo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
    windmillGeo.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
    bladeGeo.dispose();
    bladeGeo2.dispose();
    siteLayer._windmillBladeMesh = makeDyn(
        windmillGeo,
        new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.65, metalness: 0.08, flatShading: true }),
        96,
        6,
    );

    // 9. 防空机枪阵地 / 防空导弹阵地 / 导弹发射井 60 FPS 独立旋转炮塔 + 俯仰炮管/导弹发射架（全部通过 ArtAssetRegistry 统一解耦加载！）
    const turretMat = () => new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.50,
        metalness: 0.28,
        flatShading: true,
    });
    const aaMgGeos = siteLayer.assetRegistry.acquireGeometryBundle(SITE_TURRET_ASSET_IDS.AA_MG);
    const samGeos = siteLayer.assetRegistry.acquireGeometryBundle(SITE_TURRET_ASSET_IDS.SAM);
    const siloGeos = siteLayer.assetRegistry.acquireGeometryBundle(SITE_TURRET_ASSET_IDS.MISSILE_SILO);
    siteLayer._aaMgTurretMesh = makeDyn(aaMgGeos.turret, turretMat(), 64, 6);
    siteLayer._aaMgBarrelMesh = makeDyn(aaMgGeos.barrel, turretMat(), 64, 6);
    siteLayer._samTurretMesh = makeDyn(samGeos.turret, turretMat(), 64, 6);
    siteLayer._samPodMesh = makeDyn(samGeos.barrel, turretMat(), 64, 6);
    siteLayer._siloTurretMesh = makeDyn(siloGeos.turret, turretMat(), 64, 6);
    siteLayer._siloLauncherMesh = makeDyn(siloGeos.barrel, turretMat(), 64, 6);
    siteLayer._siloAccessMesh = makeDyn(siloGeos.access ?? new THREE.BufferGeometry(), turretMat(), 64, 6);

    siteLayer.animGroup.add(
        siteLayer._chimneySmokeMesh,
        siteLayer._smolderSmokeMesh,
        siteLayer._beaconMesh,
        siteLayer._constructSparkMesh,
        siteLayer._spireRingMesh,
        siteLayer._campfireGlowMesh,
        siteLayer._windmillBladeMesh,
        siteLayer._clothFlagMesh,
        siteLayer._aaMgTurretMesh,
        siteLayer._aaMgBarrelMesh,
        siteLayer._samTurretMesh,
        siteLayer._samPodMesh,
        siteLayer._siloTurretMesh,
        siteLayer._siloLauncherMesh,
        siteLayer._siloAccessMesh,
    );
}

/**
 * 响应 ArtAssetRegistry 热替换事件，就地刷新防空/导弹阵地旋转炮塔与炮管几何体。
 */
export function refreshTurretAssetsFromRegistry(siteLayer, updatedAssetIds = null) {
    const updatedSet = Array.isArray(updatedAssetIds) && updatedAssetIds.length > 0 ? new Set(updatedAssetIds) : null;
    const swapPair = (assetId, turretMesh, barrelMesh) => {
        if (!turretMesh || !barrelMesh) return;
        if (updatedSet && !updatedSet.has(assetId)) return;
        const bundle = siteLayer.assetRegistry.acquireGeometryBundle(assetId);
        if (!bundle) return;
        turretMesh.geometry?.dispose?.();
        barrelMesh.geometry?.dispose?.();
        turretMesh.geometry = bundle.turret;
        barrelMesh.geometry = bundle.barrel;
        if (assetId === SITE_TURRET_ASSET_IDS.MISSILE_SILO) {
            siteLayer._siloAccessMesh.geometry.dispose();
            siteLayer._siloAccessMesh.geometry = bundle.access ?? new THREE.BufferGeometry();
        }
    };
    swapPair(SITE_TURRET_ASSET_IDS.AA_MG, siteLayer._aaMgTurretMesh, siteLayer._aaMgBarrelMesh);
    swapPair(SITE_TURRET_ASSET_IDS.SAM, siteLayer._samTurretMesh, siteLayer._samPodMesh);
    swapPair(SITE_TURRET_ASSET_IDS.MISSILE_SILO, siteLayer._siloTurretMesh, siteLayer._siloLauncherMesh);
}

/**
 * 每帧以 60/120 FPS 驱动 3A 建筑微生态动画与防空/导弹阵地炮塔实时水平转向 + 炮管上下俯仰，耗时 < 0.08ms！
 */
export function animate(siteLayer, { elapsedSec = 0, dt = 0.016, isPaused = false, gpuParticles = null, battlefieldSim = null, managedAmbient = false } = {}) {
    if (siteLayer._clothFlagMat?.uniforms?.uTime) {
        siteLayer._clothFlagMat.uniforms.uTime.value = elapsedSec;
    }
    if (siteLayer._campfireFlameMat?.uniforms?.uTime) {
        siteLayer._campfireFlameMat.uniforms.uTime.value = elapsedSec;
    }
    const dummy = siteLayer._dummy;
    const safeDt = isPaused ? 0 : Math.min(0.05, Math.max(0.001, dt || 0.016));
    const commitIfChanged = (mesh, count) => {
        if (!mesh) return;
        if (count === 0 && mesh.userData._lastAnimCount === 0) return;
        mesh.userData._lastAnimCount = count;
        commitInstancedRange(mesh, count, false);
    };
    if (!isPaused) {
        siteLayer._turretsSyncedWhilePaused = false;
        siteLayer._particleAccum += safeDt;
        const emitTick = siteLayer._particleAccum >= 0.14;
        if (emitTick) siteLayer._particleAccum = 0;

        let cIdx = 0;
        if (gpuParticles) {
            if (emitTick && siteLayer._chimneyAnchors.length > 0) {
                const tickBucket = Math.floor(elapsedSec * 7);
                for (let i = 0; i < siteLayer._chimneyAnchors.length; i += 1) {
                    if (((tickBucket + i) & 1) === 0) {
                        const a = siteLayer._chimneyAnchors[i];
                        if (managedAmbient && a.civicAmbient) continue;
                        gpuParticles.emitChimneySmoke(a.wx, a.wy + a.yStart * a.scale, a.wz, { isDarkFire: false, scale: a.scale * 1.15 });
                    }
                }
            }
        } else {
            for (let i = 0; i < siteLayer._chimneyAnchors.length; i += 1) {
                const a = siteLayer._chimneyAnchors[i];
                if (managedAmbient && a.civicAmbient) continue;
                for (let p = 0; p < 3 && cIdx < 240; p += 1) {
                    const ph = (elapsedSec * 0.48 + a.seed + p * 0.333) % 1;
                    const drift = ph * 0.36 * a.scale;
                    const lift = (a.yStart + ph * 0.88) * a.scale;
                    const env = Math.sin(ph * Math.PI);
                    const sc = (0.35 + env * 1.05) * a.scale;
                    dummy.position.set(a.wx + drift * 0.72, a.wy + lift, a.wz - drift * 0.38);
                    dummy.rotation.set(ph * 1.6, a.seed + ph * 2.1, ph);
                    dummy.scale.setScalar(Math.max(0.01, sc));
                    dummy.updateMatrix();
                    siteLayer._chimneySmokeMesh.setMatrixAt(cIdx, dummy.matrix);
                    cIdx += 1;
                }
            }
        }
        commitIfChanged(siteLayer._chimneySmokeMesh, cIdx);

        let sIdx = 0;
        if (gpuParticles) {
            if (emitTick && siteLayer._smolderAnchors.length > 0) {
                for (let i = 0; i < siteLayer._smolderAnchors.length; i += 1) {
                    const a = siteLayer._smolderAnchors[i];
                    gpuParticles.emitChimneySmoke(a.wx, a.wy + 0.18 * a.scale, a.wz, { isDarkFire: true, scale: a.scale * (a.isRuined ? 1.3 : 1.05) });
                }
            }
        } else {
            for (let i = 0; i < siteLayer._smolderAnchors.length; i += 1) {
                const a = siteLayer._smolderAnchors[i];
                for (let p = 0; p < 3 && sIdx < 180; p += 1) {
                    const ph = (elapsedSec * 0.56 + a.seed + p * 0.333) % 1;
                    const sway = Math.sin(ph * 5.2 + a.seed) * 0.08 * a.scale;
                    const lift = (0.14 + ph * 0.96) * a.scale;
                    const sc = (0.32 + Math.sin(ph * Math.PI) * (a.isRuined ? 1.15 : 0.92)) * a.scale;
                    dummy.position.set(a.wx + sway + ph * 0.22 * a.scale, a.wy + lift, a.wz - ph * 0.14 * a.scale);
                    dummy.rotation.set(ph * 1.9, a.seed + ph * 2.4, 0);
                    dummy.scale.setScalar(Math.max(0.01, sc));
                    dummy.updateMatrix();
                    siteLayer._smolderSmokeMesh.setMatrixAt(sIdx, dummy.matrix);
                    sIdx += 1;
                }
            }
        }
        commitIfChanged(siteLayer._smolderSmokeMesh, sIdx);

        let bIdx = 0;
        for (let i = 0; i < siteLayer._beaconAnchors.length && bIdx < 96; i += 1) {
            const a = siteLayer._beaconAnchors[i];
            const bob = Math.sin(elapsedSec * 3.4 + a.seed) * 0.11 * a.scale;
            const pulse = 0.88 + 0.20 * Math.sin(elapsedSec * 4.8 + a.seed);
            dummy.position.set(a.wx, a.wy + a.yBase * a.scale + bob, a.wz);
            dummy.rotation.set(0.35, elapsedSec * 2.1 + a.seed, 0);
            dummy.scale.setScalar(a.scale * pulse);
            dummy.updateMatrix();
            siteLayer._beaconMesh.setMatrixAt(bIdx, dummy.matrix);
            bIdx += 1;
        }
        commitIfChanged(siteLayer._beaconMesh, bIdx);

        let kIdx = 0;
        for (let i = 0; i < siteLayer._constructAnchors.length; i += 1) {
            const a = siteLayer._constructAnchors[i];
            for (let p = 0; p < 3 && kIdx < 120; p += 1) {
                const ph = (elapsedSec * 1.35 + a.seed + p * 0.333) % 1;
                const ang = a.seed * 3.1 + p * 2.09 + elapsedSec * 1.1;
                const rad = (0.14 + ph * 0.28) * a.scale;
                const lift = (0.10 + 4 * 0.36 * ph * (1 - ph)) * a.scale;
                const sc = (1 - ph * ph) * a.scale * 1.15;
                dummy.position.set(a.wx + Math.cos(ang) * rad, a.wy + lift, a.wz + Math.sin(ang) * rad);
                dummy.rotation.set(ph * 4, ang, ph * 3);
                dummy.scale.setScalar(Math.max(0.01, sc));
                dummy.updateMatrix();
                siteLayer._constructSparkMesh.setMatrixAt(kIdx, dummy.matrix);
                kIdx += 1;
            }
        }
        commitIfChanged(siteLayer._constructSparkMesh, kIdx);

        let rIdx = 0;
        for (let i = 0; i < siteLayer._spireAnchors.length && rIdx < 96; i += 1) {
            const a = siteLayer._spireAnchors[i];
            const ph = (elapsedSec * 0.78 + a.seed) % 1;
            const wBoost = a.wide || 1.0;
            const sc = (0.55 + ph * 1.35) * a.scale * wBoost * (1 - ph * 0.35);
            dummy.position.set(a.wx, a.wy + (0.14 + ph * 0.78) * a.scale, a.wz);
            dummy.rotation.set(0, elapsedSec * 1.4 + a.seed, 0);
            dummy.scale.set(sc, 1, sc);
            dummy.updateMatrix();
            siteLayer._spireRingMesh.setMatrixAt(rIdx, dummy.matrix);
            rIdx += 1;
        }
        commitIfChanged(siteLayer._spireRingMesh, rIdx);

        if (gpuParticles && emitTick && siteLayer._campfireAnchors.length > 0) {
            for (let i = 0; i < siteLayer._campfireAnchors.length && i < 32; i += 1) {
                const a = siteLayer._campfireAnchors[i];
                gpuParticles.emitCampfirePulse(a.wx, a.wy, a.wz, a.scale * 1.15);
            }
        }

        if (gpuParticles && emitTick && siteLayer._siliconAnchors.length > 0) {
            for (let i = 0; i < siteLayer._siliconAnchors.length; i += 1) {
                const a = siteLayer._siliconAnchors[i];
                if (a.isCapital || ((Math.floor(elapsedSec * 7) + i) % 2 === 0)) {
                    gpuParticles.emitSiliconMote(a.wx, a.wy, a.wz, a.scale * (a.isCapital ? 1.45 : 1.0));
                }
            }
        }

        let wIdx = 0;
        for (let i = 0; i < siteLayer._windmillAnchors.length && wIdx < 96; i += 1) {
            const a = siteLayer._windmillAnchors[i];
            dummy.rotation.order = 'XYZ';
            dummy.position.set(a.wx, a.wy, a.wz);
            dummy.rotation.set(0, a.rotY, elapsedSec * 2.15 + a.seed);
            dummy.scale.setScalar(a.scale);
            dummy.updateMatrix();
            siteLayer._windmillBladeMesh.setMatrixAt(wIdx, dummy.matrix);
            wIdx += 1;
        }
        commitIfChanged(siteLayer._windmillBladeMesh, wIdx);
    }

    // 9. 防空机枪阵地 / 防空导弹阵地 / 导弹发射井：实时水平旋转炮塔 + 炮管/发射架随射击仰角上下摆动 + 弹簧阻尼后坐复进！
    if (isPaused && siteLayer._turretsSyncedWhilePaused) {
        return;
    }
    if (isPaused) {
        siteLayer._turretsSyncedWhilePaused = true;
    }
    const aimMap = battlefieldSim?._siteTurretAimById || null;
    const simSec = Number(battlefieldSim?.simTimeSec) || 0;
    const visualSimSec = simSec - BATTLEFIELD_STEP_DT * (1 - battlefieldPoseAlpha(battlefieldSim));
    const animMap = siteLayer._turretAnimState;
    const updateArticulatedGroup = (anchors, turretMesh, barrelMesh, {
        idleYawSpeed,
        idleYawAmp,
        idlePitchBase,
        idlePitchAmp,
        minPitch,
        maxPitch,
        turnSpeed,
        recoilDist,
        belowGround = false,
    }) => {
        if (!turretMesh || !barrelMesh) return;
        let idx = 0;
        for (let i = 0; i < anchors.length && idx < 64; i += 1) {
            const a = anchors[i];
            const aim = aimMap ? aimMap.get(a.siteId) : null;
            const aimFresh = Boolean(aim && !a.isConstructing && Number.isFinite(aim.lastFireSec) && (simSec - aim.lastFireSec) >= -0.05 && (simSec - aim.lastFireSec) <= 6.5);
            let targetYaw = a.baseRotY;
            let targetPitch = idlePitchBase;
            let firingPulse = 0;
            if (aimFresh) {
                targetYaw = Number.isFinite(aim.yaw) ? aim.yaw : a.baseRotY;
                targetPitch = Math.max(minPitch, Math.min(maxPitch, Number.isFinite(aim.pitch) ? aim.pitch : idlePitchBase));
                const sinceFire = Math.max(0, simSec - aim.lastFireSec);
                if (sinceFire < 0.34) {
                    // 弹簧-阻尼后坐脉冲：瞬时急退 + 柔和弹性复进回位（替代线性三角波）
                    const impulse = Math.min(1, sinceFire / 0.032);
                    const decay = Math.exp(-9.8 * Math.max(0, sinceFire - 0.02));
                    const settle = Math.max(0, Math.cos(Math.max(0, sinceFire - 0.02) * 8.5));
                    firingPulse = impulse * decay * (0.72 + 0.28 * settle);
                }
            } else if (!a.isConstructing) {
                targetYaw = a.baseRotY + Math.sin(elapsedSec * idleYawSpeed + a.seed) * idleYawAmp;
                targetPitch = Math.max(minPitch, Math.min(maxPitch, idlePitchBase + Math.sin(elapsedSec * (idleYawSpeed * 1.45) + a.seed * 1.7) * idlePitchAmp));
            }
            let st = animMap.get(a.siteId);
            if (!st) {
                st = { yaw: targetYaw, pitch: targetPitch };
                animMap.set(a.siteId, st);
            } else {
                const k = Math.min(1, safeDt * (aimFresh ? turnSpeed * 1.6 : turnSpeed));
                st.yaw = normalizeAngleDiff(st.yaw + normalizeAngleDiff(targetYaw - st.yaw) * k);
                st.pitch += (targetPitch - st.pitch) * k;
            }

            // 炮塔水平旋转（仅绕 Y 轴）
            dummy.rotation.order = 'YXZ';
            const installationBase = a.wy - (belowGround ? a.scaleY * 0.62 : 0);
            dummy.position.set(a.wx, installationBase + a.baseY * a.scaleY, a.wz);
            dummy.rotation.set(0, st.yaw, 0);
            dummy.scale.set(a.scale, a.scaleY, a.scale);
            dummy.updateMatrix();
            turretMesh.setMatrixAt(idx, dummy.matrix);

            // 炮管/发射架随炮塔同步偏航 + 绕局部 X 轴上下俯仰（负 X 抬头仰射）+ 沿轴向后坐回弹
            const rec = firingPulse * recoilDist * a.scale;
            const cosP = Math.cos(st.pitch);
            const sinP = Math.sin(st.pitch);
            const dirX = Math.sin(st.yaw) * cosP;
            const dirZ = Math.cos(st.yaw) * cosP;
            dummy.position.set(
                a.wx - dirX * rec,
                installationBase + a.barrelY * a.scaleY - sinP * rec,
                a.wz - dirZ * rec,
            );
            dummy.rotation.set(-st.pitch, st.yaw, 0);
            dummy.scale.set(a.scale, a.scaleY, a.scale);
            dummy.updateMatrix();
            barrelMesh.setMatrixAt(idx, dummy.matrix);
            idx += 1;
        }
        dummy.rotation.order = 'XYZ';
        commitIfChanged(turretMesh, idx);
        commitIfChanged(barrelMesh, idx);
    };

    updateArticulatedGroup(siteLayer._aaMgAnchors, siteLayer._aaMgTurretMesh, siteLayer._aaMgBarrelMesh, {
        idleYawSpeed: 0.72,
        idleYawAmp: 1.25,
        idlePitchBase: 0.42,
        idlePitchAmp: 0.24,
        minPitch: -0.14,
        maxPitch: 1.18,
        turnSpeed: 7.5,
        recoilDist: 0.085,
    });
    updateArticulatedGroup(siteLayer._samSiteAnchors, siteLayer._samTurretMesh, siteLayer._samPodMesh, {
        idleYawSpeed: 0.56,
        idleYawAmp: 1.15,
        idlePitchBase: 0.56,
        idlePitchAmp: 0.22,
        minPitch: -0.08,
        maxPitch: 1.15,
        turnSpeed: 6.2,
        recoilDist: 0.065,
    });
    updateArticulatedGroup(siteLayer._missileSiloAnchors, siteLayer._siloTurretMesh, siteLayer._siloLauncherMesh, {
        idleYawSpeed: 0.40,
        idleYawAmp: 0.95,
        idlePitchBase: 0.78,
        idlePitchAmp: 0.22,
        minPitch: 0.28,
        maxPitch: 1.26,
        turnSpeed: 5.0,
        recoilDist: 0.075,
        belowGround: true,
    });

    const siloHatches = siteLayer._siloAccessMesh;
    let count = 0;
    for (const a of siteLayer._missileSiloAnchors) {
        if (a.isConstructing) continue;
        const launched = aimMap?.get(a.siteId);
        const since = launched?.targetKind === 'ballistic' ? visualSimSec - launched.lastFireSec : Infinity;
        const progress = Math.max(0, Math.min(1, (since + 0.02) / 0.26, (1.84 - since) / 0.56));
        const slide = progress * progress * (3 - 2 * progress) * 0.365 * a.scale;
        dummy.position.set(a.wx + Math.cos(a.baseRotY) * slide, a.wy, a.wz - Math.sin(a.baseRotY) * slide);
        dummy.rotation.set(0, a.baseRotY, 0);
        dummy.scale.set(a.scale, a.scaleY, a.scale);
        dummy.updateMatrix();
        siloHatches.setMatrixAt(count++, dummy.matrix);
    }
    commitIfChanged(siloHatches, count);
}
