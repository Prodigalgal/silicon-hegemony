import { sampleAirFreightDetail } from '../../assets/animation/actionDetails/airFreight.js';
import { sampleCivicFerryDetail } from '../../assets/animation/actionDetails/civicFerry.js';
import { createDetailCursor, resolveDetailActions, sampleActorDetail, readDetailProfile } from '../units/roleActionDetails.js';
import { buildWeldedRailNetworkGeometries } from './webglRailNetworkGeometry.js';
import { writeTruckCargoGate, writeTruckMotion } from './webglTruckRig.js';
import { commitDraftCart, writeDraftCart, roadMotionAmount } from './draftCartRig.js';
import { sampleWoodenCartDetail } from './woodenCartActions.js';
import { sampleCivicRailDetail } from './civicRailDetails.js';
import { resetCivicRailRig, commitCivicRailRig, writeCivicRailRig } from './civicRailDetailRig.js';
import { FERRY_MOORED_Y, writePassengerRamp } from './passengerRampRendering.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { sampleRailTrail } from '@silicon-hegemony/core/game/battlefield/navigation/routeGeometry.js';
import { BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { commitInstancedRange, LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ, SEA_LEVEL_Y, SANDTABLE_WIDTH, SANDTABLE_DEPTH, worldToPlane } from '../webglSandtableLayout.js';
import { roadContactPlane, sampleForwardSlopePitch } from './roadSupport.js';
import { truckContactPlane, truckRide } from './truckSuspension.js';
import { hasRoadFreight } from '../../assets/animation/cargoContact.js';
import { writeCartBoxes } from './cartFreight.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import {
    VEHICLE_ALTITUDE_WORLD_SCALE as ALTITUDE_WORLD_SCALE,
    CONVOY_WAGON_SCALE,
    CONVOY_WAGON_SPACING,
    RAIL_BODY_WIDTH_FACTOR,
    RAIL_BODY_HEIGHT_FACTOR,
    RAIL_HEAD_WORLD,
    getAirConvoyAltitude,
    getAirConvoyBodyScale,
    getAirConvoyPitch,
    getAircraftGroundedBodyOffset,
    getConvoyWagonCount,
    getStrikeAircraftBodyScale,
    getSurfaceConvoyBodyScale,
} from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import {
    MAX_AIR_CONTRAILS,
    MAX_AIR_SORTIES,
    MAX_CONVOYS_PER_MODE,
    MAX_GROUND_PUFFS,
    MAX_PARATROOPER_DROPS,
    MAX_SUPPLY_CRATES,
    MAX_TRAIN_WAGONS,
    MAX_WATER_WAKES,
} from './webglConvoyMeshes.js';
import { ANIM_ACTION_MODES, commitAnimStateRange, packAnimModeAndCrouch } from '../units/voxelLimbRig.js';
import { CONVOY_ASSET_IDS as ASSET } from '../../assets/artAssetContracts.js';
import { equipmentAccessPose } from '../units/unitMechanicalPose.js';
import { commitConvoyParts, writeConvoyParts } from './convoyMovingParts.js';
import { commitRoadTroopCoachwork, writeRoadTroopCoachwork } from './roadTroopCoachwork.js';
import { commitCivicMedicalCoachwork, writeCivicMedicalCoachwork } from './civicMedicalCoachwork.js';
import { commitRecoveryCables, tryWriteRecoveryCable } from './recoveryCableRendering.js';

const _trailSampleOut = [0, 0, 0];





function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
}

export function sync(convoyLayer, {
    battlefieldSim = null,
    factions = {},
    sampleSurfaceElev = null,
    gpuParticles = null,
    volumetricVfx = null,
    ribbonTrails = null,
    elapsedSec = 0,
    renderDt = 0.016,
    isPaused = false,
    simulationSpeed = 1,
    groundBounds = null,
    enabled = true,
}) {
    const convoys = battlefieldSim?.convoys || [];
    const airSorties = battlefieldSim?.airSorties || [];
    const supplyCrates = battlefieldSim?.supplyCrates || [];
    const paratrooperDrops = battlefieldSim?.paratrooperDrops || [];
    const railCorridors = battlefieldSim?.railCorridors || [];
    if (!enabled || (convoys.length === 0 && airSorties.length === 0 && supplyCrates.length === 0 && paratrooperDrops.length === 0 && railCorridors.length === 0)) {
        resetCivicRailRig(convoyLayer);
        commitCivicRailRig(convoyLayer);
        convoyLayer.group.visible = false;
        convoyLayer.renderedCount = 0;
        convoyLayer.renderedFerries = 0;
        convoyLayer.renderedAirSorties = 0;
        convoyLayer.renderedSupplyCrates = 0;
        convoyLayer.renderedParatrooperDrops = 0;
        convoyLayer.renderedRailTrackSegments = 0;
        convoyLayer.renderedRailSurveySegments = 0;
        convoyLayer._lastPausedSig = '';
        return 0;
    }
    convoyLayer.group.visible = true;

    // 0. 仅从持久化 sim.railCorridors 增量重建无缝 3D 贴地铁路网格（railCorridorVersion 短路，60FPS 零字符串分配！）
    const railVerNow = battlefieldSim?.railCorridorVersion ?? 0;
    const railCountNow = railCorridors.length;
    if (railVerNow !== convoyLayer._lastRailVer || railCountNow !== convoyLayer._lastRailCount) {
        convoyLayer._lastRailVer = railVerNow;
        convoyLayer._lastRailCount = railCountNow;
        let railSig = `${railVerNow}:${railCountNow}`;
        for (let ci = 0; ci < railCountNow; ci += 1) {
            const rc = railCorridors[ci];
            const progBucket = rc?.status === 'operational'
                ? 100
                : Math.round((Number.isFinite(Number(rc?.builtProgress)) ? Number(rc.builtProgress) : 1) * 100);
            railSig += `|${rc?.id || ci}:${progBucket}:${rc?.waypoints?.length || 0}`;
        }
        if (railSig !== convoyLayer._lastRailGeoSig) {
            convoyLayer._lastRailGeoSig = railSig;
            const builtNet = buildWeldedRailNetworkGeometries(railCorridors, sampleSurfaceElev);
            const swapGeo = (mesh, nextGeo, hasVerts) => {
                mesh.geometry?.dispose?.();
                mesh.geometry = nextGeo;
                mesh.visible = hasVerts;
            };
            swapGeo(convoyLayer.railBallastMesh, builtNet.ballastGeo, builtNet.builtSegCount > 0);
            swapGeo(convoyLayer.railSteelMesh, builtNet.steelGeo, builtNet.builtSegCount > 0);
            swapGeo(convoyLayer.railSleeperMesh, builtNet.sleeperGeo, builtNet.builtSegCount > 0);
            swapGeo(convoyLayer.railSurveyMesh, builtNet.surveyGeo, builtNet.surveySegCount > 0);
            convoyLayer.renderedRailTrackSegments = builtNet.builtSegCount;
            convoyLayer.renderedRailSurveySegments = builtNet.surveySegCount;
        }
    }
    const railSig = convoyLayer._lastRailGeoSig || `${railVerNow}:${railCountNow}`;

    // 暂停态若仿真步数/各载具数量/铁轨/视野均未改变，O(1) 零上传复用上一帧 41 个 InstancedMesh！
    const hasFrustum = Boolean(groundBounds);
    const gbMinPx = hasFrustum ? groundBounds.minPx - 0.03 : -1;
    const gbMaxPx = hasFrustum ? groundBounds.maxPx + 0.03 : 2;
    const gbMinPy = hasFrustum ? groundBounds.minPy - 0.03 : -1;
    const gbMaxPy = hasFrustum ? groundBounds.maxPy + 0.03 : 2;
    const limitDetails=!readDetailProfile().motion;
    if (isPaused) {
        const gbKey = hasFrustum
            ? `${Math.round(gbMinPx * 100)}:${Math.round(gbMaxPx * 100)}:${Math.round(gbMinPy * 100)}:${Math.round(gbMaxPy * 100)}`
            : 'all';
        const pSig = `${battlefieldSim?.stepCount ?? 0}|${convoys.length}|${airSorties.length}|${supplyCrates.length}|${paratrooperDrops.length}|${railSig}|${gbKey}|${convoyLayer.assetRegistry.revision}|${+limitDetails}`;
        if (pSig === convoyLayer._lastPausedSig) {
            return convoyLayer.renderedCount;
        }
        convoyLayer._lastPausedSig = pSig;
    } else {
        convoyLayer._lastPausedSig = '';
    }

    resetCivicRailRig(convoyLayer);
    convoyLayer._vfxFrameCounter += 1;
    if (convoyLayer._limbTimeUniform) {
        convoyLayer._limbTimeUniform.value = elapsedSec;
    }
    const dtSafe = Math.min(0.05, Math.max(0.001, renderDt || 0.016));
    const animSpeedScale = Math.min(2.25, Math.max(0.55, Math.sqrt(Math.max(0.25, Number(simulationSpeed) || 1))));
    if (!isPaused) {
        convoyLayer._animSec += dtSafe * animSpeedScale;
    }
    const animTime = convoyLayer._animSec > 0 ? convoyLayer._animSec : elapsedSec;
    const seenConvoyIds = convoyLayer._seenConvoyIds;
    const seenSortieIds = convoyLayer._seenSortieIds;
    seenConvoyIds.clear();
    seenSortieIds.clear();

    let truckN = 0;
    let cartN = 0;
    let cartGrainN = 0;
    let cartBoxesN = 0;
    let cartMatN = 0;
    let cartAmmoN = 0;
    let cartTradeN = 0;
    let cartRefugeeN = 0;
    let trainN = 0;
    let wagonN = 0;
    let woodFerryN = 0;
    let modFerryN = 0;
    let rampCount = 0;
    let wakeN = 0;
    let planeN = 0;
    let shadowN = 0;
    let droneN = 0;
    let crateN = 0;
    let chuteN = 0;
    let beaconN = 0;
    let paraN = 0;
    let contrailN = 0;
    let dustN = 0;
    let steamN = 0;
    const dummy = convoyLayer.dummy;
    const col = convoyLayer.tmpColor;
    const tint = convoyLayer.tmpTint;
    const alpha = Math.max(0, Math.min(1, (battlefieldSim?.accumulatorSec || 0) / BATTLEFIELD_STEP_DT));
    const hasElevFn = typeof sampleSurfaceElev === 'function';

    for (let i = 0; i < convoys.length; i += 1) {
        const c = convoys[i];
        const cx = Number.isFinite(c.prevX) ? c.prevX + (c.x - c.prevX) * alpha : c.x;
        const cy = Number.isFinite(c.prevY) ? c.prevY + (c.y - c.prevY) * alpha : c.y;
        const cYaw = Number.isFinite(c.prevYaw) ? lerpAngle(c.prevYaw, c.yaw, alpha) : (c.yaw || 0);
        const inView = !hasFrustum || (cx >= gbMinPx && cx <= gbMaxPx && cy >= gbMinPy && cy <= gbMaxPy);

        const elev = (inView && hasElevFn) ? sampleSurfaceElev(cx, cy) : LAND_SEAM_BASE_Y;
        const wx = planeXToWorldX(cx);
        const wz = planeYToWorldZ(cy);
        if (c.purpose === 'trade') {
            // 跨国丝绸之路商队：耀眼琥珀金帆篷
            col.setHex(0xf59e0b);
        } else if (c.purpose === 'construction') {
            // 新城/工地/铺轨建材专运：醒目工程橙黄
            col.setHex(0xf97316);
        } else if (c.purpose === 'distribute') {
            // 中心枢纽到站后末梢领地分发货车：清亮翡翠青绿
            col.setHex(0x14b8a6);
        } else if (c.purpose === 'transfer') {
            // 中心城际干线调拨：干练物流天蓝
            col.setHex(0x0ea5e9);
        } else if (c.purpose === 'refugee') {
            // 战区难民车队：朴素亚麻灰白篷布
            col.setHex(0xd6d3d1);
        } else {
            col.set(factions?.[c.factionId]?.color || '#38bdf8');
        }

        // 3A 载具（木车/卡车/专列/运输机）受击闪光、火星木屑与低血量起火冒烟（由 ArtAssetRegistry VFX 配方驱动）
        const cId = c.id ?? i;
        seenConvoyIds.add(cId);
        const cMaxHp = Math.max(1, Number(c.maxHp) || 140);
        const cHp = Number.isFinite(c.hp) ? c.hp : cMaxHp;
        const cEraEff = Number.isFinite(c.eraIndex) ? c.eraIndex : getFactionEraIndex(factions?.[c.factionId], 3);
        const cVfxProfile = convoyLayer.assetRegistry.getConvoyVfxProfile(
            (c.mode === 'road' || c.mode === 'sea') && cEraEff <= 1 ? 'wooden_cart' : 'armored_convoy',
        );
        let prevCv = convoyLayer._prevConvoyState.get(cId);
        const liveAirWy = c.mode === 'air'
            ? (elev + 0.14 + Math.max(0.002, getAirConvoyAltitude(c)) * ALTITUDE_WORLD_SCALE)
            : (c.mode === 'sea' ? SEA_LEVEL_Y : elev);
        if (!prevCv) {
            prevCv = {
                hp: cHp,
                flash: 0,
                wx,
                wy: liveAirWy,
                groundY: elev,
                wz,
                mode: c.mode,
                era: cEraEff,
                status: c.status,
                atDest: false,
            };
            convoyLayer._prevConvoyState.set(cId, prevCv);
        } else {
            if (cHp < prevCv.hp - 0.5 && !isPaused) {
                prevCv.flash = 1.0;
                const hitWy = c.mode === 'air' ? liveAirWy : (elev + 0.14);
                ribbonTrails?.spawnDebrisAndSparks(wx, hitWy, wz, {
                    debrisCount: cVfxProfile?.hitDebrisCount ?? 4,
                    sparkCount: cVfxProfile?.hitSparkCount ?? 8,
                    scale: cVfxProfile?.hitVfxScale ?? 0.68,
                    isWood: Boolean(cVfxProfile?.isWood),
                    isEnergy: cEraEff >= 4,
                });
            } else if (!isPaused && prevCv.flash > 0) {
                prevCv.flash = Math.max(0, prevCv.flash - dtSafe * 4.6);
            }
            prevCv.hp = cHp;
            prevCv.wx = wx;
            prevCv.wy = liveAirWy;
            prevCv.groundY = elev;
            prevCv.wz = wz;
            prevCv.mode = c.mode;
            prevCv.era = cEraEff;
            prevCv.status = c.status;
            prevCv.atDest = (c.status === 'unloading' || (c.status !== 'crashing' && Math.hypot((c.targetX ?? cx) - cx, (c.targetY ?? cy) - cy) < 0.018));
        }
        if (prevCv.flash > 0.06) {
            col.lerp(convoyLayer._hitFlashColor, Math.min(0.85, prevCv.flash * 0.85));
        }
        if (!inView) continue;
        tryWriteRecoveryCable(convoyLayer, battlefieldSim, c, alpha, wx, elev, wz, cYaw, sampleSurfaceElev);
        const smokeHpThresh = cVfxProfile?.damageSmokeHpRatio ?? 0.62;
        const fireHpThresh = cVfxProfile?.criticalFireHpRatio ?? 0.34;
        if (!isPaused && c.status === 'crashing' && ((convoyLayer._vfxFrameCounter + cId * 3) % 3) === 0) {
            gpuParticles?.emitChimneySmoke(wx, liveAirWy, wz, { isDarkFire: true, scale: 1.15 });
            ribbonTrails?.spawnDebrisAndSparks(wx, liveAirWy, wz, {
                debrisCount: 2,
                sparkCount: 5,
                scale: 0.72,
                isEnergy: cEraEff >= 4,
            });
        } else if (!isPaused && cHp < cMaxHp * smokeHpThresh && ((convoyLayer._vfxFrameCounter + cId * 3) % 8) === 0) {
            gpuParticles?.emitChimneySmoke(wx, c.mode === 'air' ? liveAirWy : elev + 0.22, wz, {
                isDarkFire: c.wreckEvacuation?.failure !== 'disabled' && cHp < cMaxHp * fireHpThresh,
                scale: c.mode === 'air' ? 0.95 : 0.65,
            });
        }
        const isEnroute = c.status !== 'unloading' && c.status !== 'loading' && c.status !== 'boarding' && c.status !== 'disembarking';
        const motionAmp = roadMotionAmount(c);
        if ((c.passengerTransfer || c.medicalStretcherTransfer) && rampCount < MAX_CONVOYS_PER_MODE * 2 && writePassengerRamp(
            convoyLayer.passengerRampMesh, rampCount, dummy, tint, c, alpha, hasElevFn ? sampleSurfaceElev : null,
        )) rampCount += 1;
        const crew = battlefieldSim.equipmentCrews?.get(c.crewKey);
        const crewDoor = equipmentAccessPose(crew, alpha);
        const gate = c.gateProgress ?? 0;
        const prevGate = c.prevGateProgress ?? gate;
        const cargoDoor = prevGate + (gate - prevGate) * alpha;
        if (c.mode === 'air' && planeN < MAX_CONVOYS_PER_MODE) {
            const sizeScale = getAirConvoyBodyScale();
            const useLiveKinematics = isEnroute
                || c.status === 'boarding'
                || Number.isFinite(c.z);
            let pose;
            if (useLiveKinematics && c.status !== 'unloading') {
                const cz = Number.isFinite(c.prevZ) && Number.isFinite(c.z)
                    ? c.prevZ + (c.z - c.prevZ) * alpha
                    : getAirConvoyAltitude(c);
                const altFrac = Math.max(0, Math.min(1.08, cz / 0.036));
                const scale = getAirConvoyBodyScale();
                pose = {
                    altitudeY: elev + getAircraftGroundedBodyOffset(cz),
                    altitudeFrac: altFrac,
                    pitchX: Number.isFinite(c.prevPitch) ? c.prevPitch + (getAirConvoyPitch(c) - c.prevPitch) * alpha : getAirConvoyPitch(c),
                    rollZ: Number.isFinite(c.roll) ? (c.prevRoll ?? c.roll) + (c.roll - (c.prevRoll ?? c.roll)) * alpha : 0,
                    scale,
                    shadowScale: sizeScale * (1.05 - Math.min(0.28, altFrac * 0.24)),
                    shadowOffsetX: 0.02 + altFrac * 0.34,
                    shadowOffsetZ: (0.02 + altFrac * 0.34) * 0.68,
                    contrailStrength: c.status === 'crashing' ? 1.0 : Math.max(0, Math.min(1, (altFrac - 0.32) / 0.5)),
                };
            } else {
                pose = {
                    altitudeY: elev + getAircraftGroundedBodyOffset(),
                    altitudeFrac: 0,
                    pitchX: 0,
                    rollZ: 0,
                    scale: sizeScale,
                    shadowScale: sizeScale * 1.12,
                    shadowOffsetX: 0,
                    shadowOffsetZ: 0,
                    contrailStrength: 0,
                };
            }

            const ramp = c.passengerTransfer?.ramp;
            const rampOpen = ramp ? (ramp.prevDeployment ?? ramp.deployment)
                + (ramp.deployment - (ramp.prevDeployment ?? ramp.deployment)) * alpha : 0;
            const cargoPhase = c.cargoHandling?.phase;
            const protectingContact = Boolean(c.passengerTransfer || crewDoor > 0 || crew?.accessOpen > 0
                || gate > 0 || prevGate > 0 || (cargoPhase && cargoPhase !== 'complete') || prevCv.flash > .06);
            const cursors = convoyLayer._airFreightCursors ??= [];
            const detail = sampleAirFreightDetail(cursors[planeN] ??= {}, c, battlefieldSim.simTimeSec,
                pose.altitudeFrac * .036, protectingContact, limitDetails);

            dummy.rotation.order = 'YXZ';
            dummy.position.set(wx, pose.altitudeY, wz);
            dummy.rotation.set(pose.pitchX + (detail?.pitch ?? 0), cYaw, pose.rollZ + (detail?.roll ?? 0));
            dummy.scale.setScalar(pose.scale);
            dummy.updateMatrix();
            convoyLayer.planeMesh.setMatrixAt(planeN, dummy.matrix);
            convoyLayer.planeTrimMesh.setMatrixAt(planeN, dummy.matrix);
            convoyLayer.planeAccentMesh.setMatrixAt(planeN, dummy.matrix);
            writeConvoyParts(convoyLayer, ASSET.CARGO_PLANE, planeN, dummy.matrix, {
                access: crewDoor,
                cargoDoor: Math.max(cargoDoor, rampOpen),
                elevator: -pose.pitchX * 0.74 + (detail?.elevator ?? 0),
                aileron: pose.rollZ * 0.73 + (detail?.aileron ?? 0),
                gear: Math.max(0, Math.min(1, (pose.altitudeFrac - 0.018) * 8)),
            });
            // 沉稳航空银灰烤漆 + 阵营识别色（坠毁中呈现烈焰焦黑灼烧感！）
            if (c.status === 'crashing') {
                tint.setHex(0x1f2937).lerp(col.setHex(0xf97316), 0.42 + 0.25 * Math.sin(elapsedSec * 22 + cId));
            } else {
                tint.setHex(0xe2e8f0).lerp(col, 0.46);
            }
            convoyLayer.planeMesh.setColorAt(planeN, tint);

            // 地面动态飞翼轮廓影子（起飞收敛、降落与机身重合！）
            dummy.position.set(wx + pose.shadowOffsetX, elev + 0.045, wz + pose.shadowOffsetZ);
            dummy.rotation.set(0, cYaw, 0);
            dummy.scale.set(pose.shadowScale, 1, pose.shadowScale * 1.12);
            dummy.updateMatrix();
            convoyLayer.planeShadowMesh.setMatrixAt(shadowN, dummy.matrix);
            shadowN += 1;

            // 高空双翼尖与发动机凝结尾迹（起飞爬升逐渐拉出，降落前淡去）
            if (pose.contrailStrength > 0.08) {
                const dirX = Math.sin(cYaw);
                const dirZ = Math.cos(cYaw);
                const rightX = Math.cos(cYaw);
                const rightZ = -Math.sin(cYaw);
                const pitchSin = Math.sin(pose.pitchX);
                for (let p = 0; p < 6 && contrailN < MAX_AIR_CONTRAILS; p += 1) {
                    const phase = (animTime * 1.45 + (c.id || i) * 0.31 + p * (1 / 6)) % 1;
                    const side = p % 2 === 0 ? -1 : 1;
                    const backDist = (0.40 + phase * 1.45) * pose.scale;
                    const wingOff = side * 0.44 * pose.scale;
                    // 机头朝上 (pitchX < 0) 时尾迹顺着机体后下方拖曳，机头朝下时向后上方拖曳
                    const backY = pitchSin * backDist;
                    const fadeBell = Math.sin(phase * Math.PI);
                    const puffScale = (0.22 + fadeBell * 0.72) * pose.scale * pose.contrailStrength;
                    dummy.position.set(
                        wx - dirX * backDist + rightX * wingOff,
                        pose.altitudeY + backY - 0.02 * pose.scale,
                        wz - dirZ * backDist + rightZ * wingOff,
                    );
                    dummy.rotation.set(phase * 1.6, cYaw + phase, phase * 1.1);
                    dummy.scale.setScalar(Math.max(0.01, puffScale));
                    dummy.updateMatrix();
                    convoyLayer.planeContrailMesh.setMatrixAt(contrailN, dummy.matrix);
                    contrailN += 1;
                }
            }
            planeN += 1;
        } else if (c.mode === 'rail' && trainN < MAX_CONVOYS_PER_MODE) {
            const trainScale = getSurfaceConvoyBodyScale(c, cEraEff);
            const dirX = Math.sin(cYaw);
            const dirZ = Math.cos(cYaw);
            const railRumble = Math.sin(animTime * 9.2 + (c.id || i)) * 0.007 * motionAmp;
            const railSway = Math.sin(animTime * 5.0 + (c.id || i)) * 0.022 * motionAmp;
            const locoSlopePitch = hasElevFn ? sampleForwardSlopePitch(sampleSurfaceElev, wx, wz, cYaw, 0.34 * trainScale) : 0;
            dummy.rotation.order = 'YXZ';
            dummy.position.set(wx, elev + RAIL_HEAD_WORLD + Math.abs(railRumble) * 0.23, wz);
            dummy.rotation.set(locoSlopePitch, cYaw, railSway);
            dummy.scale.set(trainScale * RAIL_BODY_WIDTH_FACTOR, trainScale * RAIL_BODY_HEIGHT_FACTOR, trainScale);
            dummy.updateMatrix();
            convoyLayer.trainMesh.setMatrixAt(trainN, dummy.matrix);
            convoyLayer.trainTrimMesh.setMatrixAt(trainN, dummy.matrix);
            convoyLayer.trainAccentMesh.setMatrixAt(trainN, dummy.matrix);
            const travel = c.railTravel ?? 0;
            const prevTravel = c.prevRailTravel ?? travel;
            const rollTravel = prevTravel + (travel - prevTravel) * alpha;
            writeConvoyParts(convoyLayer, ASSET.LOCOMOTIVE, trainN, dummy.matrix, { access: crewDoor }, rollTravel, trainScale);
            if (!limitDetails && convoyLayer.trainMesh.geometry.userData.civicRailDetailRig) {
                const track = (convoyLayer._civicRailTracks ??= [])[trainN] ??= {};
                const source = c.shipment?.originSiteId, destination = c.hubDestinationSiteId;
                const lineOperates = !!source && !!destination && railCorridors.some(line => line.id === c.corridorId
                    && line.status === 'operational' && line.factionId === c.factionId
                    && ((line.fromSiteId === source && line.toSiteId === destination)
                        || (line.toSiteId === source && line.fromSiteId === destination)));
                const detail = sampleCivicRailDetail(track, c, battlefieldSim.simTimeSec, {
                    blocked: !lineOperates || crewDoor > 0 || crew?.accessOpen > 0 || crew?.prevAccessOpen > 0,
                    sampleSurfaceElev, scale: trainScale,
                });
                if (detail) {
                    const registry=convoyLayer.assetRegistry;
                    if (convoyLayer._civicRailAnimationRevision !== registry.revision) {
                        convoyLayer._civicRailAnimationRevision=registry.revision;
                        convoyLayer._civicRailAnimation=registry.getUnitAnimation(ASSET.LOCOMOTIVE);
                    }
                    const wheel=convoyLayer._convoyPartModels[ASSET.LOCOMOTIVE].meshes.articulated?.userData.wheels;
                    if (wheel)writeCivicRailRig(convoyLayer, MAX_CONVOYS_PER_MODE, dummy.matrix, detail, wheel.getX(trainN),
                        convoyLayer._civicRailAnimation);
                }
            }
            convoyLayer.trainMesh.setColorAt(trainN, col);

            // 动态编挂 1~3 节随车货厢：沿实际铁路弯道曲线回溯排布 + 轨面坡度俯仰，杜绝过弯甩尾穿轨！
            const carCount = getConvoyWagonCount(c.cargoScale);
            const spacing = CONVOY_WAGON_SPACING * trainScale;
            const [trainPx, trainPy] = worldToPlane(wx, wz);
            for (let k = 0; k < carCount && wagonN < MAX_TRAIN_WAGONS; k += 1) {
                const distBack = spacing * (k + 1);
                const trail = sampleRailTrail(c, trainPx, trainPy, cYaw, distBack, _trailSampleOut);
                const wWx = planeXToWorldX(trail[0]);
                const wWz = planeYToWorldZ(trail[1]);
                const wYaw = trail[2];
                let wagonElev = elev;
                let wagonSlopePitch = 0;
                if (hasElevFn) {
                    const [wPx, wPy] = worldToPlane(wWx, wWz);
                    wagonElev = sampleSurfaceElev(wPx, wPy);
                    wagonSlopePitch = sampleForwardSlopePitch(sampleSurfaceElev, wWx, wWz, wYaw, 0.28 * trainScale);
                }
                const carSway = Math.sin(animTime * 5.0 + (c.id || i) - (k + 1) * 0.65) * 0.024 * motionAmp;
                dummy.position.set(wWx, wagonElev + RAIL_HEAD_WORLD, wWz);
                dummy.rotation.set(wagonSlopePitch, wYaw, carSway);
                const wagonScale = trainScale * CONVOY_WAGON_SCALE;
                dummy.scale.set(wagonScale * RAIL_BODY_WIDTH_FACTOR, wagonScale * RAIL_BODY_HEIGHT_FACTOR, wagonScale);
                dummy.updateMatrix();
                convoyLayer.wagonMesh.setMatrixAt(wagonN, dummy.matrix);
                convoyLayer.wagonTrimMesh.setMatrixAt(wagonN, dummy.matrix);
                writeConvoyParts(convoyLayer, ASSET.CARGO_WAGON, wagonN, dummy.matrix, { cargoDoor }, rollTravel, wagonScale);
                wagonN += 1;
            }
            dummy.rotation.order = 'XYZ';

            // 机车烟囱脉动蒸汽烟羽（停站卸货时仍轻盈冒出待机白汽）
            const steamCount = motionAmp > 0.25 ? 3 : 1;
            for (let p = 0; p < steamCount && steamN < MAX_GROUND_PUFFS; p += 1) {
                const phase = (animTime * 0.95 + (c.id || i) * 0.37 + p * 0.333) % 1;
                const fwd = (0.24 - phase * 0.65 * Math.max(0.15, motionAmp)) * trainScale;
                const liftY = (0.44 + phase * 0.68) * trainScale;
                const puffSc = (0.26 + Math.sin(phase * Math.PI) * 0.85) * trainScale * (motionAmp > 0.25 ? 1.0 : 0.68);
                dummy.position.set(wx + dirX * fwd, elev + liftY, wz + dirZ * fwd);
                dummy.rotation.set(phase * 1.4, cYaw + phase * 1.9, 0);
                dummy.scale.setScalar(puffSc);
                dummy.updateMatrix();
                convoyLayer.trainSteamMesh.setMatrixAt(steamN, dummy.matrix);
                steamN += 1;
            }
            trainN += 1;
        } else if (c.mode === 'sea') {
            // 跨岛渡海轮渡：平稳浮于蓝海面（SEA_LEVEL_Y）随浪轻摇，并拉出 V 字形白色船尾浪花！
            const ferryScale = getSurfaceConvoyBodyScale(c, cEraEff);
            const wood = cEraEff <= 1 && woodFerryN < MAX_CONVOYS_PER_MODE;
            const realModel = wood || (cEraEff > 1 && modFerryN < MAX_CONVOYS_PER_MODE);
            const cargoPhase = c.cargoHandling?.phase;
            const protectedContact = Boolean(c.passengerTransfer || crewDoor > 0 || crew?.accessOpen > 0
                || gate > 0 || prevGate > 0 || (cargoPhase && cargoPhase !== 'complete') || prevCv.flash > .06);
            let detail = null;
            if (realModel) {
                const tracks = convoyLayer._civicFerryTracks ??= { wood: [], modern: [] };
                const slots = wood ? tracks.wood : tracks.modern;
                detail = sampleCivicFerryDetail(slots[wood ? woodFerryN : modFerryN] ??= {}, c, battlefieldSim.simTimeSec,
                    wood, protectedContact, limitDetails);
            }
            const afloat = c.passengerTransfer ? 0 : 1;
            const phaseT = animTime * 2.8 + (c.id || i) * 1.37;
            const waveBob = Math.sin(phaseT) * 0.018 * afloat;
            // 叠加航速抬艏纵倾（bow trim）与核心水动力转向离心横倾（c.roll）！
            const bowTrim = -0.024 * motionAmp;
            const turnHeel = Number.isFinite(c.roll) ? c.roll : 0;
            const wavePitch = (Math.cos(phaseT * 0.85) * 0.038 + bowTrim) * afloat;
            const waveRoll = (Math.sin(phaseT * 1.05 + 0.7) * 0.052 + turnHeel) * afloat;
            const seaY = FERRY_MOORED_Y + waveBob + (detail?.heave ?? 0) * ferryScale;
            dummy.rotation.order = 'YXZ';
            dummy.position.set(wx, seaY, wz);
            dummy.rotation.set(wavePitch + (detail?.pitch ?? 0), cYaw, waveRoll + (detail?.roll ?? 0));
            dummy.scale.setScalar(ferryScale);
            dummy.updateMatrix();
            dummy.rotation.order = 'XYZ';
            // 帆徽/舰桥缀色使用阵营识别色（商船取琥珀金）
            if (c.purpose === 'trade') {
                tint.setHex(0xf59e0b);
            } else {
                tint.set(factions?.[c.factionId]?.color || '#38bdf8');
            }
            if (prevCv.flash > 0.06) {
                tint.lerp(convoyLayer._hitFlashColor, Math.min(0.85, prevCv.flash * 0.85));
            }

            if (wood) {
                convoyLayer.woodenFerryMesh.setMatrixAt(woodFerryN, dummy.matrix);
                convoyLayer.woodenFerryTrimMesh.setMatrixAt(woodFerryN, dummy.matrix);
                convoyLayer.woodenFerryAccentMesh.setMatrixAt(woodFerryN, dummy.matrix);
                writeConvoyParts(convoyLayer, ASSET.WOODEN_FERRY, woodFerryN, dummy.matrix, {
                    rudder: Math.max(-0.48, Math.min(0.48, (cYaw - (c.prevYaw ?? cYaw)) * 8)) * motionAmp + (detail?.rudder ?? 0),
                    leftStroke: Math.sin(animTime * 4.7 + cId) * 0.52 * motionAmp + (detail?.port ?? 0),
                    rightStroke: -Math.sin(animTime * 4.7 + cId + 0.16) * 0.52 * motionAmp + (detail?.starboard ?? 0),
                });
                convoyLayer.woodenFerryMesh.setColorAt(woodFerryN, tint);
                woodFerryN += 1;
            } else if (modFerryN < MAX_CONVOYS_PER_MODE) {
                convoyLayer.modernFerryMesh.setMatrixAt(modFerryN, dummy.matrix);
                convoyLayer.modernFerryTrimMesh.setMatrixAt(modFerryN, dummy.matrix);
                convoyLayer.modernFerryAccentMesh.setMatrixAt(modFerryN, dummy.matrix);
                writeConvoyParts(convoyLayer, ASSET.MODERN_FERRY, modFerryN, dummy.matrix, {
                    access: crewDoor,
                    rudder: Math.max(-0.42, Math.min(0.42, (cYaw - (c.prevYaw ?? cYaw)) * 7)) * motionAmp + (detail?.rudder ?? 0),
                });
                convoyLayer.modernFerryMesh.setColorAt(modFerryN, tint);
                modFerryN += 1;
            }

            // 船尾双股 V 字形白浪尾迹（靠港减速时浪花自然收敛，停泊卸货时静止随浪起伏！）
            if (motionAmp > 0.22) {
                const dirX = Math.sin(cYaw);
                const dirZ = Math.cos(cYaw);
                const rightX = Math.cos(cYaw);
                const rightZ = -Math.sin(cYaw);
                for (let p = 0; p < 6 && wakeN < MAX_WATER_WAKES; p += 1) {
                    const phase = (animTime * 1.15 + (c.id || i) * 0.29 + p * (1 / 6)) % 1;
                    const side = p % 2 === 0 ? -1 : 1;
                    const backDist = (0.42 + phase * 1.38 * motionAmp) * ferryScale;
                    const spread = side * (0.14 + phase * 0.44 * motionAmp) * ferryScale;
                    const sc = (0.38 + Math.sin(phase * Math.PI) * 0.92) * ferryScale * (0.45 + 0.55 * motionAmp);
                    dummy.position.set(
                        wx - dirX * backDist + rightX * spread,
                        SEA_LEVEL_Y - 0.032,
                        wz - dirZ * backDist + rightZ * spread,
                    );
                    dummy.rotation.set(0, cYaw + side * 0.24, 0);
                    dummy.scale.set(sc, 1, sc * 1.25);
                    dummy.updateMatrix();
                    convoyLayer.waterWakeMesh.setMatrixAt(wakeN, dummy.matrix);
                    wakeN += 1;
                }
                // 蒸汽/现代渡轮烟囱轻盈白烟
                if (cEraEff >= 2 && steamN < MAX_GROUND_PUFFS) {
                    const phase = (animTime * 0.85 + (c.id || i) * 0.41) % 1;
                    const back = (0.28 + phase * 0.52 * motionAmp) * ferryScale;
                    const liftY = (0.52 + phase * 0.56) * ferryScale;
                    const puffSc = (0.20 + Math.sin(phase * Math.PI) * 0.56) * ferryScale;
                    dummy.position.set(wx - dirX * back, seaY + liftY, wz - dirZ * back);
                    dummy.rotation.set(phase, cYaw + phase, 0);
                    dummy.scale.setScalar(puffSc);
                    dummy.updateMatrix();
                    convoyLayer.trainSteamMesh.setMatrixAt(steamN, dummy.matrix);
                    steamN += 1;
                }
            }
        } else {
            const hasCargo = hasRoadFreight(c);
            if (cEraEff <= 1 && cartN < MAX_CONVOYS_PER_MODE) {
                const cartScale = getSurfaceConvoyBodyScale(c, cEraEff);
                const contact = roadContactPlane(sampleSurfaceElev, wx, wz, cYaw, cartScale, 'cart', elev);
                dummy.rotation.order = 'YXZ';
                dummy.position.set(wx, contact.y, wz);
                dummy.rotation.set(contact.pitch, cYaw, contact.roll);
                dummy.scale.setScalar(cartScale);
                dummy.updateMatrix();
                dummy.rotation.order = 'XYZ';
                convoyLayer.cartMesh.setMatrixAt(cartN, dummy.matrix);
                convoyLayer.cartTrimMesh.setMatrixAt(cartN, dummy.matrix);
                convoyLayer.cartAccentMesh.setMatrixAt(cartN, dummy.matrix);
                // 马鞍毯与车尾小旗采用所属势力特征色（整车与挽马保留自然写实顶点色！）
                tint.set(factions?.[c.factionId]?.color || '#38bdf8');
                convoyLayer.cartMesh.setColorAt(cartN, tint);

                // 按实际运输货物/用途匹配 5 套完全不同的 3D 车斗立体货载！
                if (c.purpose === 'road_troops') {
                    writeRoadTroopCoachwork(convoyLayer, cEraEff, dummy.matrix);
                } else if (c.purpose === 'repair_recovery') {
                    convoyLayer.cartCargoMatMesh.setMatrixAt(cartMatN++, dummy.matrix);
                } else if (c.cartBoxes) {
                    cartBoxesN = writeCartBoxes(convoyLayer.cartBoxesMesh, cartBoxesN, dummy.matrix, cartScale, c);
                } else if (hasCargo) {
                    if (c.purpose === 'trade') {
                        convoyLayer.cartCargoTradeMesh.setMatrixAt(cartTradeN++, dummy.matrix);
                    } else if (c.purpose === 'refugee') {
                        convoyLayer.cartCargoRefugeeMesh.setMatrixAt(cartRefugeeN++, dummy.matrix);
                    } else if (c.purpose === 'construction' || c.cargoKind === 'materials') {
                        convoyLayer.cartCargoMatMesh.setMatrixAt(cartMatN++, dummy.matrix);
                    } else if (c.purpose === 'supply' || c.cargoKind === 'ammo') {
                        convoyLayer.cartCargoAmmoMesh.setMatrixAt(cartAmmoN++, dummy.matrix);
                    } else {
                        convoyLayer.cartCargoGrainMesh.setMatrixAt(cartGrainN++, dummy.matrix);
                    }
                }

                const waitingForDriver = c.crewKey && crew?.members?.[0]?.phase !== 'seated';
                const draftSpeed = waitingForDriver ? 0 : motionAmp;
                let detail, animation;
                if (!limitDetails && convoyLayer.cartTrimMesh.geometry.userData.draftTransportDetailRig) {
                    const tracks = convoyLayer._woodenCartTracks ??= [];
                    const track = tracks[cartN] ??= {};
                    if (convoyLayer._cartAnimationRevision !== convoyLayer.assetRegistry.revision) {
                        convoyLayer._cartAnimation = convoyLayer.assetRegistry.getUnitAnimation(ASSET.WOODEN_CART);
                        convoyLayer._cartAnimationRevision = convoyLayer.assetRegistry.revision;
                    }
                    animation = convoyLayer._cartAnimation;
                    detail = sampleWoodenCartDetail(track, c, battlefieldSim.simTimeSec, {
                        blocked: waitingForDriver || draftSpeed <= 0 || crew?.accessOpen > 0 || crew?.prevAccessOpen > 0,
                        sampleSurfaceElev, scale: cartScale,
                    });
                }
                writeDraftCart(convoyLayer, cartN, dummy.matrix, cartScale, c, draftSpeed, alpha, contact, waitingForDriver, crew, detail, animation);
                const dirX = Math.sin(cYaw);
                const dirZ = Math.cos(cYaw);

                // 马蹄与木轮卷起的轻柔土路扬尘（减速驻车后自然停尘）
                if (draftSpeed > 0.30 && dustN < MAX_GROUND_PUFFS) {
                    const phase = (animTime * 0.80 + (c.id || i) * 0.51) % 1;
                    const back = (0.52 + phase * 0.48) * cartScale;
                    const lift = (0.04 + phase * 0.16) * cartScale;
                    const sc = (0.20 + Math.sin(phase * Math.PI) * 0.48) * cartScale * motionAmp;
                    dummy.position.set(wx - dirX * back, elev + lift, wz - dirZ * back);
                    dummy.rotation.set(phase, cYaw + phase * 1.2, 0);
                    dummy.scale.setScalar(sc);
                    dummy.updateMatrix();
                    convoyLayer.roadDustMesh.setMatrixAt(dustN, dummy.matrix);
                    dustN += 1;
                }
                cartN += 1;
            } else if (truckN < MAX_CONVOYS_PER_MODE) {
                const truckScale = getSurfaceConvoyBodyScale(c, cEraEff);
                // This lane is enabled only for the actual six-wheel truck. Other road, rail,
                // air and ferry representations keep their pre-existing roots and contact constraints.
                const cursors=convoyLayer._truckDetailCursors??=[];
                const cursor=cursors[truckN]??=createDetailCursor();
                const snap=convoyLayer._truckDetailSnapshot??={palette:resolveDetailActions({entityKind:'convoy',assetId:ASSET.SUPPORT_TRUCK})};
                const t=battlefieldSim.simTimeSec;
                snap.reducedMotion=limitDetails;snap.grounded=true;
                snap.worldX=planeXToWorldX(c.x);snap.worldZ=planeYToWorldZ(c.y);snap.height=elev;snap.yaw=c.yaw;
                // Core keeps the completed loading record on board until the next handoff.
                const cargoPhase = c.cargoHandling?.phase;
                const handlingCargo = !!cargoPhase && cargoPhase !== 'complete';
                const boarding = !!c.passengerTransfer || crewDoor > 0;
                const rampDeployed = gate > 0 || prevGate > 0;
                snap.guard = boarding ? 'dock' : 'carry';
                snap.protectedPose = boarding || rampDeployed || handlingCargo || !isEnroute || c.status === 'crashing' || prevCv.flash > .06;
                // A drive ratio can outlive movement. Core records prevX/Y before every convoy step.
                snap.moving = isEnroute && Number.isFinite(c.prevX) && Number.isFinite(c.prevY)
                    && Math.abs(c.x - c.prevX) + Math.abs(c.y - c.prevY) > 1e-7;
                const driveRatio = Number.isFinite(c.moveSpeedRatio) ? c.moveSpeedRatio : undefined;
                snap.speed = snap.moving ? driveRatio : 0;
                snap.phase=c.status;snap.load=c.carriedUnitCount;
                if(hasElevFn && !limitDetails && (cursor.terrainTick!==t || cursor.terrainUid!==cId)){
                    const r=metresToWorld(.62),sy=Math.sin(c.yaw??0),cy=Math.cos(c.yaw??0),alt=sampleSurfaceElev(c.x,c.y);
                    cursor.terrainGrade=(sampleSurfaceElev(c.x+r*sy/SANDTABLE_WIDTH,c.y+r*cy/SANDTABLE_DEPTH)-alt)/r;
                    cursor.terrainBank=(sampleSurfaceElev(c.x+r*cy/SANDTABLE_WIDTH,c.y-r*sy/SANDTABLE_DEPTH)-alt)/r;
                    cursor.terrainTick=t;cursor.terrainUid=cId;
                }
                snap.grade=hasElevFn?cursor.terrainGrade:undefined;snap.bank=hasElevFn?cursor.terrainBank:undefined;
                const detail=sampleActorDetail(snap,cId,t,cursor);
                let contact;
                if(detail && !c.passengerTransfer && !(c.gateProgress>0||c.prevGateProgress>0)){
                    // The same six-strut solver compensates for the optional visual body attitude.
                    // A deployed boarding ramp still owns the complete parked transform.
                    const spring=c.suspension,p=Math.max(-.021,Math.min(.021,detail.pitch)),r=Math.max(-.025,Math.min(.025,detail.roll));
                    const visual=convoyLayer._detailTruckSpring??={};
                    visual.prevPitch=(spring?.prevPitch??spring?.pitch??0)+p;visual.pitch=(spring?.pitch??0)+p;
                    visual.prevRoll=(spring?.prevRoll??spring?.roll??0)+r;visual.roll=(spring?.roll??0)+r;
                    contact=truckContactPlane(sampleSurfaceElev,wx,wz,cYaw,truckScale,elev,visual,alpha);
                }else contact=truckRide(sampleSurfaceElev,wx,wz,cYaw,truckScale,elev,c,alpha);
                dummy.rotation.order = 'YXZ';
                dummy.position.set(wx, contact.y, wz);
                dummy.rotation.set(contact.pitch, cYaw, contact.roll);
                dummy.scale.setScalar(truckScale);
                dummy.updateMatrix();
                dummy.rotation.order = 'XYZ';
                convoyLayer.truckMesh.setMatrixAt(truckN, dummy.matrix);
                convoyLayer.truckTrimMesh.setMatrixAt(truckN, dummy.matrix);
                writeTruckMotion(convoyLayer._truckMotionAttr, truckN, c, alpha, contact.travel);
                convoyLayer.truckAccentMesh.setMatrixAt(truckN, dummy.matrix);
                convoyLayer.truckMesh.setColorAt(truckN, col);
                writeTruckCargoGate(convoyLayer, truckN, dummy.matrix, c, alpha);
                if (c.purpose === 'road_troops') writeRoadTroopCoachwork(convoyLayer, cEraEff, dummy.matrix);
                const civicMedical = c.purpose === 'medical_evacuation';
                if (civicMedical) writeCivicMedicalCoachwork(convoyLayer, cEraEff, dummy.matrix);
                const operator = crew?.members?.[0];
                writeConvoyParts(convoyLayer, ASSET.SUPPORT_TRUCK, truckN, dummy.matrix, {
                    access: crewDoor, driver: operator?.phase === 'seated' && !c.vehicleLossRecorded
                        && battlefieldSim.alive?.[operator.index] && battlefieldSim.unitUid?.[operator.index] === operator.uid,
                });
                if (!hasCargo || civicMedical) {
                    dummy.scale.setScalar(0);
                    dummy.updateMatrix();
                }
                convoyLayer.truckCargoMesh.setMatrixAt(truckN, dummy.matrix);

                // 卡车车尾扬尘（接近建筑刹车与停靠卸货时停止扬尘）
                if (motionAmp > 0.30) {
                    const dirX = Math.sin(cYaw);
                    const dirZ = Math.cos(cYaw);
                    for (let p = 0; p < 2 && dustN < MAX_GROUND_PUFFS; p += 1) {
                        const phase = (animTime * 0.88 + (c.id || i) * 0.43 + p * 0.5) % 1;
                        const back = (0.42 + phase * 0.62) * truckScale;
                        const lift = (0.06 + phase * 0.24) * truckScale;
                        const sc = (0.22 + Math.sin(phase * Math.PI) * 0.58) * truckScale * motionAmp;
                        dummy.position.set(wx - dirX * back, elev + lift, wz - dirZ * back);
                        dummy.rotation.set(phase, cYaw + phase * 1.4, 0);
                        dummy.scale.setScalar(sc);
                        dummy.updateMatrix();
                        convoyLayer.roadDustMesh.setMatrixAt(dustN, dummy.matrix);
                        dustN += 1;
                    }
                }
                truckN += 1;
            }
        }
    }

    // 2. 渲染机场跑道起飞的 3D 攻击无人机 / 硅基隐身飞翼 UCAV 编队！
    for (let si = 0; si < airSorties.length && droneN < MAX_AIR_SORTIES; si += 1) {
        const s = airSorties[si];
        if (!s) continue;
        const sx = Number.isFinite(s.prevX) ? s.prevX + (s.x - s.prevX) * alpha : s.x;
        const sy = Number.isFinite(s.prevY) ? s.prevY + (s.y - s.prevY) * alpha : s.y;
        const sz = Number.isFinite(s.prevZ) ? s.prevZ + (s.z - s.prevZ) * alpha : (s.z || 0.024);
        const sYaw = Number.isFinite(s.prevYaw) ? lerpAngle(s.prevYaw, s.yaw, alpha) : (s.yaw || 0);
        const elev = hasElevFn ? sampleSurfaceElev(sx, sy) : LAND_SEAM_BASE_Y;
        const wx = planeXToWorldX(sx);
        const wz = planeYToWorldZ(sy);
        const droneGroundOff = sz <= 0.006 ? (0.072 + (Math.max(0, sz) / 0.006) * 0.068) : 0.14;
        const wy = elev + droneGroundOff + Math.max(0, sz) * ALTITUDE_WORLD_SCALE;
        const isSilicon = s.kind === 'silicon_ucav' || (s.eraIndex ?? 3) >= 4;
        const altRatio = Math.max(0.18, Math.min(1.0, sz / 0.034));
        const droneScale = getStrikeAircraftBodyScale(s);

        dummy.rotation.order = 'YXZ';
        dummy.position.set(wx, wy, wz);
        dummy.rotation.set(s.pitch || 0, sYaw, s.roll || 0);
        dummy.scale.setScalar(droneScale);
        dummy.updateMatrix();
        convoyLayer.droneMesh.setMatrixAt(droneN, dummy.matrix);
        convoyLayer.droneTrimMesh.setMatrixAt(droneN, dummy.matrix);
        convoyLayer.droneAccentMesh.setMatrixAt(droneN, dummy.matrix);
        writeConvoyParts(convoyLayer, ASSET.STRIKE_DRONE, droneN, dummy.matrix, {
            elevator: -(s.pitch || 0) * 0.75,
            aileron: (s.roll || 0) * 0.77,
            sensorPitch: s.state === 'crashing' ? 0.12 : 0.28 + altRatio * 0.42,
        });

        col.set(factions?.[s.factionId]?.color || '#38bdf8');
        tint.setHex(isSilicon ? 0x1e293b : 0xcbd5e1).lerp(col, isSilicon ? 0.32 : 0.42);

        // 攻击无人机受击闪光、起火螺旋坠毁烟火尾迹与坠地轰炸检测！
        const sId = s.id ?? si;
        seenSortieIds.add(sId);
        const sHp = Number.isFinite(s.hp) ? s.hp : 100;
        let prevSt = convoyLayer._prevSortieState.get(sId);
        if (!prevSt) {
            prevSt = { hp: sHp, flash: 0, wx, wy, wz, groundY: elev, state: s.state, isSilicon };
            convoyLayer._prevSortieState.set(sId, prevSt);
        } else {
            if (sHp < prevSt.hp - 0.5 && !isPaused) {
                prevSt.flash = 1.0;
                ribbonTrails?.spawnDebrisAndSparks(wx, wy, wz, {
                    debrisCount: 4,
                    sparkCount: 10,
                    scale: 0.72,
                    isEnergy: isSilicon,
                });
            } else if (!isPaused && prevSt.flash > 0) {
                prevSt.flash = Math.max(0, prevSt.flash - dtSafe * 5.0);
            }
            prevSt.hp = sHp;
            prevSt.wx = wx;
            prevSt.wy = wy;
            prevSt.wz = wz;
            prevSt.groundY = elev;
            prevSt.state = s.state;
            prevSt.isSilicon = isSilicon;
        }
        prevSt.instanceIndex = droneN;
        if (prevSt.flash > 0.06) {
            tint.lerp(convoyLayer._hitFlashColor, Math.min(0.88, prevSt.flash * 0.88));
        }
        if (!isPaused && s.state === 'crashing' && ((convoyLayer._vfxFrameCounter + sId * 5) % 3) === 0) {
            gpuParticles?.emitChimneySmoke(wx, wy, wz, { isDarkFire: true, scale: 0.92 });
            ribbonTrails?.spawnDebrisAndSparks(wx, wy, wz, {
                debrisCount: 1,
                sparkCount: 3,
                scale: 0.55,
                isEnergy: isSilicon,
            });
        }
        convoyLayer.droneMesh.setColorAt(droneN, tint);
        convoyLayer.droneAccentMesh.setColorAt(droneN, col.setHex(
            s.state === 'crashing' ? 0xf97316 : (isSilicon ? 0x22d3ee : 0xfde047),
        ));

        // 无人机地面飞翼影子
        if (shadowN < MAX_CONVOYS_PER_MODE + MAX_AIR_SORTIES) {
            const shOff = altRatio * 0.42;
            const shSc = droneScale * (0.95 - altRatio * 0.25);
            dummy.position.set(wx + shOff, elev + 0.045, wz + shOff * 0.7);
            dummy.rotation.set(0, sYaw, 0);
            dummy.scale.set(shSc, 1, shSc);
            dummy.updateMatrix();
            convoyLayer.planeShadowMesh.setMatrixAt(shadowN, dummy.matrix);
            shadowN += 1;
        }

        // 无人机翼尖高空凝结尾迹（坠毁时喷发浓烟尾迹）
        if (altRatio > 0.30 || s.state === 'crashing') {
            const dirX = Math.sin(sYaw);
            const dirZ = Math.cos(sYaw);
            const rightX = Math.cos(sYaw);
            const rightZ = -Math.sin(sYaw);
            for (let p = 0; p < 4 && contrailN < MAX_AIR_CONTRAILS; p += 1) {
                const phase = (animTime * 1.75 + (s.id || si) * 0.41 + p * 0.25) % 1;
                const side = p % 2 === 0 ? -1 : 1;
                const backDist = (0.34 + phase * 1.15) * droneScale;
                const wingOff = side * 0.42 * droneScale;
                const puffScale = (0.18 + Math.sin(phase * Math.PI) * 0.56) * droneScale;
                dummy.position.set(wx - dirX * backDist + rightX * wingOff, wy - 0.02, wz - dirZ * backDist + rightZ * wingOff);
                dummy.rotation.set(phase, sYaw, phase);
                dummy.scale.setScalar(Math.max(0.01, puffScale));
                dummy.updateMatrix();
                convoyLayer.planeContrailMesh.setMatrixAt(contrailN, dummy.matrix);
                contrailN += 1;
            }
        }
        droneN += 1;
    }

    // 2b. 渲染实体空投物资箱 + 张开降落伞飘落 + 落地待士兵领取微光信标！
    for (let ci = 0; ci < supplyCrates.length && crateN < MAX_SUPPLY_CRATES; ci += 1) {
        const cr = supplyCrates[ci];
        if (!cr) continue;
        const crx = Number.isFinite(cr.prevX) ? cr.prevX + (cr.x - cr.prevX) * alpha : cr.x;
        const cry = Number.isFinite(cr.prevY) ? cr.prevY + (cr.y - cr.prevY) * alpha : cr.y;
        const crz = Number.isFinite(cr.prevZ) ? cr.prevZ + (cr.z - cr.prevZ) * alpha : (cr.z || 0);
        if (hasFrustum && (crx < gbMinPx || crx > gbMaxPx || cry < gbMinPy || cry > gbMaxPy)) continue;
        const elev = hasElevFn ? sampleSurfaceElev(crx, cry) : LAND_SEAM_BASE_Y;
        const wx = planeXToWorldX(crx);
        const wz = planeYToWorldZ(cry);
        const isChuting = cr.status === 'parachuting' && crz > 0.001;
        const wy = isChuting ? (elev + 0.04 + crz * ALTITUDE_WORLD_SCALE) : (elev + 0.015);
        const swayPitch = isChuting ? Math.sin(animTime * 2.4 + (cr.id || ci)) * 0.16 : 0;
        const swayRoll = isChuting ? Math.cos(animTime * 2.1 + (cr.id || ci) * 1.4) * 0.18 : 0;
        const crateYaw = ((cr.id || ci) * 0.91) + (isChuting ? Math.sin(animTime * 1.1 + ci) * 0.25 : 0);
        const crateScale = 0.44;

        dummy.position.set(wx, wy, wz);
        dummy.rotation.set(swayPitch, crateYaw, swayRoll);
        dummy.scale.setScalar(crateScale);
        dummy.updateMatrix();
        convoyLayer.supplyCrateMesh.setMatrixAt(crateN, dummy.matrix);

        // 军绿补给箱底色微微混入阵营识别色
        col.set(factions?.[cr.factionId]?.color || '#38bdf8');
        tint.setHex(cr.cargoKind === 'materials' ? 0xb45309 : 0x5c6b47).lerp(col, 0.28);
        convoyLayer.supplyCrateMesh.setColorAt(crateN, tint);
        crateN += 1;

        if (isChuting && chuteN < MAX_SUPPLY_CRATES) {
            convoyLayer.supplyChuteMesh.setMatrixAt(chuteN, dummy.matrix);
            chuteN += 1;
        } else if (!isChuting && beaconN < MAX_SUPPLY_CRATES) {
            // 落地物资箱：柔和上下律动菱形信号信标 + 间歇信号烟雾，提示士兵与玩家前来领取！
            const pulseBob = Math.sin(elapsedSec * 5.2 + (cr.id || ci)) * 0.07;
            const pulseSc = crateScale * (0.88 + 0.18 * Math.sin(elapsedSec * 5.2 + (cr.id || ci)));
            dummy.position.set(wx, wy + pulseBob, wz);
            dummy.rotation.set(0, elapsedSec * 2.2 + ci, 0);
            dummy.scale.setScalar(pulseSc);
            dummy.updateMatrix();
            convoyLayer.supplyBeaconMesh.setMatrixAt(beaconN, dummy.matrix);
            convoyLayer.supplyBeaconMesh.setColorAt(beaconN, col.setHex(cr.claimedByUnitIdx >= 0 ? 0x34d399 : 0xfacc15));
            beaconN += 1;

            if (!isPaused && ((convoyLayer._vfxFrameCounter + (cr.id || ci) * 11) % 32) === 0) {
                gpuParticles?.emitChimneySmoke(wx, wy + 0.28, wz, { isDarkFire: false, scale: 0.36 });
            }
        }
    }

    // 2c. 渲染空降兵 3D 降落伞士兵飘落（张开白色伞衣 + 悬挂摆动的阵营体素士兵，落地瞬间无缝转入地面战斗！）
    const maxChutes = MAX_SUPPLY_CRATES + MAX_PARATROOPER_DROPS;
    for (let pi = 0; pi < paratrooperDrops.length && paraN < MAX_PARATROOPER_DROPS; pi += 1) {
        const pd = paratrooperDrops[pi];
        if (!pd) continue;
        const pdx = Number.isFinite(pd.prevX) ? pd.prevX + (pd.x - pd.prevX) * alpha : pd.x;
        const pdy = Number.isFinite(pd.prevY) ? pd.prevY + (pd.y - pd.prevY) * alpha : pd.y;
        const pdz = Number.isFinite(pd.prevZ) ? pd.prevZ + (pd.z - pd.prevZ) * alpha : (pd.z || 0.02);
        if (hasFrustum && (pdx < gbMinPx || pdx > gbMaxPx || pdy < gbMinPy || pdy > gbMaxPy)) continue;
        const elev = hasElevFn ? sampleSurfaceElev(pdx, pdy) : LAND_SEAM_BASE_Y;
        const wx = planeXToWorldX(pdx);
        const wz = planeYToWorldZ(pdy);
        const wy = elev + 0.06 + Math.max(0.001, pdz) * ALTITUDE_WORLD_SCALE;
        const swayPitch = Math.sin(animTime * 2.8 + (pd.id || pi) * 1.1) * 0.22;
        const swayRoll = Math.cos(animTime * 2.4 + (pd.id || pi) * 1.5) * 0.24;
        const paraYaw = ((pd.id || pi) * 1.17) + Math.sin(animTime * 0.9 + pi) * 0.32;

        // 悬挂于降落伞下方的阵营体素伞兵（与落地后的地面步兵严格 1:1 等高！）
        dummy.position.set(wx, wy - 0.07, wz);
        dummy.rotation.set(swayPitch, paraYaw, swayRoll);
        dummy.scale.setScalar(metresToWorld(1.70) / 0.85);
        dummy.updateMatrix();
        convoyLayer.paratrooperHullMesh.setMatrixAt(paraN, dummy.matrix);
        convoyLayer.paratrooperAccentMesh.setMatrixAt(paraN, dummy.matrix);
        convoyLayer.paratrooperDarkMesh.setMatrixAt(paraN, dummy.matrix);
        col.set(factions?.[pd.factionId]?.color || '#38bdf8');
        convoyLayer.paratrooperHullMesh.setColorAt(paraN, col);
        if (convoyLayer._paraAnimAttr) {
            const pOff = paraN * 4;
            const pArr = convoyLayer._paraAnimAttr.array;
            pArr[pOff] = animTime * 4.2 + (pd.id || pi) * 1.3;
            pArr[pOff + 1] = 1.0;
            pArr[pOff + 2] = 0;
            pArr[pOff + 3] = packAnimModeAndCrouch(ANIM_ACTION_MODES.PARACHUTE_DANGLE, 0);
        }
        paraN += 1;

        // 伞兵头顶张开的写实比例白色降落伞伞盖与伞绳
        if (chuteN < maxChutes) {
            dummy.position.set(wx, wy + 0.05, wz);
            dummy.rotation.set(swayPitch * 0.85, paraYaw, swayRoll * 0.85);
            dummy.scale.setScalar(0.40);
            dummy.updateMatrix();
            convoyLayer.supplyChuteMesh.setMatrixAt(chuteN, dummy.matrix);
            chuteN += 1;
        }
    }

    // 检测被敌火半途摧毁的运输载具与坠毁撞地的飞机/无人机（完全由 ArtAssetRegistry VFX 配方驱动！）
    for (const [cid, st] of convoyLayer._prevConvoyState.entries()) {
        if (seenConvoyIds.has(cid)) continue;
        if (st.status === 'crashing' || (!st.atDest && st.hp <= 45)) {
            const isWoodCart = st.mode === 'road' && st.era <= 1;
            const vfx = convoyLayer.assetRegistry.getConvoyVfxProfile(isWoodCart ? 'wooden_cart' : 'armored_convoy');
            const crashY = st.status === 'crashing' ? (st.groundY ?? st.wy) : st.wy;
            if (st.mode === 'air' && st.status !== 'crashing') {
                volumetricVfx?.spawnSamAirburst(st.wx, st.wy, st.wz, { scale: 1.25, isEnergy: st.era >= 4 });
            } else if ((vfx?.destroyExplosionScale || 0) > 0 || st.status === 'crashing') {
                volumetricVfx?.spawnVolumetricExplosion(st.wx, crashY + 0.08, st.wz, {
                    scale: st.status === 'crashing' ? 1.05 : (vfx?.destroyExplosionScale ?? 0.78),
                    isArtillery: true,
                    isEnergy: st.era >= 4,
                });
                gpuParticles?.spawnScorchDecal(st.wx, crashY, st.wz, st.status === 'crashing' ? 0.88 : (vfx?.scorchRadius ?? 0.68), vfx?.scorchDurationSec ?? 18.0);
            }
            ribbonTrails?.spawnDebrisAndSparks(st.wx, crashY + 0.12, st.wz, {
                debrisCount: st.status === 'crashing' ? 18 : (vfx?.destroyDebrisCount ?? 16),
                sparkCount: st.status === 'crashing' ? 26 : (vfx?.destroySparkCount ?? (isWoodCart ? 6 : 20)),
                scale: st.status === 'crashing' ? 1.18 : (vfx?.destroyVfxScale ?? 1.04),
                isWood: Boolean(vfx?.isWood),
                isEnergy: st.era >= 4,
            });
        }
        convoyLayer._prevConvoyState.delete(cid);
    }
    const droneVfx = convoyLayer.assetRegistry.getConvoyVfxProfile('strike_drone');
    for (const [sid, st] of convoyLayer._prevSortieState.entries()) {
        if (seenSortieIds.has(sid)) continue;
        if (st.state === 'crashing' || st.hp <= 0) {
            volumetricVfx?.spawnVolumetricExplosion(st.wx, st.groundY + 0.08, st.wz, {
                scale: droneVfx?.destroyExplosionScale ?? 0.84,
                isArtillery: true,
                isEnergy: st.isSilicon,
            });
            if (st.isSilicon) {
                volumetricVfx?.spawnLightningBurst(st.wx, st.groundY + 0.16, st.wz, { count: 4, radius: 0.8 });
            }
            ribbonTrails?.spawnDebrisAndSparks(st.wx, st.groundY + 0.12, st.wz, {
                debrisCount: droneVfx?.destroyDebrisCount ?? 16,
                sparkCount: droneVfx?.destroySparkCount ?? 24,
                scale: droneVfx?.destroyVfxScale ?? 1.06,
                isEnergy: st.isSilicon,
            });
            gpuParticles?.spawnScorchDecal(st.wx, st.groundY, st.wz, droneVfx?.scorchRadius ?? 0.72, droneVfx?.scorchDurationSec ?? 18.0);
        }
        convoyLayer._prevSortieState.delete(sid);
    }

    const commit = (mesh, n) => {
        commitInstancedRange(mesh, n, Boolean(mesh.instanceColor));
    };
    commit(convoyLayer.truckMesh, truckN);
    commitRoadTroopCoachwork(convoyLayer);
    commitCivicMedicalCoachwork(convoyLayer);
    commitRecoveryCables(convoyLayer);
    commit(convoyLayer.truckTrimMesh, truckN);
    if (convoyLayer.truckGateMesh) commit(convoyLayer.truckGateMesh, truckN);
    commit(convoyLayer.truckCargoMesh, truckN);
    commitAnimStateRange(convoyLayer._truckMotionAttr, truckN);
    commitAnimStateRange(convoyLayer._truckMotionAttr?.axles, truckN);
    commitAnimStateRange(convoyLayer._truckMotionAttr?.frontMiddle, truckN);
    commitAnimStateRange(convoyLayer._truckMotionAttr?.rear, truckN);
    commit(convoyLayer.truckAccentMesh, truckN);
    commit(convoyLayer.cartMesh, cartN);
    commit(convoyLayer.cartTrimMesh, cartN);
    commit(convoyLayer.cartAccentMesh, cartN);
    commit(convoyLayer.cartHorseLegsAMesh, cartN);
    commit(convoyLayer.cartHorseLegsBMesh, cartN);
    commitDraftCart(convoyLayer, cartN);
    commit(convoyLayer.cartCargoGrainMesh, cartGrainN);
    commit(convoyLayer.cartBoxesMesh, cartBoxesN);
    commit(convoyLayer.cartCargoMatMesh, cartMatN);
    commit(convoyLayer.cartCargoAmmoMesh, cartAmmoN);
    commit(convoyLayer.cartCargoTradeMesh, cartTradeN);
    commit(convoyLayer.cartCargoRefugeeMesh, cartRefugeeN);
    commit(convoyLayer.trainMesh, trainN);
    commit(convoyLayer.trainTrimMesh, trainN);
    commit(convoyLayer.trainAccentMesh, trainN);
    commitCivicRailRig(convoyLayer);
    commit(convoyLayer.wagonMesh, wagonN);
    commit(convoyLayer.wagonTrimMesh, wagonN);
    commit(convoyLayer.planeMesh, planeN);
    commit(convoyLayer.planeTrimMesh, planeN);
    commit(convoyLayer.planeAccentMesh, planeN);
    commit(convoyLayer.droneMesh, droneN);
    commit(convoyLayer.droneTrimMesh, droneN);
    commit(convoyLayer.droneAccentMesh, droneN);
    commit(convoyLayer.supplyCrateMesh, crateN);
    commit(convoyLayer.supplyChuteMesh, chuteN);
    commit(convoyLayer.supplyBeaconMesh, beaconN);
    commit(convoyLayer.paratrooperHullMesh, paraN);
    commit(convoyLayer.paratrooperAccentMesh, paraN);
    commit(convoyLayer.paratrooperDarkMesh, paraN);
    commitAnimStateRange(convoyLayer._paraAnimAttr, paraN);
    commit(convoyLayer.woodenFerryMesh, woodFerryN);
    commit(convoyLayer.woodenFerryTrimMesh, woodFerryN);
    commit(convoyLayer.woodenFerryAccentMesh, woodFerryN);
    commit(convoyLayer.modernFerryMesh, modFerryN);
    commit(convoyLayer.modernFerryTrimMesh, modFerryN);
    commit(convoyLayer.modernFerryAccentMesh, modFerryN);
    commit(convoyLayer.passengerRampMesh, rampCount);
    commit(convoyLayer.waterWakeMesh, wakeN);
    commit(convoyLayer.planeShadowMesh, shadowN);
    commit(convoyLayer.planeContrailMesh, contrailN);
    commit(convoyLayer.roadDustMesh, dustN);
    commit(convoyLayer.trainSteamMesh, steamN);
    commitConvoyParts(convoyLayer, {
        [ASSET.SUPPORT_TRUCK]: truckN,
        [ASSET.LOCOMOTIVE]: trainN,
        [ASSET.CARGO_WAGON]: wagonN,
        [ASSET.CARGO_PLANE]: planeN,
        [ASSET.STRIKE_DRONE]: droneN,
        [ASSET.WOODEN_FERRY]: woodFerryN,
        [ASSET.MODERN_FERRY]: modFerryN,
    }, commit, commitAnimStateRange);

    convoyLayer.renderedFerries = woodFerryN + modFerryN;
    convoyLayer.renderedAirSorties = droneN;
    convoyLayer.renderedSupplyCrates = crateN;
    convoyLayer.renderedParatrooperDrops = paraN;
    convoyLayer.renderedCount = truckN + cartN + trainN + planeN + convoyLayer.renderedFerries;
    return convoyLayer.renderedCount;
}
