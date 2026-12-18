import { ATTACK_ANIM_KINDS as KIND } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rig/rigConstants.js';

const ATTACK_MODES = {
    [KIND.BOW_DRAW]: MODE.BOW_DRAW,
    [KIND.JAVELIN_THROW]: MODE.JAVELIN_RELEASE,
    [KIND.CROSSBOW_RELEASE]: MODE.CROSSBOW_RELEASE,
    [KIND.SHOULDER_LAUNCH]: MODE.SHOULDER_LAUNCH,
};

const WEAPON_MODES = {
    arrow: MODE.BOW_DRAW,
    javelin: MODE.JAVELIN_RELEASE,
    crossbow: MODE.CROSSBOW_RELEASE,
    at_rocket: MODE.SHOULDER_LAUNCH,
    energy_rocket: MODE.SHOULDER_LAUNCH,
    mg: MODE.SUPPORT_FIRE,
    energy_mg: MODE.SUPPORT_FIRE,
    sniper: MODE.PRECISION_FIRE,
    energy_sniper: MODE.PRECISION_FIRE,
    musket: MODE.MUSKET_FIRE,
    energy_rifle: MODE.ENERGY_FIRE,
    breacher_shotgun: MODE.SHIELDED_FIRE,
};

const MANUAL_ACTIONS = {
    musket: MODE.RAMROD_LOAD,
    crossbow: MODE.CROSSBOW_SPAN,
    sniper: MODE.BOLT_CYCLE,
    at_rocket: MODE.RELOAD_WEAPON,
    energy_rocket: MODE.RELOAD_WEAPON,
};

const RECOIL_PITCH = {
    [MODE.BOW_DRAW]: 0.06,
    [MODE.JAVELIN_RELEASE]: -0.30,
    [MODE.CROSSBOW_RELEASE]: 0.04,
    [MODE.SHOULDER_LAUNCH]: -0.06,
    [MODE.SUPPORT_FIRE]: 0.13,
    [MODE.PRECISION_FIRE]: 0.10,
    [MODE.MUSKET_FIRE]: 0.24,
    [MODE.ENERGY_FIRE]: 0.035,
    [MODE.SHIELDED_FIRE]: 0.16,
};

export function getInfantryAttackMode(weapon, kind) {
    return ATTACK_MODES[kind] ?? WEAPON_MODES[weapon] ?? MODE.GUN_RECOIL;
}

export function getInfantryRecoilPitch(mode) {
    return RECOIL_PITCH[mode] ?? 0.17;
}

export function getInfantryManualAction(weapon, fireInterval, cooldown) {
    const mode = MANUAL_ACTIONS[weapon];
    if (!mode || cooldown <= 0 || cooldown > fireInterval * 1.25) return null;
    const progress = 1 - cooldown / fireInterval;
    if (progress <= 0.10 || progress >= 0.98) return null;
    return { mode, amount: Math.min(1, (progress - 0.10) / 0.88) };
}
