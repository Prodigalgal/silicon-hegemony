import { ANIM_ACTION_MODES as MODE } from '../rig/rigConstants.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';

export function workPropForAction(role, mode) {
    if (role === R.CIVILIAN && mode === MODE.FARM_HOE) return 'hoe';
    if (role !== R.WORKER && role !== R.PIONEER) return null;
    switch (mode) {
        case MODE.FARM_HOE: return 'spade';
        case MODE.WORK_HAMMER: return 'hammer';
        case MODE.ASSEMBLE: return 'mallet';
        case MODE.SURFACE_FINISH: return 'float';
        case MODE.PLACE_BEAM: return 'beam';
        default: return null;
    }
}

const clamp = (t) => Math.max(0, Math.min(1, t));

// Rest positions are relative to the fixture, independent of the worker's yaw.
// The suspended beam stays below the carried box. The mallet lies head down.
const rest = {
    spade: [-0.19, 0, 0.704, -0.14, -0.21],
    beam: [0, 0.625, 0.394, 0, 0],
    mallet: [0.21, 1.1995, 0.325, Math.PI / 2, 0],
    float: [0.312, 0.903, 0.49, 0, 0],
};
export const stageTool = { foundation: 'spade', frame: 'beam', enclosure: 'mallet', finishing: 'float' };

export function pickupWorkTool(type, raised, out) {
    const start = rest[type];
    out.x = start[0] + (out.x - start[0]) * raised;
    out.y = start[1] + (out.y - start[1]) * raised;
    out.z = start[2] + (out.z - start[2]) * raised;
    out.rx = start[3] + (out.rx - start[3]) * raised;
    out.rz = start[4] + (out.rz - start[4]) * raised;
    if (type === 'mallet') out.y += 0.055 * Math.sin(Math.PI * raised);
    if (type === 'float') out.z -= 0.078 * Math.sin(Math.PI * raised);
}

// Coordinates relative to the centre of the stance, in metres. The tool leads the hands.
export function sampleWorkContact(type, blend, out) {
    const t = clamp(blend);
    out.rx = out.ry = out.rz = 0;
    out.soil = false;
    out.leftX = -0.19;
    out.leftY = 1.02;
    out.leftZ = 0.42;
    if (type === 'spade' || type === 'hoe') {
        const shovel = type === 'spade';
        out.x = -0.274;
        out.y = (1 - t) * (shovel ? 0.865 : 0.757) + 0.008;
        out.z = 1.225 - (shovel ? 0.485 : 0.49) * t;
        out.rx = -1.16 + t * (shovel ? 0.68 : 0.657);
        out.rz = -0.41;
        out.soil = true;
    } else if (type === 'beam') {
        const progress = clamp(t * 2);
        out.x = 0;
        out.y = 0.968 + 0.732 * progress;
        out.z = 0.394;
    } else if (type === 'float') {
        const progress = clamp((t - 0.08) / 0.37);
        out.x = 0.043 + 0.28 * progress;
        out.y = 1.01 + 0.41 * progress;
        out.z = 0.49;
        out.rz = 0.32 - 0.46 * progress;
        out.leftY = 0.92;
        out.leftZ = 0.34;
    } else if (type === 'spanner') {
        out.x = 0.16 + 0.12 * Math.sin(5.2 * t);
        out.y = 0.963 + 0.13 * t;
        out.z = 0.52;
        out.rx = 0.82;
        out.rz = 1.72 * t - 0.16;
    } else {
        const assembly = type === 'mallet';
        const progress = assembly ? clamp(t * 2) : t;
        out.x = 0.257 - 0.047 * progress;
        out.y = (assembly ? 1.415 : 1.53) - (assembly ? 0.2155 : 0.57) * progress;
        out.z = 0.302 + (assembly ? 0.116 : 0.203) * progress;
        out.rx = (assembly ? 0.39 : -0.17) + (assembly ? Math.PI / 2 - 0.39 : 2.13) * progress;
        out.leftY = assembly ? 1.137 : 0.958;
        out.leftZ = assembly ? 0.513 : 0.477;
    }
    return out;
}
