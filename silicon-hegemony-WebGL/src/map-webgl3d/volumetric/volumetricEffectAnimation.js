import { MAX_ASCEND_EVENTS, MAX_BLUEPRINT_SCANS, MAX_CONFETTI, MAX_DOVES, MAX_GOD_RAYS } from './volumetricEffectResources.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

function swapPop(arr, idx) {
    const last = arr.length - 1;
    if (idx !== last) arr[idx] = arr[last];
    arr.pop();
}

/**
 * 触发重制版 3A 文明时代跃迁奇观（零黄圆环！蓝图八角网格扫描 + 6 道 28° 丁达尔圣光束 + 36 条金丝彩带 + 12 只振翅白鸽/硅基无人机）。
 */
export function spawnEraAscensionSpectacle(effectLayer, wx, wy, wz, { radius = 2.0, eraIndex = 1 } = {}) {
    if (effectLayer.ascendSpectacles.length >= MAX_ASCEND_EVENTS) {
        effectLayer.ascendSpectacles.shift();
    }
    const isSilicon = eraIndex >= 4;
    const seed = effectLayer._rand() * 10;
    const confetti = [];
    for (let c = 0; c < 36; c += 1) {
        confetti.push({
            ang: (c / 36) * Math.PI * 6 + effectLayer._rand() * 0.5,
            rad: (0.35 + effectLayer._rand() * 1.15) * radius * 0.6,
            riseSpd: 1.45 + effectLayer._rand() * 1.85,
            spinSpd: 4.0 + effectLayer._rand() * 6.5,
            colorHex: isSilicon
                ? (c % 3 === 0 ? 0xe0f2fe : (c % 3 === 1 ? 0x22d3ee : 0xfde047))
                : (c % 3 === 0 ? 0xfde047 : (c % 3 === 1 ? 0xf97316 : 0xfffbeb)),
        });
    }
    const doves = [];
    for (let d = 0; d < 12; d += 1) {
        doves.push({
            angOffset: (d / 12) * Math.PI * 2 + effectLayer._rand() * 0.25,
            orbitR: (0.45 + (d % 4) * 0.28) * radius * 0.75,
            riseSpd: 1.15 + effectLayer._rand() * 0.95,
            orbitSpd: 1.55 + effectLayer._rand() * 0.75,
            flapFreq: 14.0 + effectLayer._rand() * 6.0,
            seed: effectLayer._rand(),
        });
    }
    effectLayer.ascendSpectacles.push({
        x: wx,
        y: wy,
        z: wz,
        radius: Math.max(1.5, radius),
        isSilicon,
        seed,
        age: 0,
        life: 3.4,
        confetti,
        doves,
    });
    if (isSilicon) {
        effectLayer.spawnLightningBurst(wx, wy + 0.6, wz, { count: 6, radius: radius * 1.1 });
    }
}

export function step(effectLayer, dt = 0.016, elapsedSec = 0, isPaused = false) {
    const hasAny = effectLayer.fireballs.length > 0
        || effectLayer.smokeVolumes.length > 0
        || effectLayer.dustSkirts.length > 0
        || effectLayer.slashArcs.length > 0
        || effectLayer.spearThrusts.length > 0
        || effectLayer.shieldWaves.length > 0
        || effectLayer.muzzleCones.length > 0
        || effectLayer.lightningArcs.length > 0
        || effectLayer.ascendSpectacles.length > 0;
    if (!hasAny) {
        if (effectLayer.renderedCount > 0) {
            commitInstancedRange(effectLayer.volumetricFireMesh, 0, false);
            commitInstancedRange(effectLayer.volumetricSmokeMesh, 0, false);
            commitInstancedRange(effectLayer.dustSkirtMesh, 0, false);
            commitInstancedRange(effectLayer.slashArcMesh, 0, false);
            commitInstancedRange(effectLayer.spearThrustMesh, 0, false);
            commitInstancedRange(effectLayer.shieldWaveMesh, 0, false);
            commitInstancedRange(effectLayer.muzzleConeMesh, 0, false);
            commitInstancedRange(effectLayer.lightningMesh, 0, false);
            commitInstancedRange(effectLayer.blueprintScanMesh, 0, false);
            commitInstancedRange(effectLayer.godRayMesh, 0, false);
            commitInstancedRange(effectLayer.confettiMesh, 0, false);
            commitInstancedRange(effectLayer.doveMesh, 0, false);
            effectLayer.renderedCount = 0;
        }
        effectLayer.group.visible = false;
        effectLayer._lastPausedStamp = isPaused ? effectLayer._spawnStamp : -1;
        return 0;
    }
    if (isPaused && effectLayer._lastPausedStamp === effectLayer._spawnStamp) {
        return effectLayer.renderedCount;
    }
    effectLayer._lastPausedStamp = isPaused ? effectLayer._spawnStamp : -1;

    const effDt = isPaused ? 0 : Math.max(0, Math.min(0.06, dt));
    effectLayer._cloudMat.uniforms.uTime.value = elapsedSec;
    effectLayer._rayMat.uniforms.uTime.value = elapsedSec;
    effectLayer._doveMat.uniforms.uTime.value = elapsedSec;

    const dummy = effectLayer.dummy;
    const col = effectLayer.tmpColor;

    // 1. 更新 3D 体积火球
    let fireN = 0;
    for (let i = effectLayer.fireballs.length - 1; i >= 0; i -= 1) {
        const f = effectLayer.fireballs[i];
        f.age += effDt;
        if (f.age < 0) continue;
        if (f.age >= f.life) {
            swapPop(effectLayer.fireballs, i);
            continue;
        }
        const t = f.age / f.life;
        const sc = f.baseScale + (f.endScale - f.baseScale) * Math.sqrt(t);
        dummy.position.set(f.x, f.y + f.riseRate * f.age, f.z);
        dummy.rotation.set(f.seed, f.seed + t * 1.4, f.seed * 0.7);
        dummy.scale.set(sc, sc * (0.95 + t * 0.35) * (f.aspect ?? 1), sc);
        dummy.updateMatrix();
        effectLayer.volumetricFireMesh.setMatrixAt(fireN, dummy.matrix);
        const p4 = fireN * 4;
        effectLayer._fireParams[p4] = t;
        effectLayer._fireParams[p4 + 1] = 1.0;
        effectLayer._fireParams[p4 + 2] = f.seed;
        effectLayer._fireParams[p4 + 3] = f.isEnergy;
        fireN += 1;
    }

    // 2. 更新 3D 体积蘑菇烟云
    let smokeN = 0;
    for (let i = effectLayer.smokeVolumes.length - 1; i >= 0; i -= 1) {
        const s = effectLayer.smokeVolumes[i];
        s.age += effDt;
        if (s.age < 0) continue;
        if (s.age >= s.life) {
            swapPop(effectLayer.smokeVolumes, i);
            continue;
        }
        const t = s.age / s.life;
        const dragT = 1.0 - Math.exp(-t * 2.2);
        const rt = Math.sqrt(t);
        const sc = s.baseScale + (s.endScale - s.baseScale) * rt;
        dummy.position.set(
            s.x + s.vx * dragT * 0.85,
            s.y + s.vy * (rt * Math.sqrt(rt)),
            s.z + s.vz * dragT * 0.85,
        );
        dummy.rotation.set(s.seed + t * 0.8, s.seed * 1.3 + t * 0.9, s.seed * 0.5);
        dummy.scale.set(sc * 1.08, sc * 0.92 * (s.aspect ?? 1), sc * 1.08);
        dummy.updateMatrix();
        effectLayer.volumetricSmokeMesh.setMatrixAt(smokeN, dummy.matrix);
        const p4 = smokeN * 4;
        effectLayer._smokeParams[p4] = t;
        effectLayer._smokeParams[p4 + 1] = s.heat ?? 0.28; // 烟云分支 + 底部余晖（巨石土尘 heat=0 零火光）
        effectLayer._smokeParams[p4 + 2] = s.seed;
        effectLayer._smokeParams[p4 + 3] = s.style ?? s.isEnergy;
        smokeN += 1;
    }

    // 3. 更新不规则贴地冲击尘裙
    let skirtN = 0;
    for (let i = effectLayer.dustSkirts.length - 1; i >= 0; i -= 1) {
        const d = effectLayer.dustSkirts[i];
        d.age += effDt;
        if (d.age >= d.life) {
            swapPop(effectLayer.dustSkirts, i);
            continue;
        }
        const t = d.age / d.life;
        const invT = 1.0 - t;
        const eased = 1.0 - invT * invT * invT;
        const rad = d.startR + (d.endR - d.startR) * eased;
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(0, d.yaw + t * 0.35, 0);
        dummy.scale.set(rad * (d.aspect ?? 1), d.heightScale * (0.75 + eased * 0.45), rad);
        dummy.updateMatrix();
        effectLayer.dustSkirtMesh.setMatrixAt(skirtN, dummy.matrix);
        const p4 = skirtN * 4;
        effectLayer._skirtParams[p4] = t;
        effectLayer._skirtParams[p4 + 1] = d.seed;
        effectLayer._skirtParams[p4 + 2] = d.isEnergy;
        effectLayer._skirtParams[p4 + 3] = d.alphaScale;
        skirtN += 1;
    }

    // 4. 更新 3D 弯曲月牙金属刀光
    let slashN = 0;
    for (let i = effectLayer.slashArcs.length - 1; i >= 0; i -= 1) {
        const sl = effectLayer.slashArcs[i];
        sl.age += effDt;
        if (sl.age >= sl.life) {
            swapPop(effectLayer.slashArcs, i);
            continue;
        }
        const t = sl.age / sl.life;
        dummy.position.set(sl.x, sl.y, sl.z);
        dummy.rotation.set(sl.pitch, sl.yaw + t * 0.45, sl.roll);
        dummy.scale.setScalar(sl.scale * (0.88 + t * 0.22));
        dummy.updateMatrix();
        effectLayer.slashArcMesh.setMatrixAt(slashN, dummy.matrix);
        const p4 = slashN * 4;
        effectLayer._slashParams[p4] = t;
        effectLayer._slashParams[p4 + 1] = sl.mode;
        effectLayer._slashParams[p4 + 2] = 0;
        effectLayer._slashParams[p4 + 3] = 0;
        slashN += 1;
    }

    // 4b. 更新直线穿刺矛芒 / 重骑冲锋枪芒 / 丧尸毒爪裂痕
    let thrustN = 0;
    for (let i = effectLayer.spearThrusts.length - 1; i >= 0; i -= 1) {
        const st = effectLayer.spearThrusts[i];
        st.age += effDt;
        if (st.age >= st.life) {
            swapPop(effectLayer.spearThrusts, i);
            continue;
        }
        const t = st.age / st.life;
        const lunge = t * 0.10 * st.scaleZ;
        dummy.position.set(
            st.x + Math.sin(st.yaw) * lunge,
            st.y,
            st.z + Math.cos(st.yaw) * lunge,
        );
        dummy.rotation.set(st.pitch, st.yaw, st.roll);
        dummy.scale.set(
            st.scaleX * (1.0 - t * 0.24),
            st.scaleY * (1.0 - t * 0.24),
            st.scaleZ * (0.84 + t * 0.22),
        );
        dummy.updateMatrix();
        effectLayer.spearThrustMesh.setMatrixAt(thrustN, dummy.matrix);
        const p4 = thrustN * 4;
        effectLayer._thrustParams[p4] = t;
        effectLayer._thrustParams[p4 + 1] = st.mode;
        effectLayer._thrustParams[p4 + 2] = 0;
        effectLayer._thrustParams[p4 + 3] = 0;
        thrustN += 1;
    }

    // 4c. 更新立体竖直弯曲盾墙冲击波 & 正面盾防格挡护盾闪光
    let shieldN = 0;
    for (let i = effectLayer.shieldWaves.length - 1; i >= 0; i -= 1) {
        const sw = effectLayer.shieldWaves[i];
        sw.age += effDt;
        if (sw.age >= sw.life) {
            swapPop(effectLayer.shieldWaves, i);
            continue;
        }
        const t = sw.age / sw.life;
        dummy.position.set(sw.x, sw.y, sw.z);
        dummy.rotation.set(0, sw.yaw, 0);
        dummy.scale.setScalar(sw.scale * (0.88 + t * 0.18));
        dummy.updateMatrix();
        effectLayer.shieldWaveMesh.setMatrixAt(shieldN, dummy.matrix);
        const p4 = shieldN * 4;
        effectLayer._shieldParams[p4] = t;
        effectLayer._shieldParams[p4 + 1] = sw.isBlock;
        effectLayer._shieldParams[p4 + 2] = sw.seed;
        effectLayer._shieldParams[p4 + 3] = 0;
        shieldN += 1;
    }

    // 5. 更新炮口定向真火渐变焰锥
    let muzzleN = 0;
    for (let i = effectLayer.muzzleCones.length - 1; i >= 0; i -= 1) {
        const mz = effectLayer.muzzleCones[i];
        mz.age += effDt;
        if (mz.age >= mz.life) {
            swapPop(effectLayer.muzzleCones, i);
            continue;
        }
        const t = mz.age / mz.life;
        const env = Math.sin((1.0 - t) * Math.PI * 0.5);
        dummy.position.set(mz.x, mz.y, mz.z);
        dummy.rotation.set(mz.pitch ?? 0, mz.yaw, t * 1.4, 'YXZ');
        dummy.scale.set(mz.scale * env, mz.scale * env, mz.scale * (0.70 + (1 - t) * 0.55));
        dummy.updateMatrix();
        effectLayer.muzzleConeMesh.setMatrixAt(muzzleN, dummy.matrix);
        const p4 = muzzleN * 4;
        effectLayer._muzzleParams[p4] = t;
        effectLayer._muzzleParams[p4 + 1] = mz.isEnergy;
        effectLayer._muzzleParams[p4 + 2] = mz.seed || 0;
        effectLayer._muzzleParams[p4 + 3] = 0;
        muzzleN += 1;
    }

    // 6. 更新硅基时代分叉锯齿闪电电弧
    let lightN = 0;
    for (let i = effectLayer.lightningArcs.length - 1; i >= 0; i -= 1) {
        const lg = effectLayer.lightningArcs[i];
        lg.age += effDt;
        if (lg.age >= lg.life) {
            swapPop(effectLayer.lightningArcs, i);
            continue;
        }
        const t = lg.age / lg.life;
        const flicker = 0.72 + 0.28 * Math.sin(elapsedSec * 62.0 + lg.seed * 11.0);
        dummy.position.set(lg.x, lg.y, lg.z);
        dummy.rotation.set(lg.pitch, lg.yaw, lg.seed + Math.floor(elapsedSec * 24) * 0.6);
        dummy.scale.set(flicker * (1 - t * 0.45), flicker * (1 - t * 0.45), lg.length * (0.8 + t * 0.35));
        dummy.updateMatrix();
        effectLayer.lightningMesh.setMatrixAt(lightN, dummy.matrix);
        col.setHex(t < 0.4 ? 0xf0f9ff : 0x06b6d4);
        effectLayer.lightningMesh.setColorAt(lightN, col);
        lightN += 1;
    }

    // 7. 更新 ERA_ASCEND 文明跃迁 4 层史诗奇观（零圆环！）
    let bpN = 0;
    let rayN = 0;
    let confN = 0;
    let doveN = 0;
    for (let i = effectLayer.ascendSpectacles.length - 1; i >= 0; i -= 1) {
        const sp = effectLayer.ascendSpectacles[i];
        sp.age += effDt;
        if (sp.age >= sp.life) {
            swapPop(effectLayer.ascendSpectacles, i);
            continue;
        }
        const t = sp.age / sp.life;
        const siFlag = sp.isSilicon ? 1 : 0;

        // 7a. 八角建筑蓝图扫描晶格
        if (bpN < MAX_BLUEPRINT_SCANS) {
            const bpT = Math.min(1, t * 1.35);
            if (bpT < 0.99) {
                dummy.position.set(sp.x, sp.y + 0.06, sp.z);
                dummy.rotation.set(0, sp.seed + t * 0.55, 0);
                dummy.scale.set(sp.radius * 0.92, 3.2 + bpT * 1.4, sp.radius * 0.92);
                dummy.updateMatrix();
                effectLayer.blueprintScanMesh.setMatrixAt(bpN, dummy.matrix);
                const p4 = bpN * 4;
                effectLayer._bpParams[p4] = bpT;
                effectLayer._bpParams[p4 + 1] = siFlag;
                effectLayer._bpParams[p4 + 2] = sp.seed;
                effectLayer._bpParams[p4 + 3] = 0;
                bpN += 1;
            }
        }

        // 7b. 6 道 28° 斜射丁达尔体积圣光束
        const rayFade = Math.sin(Math.min(1, t / 0.18) * Math.PI * 0.5) * (1.0 - Math.pow(Math.max(0, (t - 0.35) / 0.65), 1.5));
        for (let r = 0; r < 6 && rayN < MAX_GOD_RAYS; r += 1) {
            const ang = (r / 6) * Math.PI * 2 + sp.seed * 0.5;
            const offR = sp.radius * (0.28 + (r % 2) * 0.24);
            dummy.position.set(sp.x + Math.cos(ang) * offR, sp.y + 0.05, sp.z + Math.sin(ang) * offR);
            dummy.rotation.set(0.46, ang + 0.35, 0.14 * Math.sin(r * 1.7));
            dummy.scale.set(0.95 + (r % 3) * 0.35, 8.8 + (r % 2) * 2.6, 1.0);
            dummy.updateMatrix();
            effectLayer.godRayMesh.setMatrixAt(rayN, dummy.matrix);
            const p4 = rayN * 4;
            effectLayer._rayParams[p4] = rayFade;
            effectLayer._rayParams[p4 + 1] = siFlag;
            effectLayer._rayParams[p4 + 2] = sp.seed + r * 1.1;
            effectLayer._rayParams[p4 + 3] = 0;
            rayN += 1;
        }

        // 7c. 36 条三轴螺旋翻飞 3D 金丝礼花彩带
        const confFade = 1.0 - Math.pow(Math.max(0, (t - 0.55) / 0.45), 1.4);
        for (let c = 0; c < sp.confetti.length && confN < MAX_CONFETTI; c += 1) {
            const cf = sp.confetti[c];
            const ang = cf.ang + sp.age * 1.35;
            const rad = cf.rad * (0.65 + t * 0.85);
            const liftY = 0.25 + cf.riseSpd * sp.age * (1.0 - t * 0.32);
            dummy.position.set(sp.x + Math.cos(ang) * rad, sp.y + liftY, sp.z + Math.sin(ang) * rad);
            dummy.rotation.set(sp.age * cf.spinSpd, ang, sp.age * cf.spinSpd * 0.72);
            const sc = Math.max(0.01, confFade);
            dummy.scale.set(sc * (sp.isSilicon ? 0.58 : 0.86), sc * (sp.isSilicon ? 1.15 : 0.92), sc);
            dummy.updateMatrix();
            effectLayer.confettiMesh.setMatrixAt(confN, dummy.matrix);
            col.setHex(cf.colorHex);
            effectLayer.confettiMesh.setColorAt(confN, col);
            confN += 1;
        }

        // 7d. 12 只振翅盘旋 3D 白鸽（Era 4 切换为青色盘旋无人机群！）
        const doveFade = Math.sin(Math.min(1, t / 0.12) * Math.PI * 0.5) * (1.0 - Math.pow(Math.max(0, (t - 0.72) / 0.28), 1.4));
        for (let d = 0; d < sp.doves.length && doveN < MAX_DOVES; d += 1) {
            const dv = sp.doves[d];
            const ang = dv.angOffset + sp.age * dv.orbitSpd;
            const rad = dv.orbitR * (0.55 + t * 1.25);
            const dy = 0.55 + dv.riseSpd * sp.age;
            const tangentYaw = Math.atan2(-Math.sin(ang), Math.cos(ang));
            dummy.position.set(sp.x + Math.cos(ang) * rad, sp.y + dy, sp.z + Math.sin(ang) * rad);
            dummy.rotation.set(-0.22, tangentYaw, 0.28);
            dummy.scale.setScalar(0.85 + (d % 3) * 0.15);
            dummy.updateMatrix();
            effectLayer.doveMesh.setMatrixAt(doveN, dummy.matrix);
            const p4 = doveN * 4;
            effectLayer._doveParams[p4] = dv.flapFreq;
            effectLayer._doveParams[p4 + 1] = dv.seed;
            effectLayer._doveParams[p4 + 2] = siFlag;
            effectLayer._doveParams[p4 + 3] = doveFade;
            doveN += 1;
        }
    }

    const commit = (mesh, n, extraAttr = null, hasColor = false) => {
        commitInstancedRange(mesh, n, hasColor);
        if (n > 0 && extraAttr) {
            if (typeof extraAttr.clearUpdateRanges === 'function') {
                extraAttr.clearUpdateRanges();
                extraAttr.addUpdateRange(0, n * 4);
            }
            extraAttr.needsUpdate = true;
        }
    };
    commit(effectLayer.volumetricFireMesh, fireN, effectLayer._fireParamsAttr, false);
    commit(effectLayer.volumetricSmokeMesh, smokeN, effectLayer._smokeParamsAttr, false);
    commit(effectLayer.dustSkirtMesh, skirtN, effectLayer._skirtParamsAttr, false);
    commit(effectLayer.slashArcMesh, slashN, effectLayer._slashParamsAttr, false);
    commit(effectLayer.spearThrustMesh, thrustN, effectLayer._thrustParamsAttr, false);
    commit(effectLayer.shieldWaveMesh, shieldN, effectLayer._shieldParamsAttr, false);
    commit(effectLayer.muzzleConeMesh, muzzleN, effectLayer._muzzleParamsAttr, false);
    commit(effectLayer.lightningMesh, lightN, null, true);
    commit(effectLayer.blueprintScanMesh, bpN, effectLayer._bpParamsAttr, false);
    commit(effectLayer.godRayMesh, rayN, effectLayer._rayParamsAttr, false);
    commit(effectLayer.confettiMesh, confN, null, true);
    commit(effectLayer.doveMesh, doveN, effectLayer._doveParamsAttr, false);

    effectLayer.renderedCount = fireN + smokeN + skirtN + slashN + thrustN + shieldN + muzzleN + lightN + bpN + rayN + confN + doveN;
    effectLayer.group.visible = effectLayer.renderedCount > 0;
    return effectLayer.renderedCount;
}
