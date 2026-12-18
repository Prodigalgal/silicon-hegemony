import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { sampleNavalVoyage } from '@silicon-hegemony/core/game/missions/airNaval/navalVoyage.js';
import { SEA_LEVEL_Y, SANDTABLE_DEPTH, SANDTABLE_WIDTH } from './webglSandtableLayout.js';
import { angleDiff } from './units/voxelUnitMatrices.js';

export function followNavalCourse(pose, anchor, mission, dt, speedScale, paused) {
    const { voyage, profile, progress, durationSec } = anchor;
    let sample = anchor;
    if (voyage) {
        const voyageKey = mission.id ? `${mission.id}:${mission.metadata?.navalRecallRevision ?? 0}` : voyage;
        const advancing = !paused && mission.status === 'running';
        if (voyageKey !== pose.voyageKey || !advancing) pose.voyageProgress = progress;
        else {
            const increment = speedScale * dt / Math.max(durationSec, 0.001);
            const error = progress - pose.voyageProgress;
            const predicted = pose.voyageProgress + increment + Math.max(0, error) * Math.min(1, dt * 6);
            pose.voyageProgress = Math.min(1, progress + speedScale * 0.09 / durationSec, predicted);
        }
        pose.voyageKey = voyageKey;
        sample = sampleNavalVoyage(voyage, pose.voyageProgress, profile);
        const pace = advancing ? voyage.totalSec / durationSec : 0;
        pose.navalSpeed = sample.speedMetres * pace;
        pose.turnRate = sample.turnRate * pace;
        const phaseOffset = pose.navalPhaseOffset ?? 0;
        pose.propellerTravel = phaseOffset + sample.travelledMetres;
        pose.propellerTurn = sample.turn;
        if (mission.status === 'preparing' && !paused) {
            pose.yaw += angleDiff(pose.yaw, sample.yaw) * (1 - Math.exp(-4.8 * dt));
        } else pose.yaw = sample.yaw;
    } else {
        pose.voyageKey = null;
        pose.navalSpeed = pose.turnRate = 0;
        pose.navalPhaseOffset = pose.propellerTravel ?? 0;
        if (Number.isFinite(anchor.yaw)) pose.yaw = anchor.yaw;
    }
    pose.wx = (sample.planeX - 0.5) * SANDTABLE_WIDTH;
    pose.wz = (sample.planeY - 0.5) * SANDTABLE_DEPTH;
    pose.wy = SEA_LEVEL_Y;
    pose.depth = sample.depthMetres ?? 0;
    pose.divePitch = sample.pitch ?? 0;
    pose.draft = metresToWorld(profile.draft);
    pose.isPhysicallyMoving = pose.navalSpeed > 0.03;
}
