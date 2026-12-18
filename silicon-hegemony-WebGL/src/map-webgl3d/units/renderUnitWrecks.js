import { MAX_DEATH_ANIMS } from './voxelUnitResources.js';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH, worldToPlane } from '../webglSandtableLayout.js';
import { writeYXZMatrix } from './voxelUnitMatrices.js';
import { advanceRenderedRagdolls, FATAL_RAGDOLL_LIFETIME_SCALE, prepareRagdoll, renderRagdoll } from './renderRagdolls.js';
import { advanceWreckRigidBodies, prepareWreckRigidBodies, removeWreckRigidBodies, writeWreckPiece } from './wreckRigidBodies.js';
import { METRES_PER_WORLD_UNIT as M } from '@silicon-hegemony/core/game/physicalScale.js';

export function trackBattlefieldUnitDeaths({
    unitLayer,
    battlefieldSim,
    vehicleHazards,
    volumetricVfx,
    ribbonTrails,
    gpuParticles,
}) {
    const { alive, vx, vy, lastHitDirX, lastHitDirY, lastHitSeverity } = battlefieldSim;
    // 探测刚阵亡/被摧毁的单位（仅扫描紧凑追踪槽位，且仅在物理步推进时检查，O(死亡数) 零空转！）
    const simStepNow = battlefieldSim.stepCount ?? -1;
    if (simStepNow !== unitLayer._lastDeathCheckStep || unitLayer._trackedAliveCount > battlefieldSim.activeCount) {
        unitLayer._lastDeathCheckStep = simStepNow;
        let deathVfxBudget = 8;
        const embarkedArr = battlefieldSim.embarkedFerryId || null;
        const tracked = unitLayer._trackedAliveSlots;
        const inTracked = unitLayer._inTrackedList;
        let writeIdx = 0;
        for (let ti = 0; ti < unitLayer._trackedAliveCount; ti += 1) {
            const i = tracked[ti];
            if (embarkedArr && embarkedArr[i] >= 0 && !unitLayer._wasAlive[i]) {
                unitLayer._wasAlive[i] = 0;
                inTracked[i] = 0;
                continue;
            }
            if (alive[i]) {
                tracked[writeIdx] = i;
                writeIdx += 1;
                continue;
            }
            inTracked[i] = 0;
            if (unitLayer._wasAlive[i]) {
                unitLayer._wasAlive[i] = 0;
                const dRole = unitLayer._lastRole[i];
                const dEra = unitLayer._lastEra[i];
                const vfx = unitLayer.assetRegistry.getUnitCombatVfxProfile({ role: dRole, era: dEra });
                const dIsAncientSiege = Boolean(vfx?.isAncientSiege);
                const dIsCavalry = Boolean(vfx?.isCavalry);
                const dIsVeh = Boolean(vfx?.isVehicle);
                const dIsSilicon = Boolean(vfx?.isSilicon);
                const dIsCaptain = Boolean(vfx?.isCaptain);
                const uid = battlefieldSim.unitUid?.[i];
                const hazard = dIsVeh ? vehicleHazards?.get(uid) : null;
                const failure = hazard?.failure ?? (dIsVeh && battlefieldSim.recentBattleCasualties
                    ?.findLast((casualty) => casualty.victimUid === uid)?.vehicleFailure);
                if (unitLayer._deathPool.length < MAX_DEATH_ANIMS && unitLayer._lastScale[i] > 0.01) {
                    const dwx = unitLayer._lastWx[i];
                    const dwy = unitLayer._lastWy[i];
                    const dwz = unitLayer._lastWz[i];
                    const dyaw = unitLayer._prevRenderYaw[i];
                    const lhx = lastHitDirX ? lastHitDirX[i] : 0;
                    const lhy = lastHitDirY ? lastHitDirY[i] : 0;
                    const hasLhd = (lhx * lhx + lhy * lhy) > 0.0025;
                    const hasChd = (unitLayer._hitDirX[i] * unitLayer._hitDirX[i] + unitLayer._hitDirZ[i] * unitLayer._hitDirZ[i]) > 0.0025;
                    const hdx = hasLhd ? lhx : (hasChd ? unitLayer._hitDirX[i] : -Math.sin(dyaw));
                    const hdz = hasLhd ? lhy : (hasChd ? unitLayer._hitDirZ[i] : -Math.cos(dyaw));
                    const hSev = Math.max(0.35, (lastHitSeverity && lastHitSeverity[i] > 0.05) ? lastHitSeverity[i] : (unitLayer._hitPower[i] || 0.55));
                    const seedAng = ((i * 2.399963) % (Math.PI * 2));
                    const popSpeed = (vfx?.partPopSpeedBase ?? 0.42) + ((i * 19) % 10) * (vfx?.partPopSpeedJitter ?? 0.04);
                    const popVy = (vfx?.partPopVyBase ?? 1.15) + ((i * 13) % 10) * (vfx?.partPopVyJitter ?? 0.06);
                    // 继承阵亡瞬间行进惯性速度（世界坐标单位/秒，限幅防异常飞出），让冲锋骑兵与行进坦克自然带惯性滑翻！
                    const rawInitVx = vx ? (vx[i] || 0) * SANDTABLE_WIDTH : 0;
                    const rawInitVz = vy ? (vy[i] || 0) * SANDTABLE_DEPTH : 0;
                    const initSpd = Math.hypot(rawInitVx, rawInitVz);
                    const clampMult = initSpd > 1.8 ? (1.8 / initSpd) : 1.0;
                    const initVx = rawInitVx * clampMult;
                    const initVz = rawInitVz * clampMult;

                    unitLayer._deathPool.push({
                        unitUid: uid,
                        failure,
                        wx: dwx,
                        wy: dwy,
                        wz: dwz,
                        initVx,
                        initVz,
                        yaw: dyaw,
                        turretYaw: unitLayer._lastTurretYaw[i] || dyaw,
                        hitDirX: hdx,
                        hitDirZ: hdz,
                        hitSev: hSev,
                        role: dRole,
                        era: dEra,
                        fIdx: unitLayer._lastFIdx[i],
                        scale: unitLayer._lastScale[i],
                        isVehicle: dIsVeh,
                        isAncientSiege: dIsAncientSiege,
                        isCavalry: dIsCavalry,
                        isSilicon: dIsSilicon,
                        isCaptain: dIsCaptain,
                        vfxProfile: vfx,
                        fallSign: ((i & 1) === 0 ? 1 : -1),
                        partVx: Math.cos(seedAng) * popSpeed + hdx * 0.35 + initVx * 0.55,
                        partVy: popVy,
                        partVz: Math.sin(seedAng) * popSpeed + hdz * 0.35 + initVz * 0.55,
                        partSpinX: (vfx?.partSpinX ?? 6.2) * ((i & 1) === 0 ? 1 : -1),
                        partSpinZ: (vfx?.partSpinZ ?? 4.8) * ((i & 2) === 0 ? 1 : -1),
                        bouncedSpark: false,
                        landedDust: false,
                        age: 0,
                        duration: (vfx?.wreckDurationSec ?? 2.6)
                            * (dIsVeh || dIsAncientSiege || dIsCavalry ? 1 : FATAL_RAGDOLL_LIFETIME_SCALE),
                    });

                    if (deathVfxBudget > 0 && vfx) {
                        deathVfxBudget -= 1;
                        if (dIsVeh && !hazard?.cookOffTriggered && (!failure || failure === 'catastrophic')) {
                            const blastScale = dRole === BATTLEFIELD_ROLES.TANK
                                ? (vfx.cookoffTankScale ?? 0.84)
                                : (vfx.cookoffOtherScale ?? 0.72);
                            const scorchRad = dRole === BATTLEFIELD_ROLES.TANK
                                ? (vfx.scorchRadiusTank ?? 0.76)
                                : (vfx.scorchRadiusOther ?? 0.62);
                            volumetricVfx?.spawnVolumetricExplosion(dwx, dwy + 0.08, dwz, {
                                scale: blastScale,
                                isArtillery: true,
                                isEnergy: dIsSilicon,
                            });
                            if (vfx.destroyLightningCount > 0) {
                                volumetricVfx?.spawnLightningBurst(dwx, dwy + 0.18, dwz, {
                                    count: vfx.destroyLightningCount,
                                    radius: vfx.destroyLightningRadius || 0.78,
                                });
                            }
                            ribbonTrails?.spawnDebrisAndSparks(dwx, dwy + 0.12, dwz, {
                                debrisCount: vfx.cookoffDebrisCount ?? 14,
                                sparkCount: vfx.cookoffSparkCount ?? 22,
                                scale: vfx.cookoffVfxScale ?? 1.08,
                                isEnergy: dIsSilicon,
                                dirX: hdx,
                                dirZ: hdz,
                            });
                            gpuParticles?.emitExplosion(dwx, dwy, dwz, { intensity: 0.92, isArtillery: true, isEnergy: dIsSilicon });
                            gpuParticles?.spawnScorchDecal(dwx, dwy, dwz, scorchRad, vfx.scorchDurationSec ?? 18.0);
                        } else if (dIsVeh && failure) {
                            gpuParticles?.emitChimneySmoke(dwx, dwy + 0.10, dwz, { isDarkFire: failure === 'burning', scale: 0.92 });
                        } else if (dIsAncientSiege) {
                            ribbonTrails?.spawnDebrisAndSparks(dwx, dwy + 0.10, dwz, {
                                debrisCount: vfx.cookoffDebrisCount ?? 16,
                                sparkCount: vfx.cookoffSparkCount ?? 6,
                                scale: vfx.cookoffVfxScale ?? 0.98,
                                isWood: true,
                                dirX: hdx,
                                dirZ: hdz,
                            });
                            gpuParticles?.emitMovementDust(dwx, dwy, dwz, { isHeavy: true });
                            gpuParticles?.spawnScorchDecal(dwx, dwy, dwz, vfx.scorchRadiusOther ?? 0.48, vfx.scorchDurationSec ?? 12.0);
                        } else if (dIsSilicon) {
                            volumetricVfx?.spawnLightningBurst(dwx, dwy + 0.14, dwz, {
                                count: vfx.destroyLightningCount || 2,
                                radius: vfx.destroyLightningRadius || 0.42,
                            });
                            ribbonTrails?.spawnDebrisAndSparks(dwx, dwy + 0.10, dwz, {
                                debrisCount: vfx.cookoffDebrisCount ?? 6,
                                sparkCount: vfx.cookoffSparkCount ?? 12,
                                scale: vfx.cookoffVfxScale ?? 0.72,
                                isEnergy: true,
                                dirX: hdx,
                                dirZ: hdz,
                            });
                        } else {
                            const isHeavyKill = hSev >= (vfx.blastLaunchThreshold ?? 0.70);
                            ribbonTrails?.spawnDebrisAndSparks(dwx, dwy + 0.08, dwz, {
                                debrisCount: isHeavyKill ? (vfx.cookoffHeavyDebrisCount ?? vfx.cookoffDebrisCount ?? 6) : (vfx.cookoffDebrisCount ?? 3),
                                sparkCount: isHeavyKill ? (vfx.cookoffHeavySparkCount ?? vfx.cookoffSparkCount ?? 7) : (vfx.cookoffSparkCount ?? 3),
                                scale: vfx.cookoffVfxScale ?? 0.56,
                                isBlood: Boolean(vfx.hitIsBlood),
                                dirX: hdx,
                                dirZ: hdz,
                            });
                            gpuParticles?.emitMovementDust(dwx, dwy, dwz, { isHeavy: dIsCavalry || isHeavyKill });
                        }
                    }
                }
                unitLayer._spawnAge[i] = 0;
                unitLayer._hitFlinch[i] = 0;
                unitLayer._hitPower[i] = 0;
                unitLayer._suppBlend[i] = 0;
            }
        }
        unitLayer._trackedAliveCount = writeIdx;
    }
}

export function renderBattlefieldUnitWrecks({
    unitLayer,
    vehicleHazards,
    isPaused,
    rawRenderDt,
    sampleSurfaceElev = null,
    ribbonTrails,
    gpuParticles,
    volumetricVfx,
    elapsedSec,
}) {
    const { _paletteFCount: fCount, _facRgb: facRgb } = unitLayer;
    const { r: engFR, g: engFG, b: engFB } = unitLayer._energyFlashColor;
    const { r: charR, g: charG, b: charB } = unitLayer._charColor;
    const { r: embR, g: embG, b: embB } = unitLayer._emberColor;
    const hasElev = typeof sampleSurfaceElev === 'function';
    const sampleGroundY = (wxPos, wzPos, fallbackY) => {
        if (!hasElev) return fallbackY;
        const [px, py] = worldToPlane(wxPos, wzPos);
        const y = sampleSurfaceElev(px, py);
        return Number.isFinite(y) ? y : fallbackY;
    };
    // 推进并合批渲染 3A 阵亡物理倒地 / 坦克飞炮塔+燃烧焦黑残骸 / 步兵定向击飞与落械（零额外 DrawCall！）
    if (unitLayer._deathPool.length > 0) {
        for (let d = unitLayer._deathPool.length - 1; d >= 0; d -= 1) {
            const item = unitLayer._deathPool[d];
            const hazard = item.isVehicle ? vehicleHazards?.get(item.unitUid) : null;
            if (hazard && !hazard.resolved) {
                item.waitingForWreck = true;
                continue;
            }
            if (item.waitingForWreck) {
                item.waitingForWreck = false;
                if (!hazard) item.age = item.duration;
                else {
                    item.failure = hazard.failure;
                    item.initVx = item.initVz = 0;
                }
            }
            if (!isPaused) item.age += rawRenderDt;
            if (item.age >= item.duration) {
                if (item.ragdoll) unitLayer._ragdollDynamics?.remove(item.ragdoll);
                removeWreckRigidBodies(unitLayer, item);
                const last = unitLayer._deathPool.length - 1;
                if (d !== last) unitLayer._deathPool[d] = unitLayer._deathPool[last];
                unitLayer._deathPool.pop();
                continue;
            }
            const bucket = unitLayer.ensureUnitEraBucket(item.role, item.era);
            if (!bucket) continue;
            if (item.isVehicle || item.isAncientSiege) prepareWreckRigidBodies(unitLayer, item, bucket, sampleGroundY);
            else if (!item.isCavalry) prepareRagdoll(unitLayer, item, bucket, sampleGroundY);
        }
        const dt = isPaused ? 0 : rawRenderDt;
        advanceRenderedRagdolls(unitLayer, dt, sampleSurfaceElev);
        advanceWreckRigidBodies(unitLayer, dt, sampleSurfaceElev);
        for (let d = unitLayer._deathPool.length - 1; d >= 0; d -= 1) {
            const item = unitLayer._deathPool[d];
            if (item.waitingForWreck) continue;
            const bucket = unitLayer.ensureUnitEraBucket(item.role, item.era);
            if (!bucket || bucket.cursor >= bucket.cfg.maxCount) continue;
            if (!item.isVehicle && !item.isAncientSiege && !item.isCavalry) {
                renderRagdoll(unitLayer, item, bucket, bucket.cursor, d, gpuParticles);
                continue;
            }

            const t = item.age / item.duration;
            const sinkFade = t > 0.76 ? (1 - (t - 0.76) / 0.24) : 1.0;
            const sc = item.scale * Math.max(0.05, sinkFade);
            const multiplier = sc / bucket.bodyScale;
            const sx = multiplier * bucket.widthScale;
            const sy = multiplier * bucket.heightScale;
            const sz = multiplier * bucket.lengthScale;
            const slot = bucket.cursor;
            const off = slot * 16;
            const hArr = bucket.hullMesh.instanceMatrix.array;
            const aArr = bucket.accentMesh.instanceMatrix.array;
            const dArr = bucket.darkMesh.instanceMatrix.array;

            if (item.isVehicle || item.isAncientSiege) {
                const { hull, part } = item.wreckPhysics;
                const at = writeWreckPiece(hArr, off, hull, sx, sy, sz);
                const wx = at.x / M, wz = at.z / M;
                for (let k = 0; k < 16; k += 1) dArr[off + k] = hArr[off + k];
                const detached = writeWreckPiece(aArr, off, part, sx, sy, sz);
                const px = detached.x / M, pz = detached.z / M;
                const floor = sampleGroundY(px, pz, item.wy);
                if (!item.bouncedSpark && !isPaused && item.age > 0.12 && detached.y - floor * M <= part.halfHeight * 1.4) {
                    item.bouncedSpark = true;
                    ribbonTrails?.spawnDebrisAndSparks(px, floor, pz, {
                        debrisCount: 4, sparkCount: item.isAncientSiege ? 2 : 8, scale: 0.55,
                        isEnergy: item.isSilicon, isWood: item.isAncientSiege,
                    });
                    gpuParticles?.emitMovementDust(px, floor, pz, { isHeavy: true });
                }

                // 燃烧黑烟火柱（残骸前 72% 寿命内持续冒浓烟明火，硅基残骸闪烁残余电弧！）
                if (!isPaused && t < 0.72 && ((unitLayer._dustFrameCounter + d * 7) % (item.isSilicon ? 18 : 7)) === 0) {
                    if (item.isSilicon) {
                        volumetricVfx?.spawnLightningBurst(wx, item.wy + 0.14, wz, { count: 1, radius: 0.30 });
                    } else if (item.isVehicle) {
                        gpuParticles?.emitChimneySmoke(wx, item.wy + 0.16, wz, { isDarkFire: item.failure !== 'disabled' && t < 0.45, scale: 0.88 - t * 0.35 });
                    }
                }

                // 车体焦黑余烬渐变（直接写入 instanceColor 数组，零 setColorAt/Color.copy 开销！）
                const dfi = item.fIdx < fCount ? item.fIdx : 0;
                const dOff = dfi * 3;
                const hColArr = bucket.hullMesh.instanceColor.array;
                const hc = slot * 3;
                if (item.age < 1.35 && item.isVehicle) {
                    const glow = (1 - item.age / 1.35) * (0.65 + 0.35 * Math.sin(elapsedSec * 22 + d)) * 0.72;
                    const invG = 1 - glow;
                    if (item.isSilicon) {
                        hColArr[hc] = charR * invG + engFR * glow;
                        hColArr[hc + 1] = charG * invG + engFG * glow;
                        hColArr[hc + 2] = charB * invG + engFB * glow;
                    } else {
                        hColArr[hc] = charR * invG + embR * glow;
                        hColArr[hc + 1] = charG * invG + embG * glow;
                        hColArr[hc + 2] = charB * invG + embB * glow;
                    }
                } else {
                    const cw = item.isAncientSiege ? 0.62 : 0.88;
                    const invC = 1 - cw;
                    hColArr[hc] = facRgb[dOff] * invC + charR * cw;
                    hColArr[hc + 1] = facRgb[dOff + 1] * invC + charG * cw;
                    hColArr[hc + 2] = facRgb[dOff + 2] * invC + charB * cw;
                }
            } else {
                // 步兵 / 铁骑 / 军团长：按来袭方向定向抛飞倒地 + 落地弹尘 + 兵器（darkMesh）脱手飞滚！
                const isBlastLaunch = item.hitSev >= 0.70;
                const fallDur = isBlastLaunch ? 0.56 : 0.38;
                const fallT = Math.min(1, item.age / fallDur);
                const invFall = 1 - fallT;
                const fallEase = 1 - invFall * invFall * invFall;
                const slideDist = fallEase * (item.isCavalry ? 0.44 : (isBlastLaunch ? 0.54 : 0.28));
                const coastDur = (item.isCavalry ? 0.34 : 0.20) * fallEase;
                const wx = item.wx + item.hitDirX * slideDist + (item.initVx || 0) * coastDur;
                const wz = item.wz + item.hitDirZ * slideDist + (item.initVz || 0) * coastDur;
                const bodyGroundY = sampleGroundY(wx, wz, item.wy);
                const hopY = Math.sin(fallT * Math.PI) * (isBlastLaunch ? 0.34 : (item.isCavalry ? 0.16 : 0.08));
                const wy = bodyGroundY + 0.01 + hopY - (1 - sinkFade) * 0.10;
                // 倒地方向与来袭击飞方向一致
                const fallYaw = Math.atan2(-item.hitDirX, -item.hitDirZ);
                const pitchX = -fallEase * (item.isCavalry ? 1.32 : 1.54);
                const rollZ = fallEase * (item.isCavalry ? 0.78 : 0.34) * item.fallSign;

                if (fallT >= 0.96 && !item.landedDust && !isPaused) {
                    item.landedDust = true;
                    gpuParticles?.emitMovementDust(wx, item.wy, wz, { isHeavy: item.isCavalry || isBlastLaunch });
                }

                writeYXZMatrix(hArr, off, wx, wy, wz, fallYaw, pitchX, rollZ, sx, sy, sz);
                for (let k = 0; k < 16; k += 1) aArr[off + k] = hArr[off + k];

                // 兵器/长矛/步枪/骑枪（darkMesh）在重击或骑兵阵亡时脱手翻滚落地！
                if (isBlastLaunch || item.isCavalry || item.isCaptain) {
                    const wt = Math.min(0.62, item.age);
                    const invWt = 1 - wt / 0.62;
                    const wEase = 1 - invWt * invWt;
                    const wHop = Math.sin((wt / 0.62) * Math.PI) * 0.22;
                    const wWx = item.wx + item.partVx * wEase * 0.95;
                    const wWz = item.wz + item.partVz * wEase * 0.95;
                    const wGroundY = sampleGroundY(wWx, wWz, item.wy);
                    writeYXZMatrix(
                        dArr,
                        off,
                        wWx,
                        wGroundY + 0.015 + wHop - (1 - sinkFade) * 0.08,
                        wWz,
                        item.yaw + wEase * 3.8 * item.fallSign,
                        -wEase * 1.55,
                        wEase * 0.9 * item.fallSign,
                        sx,
                        sy,
                        sz,
                    );
                } else {
                    for (let k = 0; k < 16; k += 1) dArr[off + k] = hArr[off + k];
                }

                const dfi = item.fIdx < fCount ? item.fIdx : 0;
                const dOff = dfi * 3;
                const cw = 0.32 + t * 0.52;
                const invC = 1 - cw;
                const hColArr = bucket.hullMesh.instanceColor.array;
                const hc = slot * 3;
                hColArr[hc] = facRgb[dOff] * invC + charR * cw;
                hColArr[hc + 1] = facRgb[dOff + 1] * invC + charG * cw;
                hColArr[hc + 2] = facRgb[dOff + 2] * invC + charB * cw;
            }
            if (bucket.animStateAttr) {
                const aOff = slot * 4;
                const animArr = bucket.animStateAttr.array;
                animArr[aOff] = 0;
                animArr[aOff + 1] = 0;
                animArr[aOff + 2] = 0;
                animArr[aOff + 3] = 0;
                bucket.rigStateAttr.array.fill(0, aOff, aOff + 4);
                bucket.rigControlsAttr.setXYZW(slot, 0, 0, 0, 0);
            }
            bucket.cursor = slot + 1;
        }
    }
}
