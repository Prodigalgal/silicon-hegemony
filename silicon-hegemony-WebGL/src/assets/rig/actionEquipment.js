import { ANIM_ACTION_MODES as MODE } from './rigConstants.js';

// aLimbMeta.w is reserved for the knee on leg vertices. Arm vertices with
// these values carry optional tools or weapons and share the arm pivots.
export const ACTION_EQUIPMENT = Object.freeze({ WORK_TOOL: 11, FARM_TOOL: 12, FIREARM: 13, MEDICAL: 14,
    PERSONAL: -1, PACK: -2 });

const visibility = {
    [ACTION_EQUIPMENT.WORK_TOOL]: [MODE.WORK_HAMMER, MODE.PLACE_BEAM, MODE.ASSEMBLE],
    [ACTION_EQUIPMENT.FARM_TOOL]: [MODE.FARM_HOE],
    [ACTION_EQUIPMENT.MEDICAL]: [MODE.MEDIC_TREAT, MODE.SELF_AID],
    [ACTION_EQUIPMENT.FIREARM]: [MODE.READY_WEAPON, MODE.RELOAD_WEAPON, MODE.GUN_RECOIL,
        MODE.MUSKET_FIRE, MODE.ENERGY_FIRE, MODE.RAMROD_LOAD, MODE.BOLT_CYCLE],
};

const hidden = {
    [ACTION_EQUIPMENT.PERSONAL]: [MODE.SELF_AID, MODE.PATIENT_PRONE, MODE.RIDING_BACK, MODE.CARRY_CRATE,
        MODE.LIFT_CARGO, MODE.PLACE_CARGO, MODE.OPEN_DOOR, MODE.CLIMB_STEP, MODE.WORK_HAMMER, MODE.FARM_HOE,
        MODE.PLACE_BEAM, MODE.ASSEMBLE, MODE.SURFACE_FINISH, MODE.CREW_CRANK, MODE.CREW_LOAD, MODE.CREW_OBSERVE,
        MODE.CREW_PUSH, MODE.OPERATE_LEVER, MODE.MEDIC_TREAT, MODE.STRETCHER_CARRY, MODE.BACK_CARRY,
        MODE.SALUTE, MODE.CELEBRATE, MODE.PARACHUTE_DANGLE, MODE.SOCIETY_TALK, MODE.SOCIETY_TRAIN, MODE.REST],
    [ACTION_EQUIPMENT.PACK]: [MODE.PATIENT_PRONE, MODE.RIDING_BACK, MODE.BACK_CARRY],
};

export function actionEquipmentVisible(tag, mode) {
    if (tag < 0) return !hidden[tag]?.includes(mode);
    return visibility[tag]?.includes(mode) ?? true;
}

// Imported rigs may already include a tool on the wrist. Scan only at bind time.
export function embeddedWorkModes(bundle) {
    const modes = new Set();
    for (const geo of Object.values(bundle)) {
        const meta = geo.getAttribute('aLimbMeta');
        for (let i = 0; i < (meta?.count ?? 0); i++) {
            const tag = meta.getW(i);
            if (tag === ACTION_EQUIPMENT.WORK_TOOL || tag === ACTION_EQUIPMENT.FARM_TOOL) {
                for (const mode of visibility[tag]) modes.add(mode);
            }
        }
    }
    return modes.size ? modes : null;
}

export const ACTION_EQUIPMENT_GLSL = /* glsl */ `
bool actionEquipmentVisible(float tag, float mode) {
    ${Object.entries(hidden).map(([tag, modes]) =>
        `if (tag == ${tag}.0) return !(${modes.map((value) => `mode == ${value}.0`).join(' || ')});`).join('\n    ')}
    ${Object.entries(visibility).map(([tag, modes]) =>
        `if (tag == ${tag}.0) return ${modes.map((value) => `mode == ${value}.0`).join(' || ')};`).join('\n    ')}
    return true;
}`;

