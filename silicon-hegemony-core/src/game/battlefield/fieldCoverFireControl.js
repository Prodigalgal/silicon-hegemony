import { FIELD_COVER_FIRE_PHASES as PHASE } from './fieldCoverProfiles.js';
import { findSideFiringPoint, isProtectedFrom, isSideFiringPointOpen } from '../../ai/tactics/fieldCoverAi.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../sovereignty/worldSiteCatalog.js';

const RECOVER_SUPPRESSION = 0.35;
const PEEK_AIM_SEC = 0.18;
const EXPOSED_AFTER_SHOT_SEC = 0.16;

function resetFire(fire, phase) {
    fire.phase = phase;
    fire.untilSec = 0;
    fire.pointIndex = null;
}

export function canFireFromFieldCover(sim, unit, slot, hasTarget, targetX, targetY, raster) {
    if (!slot) return true;
    const now = sim.simTimeSec;
    const fire = slot.fireControl ??= { phase: PHASE.COVERED, untilSec: 0 };
    const suppression = sim.suppression[unit];
    const fatigue = sim.fatigue[unit] || 0;
    const experience = Math.min(3, sim.veteranRank[unit]);
    const suppressionThreshold = 0.70 + (sim.morale[unit] - 0.65) * 0.1 + experience * 0.025 - fatigue * 0.08;
    if (suppression >= suppressionThreshold || (fire.phase === PHASE.SUPPRESSED && suppression > RECOVER_SUPPRESSION)) {
        resetFire(fire, PHASE.SUPPRESSED);
        return false;
    }
    if (hasTarget && !isProtectedFrom(slot, targetX, targetY)) {
        slot.fireControl = null;
        return true;
    }
    if (!hasTarget) {
        resetFire(fire, PHASE.COVERED);
        return false;
    }
    if (fire.phase === PHASE.EXPOSED && now < fire.untilSec) return false;
    const aimSec = PEEK_AIM_SEC * (1 + fatigue * 0.5 - experience * 0.07);
    if (slot.layout.profile.canPeekOver) {
        if (fire.phase === PHASE.PEEKING) return now >= fire.untilSec;
        if (sim.attackCooldown[unit] <= 0) {
            fire.phase = PHASE.PEEKING;
            fire.untilSec = now + aimSec;
        } else resetFire(fire, PHASE.COVERED);
        return false;
    }

    if (sim.attackCooldown[unit] > 0 || !raster) {
        resetFire(fire, PHASE.COVERED);
        return false;
    }
    if (!isSideFiringPointOpen(slot, slot.firePoints[fire.pointIndex], targetX, targetY)) {
        resetFire(fire, PHASE.COVERED);
        const index = findSideFiringPoint(sim, raster, unit, slot, targetX, targetY);
        if (index < 0) return false;
        fire.pointIndex = index;
        fire.phase = PHASE.PEEKING;
    }
    const point = slot.firePoints[fire.pointIndex];
    const dx = (sim.x[unit] - point.x) * SANDTABLE_WORLD_W;
    const dy = (sim.y[unit] - point.y) * SANDTABLE_WORLD_H;
    if (Math.hypot(dx, dy) > 0.095
        || !isSideFiringPointOpen(slot, { x: sim.x[unit], y: sim.y[unit] }, targetX, targetY)) {
        fire.untilSec = 0;
        return false;
    }
    if (fire.untilSec === 0) fire.untilSec = now + aimSec;
    return now >= fire.untilSec;
}

export function finishFieldCoverShot(sim, slot) {
    const fire = slot?.fireControl;
    if (fire?.phase !== PHASE.PEEKING) return;
    fire.phase = PHASE.EXPOSED;
    fire.untilSec = sim.simTimeSec + EXPOSED_AFTER_SHOT_SEC;
}
