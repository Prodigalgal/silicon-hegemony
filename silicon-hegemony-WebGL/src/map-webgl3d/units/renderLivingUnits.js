import { writeDraftNeck } from '../../assets/rig/mountedRig.js';

import { sampleVehicleShockPose } from './shockwavePose.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { LAND_SEAM_BASE_Y, SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../webglSandtableLayout.js';
import { angleDiff, centerBodyMatrix, lerpAngle, writeYXZMatrix, writeYXZMatrixSC } from './voxelUnitMatrices.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    CARRY_KINDS,
    MAX_BATTLEFIELD_UNITS,
    SOCIETY_TASK_STATES,
    UNIT_INTENT_KINDS,
} from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getUnitFieldCoverFirePhase } from '@silicon-hegemony/core/game/battlefield/fieldCoverAi.js';
import { FIELD_COVER_FIRE_PHASES } from '@silicon-hegemony/core/game/battlefield/fieldCoverProfiles.js';
import { resolveBodyMotion } from './bodyMotion.js';
import { writeMountedPose } from './mountedPose.js';
import { fitChariotAxle } from './chariotFooting.js';
import { writeChariotCrew, ridesOpenDeck } from './chariotCrew.js';
import { writeCartDrivers } from './cartDriver.js';
import { MAX_CARRIED_CRATES } from './voxelUnitResources.js';
import { ANIM_ACTION_MODES, packAnimModeAndCrouch } from '../../assets/rigAssetCatalog.js';
import { isVisitHidden } from '@silicon-hegemony/core/game/battlefield/society/residentialVisits.js';
import { getCrewStationPose, resolveInteractionMode, SOCIETY_ACTION_POSES } from './societyActionPoses.js';
import { equipmentAccessPose, residentialFloorHeight, writeUnitMechanicalPose } from './unitMechanicalPose.js';
import { passengerRampHeight } from '../convoys/passengerRampRendering.js';
import { FOOT_SPEED, movementSpeedMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { walkingPivot } from '@silicon-hegemony/core/game/battlefield/society/walkingTurn.js';
import { getUnitPerformance } from '@silicon-hegemony/core/game/battlefield/unitPerformance.js';
import { atCropRow, grainTransferPose, haulPose, materialTransferPose, sampleWorkerAction } from './workerAction.js';
import { ROW_WORK_SEC, ROW_WORK_STROKES } from '@silicon-hegemony/core/game/battlefield/society/cropWork.js';
import { placeWorkStation } from './workStations.js';
import { writeConstructionBox } from './constructionBoxes.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { getInfantryManualAction } from './infantryWeaponPoses.js';
import { groundLongitudinalSpeed } from '@silicon-hegemony/core/game/battlefield/simulation/groundVehicleMotion.js';
import { isDoingFieldWork } from '@silicon-hegemony/core/game/battlefield/simulation/infantryFieldWorks.js';
import { getMedicalWound, LEG_INJURY_MASK } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { getMedicalPose, medicalStretcherRamp } from './renderMedicalActions.js';
import { mobilityAidSupport, placeMobilityAid } from './mobilityAidPose.js';
import { collectStretcherPose } from './stretcherPose.js';
import { chassisContacts, fitChassis } from './vehicleGrounding.js';
import { workPropForAction } from '../../assets/animation/workContact.js';
import { placeWorkProp, prepareWorkContact } from './handInteractions.js';
import { blendToolReach, toolPickupPose } from './toolPickup.js';
import { drawFieldRepairs, fieldRepairPose } from './fieldRepairPose.js';
import { canGroundBipedPose, sampleStance, settleProne, writeGroundedBipedPose } from './groundedBipedPose.js';
import { writeHeldCargoMatrix } from './unitCarriedCargo.js';
import { hasTransferCrate } from '../../assets/animation/cargoContact.js';
import { prepareCargoPose, writeTransferCrate } from './cargoTransferPose.js';
import { getSocialFocus } from '@silicon-hegemony/core/game/battlefield/society/socialBreaks.js';
import { resolveHumanPresence, speakingGesture } from './humanPresence.js';
import { samplePoseTrack } from '../../assets/animation/poseTracks.js';
import { prepareDoorReach, placeDoorHand } from './residentialContact.js';
import { cabDriverContact } from './truckCabContact.js';
import { visitProgress } from '../../assets/animation/doorContact.js';
import { GREETING_SEC } from '@silicon-hegemony/core/game/battlefield/society/activityTiming.js';
import { isCorpsCaptain } from '@silicon-hegemony/core/game/battlefield/simulation/corpsLeadership.js';
import { placeCorpsStandard } from './corpsStandards.js';
import { collectVehicleEgress, sampleVehicleEgress } from './vehicleEgressPose.js';

import { createDetailCursor, resolveDetailActions, sampleActorDetail, readDetailProfile } from './roleActionDetails.js';

const _normalScratch = [0, 1, 0];

// Rotate the already grounded visual about its body centre, not a wheel. This
// is a transient presentation transform; terrain contact and simulation stay authoritative.
export function applyVehicleWaveToHull(root, off, bucket, height, wave) {
    const sx=bucket.widthScale, sy=bucket.heightScale, sz=bucket.lengthScale;
    const cx=bucket.bodyCenterX||0, cz=bucket.bodyCenterZ||0, cy=(height*.5-bucket.groundOffset)/sy;
    const sr=Math.sin(wave.roll), cr=Math.cos(wave.roll), sp=Math.sin(wave.pitch), cp=Math.cos(wave.pitch);
    for (let n=0;n<3;n++) {
        const x=root[off+n], y=root[off+4+n], z=root[off+8+n];
        const nx=cr*x+sr*(sx/sy)*y;
        const ny=-sr*cp*(sy/sx)*x+cr*cp*y+sp*(sy/sz)*z;
        const nz=sr*sp*(sz/sx)*x-cr*sp*(sz/sy)*y+cp*z;
        root[off+12+n]+=cx*(x-nx)+cy*(y-ny)+cz*(z-nz);
        root[off+n]=nx; root[off+4+n]=ny; root[off+8+n]=nz;
    }
    root[off+13]+=height*wave.lift;
}

export function writeLivingUnitInstances({
    unitLayer,
    battlefieldSim,
    detailScale,
    sampleSurfaceElev,
    sampleSurfaceNormal = null,
    groundBounds,
    animDt,
    alpha,
    rawRenderDt,
    elapsedSec,
    isPaused,
    volumetricVfx,
    ribbonTrails,
    gpuParticles,
}) {
    const { _paletteFCount: fCount, _facRgb: facRgb, _indRgb: indRgb, _silRgb: silRgb, _civRgb: civRgb, _wrkRgb: wrkRgb, _milRgb: milRgb } = unitLayer;
    const { r: grainR, g: grainG, b: grainB } = unitLayer._grainColor;
    const { r: matCR, g: matCG, b: matCB } = unitLayer._matCrateColor;
    const { r: hitFR, g: hitFG, b: hitFB } = unitLayer._hitFlashColor;
    const { r: engFR, g: engFG, b: engFB } = unitLayer._energyFlashColor;
    const { r: charR, g: charG, b: charB } = unitLayer._charColor;
    const {
        capacity,
        alive,
        aliveIndices,
        aliveListLen,
        role,
        unitEra,
        factionIdx,
        x,
        y,
        prevX,
        prevY,
        vx,
        vy,
        yaw,
        prevYaw,
        hp,
        maxHp,
        fireRecoil,
        taskState,
        carryKind,
        suppression,
        intentKind,
        intentTimer,
        lastHitDirX,
        lastHitDirY,
                    lastHitSeverity,
        lastHitIsEnergy,
    } = battlefieldSim;
    let hitVfxBudget = 16;
    let upgradeVfxBudget = 24;
    const hasPrev = Boolean(prevX && prevY && prevYaw);
    const useCompact = Boolean(aliveIndices && aliveListLen > 0 && aliveListLen === battlefieldSim.activeCount);
    const loopCount = useCompact ? aliveListLen : capacity;
    const simplifiedAnim = (detailScale || 1) < 0.58 || loopCount > 780;
    const hasSurfaceSampler = typeof sampleSurfaceElev === 'function';
    const hasNormalSampler = typeof sampleSurfaceNormal === 'function';
    const hasFrustumBounds = Boolean(groundBounds);
    const eraBuckets = unitLayer.eraBuckets;
    const gbMinPx = hasFrustumBounds ? groundBounds.minPx : -1;
    const gbMaxPx = hasFrustumBounds ? groundBounds.maxPx : 2;
    const gbMinPy = hasFrustumBounds ? groundBounds.minPy : -1;
    const gbMaxPy = hasFrustumBounds ? groundBounds.maxPy : 2;
    const elevCacheX = unitLayer._elevCacheX;
    const elevCacheY = unitLayer._elevCacheY;
    const elevCacheVal = unitLayer._elevCacheVal;
    const elevCacheValid = unitLayer._elevCacheValid;
    // At arm's length an old plane-space tolerance could reuse the ground height
    // from two metres up the approach. Keep contact work precise even when zoomed out.
    const closeGroundSq = (metresToWorld(0.012) / SANDTABLE_WIDTH) ** 2;
    const crateMatArr = unitLayer.carryCrateMesh.instanceMatrix.array;
    const crateColArr = unitLayer.carryCrateMesh.instanceColor.array;

    let totalRendered = writeCartDrivers(unitLayer, battlefieldSim, alpha, sampleSurfaceElev, groundBounds);
    let crateCursor = 0;
    let shadowCursor = 0;
    const repairEntries = [];
    const shadowArr = unitLayer.contactShadowMesh?.instanceMatrix?.array || null;
    const halfW = SANDTABLE_WIDTH * 0.5;
    const halfH = SANDTABLE_DEPTH * 0.5;
    const smoothK = animDt > 0 ? Math.min(1, animDt * 12) : 0;
    const bankSmoothK = animDt > 0 ? Math.min(1, animDt * 9) : 0;
    const hasWarmCache = unitLayer._hasSyncedOnce === true;
    const clock = elapsedSec;
    const reducedMotion=globalThis.document?.documentElement?.dataset?.reducedMotion==='true';
    const limitDetails=!readDetailProfile().motion;
    const vehicleEgress = collectVehicleEgress(battlefieldSim);
    const detailCursors = unitLayer._detailCursors ??= [];
    const detailSnapshot = unitLayer._detailSnapshot ??= {};
    const detailTime = battlefieldSim.simTimeSec;
    unitLayer._hasSyncedOnce = true;

    for (let ai = 0; ai < loopCount; ai += 1) {
        const i = useCompact ? aliveIndices[ai] : ai;
        if (!alive[i]) continue;
        const egress = vehicleEgress?.get(i);
        const exitingVehicle = egress?.phase === 'exiting';
        const visit = battlefieldSim.residentialVisits?.get(i);
        const passengerTransfer = battlefieldSim.passengerTransfersByUnit?.get(i);
        const crewMember = battlefieldSim.equipmentCrewByUnit?.get(i);
        const stationedCrew = crewMember ? battlefieldSim.equipmentCrews?.get(crewMember.equipment) : null;
        const climbing = crewMember?.phase === 'mounting';
        const climbProgress = climbing ? (crewMember.prevProgress ?? crewMember.progress)
            + (crewMember.progress - (crewMember.prevProgress ?? crewMember.progress)) * alpha : 0;
        // 已登上跨岛轮渡的单位在航渡期间隐于船舱内部，离船后自然在彼岸现身（绝不触发伪阵亡特效！）
        const recovery = battlefieldSim.impactRecoveryByUnit?.get(i);
        const recovering = recovery && recovery.uid === battlefieldSim.unitUid[i] && recovery.untilSec > battlefieldSim.simTimeSec;
        const vehicleWave = recovering ? sampleVehicleShockPose(recovery,battlefieldSim.unitUid[i],battlefieldSim.simTimeSec,limitDetails) : null;
        if ((recovering && !vehicleWave) || isVisitHidden(visit) || (!exitingVehicle && battlefieldSim.embarkedFerryId?.[i] >= 0)
            || (climbing && stationedCrew?.cartScale && crewMember.uid === battlefieldSim.unitUid[i])
            || ((climbing || crewMember?.phase === 'dismounting') && ridesOpenDeck(battlefieldSim, stationedCrew, crewMember))) {
            unitLayer._wasAlive[i] = 0;
            if (detailCursors[i]) detailCursors[i].uid = null;
            continue;
        }
        const interpX = hasPrev ? prevX[i] + (x[i] - prevX[i]) * alpha : x[i];
        const interpY = hasPrev ? prevY[i] + (y[i] - prevY[i]) * alpha : y[i];
        const exitPose = sampleVehicleEgress(egress, interpX, interpY);
        const landing = vehicleWave && Array.isArray(recovery.landing)
            && recovery.landing.length === 2 && recovery.landing.every(Number.isFinite) ? recovery.landing : null;
        const px = landing ? interpX + (landing[0]-interpX)*vehicleWave.travel : (exitPose?.x ?? interpX);
        const py = landing ? interpY + (landing[1]-interpY)*vehicleWave.travel : (exitPose?.y ?? interpY);
        if (hasFrustumBounds && (px < gbMinPx || px > gbMaxPx || py < gbMinPy || py > gbMaxPy)) {
            if (!unitLayer._wasAlive[i]) {
                unitLayer._wasAlive[i] = 1;
                unitLayer._spawnAge[i] = 1.0;
                unitLayer._prevHp[i] = hp ? hp[i] : 100;
                if (!unitLayer._inTrackedList[i]) {
                    unitLayer._inTrackedList[i] = 1;
                    unitLayer._trackedAliveSlots[unitLayer._trackedAliveCount] = i;
                    unitLayer._trackedAliveCount += 1;
                }
            } else if (hp) {
                unitLayer._prevHp[i] = hp[i];
            }
            continue;
        }

        const rCode = role[i];
        const uEra = unitEra ? unitEra[i] : 3;
        const clampedEra = uEra >= 0 && uEra <= 4 ? (uEra | 0) : 3;
        const bucket = (eraBuckets && eraBuckets[clampedEra]?.[rCode]) || unitLayer.ensureUnitEraBucket(rCode, clampedEra);
        if (!bucket || bucket.cursor >= bucket.cfg.maxCount) continue;
        const rigProfile = bucket.rigProfile || unitLayer.assetRegistry.getUnitRigProfile(bucket.rigProfileId);

        const interpYaw = hasPrev ? lerpAngle(prevYaw[i], yaw[i], alpha) : yaw[i];
        const sinInterpYaw = Math.sin(interpYaw);
        const cosInterpYaw = Math.cos(interpYaw);
        const turretYawArr = battlefieldSim.turretYaw;
        const prevTurretYawArr = battlefieldSim.prevTurretYaw;
        const interpTurretYaw = turretYawArr
            ? (prevTurretYawArr ? lerpAngle(prevTurretYawArr[i], turretYawArr[i], alpha) : turretYawArr[i])
            : interpYaw;
        const atkKind = battlefieldSim.attackAnimKind ? battlefieldSim.attackAnimKind[i] : 0;
        const atkPhase = battlefieldSim.attackAnimPhase ? battlefieldSim.attackAnimPhase[i] : 0;
        const vetRank = battlefieldSim.veteranRank ? battlefieldSim.veteranRank[i] : 0;

        // 新单位弹性登场 & 3A 定向受击反馈（方向性击退、装甲跳弹火星、硅基护盾过载电弧、木械碎屑！）
        const curHp = hp ? hp[i] : 100;
        const unitMaxHp = (maxHp && maxHp[i] > 1) ? maxHp[i] : 100;
        const hpRatio = Math.max(0, Math.min(1, curHp / unitMaxHp));
        let justHitThisFrame = false;
        let justUpgradedEra = false;
        let hitDmgDelta = 0;
        const uid = battlefieldSim.unitUid?.[i] || i + 1;
        const newActor = unitLayer._bipedPose.actor[i] !== uid;
        if (!unitLayer._wasAlive[i] || newActor) {
            unitLayer._wasAlive[i] = 1;
            unitLayer._steerAngle[i] = 0;
            if (!unitLayer._inTrackedList[i]) {
                unitLayer._inTrackedList[i] = 1;
                unitLayer._trackedAliveSlots[unitLayer._trackedAliveCount] = i;
                unitLayer._trackedAliveCount += 1;
            }
            const emerging = visit?.phase === 'exit' || Boolean(passengerTransfer || egress) || crewMember?.phase === 'clearing';
            unitLayer._spawnAge[i] = hasWarmCache && !isPaused && !emerging ? 0.0 : 1.0;
            unitLayer._prevHp[i] = curHp;
            unitLayer._lastEra[i] = uEra;
            unitLayer._hitFlinch[i] = 0;
            unitLayer._hitPower[i] = 0;
            unitLayer._hitIsEnergy[i] = 0;
            unitLayer._prevRenderYaw[i] = interpYaw;
            unitLayer._turnBank[i] = 0;
            if (unitLayer._prevSpeed) unitLayer._prevSpeed[i] = 0;
            if (unitLayer._accelPitch) unitLayer._accelPitch[i] = 0;
            if (unitLayer._slopePitch) unitLayer._slopePitch[i] = 0;
            if (unitLayer._slopeRoll) unitLayer._slopeRoll[i] = 0;
            elevCacheValid[i] = 0;
        } else {
            if (uEra > unitLayer._lastEra[i]) {
                justUpgradedEra = true;
                unitLayer._spawnAge[i] = 0.22;
            }
            if (curHp < unitLayer._prevHp[i] - 0.5) {
                justHitThisFrame = true;
                hitDmgDelta = unitLayer._prevHp[i] - curHp;
                unitLayer._hitFlinch[i] = 1.0;
                const lhx = lastHitDirX ? lastHitDirX[i] : 0;
                const lhy = lastHitDirY ? lastHitDirY[i] : 0;
                const hasLhd = (lhx * lhx + lhy * lhy) > 0.0025;
                unitLayer._hitDirX[i] = hasLhd ? lhx : -sinInterpYaw;
                unitLayer._hitDirZ[i] = hasLhd ? lhy : -cosInterpYaw;
                unitLayer._hitPower[i] = Math.max(
                    0.28,
                    Math.min(1.0, (lastHitSeverity && lastHitSeverity[i] > 0.05) ? lastHitSeverity[i] : (hitDmgDelta / 32)),
                );
                unitLayer._hitIsEnergy[i] = (lastHitIsEnergy && lastHitIsEnergy[i]) ? 1 : (uEra >= 4 ? 1 : 0);
            }
            unitLayer._prevHp[i] = curHp;
        }
        if (animDt > 0) {
            if (unitLayer._spawnAge[i] < 1.0) {
                unitLayer._spawnAge[i] = Math.min(1.0, unitLayer._spawnAge[i] + rawRenderDt * 3.6);
            }
            if (unitLayer._hitFlinch[i] > 0) {
                unitLayer._hitFlinch[i] = Math.max(0, unitLayer._hitFlinch[i] - rawRenderDt * 4.4);
            }
            const dYaw = angleDiff(unitLayer._prevRenderYaw[i], interpYaw);
            const yawRate = rawRenderDt > 1e-4 ? dYaw / rawRenderDt : 0;
            const targetBank = Math.max(-0.22, Math.min(0.22, -yawRate * 0.055));
            unitLayer._turnBank[i] += (targetBank - unitLayer._turnBank[i]) * bankSmoothK;
            unitLayer._prevRenderYaw[i] = interpYaw;
        }

        let baseElev = LAND_SEAM_BASE_Y;
        const supportRamp = passengerTransfer?.ramp ?? medicalStretcherRamp(battlefieldSim, i);
        if (supportRamp) {
            baseElev = passengerRampHeight(supportRamp, px, py, sampleSurfaceElev);
        } else if (hasSurfaceSampler) {
            const ex = px - elevCacheX[i];
            const ey = py - elevCacheY[i];
            const precise = rigProfile.isMounted || detailScale >= 1.05 || taskState?.[i] === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR
                || taskState?.[i] === SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST;
            if (elevCacheValid[i] && (ex * ex + ey * ey) < (precise ? closeGroundSq : 4e-7)) {
                baseElev = elevCacheVal[i];
            } else {
                baseElev = sampleSurfaceElev(px, py);
                elevCacheX[i] = px;
                elevCacheY[i] = py;
                elevCacheVal[i] = baseElev;
                elevCacheValid[i] = 1;
            }
        }
        let wx = px * SANDTABLE_WIDTH - halfW;
        let wz = py * SANDTABLE_DEPTH - halfH;
        const cab = cabDriverContact(unitLayer._hands.handle, stationedCrew, crewMember, alpha,
            climbProgress, sampleSurfaceElev, baseElev);
        if (exitPose) baseElev += exitPose.lift;
        else if (cab) baseElev = cab.height;
        else if (climbing) {
            const lift = climbProgress * climbProgress * (3 - 2 * climbProgress);
            baseElev += metresToWorld(stationedCrew?.mountHeight ?? 1.15) * lift;
        }

        const spec = getEraRoleSpec(rCode, clampedEra);
        const performance = getUnitPerformance(rCode);
        const vxi = vx[i];
        const vyi = vy[i];
        const metresPerSecond = movementSpeedMetres(vxi, vyi);
        const march = performance.march ?? FOOT_SPEED.MARCH;
        const run = performance.run ?? FOOT_SPEED.RUN;
        const walk = rigProfile.isVehicle || rigProfile.isMounted ? 5 : performance.walk ?? FOOT_SPEED.WALK;
        const targetMoveBlend = climbing || exitingVehicle ? 0 : Math.min(1, metresPerSecond / walk);
        const runBlend = Math.max(0, Math.min(1, (metresPerSecond - march) / (run - march)));
        if (newActor || !hasWarmCache) unitLayer._animBlend[i] = targetMoveBlend;
        else if (smoothK > 0) {
            unitLayer._animBlend[i] += (targetMoveBlend - unitLayer._animBlend[i]) * smoothK;
        }
        const moveBlend = unitLayer._animBlend[i];

        const cKind = carryKind ? carryKind[i] : CARRY_KINDS.NONE;
        const tState = taskState ? taskState[i] : 0;
        const work = tState === SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR
            ? sampleWorkerAction(battlefieldSim, i, px, py, interpYaw, targetMoveBlend, alpha) : null;
        const reclaiming = tState === SOCIETY_TASK_STATES.CIV_RECLAIM_FARM;
        const lifting = tState === SOCIETY_TASK_STATES.CIV_LIFT_HARVEST;
        const cropTask = reclaiming || lifting || tState === SOCIETY_TASK_STATES.CIV_FARMING;
        const atRow = cropTask && targetMoveBlend < 0.18 && atCropRow(battlefieldSim, i, px, py, interpYaw, reclaiming);
        const liftingGrain = lifting && atRow;
        const hauling = (rCode === BATTLEFIELD_ROLES.CIVILIAN && cKind === CARRY_KINDS.GRAIN)
            || (tState === SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE && cKind === CARRY_KINDS.MATERIALS);
        const handling = battlefieldSim.cargoHandlingByUnit?.get(i)
            ?? (rCode === BATTLEFIELD_ROLES.WORKER ? materialTransferPose(battlefieldSim, i, px, py, interpYaw, alpha) : null)
            ?? work?.handling
            ?? (liftingGrain || tState === SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST
                ? grainTransferPose(battlefieldSim, i, px, py, interpYaw, liftingGrain, alpha) : null)
            ?? (hauling ? haulPose(battlefieldSim, i, px, py, interpYaw, cKind) : null);
        const transferring = handling?.transfer && handling.unitUid === battlefieldSim.unitUid?.[i]
            && handling.phase !== 'complete' && handling.phase !== 'waiting';
        const isWorking = !!work && !handling && !work.setup;
        const isFarming = !lifting && atRow;
        const peer = tState === SOCIETY_TASK_STATES.SOCIAL_GATHER || tState === SOCIETY_TASK_STATES.MILITIA_SALUTE
            ? getSocialFocus(battlefieldSim, i) : -1;
        const isMountedCavalry = Boolean(rigProfile.isMounted);
        const isMeleeUnit = Boolean(spec.isMelee);
        const isVehicle = Boolean(rigProfile.isVehicle);
        const isHoverVehicle = rigProfile.locomotion === 'hover';
        const chassis = isVehicle && !isMountedCavalry && hasSurfaceSampler ? chassisContacts(bucket) : null;
        // 物理加减速俯仰（起步微微抬头下坐、制动点头）与地表法线贴坡俯仰/侧倾（载具与骑兵紧贴山坡起伏不悬空！）
        if ((isVehicle || isMountedCavalry) && animDt > 0) {
            if (unitLayer._prevSpeed && unitLayer._accelPitch) {
                // Signed longitudinal acceleration in m/s². A reverse stop
                // rocks the opposite way; a turn on a rectangular map alone
                // must not look like acceleration or braking.
                const speed = groundLongitudinalSpeed(vxi, vyi, interpYaw);
                const dt = clock - unitLayer._bipedPose.clock[i];
                const dv = !newActor && dt > 1e-4 && dt < 0.3 ? (speed - unitLayer._prevSpeed[i]) / dt : 0;
                const targetAccelPitch = Math.max(-0.085, Math.min(0.085, -dv * (isVehicle ? 0.012 : 0.008)));
                unitLayer._accelPitch[i] += (targetAccelPitch - unitLayer._accelPitch[i]) * bankSmoothK;
                unitLayer._prevSpeed[i] = speed;
            }
            if (!chassis && hasNormalSampler && unitLayer._slopePitch && unitLayer._slopeRoll) {
                sampleSurfaceNormal(px, py, _normalScratch);
                const nFwd = _normalScratch[0] * sinInterpYaw + _normalScratch[2] * cosInterpYaw;
                const nRight = _normalScratch[0] * cosInterpYaw - _normalScratch[2] * sinInterpYaw;
                const slopeScale = isHoverVehicle ? 0.45 : (isVehicle ? 0.85 : 0.72);
                const targetSP = Math.max(-0.32, Math.min(0.32, Math.asin(Math.max(-0.5, Math.min(0.5, nFwd))) * slopeScale));
                const targetSR = Math.max(-0.30, Math.min(0.30, -Math.asin(Math.max(-0.5, Math.min(0.5, nRight))) * slopeScale));
                unitLayer._slopePitch[i] += (targetSP - unitLayer._slopePitch[i]) * smoothK;
                unitLayer._slopeRoll[i] += (targetSR - unitLayer._slopeRoll[i]) * smoothK;
            }
        } else if (!chassis && (isVehicle || isMountedCavalry) && hasNormalSampler && unitLayer._slopePitch && unitLayer._slopeRoll && !hasWarmCache) {
            sampleSurfaceNormal(px, py, _normalScratch);
            const nFwd = _normalScratch[0] * sinInterpYaw + _normalScratch[2] * cosInterpYaw;
            const nRight = _normalScratch[0] * cosInterpYaw - _normalScratch[2] * sinInterpYaw;
            const slopeScale = isHoverVehicle ? 0.45 : (isVehicle ? 0.85 : 0.72);
            unitLayer._slopePitch[i] = Math.max(-0.32, Math.min(0.32, Math.asin(Math.max(-0.5, Math.min(0.5, nFwd))) * slopeScale));
            unitLayer._slopeRoll[i] = Math.max(-0.30, Math.min(0.30, -Math.asin(Math.max(-0.5, Math.min(0.5, nRight))) * slopeScale));
        }
        const rawSupp = (!isVehicle && suppression) ? suppression[i] : 0;
        const coverFirePhase = getUnitFieldCoverFirePhase(battlefieldSim, i);
        const hiding = coverFirePhase === FIELD_COVER_FIRE_PHASES.COVERED || coverFirePhase === FIELD_COVER_FIRE_PHASES.SUPPRESSED;
        const targetSuppBlend = hiding ? 1 : Math.max(0, Math.min(1, (rawSupp - 0.35) / 0.45));
        if (smoothK > 0 && !newActor) {
            unitLayer._suppBlend[i] += (targetSuppBlend - unitLayer._suppBlend[i]) * smoothK;
        } else {
            unitLayer._suppBlend[i] = targetSuppBlend;
        }
        // The transfer already contains the knee bend. During a hold, leave room to
        // crouch with the load without stacking a second squat on the pickup pose.
        const receiving = handling?.receiving;
        const suppBlend = receiving ? unitLayer._suppBlend[i] * (1 - receiving.open * (1 - receiving.intake))
            : transferring && (handling.phase === 'place' || handling.phase === 'lift') ? 0 : unitLayer._suppBlend[i];
        const celebrateActive = !isVehicle
            && intentKind
            && intentTimer
            && intentKind[i] === UNIT_INTENT_KINDS.RALLY_PROMOTE
            && intentTimer[i] > 1.0;

        // The simulated stride already contains the initial pose. Only older snapshots
        // without stride channels need a locally integrated phase.
        const stride = battlefieldSim.stridePhase;
        const prevStride = battlefieldSim.prevStridePhase;
        if (stride && prevStride) {
            unitLayer._animPhase[i] = lerpAngle(prevStride[i], stride[i], alpha);
        } else if (animDt > 0) {
            const baseRate = isVehicle ? 5.4 : (isMountedCavalry ? 8.6 : 8.8);
            unitLayer._animPhase[i] += animDt * (moveBlend > 0.02
                ? baseRate * (rigProfile.strideRate || 1) * (0.42 + moveBlend * 0.80) : 2.1);
        }
        const motionPhase = unitLayer._animPhase[i];
        const workTime = Math.max(0, (battlefieldSim.taskTimer?.[i] ?? 0) - (battlefieldSim.accumulatorSec ?? 0));
        const workPhase = isWorking ? work.progress * Math.PI * 2 : 0;
        const phase = isWorking ? workPhase : (isFarming ? -workTime * (Math.PI * 2 * ROW_WORK_STROKES / ROW_WORK_SEC)
            : (isVehicle || isMountedCavalry || moveBlend > 0.03 ? motionPhase : clock * 2.1 + i * 0.53));
        const recoil = fireRecoil ? fireRecoil[i] : 0;
        const flinch = unitLayer._hitFlinch[i];
        const canLower = !isVehicle && !isMountedCavalry && !handling && !visit && !crewMember && !passengerTransfer && !exitingVehicle
            && !isWorking && !isFarming && cKind === CARRY_KINDS.NONE;
        const stance = sampleStance(unitLayer._bipedPose, i, uid, clock, canLower ? (battlefieldSim.stance?.[i] ?? 0) : 0);
        const motion = resolveBodyMotion({
            rig: rigProfile, animation: bucket.animation, role: rCode, spec, phase, time: clock, seed: battlefieldSim.unitUid?.[i] ?? i,
            move: moveBlend, run: runBlend, turn: unitLayer._turnBank[i], yaw: interpYaw, turretYaw: interpTurretYaw,
            stance: canLower ? stance : 0,
            suppress: suppBlend, carry: !transferring && cKind !== CARRY_KINDS.NONE, working: isWorking, farming: isFarming,
            stage: work?.stage, fatigue: battlefieldSim.fatigue?.[i], attack: Math.max(atkPhase, recoil), kind: atkKind, recoil, celebrate: celebrateActive,
            health: hpRatio, flinch, power: unitLayer._hitPower[i], hitX: unitLayer._hitDirX[i], hitZ: unitLayer._hitDirZ[i],
        });
        const { upperYaw: accentExtraYaw, upperPitch: accentExtraPitch, upperBack: accentExtraBackZ } = motion;
        let { roll: rollZ, pitch: pitchX, height: bobY, mode: limbActionMode, amount: limbActionAmt } = motion;
        wx += motion.dx;
        wz += motion.dz;

        // 时代跃迁瞬间：弹性换装跃动 + 黄金/赛博电光飞星与电弧特效！
        if (justUpgradedEra && upgradeVfxBudget > 0 && !isPaused) {
            upgradeVfxBudget -= 1;
            const isSiliconAscend = uEra >= 4;
            if (isSiliconAscend && volumetricVfx) {
                volumetricVfx.spawnLightningBurst(wx, baseElev + 0.18, wz, { count: 2, radius: 0.32 });
            }
            if (ribbonTrails) {
                ribbonTrails.spawnDebrisAndSparks(wx, baseElev + 0.12, wz, {
                    debrisCount: 0,
                    sparkCount: isSiliconAscend ? 8 : 6,
                    scale: isVehicle ? 0.95 : 0.65,
                    isEnergy: isSiliconAscend,
                });
            }
            if (gpuParticles) {
                gpuParticles.emitMuzzleFlash(wx, baseElev + 0.16, wz, { isEnergy: isSiliconAscend, scale: isVehicle ? 1.2 : 0.85 });
            }
        }

        // 3A 受击瞬时材质专属特效（完全由 ArtAssetRegistry VFX 配方驱动，零硬编码分支数值！）
        if (justHitThisFrame && hitVfxBudget > 0 && !isPaused) {
            hitVfxBudget -= 1;
            const hdx = unitLayer._hitDirX[i];
            const hdz = unitLayer._hitDirZ[i];
            const hPwr = unitLayer._hitPower[i] || 0.5;
            const hitProfile = unitLayer.assetRegistry.getUnitCombatVfxProfile({ role: rCode, era: uEra });
            const isEnergyHit = Boolean(unitLayer._hitIsEnergy[i]) || Boolean(hitProfile?.hitIsEnergy);
            if (isEnergyHit && volumetricVfx) {
                const boltCount = Math.max(1, hitProfile?.hitLightningCount || (isVehicle ? 3 : 2));
                const boltRadius = hitProfile?.hitLightningRadius || (isVehicle ? 0.38 : 0.24);
                volumetricVfx.spawnLightningBurst(wx, baseElev + (isVehicle ? 0.20 : 0.14), wz, {
                    count: boltCount,
                    radius: boltRadius,
                });
            }
            if (ribbonTrails && hitProfile) {
                ribbonTrails.spawnDebrisAndSparks(wx, baseElev + (hitProfile.isVehicle ? 0.10 : 0.08), wz, {
                    debrisCount: Math.max(1, Math.round((hitProfile.hitDebrisCount || 2) * (0.7 + hPwr * 0.7))),
                    sparkCount: Math.max(1, Math.round((hitProfile.hitSparkCount || 3) * (0.75 + hPwr * 0.75))),
                    scale: (hitProfile.hitVfxScale || 0.52) + hPwr * 0.20,
                    isEnergy: isEnergyHit,
                    isWood: Boolean(hitProfile.hitIsWood),
                    isBlood: Boolean(hitProfile.hitIsBlood) && !isEnergyHit,
                    dirX: hdx,
                    dirZ: hdz,
                });
            }
        }

        const interactionMode = resolveInteractionMode(visit, handling);
        const medicalPose = getMedicalPose(battlefieldSim, i, bucket.animation, clock, reducedMotion);
        const wound = getMedicalWound(battlefieldSim, i);
        const mobilityAid = !medicalPose && !handling && !visit && !cab && !crewMember && !passengerTransfer
            && cKind === CARRY_KINDS.NONE && !isWorking && !isFarming
            && (rCode === BATTLEFIELD_ROLES.CIVILIAN || rCode === BATTLEFIELD_ROLES.WORKER)
            ? mobilityAidSupport(wound) : null;
        const cargo = transferring && hasTransferCrate(handling) && !medicalPose && crateCursor < MAX_CARRIED_CRATES
            ? prepareCargoPose(handling, bucket.animation.clips, alpha, baseElev, sampleSurfaceElev) : null;
        const releasing = cargo?.receiving && cargo.grip < 1;
        const idleBlend = cargo?.receiving ? (1 - cargo.grip) * (1 - cargo.receiving.extension) : 1;
        const cargoBob = bobY - metresToWorld(suppBlend * 0.32);
        if (crewMember?.phase === 'opening') {
            limbActionMode = ANIM_ACTION_MODES.OPEN_DOOR;
            limbActionAmt = equipmentAccessPose(stationedCrew, alpha);
        } else if (climbing || exitPose) {
            limbActionMode = ANIM_ACTION_MODES.CLIMB_STEP;
            const climb = samplePoseTrack(bucket.animation.clips.climb, exitPose?.climb ?? climbProgress);
            limbActionAmt = climb.amount;
            pitchX += climb.pitch + (cab?.lean ?? 0);
            rollZ += climb.roll;
            bobY -= metresToWorld(climb.sink);
        } else if (crewMember?.phase === 'stationed') {
            const pose = getCrewStationPose(battlefieldSim, stationedCrew, crewMember, targetMoveBlend, clock);
            limbActionMode = pose.mode;
            limbActionAmt = pose.amount;
            pitchX += pose.lean;
        } else if (cargo && interactionMode !== ANIM_ACTION_MODES.NONE) {
            // Once the tray owns the load, hand IK eases into the same free-arm
            // pose used after delivery, even if the simulation still owns the box.
            limbActionMode = releasing ? ANIM_ACTION_MODES.NONE : interactionMode;
            limbActionAmt = releasing ? 0 : handling.phase === 'place' ? 1 - cargo.progress : cargo.progress;
            pitchX += cargo.pitch;
            rollZ += cargo.roll;
            bobY -= metresToWorld(cargo.sink);
        } else if (interactionMode !== ANIM_ACTION_MODES.NONE) {
            const isDoor = interactionMode === ANIM_ACTION_MODES.OPEN_DOOR;
            limbActionMode = interactionMode;
            limbActionAmt = isDoor ? visitProgress(visit, alpha) : Math.min(1, handling.age / 0.32);
            if (!isDoor && interactionMode !== ANIM_ACTION_MODES.CARRY_CRATE) pitchX += 0.34 * Math.sin(limbActionAmt * Math.PI);
        } else if (limbActionMode === ANIM_ACTION_MODES.NONE && targetMoveBlend < 0.18 && !cropTask) {
            limbActionMode = SOCIETY_ACTION_POSES[tState] ?? ANIM_ACTION_MODES.NONE;
            limbActionAmt = 0.5 + 0.5 * Math.sin(clock * 4 + i);
            let gesture;
            if (tState === SOCIETY_TASK_STATES.SOCIAL_GATHER && peer >= 0) {
                limbActionMode = ANIM_ACTION_MODES.SOCIETY_TALK;
                gesture = speakingGesture(battlefieldSim, i, peer, clock, bucket.animation);
            } else if (tState === SOCIETY_TASK_STATES.MILITIA_SALUTE) {
                limbActionMode = peer >= 0 ? ANIM_ACTION_MODES.SALUTE : ANIM_ACTION_MODES.NONE;
                if (peer >= 0) gesture = samplePoseTrack(bucket.animation.clips.salute, 1 - workTime / GREETING_SEC);
            }
            if (gesture) {
                limbActionAmt = gesture.amount;
                pitchX += gesture.pitch;
                rollZ += gesture.roll;
                bobY -= metresToWorld(gesture.sink);
            }
        }
        if (coverFirePhase === FIELD_COVER_FIRE_PHASES.PEEKING && limbActionMode === ANIM_ACTION_MODES.NONE) {
            limbActionMode = ANIM_ACTION_MODES.READY_WEAPON;
            limbActionAmt = 1;
            rollZ += 0.13;
        }
        if (!isVehicle && !isMountedCavalry && !isMeleeUnit && limbActionMode === ANIM_ACTION_MODES.NONE
            && atkKind === ATTACK_ANIM_KINDS.NONE && targetMoveBlend < 0.35 && spec.maxAmmo > 0) {
            const manualAction = battlefieldSim.ammo?.[i] > 0
                ? getInfantryManualAction(spec.weaponKind, spec.fireIntervalSec, battlefieldSim.attackCooldown?.[i] ?? 0) : null;
            if (battlefieldSim.supplyTrips?.get(i)?.phase === 'loading') {
                limbActionMode = battlefieldSim.unitEra[i] < 2 ? ANIM_ACTION_MODES.CREW_LOAD : ANIM_ACTION_MODES.RELOAD_WEAPON;
                limbActionAmt = (clock + i * 0.17) % 1;
            } else if (manualAction) {
                limbActionMode = manualAction.mode;
                limbActionAmt = manualAction.amount;
            } else if (intentKind?.[i] === UNIT_INTENT_KINDS.ALERT_ENEMY) {
                limbActionMode = ANIM_ACTION_MODES.READY_WEAPON;
                limbActionAmt = 1;
            }
        }

        // Drive the dig cycle only while the same simulation predicate is
        // accumulating work. A decaying abandoned position has no animation.
        const progress = battlefieldSim.entrenchment?.[i] ?? 0;
        const digging = canLower && !medicalPose && !wound?.missingLimbs && stance < 0.1 && progress > 0 && progress < 1
            && limbActionMode === ANIM_ACTION_MODES.NONE && isDoingFieldWork(battlefieldSim, i);
        if (digging) {
            const dig = samplePoseTrack(bucket.animation.clips.foundation, (clock / 1.35 + i * 0.17) % 1);
            limbActionMode = ANIM_ACTION_MODES.FARM_HOE;
            limbActionAmt = dig.amount;
            pitchX += dig.pitch;
            rollZ += dig.roll;
            bobY -= metresToWorld(dig.sink);
        }
        const service = !medicalPose && rCode === BATTLEFIELD_ROLES.REPAIR_TECHNICIAN ? fieldRepairPose(battlefieldSim, i, alpha) : null;
        if (medicalPose) {
            limbActionMode = medicalPose.mode;
            limbActionAmt = medicalPose.amount;
            pitchX = medicalPose.pitch;
            bobY = medicalPose.patient ? 0 : bobY * 0.4;
            rollZ = medicalPose.roll ?? 0;
        } else if (service) {
            limbActionMode = service.mode;
            limbActionAmt = service.amount;
            pitchX += service.lean;
            bobY -= metresToWorld(service.sink);
        } else if (mobilityAid) {
            rollZ += (mobilityAid.side ? -1 : 1) * (0.044 + Math.sin(motionPhase) * 0.022 * moveBlend);
            pitchX += 0.075;
            bobY *= 0.62;
        } else if (wound?.missingLimbs & LEG_INJURY_MASK) {
            rollZ += Math.sin(phase) * 0.075 * moveBlend;
            pitchX += 0.15;
        }
        // Presentation only. Contact, special actions and impairment always retain
        // their existing authored pose (and hand/foot targets). Slot reuse is UID-guarded.
        const detailCursor = detailCursors[i] ??= createDetailCursor();
        detailSnapshot.palette = bucket.detailPalette ??= resolveDetailActions({entityKind:'ground', role:rCode,
            isVehicle, isMounted:isMountedCavalry, rigProfileId:bucket.rigProfileId});
        detailSnapshot.moving = targetMoveBlend > 0.12;
        detailSnapshot.grounded=true;
        detailSnapshot.worldX=wx; detailSnapshot.worldZ=wz; detailSnapshot.height=baseElev; detailSnapshot.yaw=interpYaw;
        detailSnapshot.speed=Math.min(3,metresPerSecond / Math.max(.1,walk));
        detailSnapshot.reversing=isVehicle && groundLongitudinalSpeed(vxi,vyi,interpYaw)<-.1;
        detailSnapshot.phase=tState; detailSnapshot.load=cKind; detailSnapshot.fatigue=battlefieldSim.fatigue?.[i];
        detailSnapshot.peer=peer;
        if (!limitDetails && !simplifiedAnim && hasNormalSampler && detailCursor.input.t!==detailTime) {
            sampleSurfaceNormal(px,py,_normalScratch);
            detailCursor.bank=-( _normalScratch[0]*cosInterpYaw - _normalScratch[2]*sinInterpYaw );
            detailCursor.grade=-( _normalScratch[0]*sinInterpYaw + _normalScratch[2]*cosInterpYaw );
        }
        detailSnapshot.bank=hasNormalSampler?detailCursor.bank:undefined;
        detailSnapshot.grade=hasNormalSampler?detailCursor.grade:undefined;
        detailSnapshot.guard = handling?'carry':crewMember||passengerTransfer||cab||visit?'dock':work||service||isFarming?'work':'busy';
        detailSnapshot.simplified = simplifiedAnim || limitDetails;
        detailSnapshot.reducedMotion = reducedMotion;
        detailSnapshot.protectedPose = Boolean(recovering || medicalPose || mobilityAid || wound?.missingLimbs || handling || visit || crewMember
            || passengerTransfer || cab || exitPose || work || isFarming || digging || service || cKind !== CARRY_KINDS.NONE
            || suppBlend > 0.12 || stance > 0.1 || flinch > 0.01 || recoil > 0.01 || atkKind !== ATTACK_ANIM_KINDS.NONE
            || (limbActionMode !== ANIM_ACTION_MODES.NONE && limbActionMode !== ANIM_ACTION_MODES.REST));
        const roleDetail = sampleActorDetail(detailSnapshot, uid, detailTime, detailCursor);
        if (roleDetail) {
            // A fitted chariot transmits these accents through its draft neck, never through the
            // terrain normal sent to its axle/hitch/hoof solver.
            if (!bucket.mount?.rig?.axle) {
                pitchX += roleDetail.pitch;
                rollZ += roleDetail.roll;
            }
            if (!isVehicle && !isMountedCavalry && roleDetail.arm && roleDetail.limb > 0.001) {
                limbActionMode = roleDetail.arm;
                limbActionAmt = roleDetail.limb;
            }
        }
        const presence = isVehicle || isMountedCavalry ? null : resolveHumanPresence(unitLayer._attention, battlefieldSim, i,
            rCode, clock, interpYaw, moveBlend, limbActionMode, limbActionAmt, peer, visit, crewMember, medicalPose?.patient, suppBlend,
            bucket.animation);
        if (presence) {
            if (roleDetail) {
                // Gaze is an artist-editable live binding, not just a gain on the old idle glance.
                const gazeWeight = bucket.animation?.gaze ?? 1;
                presence.yaw += roleDetail.gazeYaw * gazeWeight;
                presence.pitch += roleDetail.gazePitch * gazeWeight;
            }
            pitchX += presence.lean * idleBlend;
            rollZ += presence.sway * idleBlend;
            if (cargo?.rest && cargo.rest.floor - baseElev > metresToWorld(1.04)) {
                presence.pitch -= 0.35 * cargo.grip * (1 - cargo.height);
            }
        }
        const groundedFeet = !isVehicle && !isMountedCavalry
            && canGroundBipedPose(bucket, cab?.feet ? ANIM_ACTION_MODES.NONE : limbActionMode,
                medicalPose?.patient, wound?.missingLimbs ?? 0, mobilityAid);
        const { bodyScale: s, widthScale: sx, heightScale: sy, lengthScale: sz } = bucket;
        const slot = bucket.cursor;
        const off = slot * 16;
        const doorAnchor = visit ? unitLayer._doors?.get(visit.siteId) : null;
        const doorwayFloor = visit ? residentialFloorHeight(visit, px, py, baseElev, doorAnchor) - baseElev : 0;
        const pickup = work?.setup && !medicalPose ? toolPickupPose(work, bucket.animation.clips) : null;
        const prop = mobilityAid ? null : pickup?.type ?? (service || bucket.embeddedTools?.has(limbActionMode) ? null
            : digging && limbActionMode === ANIM_ACTION_MODES.FARM_HOE ? 'spade' : workPropForAction(rCode, limbActionMode));
        const doorReach = !medicalPose && !handling && !prop && bucket.hands
            ? (cab?.reach ?? (visit ? prepareDoorReach(unitLayer._hands.handle, visit, doorAnchor, px, py, alpha, interpYaw) : 0)) : 0;
        if (doorReach) pitchX += 0.16 * doorReach;
        if (pickup?.grip) {
            pitchX += pickup.pitch;
            rollZ += pickup.roll;
            bobY -= metresToWorld(pickup.sink);
        }
        if (prop) bobY += prepareWorkContact(unitLayer._hands, prop, pickup?.amount ?? limbActionAmt,
            wx, baseElev + doorwayFloor, wz, pickup?.face ?? interpYaw, sampleSurfaceElev, pickup);
        const wy = baseElev + bucket.groundOffset + doorwayFloor + bobY;
        if (isVehicle || isMountedCavalry) {
            if (unitLayer._accelPitch) pitchX += unitLayer._accelPitch[i];
            if (!chassis && hasNormalSampler && unitLayer._slopePitch && unitLayer._slopeRoll) {
                pitchX += unitLayer._slopePitch[i];
                rollZ += unitLayer._slopeRoll[i];
            }
        }

        const hArr = bucket.hullMesh.instanceMatrix.array;
        const aArr = bucket.accentMesh.instanceMatrix.array;
        const dArr = bucket.darkMesh.instanceMatrix.array;

        const poseY = wy + metresToWorld((medicalPose?.height ?? 0) - (groundedFeet && !medicalPose ? suppBlend * 0.37 : 0));
        const shift = metresToWorld(medicalPose?.forward ?? 0);
        if (chassis) {
            fitChassis(hArr, slot, bucket, chassis, wx, wz, baseElev, sinInterpYaw, cosInterpYaw, pitchX, rollZ, bobY, sampleSurfaceElev);
        } else {
            writeYXZMatrixSC(hArr, off, wx + shift * sinInterpYaw, poseY, wz + shift * cosInterpYaw, sinInterpYaw, cosInterpYaw,
                pitchX, rollZ, sx, sy, sz);
            centerBodyMatrix(hArr, off, bucket);
        }
        if (bucket.mount?.rig?.axle) {
            fitChariotAxle(hArr, off, bucket, sinInterpYaw, cosInterpYaw, baseElev, sampleSurfaceElev);
        }
        if (vehicleWave) applyVehicleWaveToHull(hArr,off,bucket,getGroundUnitDimensions(rCode,clampedEra).height,vehicleWave);
        const lower = canLower && !prop && !doorReach && !medicalPose && !mobilityAid && groundedFeet ? stance : 0;
        const prone = Math.max(0, lower - 1);
        let trail = 0;
        if ((lower || medicalPose || prop || doorReach || service || cargo || cab || crewMember?.phase === 'approach' || crewMember?.phase === 'clearing') && groundedFeet) {
            const hip = bucket.legs[0].hip[1] * (cargo?.receiving ? 1 - idleBlend : 1);
            // Tilt around the hip when crouched, preserving the service position and the planted feet.
            const balance = metresToWorld(cargo?.balance ?? 0);
            const dx = -hArr[off + 4] * hip + balance * sinInterpYaw;
            const dz = -hArr[off + 6] * hip + balance * cosInterpYaw;
            hArr[off + 12] += dx;
            hArr[off + 13] += (sy - hArr[off + 5]) * hip;
            hArr[off + 14] += dz;
            motion.dx += dx;
            motion.dz += dz;
            if (prone > 0) {
                trail = settleProne(hArr, off, bucket, wx, wz, baseElev, sinInterpYaw, cosInterpYaw, prone, sampleSurfaceElev);
                motion.dx += hArr[off + 12] - wx - dx;
                motion.dz += hArr[off + 14] - wz - dz;
            }
        }

        // 车辆独立炮塔 360° 追踪 / 炮管独立后坐复进 / 防空雷达扫描
        if (!vehicleWave && !bucket.independentWeaponJoints && (Math.abs(accentExtraBackZ) > 0.001 || accentExtraYaw !== 0 || accentExtraPitch !== 0)) {
            const effAccentYaw = interpYaw + accentExtraYaw;
            const syaw = Math.sin(effAccentYaw);
            const cy = Math.cos(effAccentYaw);
            const backWorld = accentExtraBackZ * s;
            writeYXZMatrix(
                aArr,
                off,
                wx - syaw * backWorld,
                wy,
                wz - cy * backWorld,
                effAccentYaw,
                pitchX + accentExtraPitch,
                rollZ,
                sx,
                sy,
                sz,
            );
            centerBodyMatrix(aArr, off, bucket);
        } else {
            for (let k = 0; k < 16; k += 1) aArr[off + k] = hArr[off + k];
        }

        // dark 层保持与本体矩阵严格一致，所有双腿、四足马腿、车轮、兵器挥舞均由 GPU 关节枢轴精确驱动！
        for (let k = 0; k < 16; k += 1) dArr[off + k] = hArr[off + k];

        if (bucket.animStateAttr) {
            const animOff = slot * 4;
            const animArr = bucket.animStateAttr.array;
            animArr[animOff] = phase;
            animArr[animOff + 1] = medicalPose?.patient ? 0 : moveBlend;
            animArr[animOff + 2] = limbActionAmt;
            animArr[animOff + 3] = packAnimModeAndCrouch(limbActionMode, medicalPose ? 0 : suppBlend);
        }
        writeUnitMechanicalPose(unitLayer, battlefieldSim, bucket, i, slot, alpha, interpYaw, interpTurretYaw,
            recoil, isVehicle || isMountedCavalry, bankSmoothK);
        if (presence) bucket.rigControlsAttr.setXYZW(slot, wound?.missingLimbs ?? 0, 0, presence.yaw, presence.pitch);
        if (lower) bucket.rigControlsAttr.setW(slot, bucket.rigControlsAttr.getW(slot) - 0.18 * Math.min(1, lower) - 0.73 * prone);
        if (bucket.mount?.rig) {
            const gaze = Math.max(-0.85, Math.min(0.85, angleDiff(interpYaw, interpTurretYaw)));
            // The axle solver intentionally removes additive chassis tilt. The draft horse can
            // still look around a grade or balance its neck without moving a wheel, hoof or hitch.
            bucket.rigControlsAttr.setZ(slot, gaze);
            if (bucket.mount.rig.axle && bucket.mount.rig.reins) {
                const pitch = Math.max(-0.23,Math.min(0.23,4*(roleDetail?.pitch || 0)));
                const turn = Math.max(-0.20,Math.min(0.20,3*(roleDetail?.roll || 0)));
                writeDraftNeck(bucket.mount,slot,bucket.mount.rig.reins.head.pivot,pitch,turn);
            }
            writeMountedPose(bucket, battlefieldSim, i, slot, wx, wz, baseElev, interpYaw, motionPhase,
                metresPerSecond, pitchX, rollZ, unitLayer._limbTimeUniform.value, sampleSurfaceElev);
        }
        if (groundedFeet) {
            writeGroundedBipedPose({ layer: unitLayer, sim: battlefieldSim, bucket, unit: i, slot, root: hArr,
                phase: motionPhase, move: targetMoveBlend, speed: metresPerSecond, run: runBlend, carry: cKind !== CARRY_KINDS.NONE,
                suppressed: battlefieldSim.suppression?.[i] >= 0.55, yawSin: sinInterpYaw, yawCos: cosInterpYaw,
                sx, sy, sz, baseElev, surface: sampleSurfaceElev, surfaceNormal: sampleSurfaceNormal, ramp: passengerTransfer?.ramp,
                visit, doorAnchor, prone, trail, deltaX: motion.dx, deltaZ: motion.dz,
                pivotTurn: mobilityAid ? null : handling?.pivot ?? walkingPivot(battlefieldSim, i), soleTargets: cab?.feet, support: mobilityAid });
            aArr[off + 13] = dArr[off + 13] = hArr[off + 13];
        } else {
            unitLayer._bipedPose.grounded[i * 2] = unitLayer._bipedPose.grounded[i * 2 + 1] = 0;
        }

        if (mobilityAid && placeMobilityAid(unitLayer, bucket, slot, i, uid, mobilityAid, motionPhase,
            metresPerSecond > 0.12, wx, baseElev, wz, interpYaw, sampleSurfaceElev, reducedMotion)) {
            const modes = unitLayer._medicalVisuals.renderedModes;
            modes['mobility-aid'] = (modes['mobility-aid'] ?? 0) + 1;
        }
        if (prop && placeWorkProp(unitLayer, bucket, slot, prop, i, battlefieldSim.unitUid?.[i] ?? 0,
            blendToolReach(pickup, bucket, slot, clock))
            && work?.stage && detailScale >= 1.05) {
            placeWorkStation(unitLayer, prop, work, sampleSurfaceElev);
        }
        if (doorReach) placeDoorHand(unitLayer._hands, bucket, slot, clock, doorReach);
        if (service && bucket.hands) repairEntries.push({ service, bucket, slot, unit: i });
        if (medicalPose) {
            const key = rCode + ':' + clampedEra + ':' + medicalPose.mode;
            const counts = unitLayer._medicalVisuals.renderedModes;
            counts[key] = (counts[key] ?? 0) + 1;
        }
        if (medicalPose?.stretcherId != null) collectStretcherPose(unitLayer._medicalVisuals, medicalPose, bucket, slot, wx, poseY, wz, interpYaw);
        const fi = factionIdx[i] < fCount ? factionIdx[i] : 0;
        const cOff = fi * 3;
        if (isCorpsCaptain(battlefieldSim, i)) {
            placeCorpsStandard(unitLayer._corpsStandards, bucket, hArr, off, isVehicle || isMountedCavalry,
                facRgb[cOff], facRgb[cOff + 1], facRgb[cOff + 2]);
        }
        let srcPal = facRgb;
        if (rCode === BATTLEFIELD_ROLES.CIVILIAN) srcPal = civRgb;
        else if (rCode === BATTLEFIELD_ROLES.WORKER) srcPal = wrkRgb;
        else if (rCode === BATTLEFIELD_ROLES.MILITIA) srcPal = milRgb;
        else if (uEra >= 4) srcPal = silRgb;
        else if (uEra === 2) srcPal = indRgb;

        let cr = srcPal[cOff];
        let cg = srcPal[cOff + 1];
        let cb = srcPal[cOff + 2];
        if (flinch > 0.08) {
            const flW = Math.min(0.86, flinch * flinch * 0.86);
            const invW = 1 - flW;
            if (unitLayer._hitIsEnergy[i] || uEra >= 4) {
                cr = cr * invW + engFR * flW;
                cg = cg * invW + engFG * flW;
                cb = cb * invW + engFB * flW;
            } else {
                cr = cr * invW + hitFR * flW;
                cg = cg * invW + hitFG * flW;
                cb = cb * invW + hitFB * flW;
            }
        } else if (hpRatio < 0.45) {
            const charLerp = ((0.45 - hpRatio) / 0.45) * (isVehicle ? 0.52 : 0.30);
            const invW = 1 - charLerp;
            cr = cr * invW + charR * charLerp;
            cg = cg * invW + charG * charLerp;
            cb = cb * invW + charB * charLerp;
        } else if (vetRank >= 3) {
            cr = cr * 0.72 + grainR * 0.28;
            cg = cg * 0.72 + grainG * 0.28;
            cb = cb * 0.72 + grainB * 0.28;
        }
        const hColArr = bucket.hullMesh.instanceColor.array;
        const hColOff = slot * 3;
        hColArr[hColOff] = cr;
        hColArr[hColOff + 1] = cg;
        hColArr[hColOff + 2] = cb;
        if (bucket.mount?.rig?.axle) {
            totalRendered += writeChariotCrew(unitLayer, battlefieldSim, bucket, slot, i, alpha, clock, sampleSurfaceElev);
        }

        // 战损载具发动机黑烟/明火 & 硅基重伤短路电弧（低血量一眼识别！）
        if (!isPaused && !simplifiedAnim && hpRatio < 0.55) {
            if (isVehicle && uEra >= 2 && uEra < 4 && gpuParticles) {
                const smokeCad = hpRatio < 0.30 ? 7 : 15;
                if (((unitLayer._dustFrameCounter + i * 3) % smokeCad) === 0) {
                    gpuParticles.emitChimneySmoke(wx, baseElev + 0.18, wz, {
                        isDarkFire: hpRatio < 0.32,
                        scale: hpRatio < 0.30 ? 0.68 : 0.46,
                    });
                }
            } else if (uEra >= 4 && hpRatio < 0.50 && ((unitLayer._dustFrameCounter + i * 5) % 24) === 0) {
                volumetricVfx?.spawnLightningBurst(wx, baseElev + 0.15, wz, { count: 1, radius: 0.22 });
            }
        }

        // 记录最后存活世界态（供阵亡瞬间无缝转入 3A 飞炮塔/殉爆/布娃娃倒地物理动画！）
        unitLayer._lastWx[i] = wx;
        unitLayer._lastWy[i] = baseElev;
        unitLayer._lastWz[i] = wz;
        unitLayer._lastRole[i] = rCode;
        unitLayer._lastEra[i] = uEra;
        unitLayer._lastFIdx[i] = fi;
        unitLayer._lastScale[i] = s;
        unitLayer._lastTurretYaw[i] = interpTurretYaw;

        // 地面软接触阴影（随跳跃/磁悬浮高度动态微缩，让每个单位稳稳「踩在沙盘上」！）
        if (shadowArr && shadowCursor < MAX_BATTLEFIELD_UNITS) {
            const liftShrink = Math.max(0.55, 1.0 - Math.max(0, bobY) * 2.2);
            const diameter = 2.5 * (bucket.shadowRadius || spec.worldRadius) * liftShrink;
            writeYXZMatrixSC(shadowArr, shadowCursor * 16, wx, baseElev + doorwayFloor + metresToWorld(0.014), wz, sinInterpYaw, cosInterpYaw, 0, 0, diameter, 1, diameter);
            shadowCursor += 1;
        }

        // 行军/铁骑/坦克扬尘与硅基磁悬浮尾流粒子（错峰低频触发，视觉灵动零过载）
        if (gpuParticles && !isPaused && moveBlend > 0.48 && !simplifiedAnim && !medicalPose?.patient) {
            const isHeavyDust = isVehicle || isMountedCavalry;
            const cadence = isHeavyDust ? 11 : 29;
            if (((unitLayer._dustFrameCounter + i) % cadence) === 0) {
                const backOff = s * (isHeavyDust ? 0.85 : 0.32);
                gpuParticles.emitMovementDust(
                    wx - sinInterpYaw * backOff,
                    baseElev,
                    wz - cosInterpYaw * backOff,
                    { isHeavy: isHeavyDust, isHover: isHoverVehicle },
                );
            }
        }

        bucket.cursor = slot + 1;
        bucket.liveCount = bucket.cursor;
        bucket.unitIndices[slot] = i;
        bucket.unitUids[slot] = battlefieldSim.unitUid?.[i] ?? 0;
        unitLayer._unitBuckets[i] = bucket;
        unitLayer._unitSlots[i] = slot;
        totalRendered += 1;

        if (!medicalPose && (cargo || cKind !== CARRY_KINDS.NONE) && crateCursor < MAX_CARRIED_CRATES
            && (cargo?.receiving?.pickup || cargo?.receiving?.intake !== 1)) {
            if (cargo) {
                writeTransferCrate(unitLayer._hands, bucket, slot, clock, crateMatArr, crateCursor * 16,
                    cargo, wx, baseElev, wz, interpYaw, cargoBob);
            } else if (!writeHeldCargoMatrix(crateMatArr, crateCursor * 16, hArr, off, bucket, slot, clock)) {
                const forward = s * 0.28;
                writeYXZMatrixSC(crateMatArr, crateCursor * 16, wx + sinInterpYaw * forward, wy + sy * 0.52,
                    wz + cosInterpYaw * forward, sinInterpYaw, cosInterpYaw, pitchX * 0.85, rollZ * 1.15, s, s, s);
            }
            if (cargo?.unpack?.unpack > 0) {
                writeConstructionBox(unitLayer, crateMatArr, crateCursor * 16, cargo.unpack.open, cargo.unpack.cargo, 1);
                continue;
            }
            const ccOff = crateCursor * 3;
            if ((cargo?.kind ?? cKind) === CARRY_KINDS.GRAIN) {
                crateColArr[ccOff] = grainR; crateColArr[ccOff + 1] = grainG; crateColArr[ccOff + 2] = grainB;
            } else {
                crateColArr[ccOff] = matCR; crateColArr[ccOff + 1] = matCG; crateColArr[ccOff + 2] = matCB;
            }
            crateCursor += 1;
        }
    }
    drawFieldRepairs(unitLayer, battlefieldSim, repairEntries, clock);
    return { totalRendered, crateCursor, shadowCursor };
}
