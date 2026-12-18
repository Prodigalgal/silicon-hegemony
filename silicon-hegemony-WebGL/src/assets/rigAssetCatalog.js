/** 体素单位骨骼属性与 CPU 动画求值。 */

import * as THREE from 'three';
import { ANIM_ACTION_MODES, LIMB_IDS, MAX_ANIM_ACTION_MODE, MAX_LIMB_ID } from './rig/rigConstants.js';
import { evaluateDraftHarness, evaluateDraftLeg } from './rig/draftHorse.js';
import { mountedPoint, RIDER_SPINE, DRAFT_HEAD } from './rig/mountedRig.js';
import { evaluateVehicleJoint } from './rig/vehicleJoints.js';
import { evaluateBipedJoint, refineBipedPose } from './rig/bipedJoints.js';
import { evaluateReachingArm } from './rig/armReach.js';
import { ACTION_EQUIPMENT, actionEquipmentVisible } from './rig/actionEquipment.js';
import { stowedPoint } from './rig/stowedGear.js';
import { evaluatePlantedLeg } from './rig/bipedFootIK.js';

export { LIMB_IDS, MAX_LIMB_ID, ANIM_ACTION_MODES } from './rig/rigConstants.js';

export { applyLimbRigShader } from './rig/limbRigShader.js';

export { DEFAULT_UNIT_RIG_PROFILES, mergeRigProfileMap, resolveUnitRigProfile } from './rig/unitRigProfiles.js';

export function packAnimModeAndCrouch(actionMode = 0, crouchBlend = 0) {
    const mode = Math.max(0, Math.min(MAX_ANIM_ACTION_MODE, Math.round(Number(actionMode) || 0)));
    const crouch = Math.max(0, Math.min(1, Number(crouchBlend) || 0));
    return mode + crouch * 0.8;
}

export function ensureLimbRigGeometryAttributes(geometry) {
    if (!geometry || !geometry.getAttribute) return geometry;
    const pos = geometry.getAttribute('position');
    if (!pos) return geometry;
    const count = pos.count;
    const existingPivot = geometry.getAttribute('aLimbPivot');
    if (!existingPivot || existingPivot.count !== count) {
        geometry.setAttribute('aLimbPivot', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    }
    const existingMeta = geometry.getAttribute('aLimbMeta');
    if (!existingMeta || existingMeta.count !== count) {
        geometry.setAttribute('aLimbMeta', new THREE.Float32BufferAttribute(new Float32Array(count * 4), 4));
    }
    return geometry;
}

/**
 * 校验几何体的可选骨骼关节属性（`aLimbPivot` / `aLimbMeta`）：
 * 若外部 GLB 未带骨骼属性则合法（后续由 `normalizeUnitRigBundle` 自动补齐安全刚体属性）；
 * 若携带骨骼属性，则强制校验顶点数一致、无 NaN/Infinity 且 `limbId` 落在合法区间 `[0, MAX_LIMB_ID]`。
 */
export function validateRigAttributes(assetId, geometry, slotName = 'geometry') {
    const errors = [];
    if (!geometry || !geometry.getAttribute) return { valid: true, errors };
    const pos = geometry.getAttribute('position');
    if (!pos) return { valid: true, errors };

    const pv = geometry.getAttribute('aLimbPivot');
    const meta = geometry.getAttribute('aLimbMeta');
    const joint = geometry.getAttribute('aLimbJoint');
    if (joint && (joint.count !== pos.count || joint.itemSize !== 4 || joint.array.some((value) => !Number.isFinite(value)))) {
        errors.push(`[${assetId}] slot "${slotName}" invalid aLimbJoint attribute`);
    }
    if (pv) {
        if (pv.itemSize !== 3) {
            errors.push(`[${assetId}] slot "${slotName}" invalid aLimbPivot itemSize`);
        } else if (pv.count !== pos.count) {
            errors.push(`[${assetId}] slot "${slotName}" aLimbPivot count (${pv.count}) != position count (${pos.count})`);
        } else {
            const arr = pv.array;
            for (let i = 0; i < arr.length; i += 1) {
                if (!Number.isFinite(arr[i])) {
                    errors.push(`[${assetId}] slot "${slotName}" aLimbPivot has non-finite value at ${i}`);
                    break;
                }
            }
        }
    }
    if (meta) {
        if (meta.itemSize !== 4) {
            errors.push(`[${assetId}] slot "${slotName}" invalid aLimbMeta itemSize`);
        } else if (meta.count !== pos.count) {
            errors.push(`[${assetId}] slot "${slotName}" aLimbMeta count (${meta.count}) != position count (${pos.count})`);
        } else {
            const arr = meta.array;
            for (let i = 0; i < arr.length; i += 4) {
                const lid = arr[i];
                if (!Number.isInteger(lid) || lid < 0 || lid > MAX_LIMB_ID) {
                    errors.push(`[${assetId}] slot "${slotName}" invalid limbId ${lid} at vertex ${i / 4}`);
                    break;
                }
                if (!Number.isFinite(arr[i + 1]) || !Number.isFinite(arr[i + 2]) || !Number.isFinite(arr[i + 3])) {
                    errors.push(`[${assetId}] slot "${slotName}" aLimbMeta has non-finite param at vertex ${i / 4}`);
                    break;
                }
            }
        }
    }
    return { valid: errors.length === 0, errors };
}

/**
 * 为任意单位模型包（含外部无骨骼 GLB）自动补齐安全刚体骨骼属性，确保与 GPU Limb Rig Shader 100% 兼容。
 */
export function normalizeUnitRigBundle(bundle) {
    if (!bundle || typeof bundle !== 'object') return bundle;
    for (const geo of Object.values(bundle)) {
        if (geo && typeof geo.getAttribute === 'function') {
            ensureLimbRigGeometryAttributes(geo);
        }
    }
    return bundle;
}

export function createAnimStateAttribute(maxCount, size = 4) {
    const arr = new Float32Array(Math.max(1, maxCount) * size);
    const attr = new THREE.InstancedBufferAttribute(arr, size);
    attr.setUsage(THREE.DynamicDrawUsage);
    return attr;
}

export function attachAnimStateAttribute(geometry, animStateAttr, rigStateAttr, rigControlsAttr) {
    if (!geometry || !animStateAttr) return;
    ensureLimbRigGeometryAttributes(geometry);
    geometry.setAttribute('aAnimState', animStateAttr);
    if (rigStateAttr) geometry.setAttribute('aRigState', rigStateAttr);
    if (rigControlsAttr) geometry.setAttribute('aRigControls', rigControlsAttr);
}

export function detachAnimStateAttribute(geometry) {
    if (!geometry || typeof geometry.deleteAttribute !== 'function') return;
    if (geometry.getAttribute('aAnimState')) {
        geometry.deleteAttribute('aAnimState');
    }
    geometry.deleteAttribute('aRigState');
    geometry.deleteAttribute('aRigControls');
    geometry.deleteAttribute('aLeftFoot');
    geometry.deleteAttribute('aRightFoot');
}

export function commitAnimStateRange(animStateAttr, count) {
    if (!animStateAttr || count <= 0) return;
    if (typeof animStateAttr.clearUpdateRanges === 'function') {
        animStateAttr.clearUpdateRanges();
        animStateAttr.addUpdateRange(0, count * animStateAttr.itemSize);
    }
    animStateAttr.needsUpdate = true;
}

/**
 * 与 GLSL `applyVoxelLimbToPosAndNormal` 逐行等价的 CPU 参考求值器。
 */
export function evaluateVoxelLimbTransform(pos, pivot, meta, animState, timeSec = 0, {
    joint = [0, 0, 0, 0], rig = [0, 0, 0, 0], controls = [0, 0], mount = null,
    leftFoot = null, rightFoot = null, instanceScales = [1, 1, 1], armReach = null, draftContact = null, draftSole = null, draftAccent = null,
} = {}) {
    const px = pivot[0] || 0;
    const py = pivot[1] || 0;
    const pz = pivot[2] || 0;
    let limbId = meta[0] || 0;
    // Missing/legacy palettes use the original neck pose. Cheeks and picking consume this same row.
    if (mount?.length >= (DRAFT_HEAD+1)*16 && limbId === LIMB_IDS.HORSE_HEAD)
        pos = mountedPoint(pos, mount, DRAFT_HEAD);
    if (mount && limbId >= LIMB_IDS.HORSE_FL && limbId <= LIMB_IDS.HORSE_BR) {
        const section = joint[3] === 2 ? 2 : meta[3] > 0 ? 1 : 0;
        return mountedPoint(pos, mount, (limbId - LIMB_IDS.HORSE_FL) * 3 + section);
    }
    if (mount && !limbId && joint[3] === 4) return mountedPoint(pos, mount, RIDER_SPINE);
    if (mount && !limbId && joint[3] === 5) return mountedPoint(pos, mount, joint[0]);
    if (mount && limbId === LIMB_IDS.BANNER && joint[3] === 3) {
        pos = [pos[0] + Math.max(0, 0.82 - pos[2]) * Math.sin(6.8 * timeSec - 9.5 * pos[2]) * 0.15, pos[1], pos[2]];
        limbId = LIMB_IDS.RIGHT_ARM;
    }
    if (animState[3] === ANIM_ACTION_MODES.DRAW_CART && animState[2] > 0.5 &&
        (joint[3] === -3 || (joint[3] === -2 && animState[2] < 2))) return [0, 0, 0];
    if (meta[3] < 0 && !actionEquipmentVisible(meta[3], Math.floor(animState[3] + 0.0001))) return [...pivot];
    if (joint[3] === 3 && limbId === LIMB_IDS.ENERGY_SHIELD) {
        limbId = LIMB_IDS.SHIELD_ARM;
        pos = [pos[0], pos[1], pos[2] + 0.006 * Math.sin(timeSec * 5.2)];
    } else if (joint[3] === 3 && limbId === LIMB_IDS.ROTARY_BARREL && meta[3] <= 0) {
        limbId = LIMB_IDS.RIGHT_ARM;
        const radius = rig[0] > 0 ? rig[0] + 0.0255 / Math.max(0.001, py - joint[1]) : 1.053;
        const cx = joint[0] + (joint[0] - px) * radius, cy = joint[1] + (joint[1] - py) * radius;
        const spin = timeSec * 1.5 + animState[2] * Math.PI * 2;
        const dx = pos[0] - cx, dy = pos[1] - cy;
        pos = [cx + Math.cos(spin) * dx - Math.sin(spin) * dy, cy + Math.sin(spin) * dx + Math.cos(spin) * dy, pos[2]];
    }
    const side = limbId === LIMB_IDS.LEFT_ARM || limbId === LIMB_IDS.SHIELD_ARM || limbId === LIMB_IDS.ZOMBIE_ARM_L ? 1
        : limbId === LIMB_IDS.RIGHT_ARM || limbId === LIMB_IDS.BOW_DRAW_ARM || limbId === LIMB_IDS.ZOMBIE_ARM_R ? 2
            : limbId === LIMB_IDS.LEFT_LEG ? 4 : limbId === LIMB_IDS.RIGHT_LEG ? 8 : 0;
    if (side && (Math.floor(Math.max(0, controls[0])) & side)) return [...pivot];
    if (meta[3] === ACTION_EQUIPMENT.PERSONAL && animState[3] === ANIM_ACTION_MODES.STOW_GEAR) {
        return stowedPoint(pos, pivot, limbId, animState[2], animState[0]);
    }
    if (controls[1] < -0.5 && (limbId === LIMB_IDS.LEFT_LEG || limbId === LIMB_IDS.RIGHT_LEG)) {
        const left = limbId === LIMB_IDS.LEFT_LEG;
        const angles = left ? leftFoot : rightFoot;
        if (angles) return evaluatePlantedLeg(pos, pivot, joint, meta[3], angles, rig[left ? 2 : 3], instanceScales);
    }
    let x = pos[0];
    let y = pos[1];
    let z = pos[2];
    if (limbId < 0.5) return [x, y, z];
    if (limbId >= LIMB_IDS.TURRET || (limbId === LIMB_IDS.ROTARY_BARREL && meta[3] > 0)) {
        return evaluateVehicleJoint(pos, pivot, meta, joint, rig, controls, timeSec, instanceScales, leftFoot, rightFoot);
    }

    const amp = meta[1] > 0.001 ? meta[1] : 1.0;
    const phaseOff = meta[2] || 0;
    const kneeDrop = meta[3] || 0;
    const draft = animState[3] === ANIM_ACTION_MODES.DRAW_CART;
    if (draft && (limbId === LIMB_IDS.LEFT_ARM || limbId === LIMB_IDS.RIGHT_ARM || limbId === LIMB_IDS.HORSE_HEAD)) {
        return evaluateDraftHarness(pos, pivot, joint, limbId, animState, timeSec, draftAccent);
    }
    if (draft && limbId >= LIMB_IDS.HORSE_FL && limbId <= LIMB_IDS.HORSE_BR) {
        const front = limbId <= LIMB_IDS.HORSE_FR;
        return evaluateDraftLeg(pos, pivot, joint, kneeDrop, front ? rig : controls, draftContact, front ? 0 : 2, draftSole);
    }

    if (limbId > 11.5 && limbId < 12.5) {
        const dx = x - px;
        const dz = z - pz;
        const dist = Math.hypot(dx, dz);
        const wPhase = timeSec * 6.8 - dist * 9.5 + (animState[0] || 0) * (draft ? 0.5 : 0.45) + phaseOff;
        const windAmp = (0.16 + (animState[1] || 0) * 0.26) * amp;
        return [
            x + Math.sin(wPhase) * dist * windAmp,
            y + Math.cos(wPhase * 0.82) * dist * windAmp * 0.28,
            z,
        ];
    }

    const phase = (animState[0] || 0) + phaseOff;
    const moveBlend = animState[1] || 0;
    const act = animState[2] || 0;
    const wRaw = animState[3] || 0;
    const mode = Math.floor(wRaw + 0.0001);
    if ((limbId === LIMB_IDS.LEFT_ARM || limbId === LIMB_IDS.RIGHT_ARM) && !actionEquipmentVisible(kneeDrop, mode)) return [px, py, pz];
    if (armReach && (side === 1 || side === 2) && limbId !== LIMB_IDS.ZOMBIE_ARM_L && limbId !== LIMB_IDS.ZOMBIE_ARM_R) {
        return evaluateReachingArm(pos, pivot, joint, side === 1 ? LIMB_IDS.LEFT_ARM : LIMB_IDS.RIGHT_ARM, armReach, kneeDrop);
    }
    const crouch = Math.max(0, Math.min(1, (wRaw - mode) * 1.25));
    const prog = 1.0 - act;

    let rx = 0;
    let ry = 0;
    let rz = 0;
    let kneeRx = 0;
    let tx = 0;
    let ty = 0;
    let tz = 0;

    if (limbId > 0.5 && limbId < 2.5) {
        const side = limbId < 1.5 ? 1.0 : -1.0;
        if (mode > 13.5 && mode < 14.5) {
            rx = Math.sin(phase * 1.35 + side * 1.1) * 0.30 * amp;
            kneeRx = (0.28 + Math.max(0, Math.cos(phase * 1.35 + side * 1.1)) * 0.25) * amp;
        } else {
            const stride = Math.sin(phase) * side;
            const lift = Math.max(0, Math.cos(phase) * side);
            rx = -stride * 0.66 * amp * moveBlend;
            kneeRx = (lift * 0.72 + Math.max(0, -stride) * 0.34) * moveBlend * amp;
            if (crouch > 0.01) {
                rx -= crouch * 0.40;
                kneeRx += crouch * 0.82;
            }
            if (act > 0.01 && mode >= 3.5 && mode <= 8.5) {
                const lungeStep = Math.sin(act * Math.PI);
                rx -= side * lungeStep * 0.32;
                kneeRx += Math.max(0, -side) * lungeStep * 0.28;
            }
        }
    } else if (limbId > 2.5 && limbId < 3.5) {
        if (mode > 15.5 && mode < 17.5) {
            rx = -0.45 - 0.76 * Math.sin(act * Math.PI);
            ry = 0.18;
        } else if (mode > 13.5 && mode < 14.5) {
            rx = -2.25;
            rz = -0.22 + Math.sin(phase * 1.1) * 0.08;
        } else if (mode > 2.5 && mode < 3.5) {
            rx = -1.16 + Math.sin(phase) * 0.08 * moveBlend;
            ry = 0.20;
        } else if (mode > 12.5 && mode < 13.5) {
            rx = -2.25 + Math.sin(timeSec * 10.5 + phase) * 0.30;
            rz = -0.24;
        } else {
            rx = Math.sin(phase) * 0.58 * amp * moveBlend;
            rz = -0.05 - Math.sin(timeSec * 2.2 + phaseOff) * 0.03 * (1.0 - moveBlend);
            if (mode > 0.5 && mode < 2.5) {
                rx = -0.46 + act * 0.28;
            } else if (mode > 9.5 && mode < 10.5 && act > 0.01) {
                rx = -0.34 - act * act * 0.26;
            } else if (mode > 3.5 && mode < 6.5 && act > 0.01) {
                rx += Math.sin(act * Math.PI) * 0.42;
            }
        }
    } else if (limbId > 3.5 && limbId < 4.5) {
        if (mode > 14.5 && mode < 15.5) {
            rx = -1.32 * Math.sin(act * Math.PI);
            ry = -0.36 * act;
        } else if (mode > 15.5 && mode < 17.5) {
            rx = -0.45 - 0.76 * Math.sin(act * Math.PI);
            ry = -0.18;
        } else if (mode > 17.5 && mode < 18.5) {
            rx = -0.10 - 0.70 * act;
            rz = 0.045 + 0.23 * act;
        } else if (mode > 18.5 && mode < 19.5) {
            rx = -0.66 - 0.78 * act;
            ry = -0.20;
        } else if (mode > 19.5 && mode < 20.5) {
            rx = -1.82 * act;
            ry = 0.28;
        } else if (mode > 13.5 && mode < 14.5) {
            rx = -2.25;
            rz = 0.22 - Math.sin(phase * 1.1) * 0.08;
        } else if (mode > 2.5 && mode < 3.5) {
            rx = -1.16 - Math.sin(phase) * 0.08 * moveBlend;
            ry = -0.20;
        } else if (mode > 0.5 && mode < 1.5) {
            rx = -1.48 + act * 2.08;
        } else if (mode > 1.5 && mode < 2.5) {
            rx = -0.78 + act * 1.24;
        } else if (mode > 11.5 && mode < 12.5) {
            rx = -1.78 * act;
            ry = -0.32 * act;
            rz = 0.18 * act;
        } else if (mode > 12.5 && mode < 13.5) {
            rx = -2.25 - Math.sin(timeSec * 10.5 + phase) * 0.30;
            rz = 0.24;
        } else {
            rx = -Math.sin(phase) * 0.54 * amp * moveBlend;
            rz = 0.04 + Math.sin(timeSec * 2.2 + phaseOff) * 0.025 * (1.0 - moveBlend);
            if (act > 0.01) {
                const swing = Math.sin(act * Math.PI);
                if (mode > 3.5 && mode < 4.5) {
                    const thrust = prog < 0.28
                        ? -Math.sin((prog / 0.28) * Math.PI * 0.5) * 0.14
                        : Math.sin(Math.min(1.0, (prog - 0.28) / 0.52) * Math.PI) * 0.46;
                    tz += thrust * Math.max(0.55, amp);
                    rx += -0.22 * swing;
                    ry += -0.10 * swing;
                } else if (mode > 4.5 && mode < 5.5) {
                    const wind = prog < 0.34 ? Math.sin((prog / 0.34) * Math.PI * 0.5) : 1.0;
                    const chop = prog >= 0.34 ? Math.sin(Math.min(1.0, (prog - 0.34) / 0.56) * Math.PI) : 0.0;
                    rx += -1.18 * wind * (1.0 - chop * 0.85) + chop * 1.15;
                    ry += (0.5 - prog) * 1.35 * swing;
                    rz += chop * 0.36;
                } else if (mode > 5.5 && mode < 6.5) {
                    if (prog < 0.38) {
                        rx -= Math.sin((prog / 0.38) * Math.PI * 0.5) * 1.55;
                    } else {
                        const u = Math.sin(Math.min(1.0, (prog - 0.38) / 0.56) * Math.PI);
                        rx += -1.55 * (1.0 - u) + u * 1.05;
                    }
                } else if (mode > 6.5 && mode < 7.5) {
                    tz += swing * 0.28;
                    rx -= swing * 0.24;
                } else if (mode > 9.5 && mode < 10.5) {
                    const kick = act * act;
                    rx -= kick * 0.38;
                    tz -= kick * 0.08;
                }
            }
        }
    } else if (limbId > 4.5 && limbId < 6.5) {
        const gallopEff = Math.max(moveBlend, (mode > 3.5 && mode < 4.5) ? act * 0.85 : 0);
        const p = phase * 1.25 + (limbId < 5.5 ? 0.0 : 0.88);
        const s = Math.sin(p);
        const c = Math.cos(p);
        rx = (-s * 0.84 - 0.08) * gallopEff * amp;
        kneeRx = (Math.max(0, c) * 0.96 + Math.max(0, s) * 0.28) * gallopEff * amp;
    } else if (limbId > 6.5 && limbId < 8.5) {
        const gallopEff = Math.max(moveBlend, (mode > 3.5 && mode < 4.5) ? act * 0.85 : 0);
        const p = phase * 1.25 + (limbId < 7.5 ? 3.05 : 3.88);
        const s = Math.sin(p);
        const c = Math.cos(p);
        rx = (-s * 0.80 + 0.06) * gallopEff * amp;
        kneeRx = -(Math.max(0, c) * 0.82 + Math.max(0, -s) * 0.24) * gallopEff * amp;
    } else if (limbId > 8.5 && limbId < 9.5) {
        const gallopEff = Math.max(moveBlend, (mode > 3.5 && mode < 4.5) ? act * 0.85 : 0);
        rx = (0.075 + Math.sin(phase - 0.65) * 0.15) * gallopEff * amp
            + (1.0 - gallopEff) * Math.sin(timeSec * 1.9 + phaseOff) * 0.06;
        if (mode > 3.5 && mode < 4.5 && act > 0.01) {
            rx += Math.sin(act * Math.PI) * 0.22;
        }
    } else if (limbId > 9.5 && limbId < 10.5) {
        rx = (0.34 + Math.sin(phase + 1.1) * 0.28) * moveBlend * amp
            + Math.sin(timeSec * 2.6 + phaseOff) * 0.07;
        ry = Math.cos(timeSec * 2.1 + phaseOff) * (0.14 + moveBlend * 0.14);
    } else if (limbId > 10.5 && limbId < 11.5) {
        rx = phase * 1.45 * amp;
    } else if (limbId > 12.5 && limbId < 14.5) {
        const isLeft = limbId < 13.5 ? 1.0 : -1.0;
        const zp = phase * 0.92 + (isLeft > 0 ? 0.0 : 2.35);
        rx = Math.sin(zp) * (0.30 * moveBlend + 0.10) * amp;
        ry = Math.cos(zp * 0.72) * 0.16 * isLeft;
        rz = isLeft * -0.06;
        if (mode > 7.5 && mode < 8.5 && act > 0.01) {
            const lunge = Math.sin(act * Math.PI);
            const slash = prog < 0.36
                ? -Math.sin((prog / 0.36) * Math.PI * 0.5) * 0.85
                : (-0.85 + Math.sin(Math.min(1.0, (prog - 0.36) / 0.56) * Math.PI * 0.5) * 1.95);
            rx += slash;
            tz += lunge * 0.18;
        }
    } else if (limbId > 14.5 && limbId < 15.5) {
        rx = Math.sin(phase) * 0.16 * amp * moveBlend;
        ry = 0.08 + Math.cos(phase) * 0.08 * moveBlend;
        if (mode > 6.5 && mode < 7.5 && act > 0.01) {
            const bash = Math.sin(act * Math.PI);
            tz += bash * 0.34;
            ry -= bash * 0.26;
            rx -= bash * 0.14;
        } else if (mode > 3.5 && mode < 4.5 && act > 0.01) {
            const brace = Math.sin(act * Math.PI);
            ry += brace * 0.22;
            tz -= brace * 0.06;
        }
    } else if (limbId > 15.5 && limbId < 16.5) {
        rx = -Math.sin(phase) * 0.38 * amp * moveBlend;
        if (mode > 8.5 && mode < 9.5 && act > 0.01) {
            const draw = Math.sin(act * Math.PI);
            tz -= draw * 0.24;
            rx -= draw * 0.28;
        }
    } else if (limbId > 16.5 && limbId < 17.5) {
        if (mode > 10.5 && mode < 11.5 && act > 0.01) {
            const whip = Math.sin(Math.min(1.0, act * 1.25) * Math.PI);
            rx = whip * 1.65 * amp;
        }
    } else if (limbId > 17.5 && limbId < 18.5) {
        rx = Math.sin(timeSec * 2.4 + phaseOff) * 0.04 * (1.0 - moveBlend)
            + Math.sin(phase * 2.0) * 0.03 * moveBlend;
        ry = Math.sin(timeSec * 1.3 + phaseOff * 1.7) * 0.08 * (1.0 - moveBlend);
    } else if (limbId > 18.5 && limbId < 19.5) {
        const pulse = Math.sin(timeSec * 7.2 + phaseOff + (animState[0] || 0) * 0.5);
        ty += pulse * 0.025 * amp;
        rx = moveBlend * 0.24 * amp + pulse * 0.04;
    } else if (limbId > 19.5 && limbId < 20.5) {
        const spin = (mode > 9.5 && mode < 10.5 && act > 0.01)
            ? (timeSec * 26.0 + act * Math.PI * 2)
            : (timeSec * 1.5 * moveBlend);
        rz = spin * amp;
    } else if (limbId > 20.5 && limbId < 21.5) {
        const pulse = Math.sin(timeSec * 5.2 + phaseOff);
        ty += pulse * 0.02 * amp;
        if (act > 0.01 && ((mode > 6.5 && mode < 7.5) || (mode > 9.5 && mode < 10.5))) {
            const flare = Math.sin(act * Math.PI);
            tz += flare * 0.22 * amp;
            ry -= flare * 0.16;
        }
    }

    ({ rx, ry, rz, kneeRx } = refineBipedPose(limbId, mode, act, moveBlend, phase, rig[1], { rx, ry, rz, kneeRx }));
    if (draft && limbId === LIMB_IDS.HORSE_TAIL) rx += draftAccent?.[3] ?? 0;
    if (limbId === LIMB_IDS.HEAD) {
        ry += controls[2] ?? 0;
        rx += controls[3] ?? 0;
    }
    if (joint[3] > 0) [x, y, z] = evaluateBipedJoint([x, y, z], pivot, joint, mode, act, phase, moveBlend, kneeRx, limbId, rig[0]);

    const rotX = (vx, vy, vz, a) => {
        const s = Math.sin(a);
        const c = Math.cos(a);
        return [vx, vy * c - vz * s, vy * s + vz * c];
    };
    const rotY = (vx, vy, vz, a) => {
        const s = Math.sin(a);
        const c = Math.cos(a);
        return [vx * c + vz * s, vy, -vx * s + vz * c];
    };
    const rotZ = (vx, vy, vz, a) => {
        const s = Math.sin(a);
        const c = Math.cos(a);
        return [vx * c - vy * s, vx * s + vy * c, vz];
    };

    if (kneeDrop > 0.001 && Math.abs(kneeRx) > 0.0001) {
        const ky = py - kneeDrop;
        const [kx, kyy, kz] = rotX(x - px, y - ky, z - pz, kneeRx);
        x = px + kx;
        y = ky + kyy;
        z = pz + kz;
    }

    let rvx = x - px;
    let rvy = y - py;
    let rvz = z - pz;
    if (Math.abs(rz) > 0.0001) [rvx, rvy, rvz] = rotZ(rvx, rvy, rvz, rz);
    if (Math.abs(rx) > 0.0001) [rvx, rvy, rvz] = rotX(rvx, rvy, rvz, rx);
    if (Math.abs(ry) > 0.0001) [rvx, rvy, rvz] = rotY(rvx, rvy, rvz, ry);

    const transformed = [px + rvx + tx, py + rvy + ty, pz + rvz + tz];
    if (mount && (limbId === LIMB_IDS.HEAD || limbId === LIMB_IDS.LEFT_ARM || limbId === LIMB_IDS.RIGHT_ARM)) {
        return mountedPoint(transformed, mount, RIDER_SPINE);
    }
    return transformed;
}
