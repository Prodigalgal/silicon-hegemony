import { ATTACK_ANIM_KINDS as KIND, BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rig/rigConstants.js';
import { getInfantryAttackMode, getInfantryRecoilPitch } from './infantryWeaponPoses.js';
import { DEFAULT_UNIT_ANIMATION } from '../../assets/animation/unitAnimation.js';
import { applyWorkClip } from '../../assets/animation/humanClips.js';
import { angleDiff } from './voxelUnitMatrices.js';

const TAU = Math.PI * 2;

// Amplitudes below are metres, angles are radians. No transform changes body dimensions.
const exertion = {
    [KIND.THRUST]: [MODE.MELEE_THRUST, 0.115, 0.163, 0.032],
    [KIND.CLEAVE]: [MODE.MELEE_CLEAVE, 0.099, 0.190, -0.106],
    [KIND.SHIELD_BASH]: [MODE.SHIELD_BASH, 0.113, 0.153, 0.114],
    [KIND.BLUNT_SMASH]: [MODE.MELEE_SMASH, 0.091, 0.236, -0.052],
    [KIND.BITE_LUNGE]: [MODE.BITE_LUNGE, 0.153, 0.226, 0.088],
};


function footMotion(p, m) {
    const style = m.animation ?? DEFAULT_UNIT_ANIMATION;
    const { phase, move, run, role, turn, suppress, attack, kind, spec } = m;
    const undead = role === R.ZOMBIE, officer = role === R.CAPTAIN;
    const cycle = Math.sin(phase);
    p.pitch = move * ((officer ? 0.042 : 0.064) + run * 0.14 + Math.cos(phase) * 0.018) * style.runLean + 0.227 * suppress;
    p.roll = move * cycle * (0.036 + run * 0.03) * style.strideSway + turn * 0.52 * style.bank;
    p.rise = (0.036 + run * 0.047) * cycle ** 2 * move * style.lift;
    if (undead) {
        p.pitch += 0.163 + 0.046 * Math.cos(phase + 0.7);
        p.roll += 0.056 * cycle + 0.036;
    }
    // Lower around the pelvis before extending the legs behind the body.
    // Suppression and an explicit squat share, rather than stack, the dip.
    const squat = Math.min(1, m.stance || 0);
    p.pitch += (0.34 - 0.19 * suppress) * squat;
    p.lower += Math.max(0, 0.285 - 0.37 * suppress) * squat;
    p.roll *= 1 - 0.37 * squat;
    p.rise *= 1 - 0.52 * squat;
    if (m.carry) {
        p.mode = MODE.CARRY_CRATE;
        p.amount = 1;
        p.pitch -= 0.07;
        p.roll *= 0.47;
    }
    if (m.working || m.farming) {
        const progress = ((phase / TAU) % 1 + 1) % 1;
        applyWorkClip(p, style.clips, m.working ? m.stage : 'till', progress);
        if (m.working && m.stage && m.fatigue > 0) {
            // Settle on bent knees between strokes without moving the contact point.
            const recovery = Math.min(1, m.fatigue) * Math.max(0, Math.cos(progress * TAU)) ** 2;
            p.pitch += 0.049 * recovery;
            p.lower += 0.032 * recovery;
        }
    }
    if (attack > 0.01) {
        p.amount = attack;
        const pose = exertion[kind] ?? (spec.isMelee ? exertion[KIND.CLEAVE] : null);
        if (pose) {
            const pulse = Math.sin(attack * Math.PI);
            p.mode = pose[0];
            p.forward = pulse * pose[1];
            p.pitch += pulse * pose[2];
            p.roll += pulse * pose[3];
            p.lower = pulse * 0.093;
        } else {
            p.mode = getInfantryAttackMode(spec.weaponKind, kind);
            p.pitch -= attack * attack * getInfantryRecoilPitch(p.mode) * 0.65;
        }
    } else if (m.celebrate && p.mode === MODE.NONE) {
        p.mode = MODE.CELEBRATE;
        p.amount = 1;
        p.lower = 0.06 * (0.5 + 0.5 * Math.cos(phase * 3));
    }
}

function mountMotion(p, m) {
    const style = m.animation ?? DEFAULT_UNIT_ANIMATION;
    const { role, phase, move, turn, attack, kind } = m;
    const chariot = role === R.CHARIOT;
    p.rise = -move * Math.cos(phase * 2) * (chariot ? 0.006 : 0.026) * style.lift;
    p.pitch = move * Math.sin(phase) * (chariot ? 0.012 : 0.032) * style.runLean;
    p.roll = turn * (chariot ? 0.32 : 0.65) * style.bank + move * Math.cos(phase) * 0.025 * style.strideSway;
    if (attack > 0.01) {
        p.mode = chariot
            ? (kind === KIND.LANCE_CHARGE ? MODE.MELEE_THRUST : MODE.BOW_DRAW)
            : MODE.MELEE_THRUST;
        p.amount = attack;
        p.pitch += Math.sin(attack * Math.PI) * (kind === KIND.LANCE_CHARGE ? 0.066 : 0.023);
    }
}

function chassisMotion(p, m) {
    const style = m.animation ?? DEFAULT_UNIT_ANIMATION;
    const { rig, phase, move, time, seed, turn, role, yaw, turretYaw, recoil, kind } = m;
    const floating = rig.locomotion === 'hover';
    const waves = Math.sin(time * 2.34 + seed);
    p.rise = floating ? 16 * ((rig.hoverHeight ?? 0.026) + waves * (rig.hoverWaveAmp ?? 0.008) * 0.42 * style.suspension)
        : move * (1 - Math.cos(phase * 2)) * 0.009 * style.suspension;
    p.pitch = floating ? move * (rig.pitchAmp ?? 0.06) * style.runLean : move * Math.sin(phase) * 0.009 * style.suspension;
    p.roll = turn * (floating ? 0.74 : 0.29) * style.bank + move * Math.cos(phase) * (floating ? 0.035 : 0.008) * style.suspension;
    if (role === R.TANK || role === R.CHARIOT || role === R.AA_VEHICLE || role === R.SAM_VEHICLE) {
        p.upperYaw = angleDiff(yaw, turretYaw);
    }
    if (rig.hasCatapultArm && (recoil > 0.01 || kind === KIND.CATAPULT_THROW)) {
        p.mode = MODE.CATAPULT_THROW;
        p.amount = m.attack;
        p.pitch -= Math.sin(Math.min(1, m.attack * 1.25) * Math.PI) * 0.044;
    } else if (recoil > 0.01) {
        p.mode = rig.defaultAttackMode || MODE.GUN_RECOIL;
        p.amount = recoil;
        const kick = recoil * recoil;
        const settle = Math.sin((1 - recoil) * Math.PI * 1.4) * recoil;
        p.pitch -= kick * Math.min(0.069, rig.recoilKickPitch ?? 0.053) - settle * 0.012;
        p.forward -= kick * Math.min(0.105, (rig.recoilKickBack ?? 0.029) * 3);
        p.upperBack = recoil * (rig.turretRecoilBack ?? 0.057);
        p.upperPitch = -kick * 0.05;
    }
}

export function resolveBodyMotion(m) {
    const p = { pitch: 0, roll: 0, rise: 0, lower: 0, forward: 0, upperYaw: 0, upperPitch: 0, upperBack: 0,
        mode: MODE.NONE, amount: 0, dx: 0, dz: 0 };
    if (m.rig.isMounted) mountMotion(p, m);
    else if (m.rig.isVehicle) chassisMotion(p, m);
    else footMotion(p, m);
    const machine = m.rig.isVehicle || m.rig.isMounted;
    p.dx = Math.sin(m.yaw) * p.forward;
    p.dz = Math.cos(m.yaw) * p.forward;
    if (m.flinch > 0.01) {
        const response = m.flinch ** 2 * Math.min(1, Math.max(0.35, m.power || 0.5));
        const tilt = response * (machine ? 0.048 : 0.217);
        p.pitch += (m.hitX * Math.sin(m.yaw) + m.hitZ * Math.cos(m.yaw)) * tilt;
        p.roll -= (m.hitX * Math.cos(m.yaw) - m.hitZ * Math.sin(m.yaw)) * tilt;
        const shift = response * (machine ? 0.035 : 0.072);
        p.dx += m.hitX * shift;
        p.dz += m.hitZ * shift;
        if (!machine) p.lower += response * 0.074;
    }
    if (m.health < 0.52) {
        const impairment = (0.52 - m.health) / 0.52;
        if (machine) p.roll += (m.seed % 2 ? 1 : -1) * impairment * 0.044;
        else {
            p.pitch += impairment * 0.118;
            p.roll += Math.sin(m.phase) * impairment * 0.086;
        }
    }
    p.dx = metresToWorld(p.dx);
    p.dz = metresToWorld(p.dz);
    p.height = metresToWorld(p.rise - p.lower);
    return p;
}
