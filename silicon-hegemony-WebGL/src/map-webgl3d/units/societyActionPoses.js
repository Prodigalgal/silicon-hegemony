import { SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '@silicon-hegemony/core/game/eraCatalog.js';
import { ANIM_ACTION_MODES as MODE } from '../../assets/rigAssetCatalog.js';

// Each task has an explicit stationary pose and keeps locomotion while en route.
export const SOCIETY_ACTION_POSES = Object.freeze({
    [TASK.IDLE]: MODE.NONE,
    [TASK.WORKER_FETCH_MAT]: MODE.SEARCH,
    [TASK.WORKER_HAUL_TO_SITE]: MODE.CARRY_CRATE,
    [TASK.WORKER_BUILD_OR_REPAIR]: MODE.NONE, // The contact check owns this pose.
    [TASK.CIV_FARMING]: MODE.FARM_HOE,
    [TASK.CIV_LIGHT_DUTY]: MODE.SOCIETY_TALK,
    [TASK.CIV_HAUL_HARVEST]: MODE.CARRY_CRATE,
    [TASK.CIV_UNLOAD_HARVEST]: MODE.PLACE_CARGO,
    [TASK.CIV_LIFT_HARVEST]: MODE.LIFT_CARGO,
    [TASK.CIV_ENLIST_MILITIA]: MODE.SOCIETY_TRAIN,
    [TASK.MILITIA_DEFEND_ENGAGE]: MODE.READY_WEAPON,
    [TASK.MILITIA_UPGRADE_REGULAR]: MODE.SOCIETY_TRAIN,
    [TASK.CIV_RECLAIM_FARM]: MODE.FARM_HOE,
    [TASK.CIV_TRAIN_WORKER]: MODE.SOCIETY_TRAIN,
    [TASK.WORKER_TRAIN_PIONEER]: MODE.SOCIETY_TRAIN,
    [TASK.CIV_REST_HOME]: MODE.REST,
    [TASK.SOCIAL_GATHER]: MODE.REST,
    [TASK.MILITIA_SALUTE]: MODE.SALUTE,
    [TASK.CIV_FLEE_REFUGE]: MODE.SEARCH,
    [TASK.WORKER_HANDLING_CARGO]: MODE.SEARCH,
});

export function resolveInteractionMode(visit, handling) {
    if (visit?.phase === 'open' || visit?.phase === 'openToExit' || visit?.phase === 'close' || visit?.phase === 'releaseLatch') return MODE.OPEN_DOOR;
    if (handling?.phase === 'lift') return MODE.LIFT_CARGO;
    if (handling?.phase === 'place') return MODE.PLACE_CARGO;
    if (handling?.phase === 'carryCargo') return MODE.CARRY_CRATE;
    return MODE.NONE;
}

export function getCrewStationPose(sim, crew, member, moveBlend, clock) {
    const gun = member.equipment;
    if (moveBlend > 0.14) return { mode: MODE.CREW_PUSH, amount: moveBlend, lean: 0.20 };
    const cooldown = sim.attackCooldown[gun] ?? 0;
    const recoil = sim.fireRecoil[gun] ?? 0;
    const job = crew?.stations[member.seat];
    const cycle = (clock * 0.73 + member.seat * 0.19) % 1;
    if (job === 'loader' || job === 'ammunition') {
        const fireInterval = getEraRoleSpec(sim.role[gun], sim.unitEra[gun]).fireIntervalSec;
        const progress = Math.max(0, Math.min(1, 1 - cooldown / fireInterval));
        const reloading = cooldown > 0 && recoil < 0.7 && progress > 0;
        const action = job === 'loader' ? progress : Math.min(1, progress * 1.45);
        return reloading ? { mode: MODE.CREW_LOAD, amount: action, lean: Math.sin(action * Math.PI) * 0.22 }
            : { mode: MODE.CARRY_CRATE, amount: 0, lean: recoil * -0.08 };
    }
    if (job === 'gunner') return { mode: MODE.CREW_CRANK, amount: cycle, lean: 0.07 - recoil * 0.12 };
    if (job === 'observer' || job === 'commander') return { mode: MODE.CREW_OBSERVE, amount: cycle, lean: 0.06 };
    return { mode: MODE.OPERATE_LEVER, amount: cycle, lean: 0.04 };
}
