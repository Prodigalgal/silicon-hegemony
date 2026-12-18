import { AIRCRAFT_MOTION_PROFILES, SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';

import { hasQualifiedFormationDetail, sampleFormationService } from '../assets/animation/actionDetails/formationService.js';
import { sampleRotorFormationDetail } from '../assets/animation/actionDetails/rotorFormation.js';
import { classicFigureRoute, sampleClassicFigureTravel } from '../assets/animation/actionDetails/classicInfantryTravel.js';
import { createClassicInfantryRig, disposeClassicInfantryRig, finishClassicInfantryRig, writeClassicInfantryRig } from './classicInfantryRig.js';
import { largeWingDetailAllowed, sampleLargeWingDetail } from '../assets/animation/actionDetails/largeWingFormation.js';

import { createDetailCursor, resolveDetailActions, sampleActorDetail, readDetailProfile } from './units/roleActionDetails.js';
/**
 * @file webglUnitsLayer.js
 * @description 3D 沙盘精致微缩军队模型渲染层（InstancedMesh 合批）：
 *              按兵种在真实战区微地块与动态推进战线上渲染 6 类多部件微缩 3D 部队模型
 *              （步兵战术班组、主战坦克、自行重炮、6x6 工程/防空/后勤/开拓车、后掠翼战机、导弹驱逐舰），
 *              所有可移动单位均采用 60 FPS 连续物理前进动画（六角格贝塞尔曲线巡航 + 限速平滑滑行），
 *              彻底杜绝瞬移与卡顿，并与 2D 兵牌/工兵徽标共享同一套平滑世界坐标。
 */

import * as THREE from 'three';
import { isAirFormation, isFormationEntity, isNavalFormation, isPhysicalStrategicUnit } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { VEHICLE_ENTITY_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { boardPieceChargeVersion } from '@silicon-hegemony/core/game/formations/boardPieceCharge.js';
import { resolveFormationAnchorPlane } from '@silicon-hegemony/core/strategic/strategicMapFlagsRenderer.js';
import {
    LAND_SEAM_BASE_Y,
    SEA_LEVEL_Y,
    commitInstancedRange,
    getTerrainElevation,
    parseHexRgb255,
    planeToWorld,
    worldToPlane,
} from './webglSandtableLayout.js';
import { TACTICAL_UNIT_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';
import { getMetricGeometryScale } from '../assets/metricGeometry.js';
import { resolveSpecializedFormationAnchor } from './webglStrategicFormationMotion.js';
import { getFormationAircraftPoseProfile, getFormationNavalPoseProfile, writeFormationArticulation } from './webglFormationArticulation.js';
import { VEHICLE_PART_SLOTS } from '../assets/rig/vehiclePartSlots.js';
import { bindFormationPresentation } from '../assets/rig/formationRig.js';
import { battlefieldPoseAlpha, equipmentAccessPose } from './units/unitMechanicalPose.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { initPartWheelRig } from './convoys/webglTruckRig.js';
import { commitAnimStateRange } from '../assets/rigAssetCatalog.js';
import { followNavalCourse } from './navalFormationPose.js';
import { followAircraftCourse } from './airFormationPose.js';
import { captureDeckFrame, followFlightDeck } from './flightDeckPose.js';
import { buildAirfieldParkingRoster } from '@silicon-hegemony/core/game/missions/airNaval/airfieldParking.js';

const BOARD_CONFIRM_COLOR = new THREE.Color('#bbbff4');
const SPENT_BOARD_COUNTER = new THREE.Matrix4().makeScale(0, 0, 0);
const MAX_UNITS_PER_BUCKET = 96;
const ACTIVE_MISSION_STATUSES = new Set(['queued', 'preparing', 'running', 'paused']);
const BUCKET_KEYS = Object.freeze(['infantry', 'armor', 'artillery', 'support', 'aircraft', 'naval']);
const SPECIALIZED_MODELS = Object.freeze({
    [VEHICLE_ENTITY_TYPES.HEAVY_EVENT_CARRIER]: { assetId: TACTICAL_UNIT_ASSET_IDS.BOARD_EVENT_CARRIER, family: 'support' },
    [VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT]: { assetId: TACTICAL_UNIT_ASSET_IDS.AIRCRAFT, family: 'aircraft' },
    [VEHICLE_ENTITY_TYPES.CARRIER_FIGHTER]: { assetId: TACTICAL_UNIT_ASSET_IDS.CARRIER_FIGHTER, family: 'aircraft' },
    [VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT]: { assetId: TACTICAL_UNIT_ASSET_IDS.BOMBER, family: 'aircraft' },
    [VEHICLE_ENTITY_TYPES.WARSHIP]: { assetId: TACTICAL_UNIT_ASSET_IDS.NAVAL, family: 'naval' },
    [VEHICLE_ENTITY_TYPES.STRATEGIC_SHIP]: { assetId: TACTICAL_UNIT_ASSET_IDS.STRATEGIC_SHIP, family: 'naval' },
    [VEHICLE_ENTITY_TYPES.DESTROYER]: { assetId: TACTICAL_UNIT_ASSET_IDS.DESTROYER, family: 'naval' },
    [VEHICLE_ENTITY_TYPES.SUBMARINE]: { assetId: TACTICAL_UNIT_ASSET_IDS.SUBMARINE, family: 'naval' },
    [VEHICLE_ENTITY_TYPES.CARRIER]: { assetId: TACTICAL_UNIT_ASSET_IDS.CARRIER, family: 'naval' },
    [VEHICLE_ENTITY_TYPES.ANTI_SUBMARINE_SHIP]: { assetId: TACTICAL_UNIT_ASSET_IDS.ANTI_SUBMARINE_SHIP, family: 'naval' },
    [VEHICLE_ENTITY_TYPES.HELICOPTER]: { assetId: TACTICAL_UNIT_ASSET_IDS.HELICOPTER, family: 'aircraft' },
    [VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER]: { assetId: TACTICAL_UNIT_ASSET_IDS.MOBILE_MISSILE_LAUNCHER, family: 'artillery' },
});
const MODEL_GEOMETRY_SLOTS = ['primary', 'secondary', 'accent', ...VEHICLE_PART_SLOTS];
const SURFACE_NAVIGATION_CACHE_LIMIT = 256;

// 各兵种物理巡航上限速度（单位：六角格直径/秒，确保任意远距离调度均有真实前进动画、零瞬移）
const CRUISE_SPEED_TILES_PER_SEC = Object.freeze({
    aircraft: 3.8,
    naval: 1.48,
    armor: 1.28,
    support: 1.14,
    infantry: 0.98,
    artillery: 0.84,
});

export function classifyUnitModelBucket(formation) {
    if (isAirFormation(formation)) return 'aircraft';
    if (isNavalFormation(formation)) return 'naval';
    const branch = String(
        formation?.metadata?.formationBranch
        || formation?.metadata?.branch
        || formation?.branch
        || formation?.type
        || 'infantry',
    ).toLowerCase();
    if (branch.includes('armor') || branch.includes('tank') || branch.includes('mechanized')) return 'armor';
    if (branch.includes('artillery') || branch.includes('rocket') || branch.includes('missile') || branch.includes('howitzer')) return 'artillery';
    if (branch.includes('fighter') || branch.includes('strike') || branch.includes('bomber') || branch === 'air') {
        return 'aircraft';
    }
    if (branch.includes('naval') || branch.includes('fleet') || branch.includes('ship') || branch.includes('destroyer')) {
        return 'naval';
    }
    if (
        branch.includes('air_defense')
        || branch.includes('logistics')
        || branch.includes('recon')
        || branch.includes('engineer')
        || branch.includes('pioneer')
        || branch.includes('support')
    ) {
        return 'support';
    }
    return 'infantry';
}

function lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
}

function angleDiff(a, b) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

function hashAngle(id) {
    let h = 2166136261;
    const s = String(id || '');
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 360) * (Math.PI / 180);
}

/**
 * 构建带二次贝塞尔平滑倒角的六角格连续行军世界曲线（与铁路列车同款 C1 连续拐弯）。
 */
function buildSmoothUnitRouteCurve(routeTileIds, tilesById, tileElevById, regionElevById, sampleSurfaceElev) {
    const raw = [];
    for (let i = 0; i < routeTileIds.length; i += 1) {
        const tile = tilesById?.[routeTileIds[i]];
        if (!tile) continue;
        const y = (tileElevById?.[tile.id] ?? regionElevById?.[tile.stateId] ?? LAND_SEAM_BASE_Y) + 0.02;
        const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, y);
        raw.push({ wx, y, wz, px: tile.planeX, py: tile.planeY });
    }
    if (raw.length < 2) return null;

    const pts = [];
    const stepArc = new Float32Array(raw.length);
    let totalArc = 0;

    const pushPt = (wx, y, wz) => {
        if (pts.length > 0) {
            const prev = pts[pts.length - 1];
            const seg = Math.hypot(wx - prev.wx, wz - prev.wz);
            if (seg < 1e-5) return;
            totalArc += seg;
        }
        pts.push({ wx, y, wz, arc: totalArc });
    };

    const sampleY = (px, py, fallbackY) => {
        const s = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(px, py) : null;
        return Number.isFinite(s) ? s + 0.02 : fallbackY;
    };

    pushPt(raw[0].wx, raw[0].y, raw[0].wz);
    stepArc[0] = 0;

    const CORNER_TRIM = 0.24;
    const CORNER_SUBDIVS = 5;
    for (let i = 1; i < raw.length - 1; i += 1) {
        const prev = raw[i - 1];
        const curr = raw[i];
        const next = raw[i + 1];

        const enterPx = curr.px + (prev.px - curr.px) * CORNER_TRIM;
        const enterPy = curr.py + (prev.py - curr.py) * CORNER_TRIM;
        const enterY = sampleY(enterPx, enterPy, curr.y + (prev.y - curr.y) * CORNER_TRIM);
        const [ewx, , ewz] = planeToWorld(enterPx, enterPy, enterY);

        const exitPx = curr.px + (next.px - curr.px) * CORNER_TRIM;
        const exitPy = curr.py + (next.py - curr.py) * CORNER_TRIM;
        const exitY = sampleY(exitPx, exitPy, curr.y + (next.y - curr.y) * CORNER_TRIM);
        const [xwx, , xwz] = planeToWorld(exitPx, exitPy, exitY);

        pushPt(ewx, enterY, ewz);
        for (let s = 1; s <= CORNER_SUBDIVS; s += 1) {
            const t = s / CORNER_SUBDIVS;
            const omt = 1 - t;
            const bwx = omt * omt * ewx + 2 * omt * t * curr.wx + t * t * xwx;
            const by = omt * omt * enterY + 2 * omt * t * curr.y + t * t * exitY;
            const bwz = omt * omt * ewz + 2 * omt * t * curr.wz + t * t * xwz;
            pushPt(bwx, by, bwz);
            if (s === Math.floor(CORNER_SUBDIVS / 2)) {
                stepArc[i] = totalArc;
            }
        }
    }

    const last = raw[raw.length - 1];
    if (raw.length === 2) {
        const midPx = (raw[0].px + last.px) * 0.5;
        const midPy = (raw[0].py + last.py) * 0.5;
        const midY = sampleY(midPx, midPy, (raw[0].y + last.y) * 0.5);
        const [mwx, , mwz] = planeToWorld(midPx, midPy, midY);
        pushPt(mwx, midY, mwz);
    }
    pushPt(last.wx, last.y, last.wz);
    stepArc[raw.length - 1] = totalArc;

    return { pts, stepArc, totalArc };
}

function sampleRoutePointAtArc(routeData, targetArc) {
    const { pts, totalArc } = routeData;
    const clamped = Math.max(0, Math.min(totalArc, targetArc));
    let idx = 0;
    while (idx < pts.length - 2 && pts[idx + 1].arc < clamped) {
        idx += 1;
    }
    const a = pts[idx];
    const b = pts[Math.min(pts.length - 1, idx + 1)];
    const segLen = Math.max(1e-5, b.arc - a.arc);
    const t = Math.max(0, Math.min(1, (clamped - a.arc) / segLen));
    return {
        wx: a.wx + (b.wx - a.wx) * t,
        wy: a.y + (b.y - a.y) * t,
        wz: a.wz + (b.wz - a.wz) * t,
    };
}

function sampleRoutePoseAtArc(routeData, targetArc, lookAhead = 0.18) {
    const half = Math.max(0.05, lookAhead * 0.5);
    const center = sampleRoutePointAtArc(routeData, targetArc);
    const front = sampleRoutePointAtArc(routeData, targetArc + half);
    const rear = sampleRoutePointAtArc(routeData, targetArc - half);
    let dx = front.wx - rear.wx;
    let dz = front.wz - rear.wz;
    if (Math.hypot(dx, dz) < 1e-5) {
        const p2 = sampleRoutePointAtArc(routeData, targetArc + 0.08);
        dx = p2.wx - center.wx;
        dz = p2.wz - center.wz;
    }
    return {
        wx: center.wx,
        wy: center.wy,
        wz: center.wz,
        yaw: Math.atan2(dx, dz),
    };
}

function matchRouteSuffixOffset(fullRoute, subRoute) {
    if (!Array.isArray(fullRoute) || !Array.isArray(subRoute) || subRoute.length === 0) return -1;
    if (subRoute.length > fullRoute.length) return -1;
    const offset = fullRoute.length - subRoute.length;
    for (let i = 0; i < subRoute.length; i += 1) {
        if (fullRoute[offset + i] !== subRoute[i]) return -1;
    }
    return offset;
}

export class WebglUnitsLayer {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-army-units';
        this.dummy = new THREE.Object3D();
        this.tmpColor = new THREE.Color();
        this._poseByUnitId = new Map();
        this._formationMotionCache = new Map();
        this._formationMotionMap = null;
        this.renderedFormationIds = new Set();
        this._pickIntersections = [];
        this.buckets = {};
        this.renderedUnitCount = 0;
        this._initBuckets();
        this._unsubAssets = this.assetRegistry.subscribe(({ type, assetIds }) => {
            const replaced = new Set(assetIds);
            for (const [key, bucket] of Object.entries(this.buckets)) {
                if (replaced.has(bucket.assetId)) {
                    disposeClassicInfantryRig(bucket.classicInfantryRig);
                    this._initBucket(key, bucket.family, bucket.formations ? bucket.assetId : null);
                    for (const name of MODEL_GEOMETRY_SLOTS) {
                        const mesh = bucket[name];
                        if (!mesh) continue;
                        mesh.removeFromParent();
                        mesh.geometry.dispose();
                        mesh.material.dispose();
                        mesh.dispose();
                    }
                } else if (type === 'manifest_updated') {
                    bindFormationPresentation(bucket, this.assetRegistry.manifest.unitPresentation?.[bucket.assetId]);
                }
            }
        });
    }

    /**
     * 获取单位当前 60 FPS 平滑世界坐标（供 2D 兵牌/工兵徽标严密锁定模型，彻底消除瞬移与分体）。
     */
    getSmoothedUnitWorldPos(unitId) {
        const pose = this._poseByUnitId.get(unitId);
        if (!pose) return null;
        return {
            wx: pose.wx,
            wy: pose.wy,
            wz: pose.wz,
            yaw: pose.yaw,
            isMoving: Boolean(pose.isPhysicallyMoving),
        };
    }

    /**
     * 获取单位当前 60 FPS 平滑战役平面坐标 [0..1]（供 NATO 兵牌渲染层零跳变同步）。
     */
    getSmoothedUnitPlane(unitId) {
        const pose = this._poseByUnitId.get(unitId);
        if (!pose) return null;
        const [planeX, planeY] = worldToPlane(pose.wx, pose.wz);
        return {
            planeX,
            planeY,
            wy: pose.wy,
            yaw: pose.yaw,
            isMoving: Boolean(pose.isPhysicallyMoving),
        };
    }

    _initBuckets() {
        this._bucketDefinitions = {
            infantry: {
                assetId: TACTICAL_UNIT_ASSET_IDS.INFANTRY,
                secondaryHex: 0x353e48,
                accentHex: 0x5c6852,
                scaleBoost: 1.08,
            },
            armor: {
                assetId: TACTICAL_UNIT_ASSET_IDS.ARMOR,
                secondaryHex: 0x2d353e,
                accentHex: 0xd4a94f,
                scaleBoost: 1.06,
            },
            artillery: {
                assetId: TACTICAL_UNIT_ASSET_IDS.ARTILLERY,
                secondaryHex: 0x313a44,
                accentHex: 0xc29848,
                scaleBoost: 1.06,
            },
            support: {
                assetId: TACTICAL_UNIT_ASSET_IDS.SUPPORT,
                secondaryHex: 0x2d353e,
                accentHex: 0xd8d2c0,
                scaleBoost: 1.02,
            },
            aircraft: {
                assetId: TACTICAL_UNIT_ASSET_IDS.AIRCRAFT,
                secondaryHex: 0x384554,
                accentHex: 0x93c5fd,
                scaleBoost: 1.12,
            },
            naval: {
                assetId: TACTICAL_UNIT_ASSET_IDS.NAVAL,
                secondaryHex: 0x3c4b5c,
                accentHex: 0xe2e8f0,
                scaleBoost: 1.14,
            },
        };

        BUCKET_KEYS.forEach((key) => this._initBucket(key, key));
    }

    _initBucket(key, family, specializedAssetId = null) {
        const def = this._bucketDefinitions[family];
        const assetId = specializedAssetId || def.assetId;
        const bundle = this.assetRegistry.acquireGeometryBundle(assetId);
        const scaleId = assetId === TACTICAL_UNIT_ASSET_IDS.BOARD_EVENT_CARRIER ? TACTICAL_UNIT_ASSET_IDS.SUPPORT : assetId;
        const metric = getMetricGeometryScale(bundle, scaleId, MODEL_GEOMETRY_SLOTS);
        const makeInst = (geo, mat) => {
            const mesh = new THREE.InstancedMesh(geo, mat, MAX_UNITS_PER_BUCKET);
            mesh.count = 0;
            mesh.renderOrder = family === 'aircraft' ? 9 : 7;
            mesh.frustumCulled = false;
            return mesh;
        };

        const primaryMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: family === 'aircraft' || family === 'naval' ? 0.42 : 0.56,
            metalness: family === 'armor' || family === 'aircraft' || family === 'naval' ? 0.34 : 0.16,
            flatShading: true,
        });
        const secondaryMat = new THREE.MeshStandardMaterial({
            color: def.secondaryHex,
            roughness: 0.54,
            metalness: 0.46,
            flatShading: true,
        });
        const accentMat = new THREE.MeshStandardMaterial({
            color: def.accentHex,
            roughness: family === 'aircraft' ? 0.22 : 0.44,
            metalness: family === 'aircraft' ? 0.62 : 0.42,
            flatShading: true,
        });

        const primary = makeInst(bundle.primary, primaryMat);
        const secondary = makeInst(bundle.secondary, secondaryMat);
        const accent = makeInst(bundle.accent, accentMat);
        this.group.add(primary, secondary, accent);
        const parts = {};
        for (const slot of VEHICLE_PART_SLOTS) {
            if (!bundle[slot]) continue;
            const mat = slot === 'access' && family === 'aircraft' ? accentMat : secondaryMat;
            parts[slot] = makeInst(bundle[slot], mat.clone());
            initPartWheelRig(parts[slot]);
            this.group.add(parts[slot]);
        }
        this.buckets[key] = {
            family,
            primary,
            secondary,
            accent,
            ...parts,
            hasParts: Object.keys(parts).length > 0,
            assetId,
            classicTravelBinding: assetId === TACTICAL_UNIT_ASSET_IDS.INFANTRY
                && this.assetRegistry.usesBuiltInGeometry?.(assetId) === true
                && ['primary', 'secondary', 'accent'].every(slot => bundle[slot]?.userData.classicInfantryTravel === true),
            scaleBoost: def.scaleBoost,
            metric,
            formations: specializedAssetId ? [] : null,
            count: 0,
        };
        bindFormationPresentation(this.buckets[key], this.assetRegistry.manifest.unitPresentation?.[assetId]);
    }

    pickFormation(raycaster) {
        if (!this.group.visible) return null;
        let closest = null;
        let nearestDistance = Infinity;
        const intersections = this._pickIntersections;
        for (const bucket of Object.values(this.buckets)) {
            if (!bucket.formations || bucket.count === 0) continue;
            for (const slot of MODEL_GEOMETRY_SLOTS) {
                const mesh = bucket[slot];
                if (!mesh) continue;
                mesh.updateWorldMatrix(true, false);
                intersections.length = 0;
                mesh.raycast(raycaster, intersections);
                for (const hit of intersections) {
                    if (hit.distance >= nearestDistance) continue;
                    nearestDistance = hit.distance;
                    closest = bucket.formations[hit.instanceId];
                }
            }
        }
        intersections.length = 0;
        return closest;
    }

    sync({
        campaignMap,
        territories = {},
        factions = {},
        sandbox = {},
        worldSites = null,
        tacticalTiles = null,
        regionElevById = {},
        tileElevById = {},
        sampleSurfaceElev = null,
        motionState = null,
        frontlineField = null,
        visibleTerritoryIds = null,
        visibleTileIds = null,
        humanFactionId = null,
        elapsedSec = 0,
        dt = 0.016,
        isPaused = false,
        simulationSpeed = 1,
        enabled = true,
        onlySpecialized = false,
        battlefieldSim = null,
    }) {
        this.group.visible = Boolean(enabled);
        this.renderedFormationIds.clear();
        const regionsById = campaignMap?.regionsById;
        const tilesById = campaignMap?.tilesById || null;
        if (!enabled || !regionsById) {
            for (const b of Object.values(this.buckets)) {
                for (const slot of MODEL_GEOMETRY_SLOTS) if (b[slot]) b[slot].count = 0;
                if (b.classicInfantryRig) {
                    b.classicInfantryRig.count = 0;
                    finishClassicInfantryRig(b.classicInfantryRig);
                }
                b.count = 0;
                if (b.formations) b.formations.length = 0;
            }
            this.renderedUnitCount = 0;
            return 0;
        }
        const siteRevision = worldSites?.structureRevision ?? worldSites?.revision;
        const entitiesById = sandbox?.entities?.byId || {};
        if ((worldSites || Object.values(entitiesById).some((entity) => entity?.spatial?.carrierId))
            && (this._parkingEntities !== entitiesById || this._formationMotionMap !== campaignMap
            || this._formationSiteRevision !== siteRevision)) {
            this._airfieldParking = buildAirfieldParkingRoster(campaignMap, worldSites, sandbox);
            this._parkingEntities = entitiesById;
        }
        if (this._formationMotionMap !== campaignMap || this._formationSiteRevision !== siteRevision
            || this._formationMotionCache.size > SURFACE_NAVIGATION_CACHE_LIMIT) {
            this._formationMotionMap = campaignMap;
            this._formationSiteRevision = siteRevision;
            this._formationMotionCache.clear();
        }

        const safeDt = Math.max(0.001, Math.min(0.08, Number(dt) || 0.016));
        const speedScale = isPaused ? 0 : Math.max(0.25, Math.min(8.0, Number(simulationSpeed) || 1));
        const yawAlpha = isPaused ? 0 : (1 - Math.exp(-8.5 * safeDt));

        let firstTile = null;
        for (const id in tilesById) {
            if (!Object.hasOwn(tilesById, id)) continue;
            firstTile = tilesById[id];
            break;
        }
        const hasTileMap = Boolean(firstTile);
        const approxTileWorldRad = hasTileMap
            ? Math.max(0.85, Math.min(2.6, (Number(firstTile.radius) || 0.022) * 105))
            : 2.2;
        const unitScale = hasTileMap
            ? Math.max(0.48, Math.min(0.92, approxTileWorldRad * 0.37))
            : (Object.keys(regionsById).length > 260 ? 0.52 : 0.86);

        // 1. 索引活跃任务，保证 3D 部队模型与 2D 兵牌共享一致的行军/前线拓扑
        const missionsById = sandbox?.missions?.byId || {};
        const activeMissionByEntityId = new Map();
        for (const mid in missionsById) {
            if (!Object.hasOwn(missionsById, mid)) continue;
            const m = missionsById[mid];
            if (!m || !ACTIVE_MISSION_STATUSES.has(m.status)) continue;
            const assigned = Array.isArray(m.assignedEntityIds) ? m.assignedEntityIds : [];
            for (let i = 0; i < assigned.length; i += 1) {
                if (!activeMissionByEntityId.has(assigned[i])) {
                    activeMissionByEntityId.set(assigned[i], m);
                }
            }
        }

        const frontlineAnchors = frontlineField?.activeFrontMetaByTerritoryId || null;
        const staged = [];
        const groupCounts = new Map();

        for (const eid in entitiesById) {
            if (!Object.hasOwn(entitiesById, eid)) continue;
            const ent = entitiesById[eid];
            const model = ent && Object.hasOwn(SPECIALIZED_MODELS, ent.type) ? SPECIALIZED_MODELS[ent.type] : null;
            if (onlySpecialized ? !model || !isPhysicalStrategicUnit(ent) : !isFormationEntity(ent)) continue;
            if ((Number(ent.hp) || 0) <= 0 && ent.maxHp > 0) continue;

            // 战争迷雾过滤（仅隐匿迷雾中的非己方部队）
            const isOwn = Boolean(humanFactionId && ent.factionId === humanFactionId);
            if (!isOwn) {
                if (visibleTileIds && ent.tileId && !visibleTileIds.has(ent.tileId)) continue;
                if (model && visibleTileIds && !ent.tileId && (!visibleTerritoryIds || !visibleTerritoryIds.has(ent.territoryId))) continue;
                if (!visibleTileIds && visibleTerritoryIds && ent.territoryId && !visibleTerritoryIds.has(ent.territoryId)) continue;
            }

            const bucketKey = model?.family || classifyUnitModelBucket(ent);
            const activeM = activeMissionByEntityId.get(ent.id) || (ent.missionId ? missionsById[ent.missionId] : null);
            const useInstallationAnchor = model && (bucketKey !== 'artillery'
                || !ACTIVE_MISSION_STATUSES.has(activeM?.status)
                || activeM.type === 'STRATEGIC_STRIKE');
            const anchor = useInstallationAnchor
                ? resolveSpecializedFormationAnchor(ent, bucketKey, campaignMap, activeM, this._formationMotionCache, this._airfieldParking?.get(ent.id))
                : resolveFormationAnchorPlane(ent, {
                campaignMap,
                territories,
                sandbox,
                tacticalTiles,
                motionState,
                frontlineAnchors,
                elapsedSec,
                activeMissionByEntityId,
            });
            if (!anchor || !Number.isFinite(anchor.planeX) || !Number.isFinite(anchor.planeY)) continue;

            const anchorKey = useInstallationAnchor
                ? `${bucketKey}|${anchor.planeX}|${anchor.planeY}`
                : `${anchor.anchorTileId || anchor.anchorRegionId || ent.territoryId || 'x'}|${anchor.isFrontline ? 'f' : 's'}`;
            const slotIdx = groupCounts.get(anchorKey) || 0;
            groupCounts.set(anchorKey, slotIdx + 1);

            // 提取六角格连续行军路线（用于贝塞尔曲线顺滑前进，不按 1s tick 跳步）
            let routeMeta = null;
            if (
                hasTileMap
                && activeM
                && ACTIVE_MISSION_STATUSES.has(activeM.status)
                && !anchor.isFrontline
                && (activeM.type === 'MOVE_TO_TILE' || activeM.type === 'ASSAULT_TILE' || activeM.type === 'FRONTLINE_ADVANCE')
            ) {
                const uPath = activeM.metadata?.unitPathsById?.[ent.id];
                if (Array.isArray(uPath) && uPath.length >= 2) {
                    const stepProg = Math.max(0, Math.min(0.99, Number(activeM.metadata?.stepProgress) || 0));
                    const moveSpeed = Number(activeM.metadata?.moveStepSpeed)
                        || (activeM.metadata?.usesRail ? 1.15 : 0.56);
                    routeMeta = {
                        routeTileIds: uPath,
                        stepIdx: 0,
                        stepFrac: stepProg,
                        speedStepsPerSec: moveSpeed,
                    };
                }
            }

            staged.push({
                id: ent.id,
                factionId: ent.factionId,
                bucketKey,
                model,
                formation: model ? ent : null,
                mission: activeM && ACTIVE_MISSION_STATUSES.has(activeM.status) ? activeM : null,
                anchor,
                anchorKey,
                slotIdx,
                routeMeta,
                isPioneer: false,
            });
        }

        // 2. 加入活跃中的工兵开拓队 (Pioneer Corps)，沿六角格贝塞尔曲线持续平稳驶向建省目标格
        const pioneers = !onlySpecialized && Array.isArray(tacticalTiles?.pioneers) ? tacticalTiles.pioneers : [];
        for (let i = 0; i < pioneers.length; i += 1) {
            const pio = pioneers[i];
            if (!pio || !pio.targetTileId || !tilesById) continue;
            const isOwn = Boolean(humanFactionId && pio.factionId === humanFactionId);
            const route = Array.isArray(pio.routeTileIds) && pio.routeTileIds.length > 0
                ? pio.routeTileIds
                : [pio.currentTileId || pio.targetTileId];
            const isFounding = pio.status === 'founding';
            const rawStepIdx = isFounding
                ? route.length - 1
                : (Number.isFinite(Number(pio.currentStepIndex))
                    ? Number(pio.currentStepIndex)
                    : (Number(pio.stepIndex) || 0));
            const stepIdx = Math.max(0, Math.min(route.length - 1, rawStepIdx));
            const curTile = tilesById[route[stepIdx]] || tilesById[pio.currentTileId] || tilesById[pio.targetTileId];
            const nextTile = isFounding
                ? curTile
                : (tilesById[route[Math.min(route.length - 1, stepIdx + 1)]] || curTile);
            if (!curTile) continue;
            if (!isOwn && visibleTileIds && !visibleTileIds.has(curTile.id)) continue;

            const frac = (!isFounding && pio.status === 'marching' && stepIdx < route.length - 1)
                ? Math.max(0, Math.min(1, Number(pio.stepProgress) || 0))
                : 0;
            const px = curTile.planeX + ((nextTile?.planeX ?? curTile.planeX) - curTile.planeX) * frac;
            const py = curTile.planeY + ((nextTile?.planeY ?? curTile.planeY) - curTile.planeY) * frac;
            const anchorKey = `pio:${pio.id || i}`;
            groupCounts.set(anchorKey, 1);

            const pioRouteMeta = (!isFounding && pio.status === 'marching' && route.length >= 2)
                ? {
                    routeTileIds: route,
                    stepIdx,
                    stepFrac: frac,
                    speedStepsPerSec: Number(pio.moveSpeedTilesPerSec) || 0.48,
                }
                : null;

            staged.push({
                id: `pioneer:${pio.id || i}`,
                factionId: pio.factionId,
                bucketKey: 'support',
                anchor: {
                    planeX: px,
                    planeY: py,
                    anchorTileId: curTile.id,
                    anchorRegionId: curTile.stateId,
                    isMoving: pio.status === 'marching',
                    isFrontline: false,
                    frontNormalPlane: nextTile && nextTile.id !== curTile.id
                        ? [nextTile.planeX - curTile.planeX, nextTile.planeY - curTile.planeY]
                        : null,
                },
                anchorKey,
                slotIdx: 0,
                routeMeta: pioRouteMeta,
                isPioneer: true,
            });
        }

        // 重置计数
        for (const bucket of Object.values(this.buckets)) {
            bucket.count = 0;
            if (bucket.classicInfantryRig) bucket.classicInfantryRig.count = 0;
            if (bucket.formations) bucket.formations.length = 0;
        }

        const seenIds = new Set();
        const dummy = this.dummy;
        const deckFrames = new Map();
        const limitDetails = !readDetailProfile().motion;
        const isCarrier = (item) => item.formation?.type === VEHICLE_ENTITY_TYPES.CARRIER;
        if (staged.some(isCarrier)) staged.sort((a, b) => Number(isCarrier(b)) - Number(isCarrier(a)));

        for (let i = 0; i < staged.length; i += 1) {
            const item = staged[i];
            const modelKey = item.formation?.type || item.bucketKey;
            if (item.model && !this.buckets[modelKey]) this._initBucket(modelKey, item.bucketKey, item.model.assetId);
            const bucket = this.buckets[modelKey];
            if (!bucket || bucket.count >= MAX_UNITS_PER_BUCKET) continue;
            const isBoardPiece = bucket.assetId === TACTICAL_UNIT_ASSET_IDS.BOARD_EVENT_CARRIER;

            const anchor = item.anchor;
            const reg = anchor.anchorRegionId ? regionsById[anchor.anchorRegionId] : null;
            let elev = (anchor.anchorTileId ? tileElevById?.[anchor.anchorTileId] : null)
                ?? (anchor.anchorRegionId ? regionElevById?.[anchor.anchorRegionId] : null)
                ?? (reg ? getTerrainElevation(reg) : LAND_SEAM_BASE_Y);
            const navalModel = item.model && item.bucketKey === 'naval';
            const physicalFlightPose = Boolean(anchor.groundDatum);
            if (navalModel) {
                elev = SEA_LEVEL_Y;
            } else if (item.model && typeof sampleSurfaceElev === 'function') {
                const surface = sampleSurfaceElev(...(anchor.groundDatum ?? [anchor.planeX, anchor.planeY]));
                if (Number.isFinite(surface)) elev = surface;
            }
            if (!Number.isFinite(elev)) elev = LAND_SEAM_BASE_Y;

            const [baseWx, , baseWz] = planeToWorld(anchor.planeX, anchor.planeY, elev);
            const totalInGroup = groupCounts.get(item.anchorKey) || 1;
            let offX = 0;
            let offZ = 0;
            if (totalInGroup > 1) {
                const spreadR = Math.min(0.75, 0.44 * unitScale);
                const ang = (item.slotIdx / totalInGroup) * Math.PI * 2 + 0.55;
                offX = Math.cos(ang) * spreadR;
                offZ = Math.sin(ang) * spreadR;
            } else if (!item.model && !anchor.isFrontline && !anchor.isMoving && !item.isPioneer) {
                // 静止驻守编队轻微避开正中心主城建筑，呈现清晰微缩模型队列
                offX = 0.28 * unitScale;
                offZ = 0.28 * unitScale;
            }

            const fieldAircraft = Boolean(item.model && item.bucketKey === 'aircraft');
            const aircraftMotion = bucket.motion?.gearHeight != null ? bucket.motion : getFormationAircraftPoseProfile(bucket.assetId);
            const padOffset = fieldAircraft ? (bucket.metric?.groundOffset ?? 0) + metresToWorld(0.06) : 0;
            const flightProgress = Math.max(0, Math.min(1, Number(item.mission?.progress) || 0));
            const flightLift = fieldAircraft && !physicalFlightPose && anchor.isMoving
                ? metresToWorld(aircraftMotion.lift) * Math.sin(Math.PI * flightProgress) : 0;
            const yLift = item.bucketKey === 'aircraft'
                ? (fieldAircraft ? padOffset + flightLift : 0.72 * unitScale)
                : (item.bucketKey === 'naval' && !navalModel ? 0.06 : 0.02);

            let targetWx = baseWx + offX;
            let targetWz = baseWz + offZ;
            let targetWy = elev + yLift;
            let desiredRouteYaw = null;

            const maxCruiseSpeed = (CRUISE_SPEED_TILES_PER_SEC[item.bucketKey] || 1.0)
                * (approxTileWorldRad * 1.65)
                * speedScale;

            let pose = this._poseByUnitId.get(item.id);
            if (!pose) {
                let initYaw = anchor.yaw ?? hashAngle(item.id);
                if (!Number.isFinite(anchor.yaw) && Array.isArray(anchor.frontNormalPlane)) {
                    const [nx, ny] = anchor.frontNormalPlane;
                    const sideSign = anchor.frontSide === 1 ? -1 : 1;
                    if (Math.hypot(nx, ny) > 1e-4) {
                        initYaw = Math.atan2(nx * sideSign, ny * sideSign);
                    }
                }
                let fullRoute = null;
                let routeData = null;
                let visualArc = 0;
                if (item.routeMeta && hasTileMap) {
                    fullRoute = [...item.routeMeta.routeTileIds];
                    routeData = buildSmoothUnitRouteCurve(fullRoute, tilesById, tileElevById, regionElevById, sampleSurfaceElev);
                    if (routeData) {
                        const sIdx = Math.max(0, Math.min(fullRoute.length - 2, item.routeMeta.stepIdx));
                        const s0 = routeData.stepArc[sIdx];
                        const s1 = routeData.stepArc[Math.min(fullRoute.length - 1, sIdx + 1)];
                        visualArc = s0 + (s1 - s0) * item.routeMeta.stepFrac;
                        const initPose = sampleRoutePoseAtArc(routeData, visualArc, 0.24 * unitScale);
                        targetWx = initPose.wx + offX;
                        targetWz = initPose.wz + offZ;
                        targetWy = initPose.wy + (yLift - 0.02);
                        initYaw = initPose.yaw;
                    }
                }
                pose = {
                    wx: targetWx,
                    wy: targetWy,
                    wz: targetWz,
                    yaw: initYaw,
                    bankRoll: 0,
                    animPhase: i * 0.73,
                    fullRoute,
                    routeData,
                    visualArc,
                    isPhysicallyMoving: Boolean(anchor.isMoving && !isPaused),
                };
                this._poseByUnitId.set(item.id, pose);
            } else if (!isPaused && !navalModel && !physicalFlightPose) {
                // 连续六角格贝塞尔曲线巡航（火车/卡车同款平滑推进，彻底告别 1s tick 跳格与折返）
                if (item.routeMeta && hasTileMap) {
                    const subRoute = item.routeMeta.routeTileIds;
                    let suffixOffset = matchRouteSuffixOffset(pose.fullRoute, subRoute);
                    if (suffixOffset < 0 || !pose.routeData) {
                        pose.fullRoute = [...subRoute];
                        pose.routeData = buildSmoothUnitRouteCurve(pose.fullRoute, tilesById, tileElevById, regionElevById, sampleSurfaceElev);
                        suffixOffset = 0;
                        if (pose.routeData) {
                            const s0 = pose.routeData.stepArc[Math.max(0, Math.min(pose.fullRoute.length - 2, item.routeMeta.stepIdx))];
                            const s1 = pose.routeData.stepArc[Math.min(pose.fullRoute.length - 1, item.routeMeta.stepIdx + 1)];
                            pose.visualArc = s0 + (s1 - s0) * item.routeMeta.stepFrac;
                        }
                    }

                    if (pose.routeData) {
                        const effIdx = Math.max(0, Math.min(pose.fullRoute.length - 2, suffixOffset + item.routeMeta.stepIdx));
                        const arc0 = pose.routeData.stepArc[effIdx];
                        const arc1 = pose.routeData.stepArc[Math.min(pose.fullRoute.length - 1, effIdx + 1)];
                        const segArcLen = Math.max(0.2, arc1 - arc0);
                        const targetArc = arc0 + segArcLen * item.routeMeta.stepFrac;

                        // 按物理移速持续向前巡航，并柔滑锁相至逻辑进度（不倒退、不瞬移）
                        const nominalArcSpeed = segArcLen * Math.max(0.18, item.routeMeta.speedStepsPerSec) * speedScale;
                        const arcError = targetArc - pose.visualArc;
                        const maxLead = segArcLen * 0.48;
                        let stepArcDelta = nominalArcSpeed * safeDt;
                        if (arcError > 0) {
                            stepArcDelta += Math.min(nominalArcSpeed * safeDt * 1.45, arcError * (1 - Math.exp(-3.4 * safeDt)));
                        } else if (arcError < -maxLead) {
                            // 若逻辑端稍慢于插值，温和降速等候而非生硬回跳
                            stepArcDelta *= 0.22;
                        }
                        pose.visualArc = Math.min(pose.routeData.totalArc, pose.visualArc + Math.max(0, stepArcDelta));

                        const sampled = sampleRoutePoseAtArc(pose.routeData, pose.visualArc, 0.24 * unitScale);
                        targetWx = sampled.wx + offX;
                        targetWz = sampled.wz + offZ;
                        targetWy = sampled.wy + (yLift - 0.02);
                        desiredRouteYaw = sampled.yaw;
                    }
                } else {
                    pose.fullRoute = null;
                    pose.routeData = null;
                }

                // 限速物理平滑滑行（无任何瞬移阈值！无论跨 1 格占领、撤退还是远距转场皆平滑驶过）
                const moveDx = targetWx - pose.wx;
                const moveDz = targetWz - pose.wz;
                const moveDist = Math.hypot(moveDx, moveDz);
                let stepMoved = 0;

                if (moveDist > 1e-4) {
                    const easeSpeed = Math.min(maxCruiseSpeed, moveDist * 6.0 * Math.max(1, Math.min(2.5, speedScale)));
                    const maxStep = Math.max(0.002, easeSpeed * safeDt);
                    stepMoved = Math.min(moveDist, maxStep);
                    const nextWx = pose.wx + (moveDx / moveDist) * stepMoved;
                    const nextWz = pose.wz + (moveDz / moveDist) * stepMoved;
                    pose.wx = nextWx;
                    pose.wz = nextWz;
                }

                // 地面单位沿途贴合真实地形高度，空军途中微抬巡航弧线
                let nextTargetWy = targetWy;
                if (typeof sampleSurfaceElev === 'function' && item.bucketKey !== 'naval') {
                    const [curPx, curPy] = worldToPlane(pose.wx, pose.wz);
                    const surfY = sampleSurfaceElev(curPx, curPy);
                    if (Number.isFinite(surfY)) {
                        nextTargetWy = surfY + yLift;
                    }
                }
                if (!fieldAircraft && item.bucketKey === 'aircraft' && moveDist > approxTileWorldRad * 0.35) {
                    nextTargetWy += Math.min(1.25, moveDist * 0.16);
                }
                const prevWy = pose.wy;
                const wyAlpha = 1 - Math.exp(-9.0 * safeDt);
                pose.wy += (nextTargetWy - pose.wy) * wyAlpha;
                if (item.bucketKey === 'aircraft') {
                    const climbVel = (pose.wy - prevWy) / safeDt;
                    const targetAirPitch = Math.max(-0.42, Math.min(0.38, -climbVel * 0.26));
                    pose.airPitch = (pose.airPitch || 0) + (targetAirPitch - (pose.airPitch || 0)) * (1 - Math.exp(-8.0 * safeDt));
                    const altAbovePad = Math.max(0, pose.wy - (elev + yLift));
                    const targetAirScale = 0.62 + Math.min(0.56, altAbovePad * 0.45);
                    pose.airScale = (pose.airScale || 0.72) + (targetAirScale - (pose.airScale || 0.72)) * (1 - Math.exp(-6.5 * safeDt));
                }

                const prevYaw = pose.yaw;
                if (moveDist > 0.025) {
                    const travelYaw = Math.atan2(moveDx, moveDz);
                    const blendYaw = (desiredRouteYaw !== null && moveDist < approxTileWorldRad * 0.45)
                        ? lerpAngle(travelYaw, desiredRouteYaw, 0.55)
                        : travelYaw;
                    pose.yaw = lerpAngle(pose.yaw, blendYaw, yawAlpha);
                } else if (desiredRouteYaw !== null) {
                    pose.yaw = lerpAngle(pose.yaw, desiredRouteYaw, yawAlpha);
                } else if (Array.isArray(anchor.frontNormalPlane)) {
                    const [nx, ny] = anchor.frontNormalPlane;
                    const sideSign = anchor.frontSide === 1 ? -1 : 1;
                    if (Math.hypot(nx, ny) > 1e-4) {
                        const frontYaw = Math.atan2(nx * sideSign, ny * sideSign);
                        pose.yaw = lerpAngle(pose.yaw, frontYaw, yawAlpha);
                    }
                }

                const turnRate = angleDiff(prevYaw, pose.yaw) / safeDt;
                pose.turnRate = turnRate;
                if (bucket.drive?.userData.wheels) {
                    const sign = Math.sign(moveDx * Math.sin(pose.yaw) + moveDz * Math.cos(pose.yaw));
                    pose.wheelTravel = (pose.wheelTravel ?? 0) + stepMoved * sign;
                    const steer = stepMoved > 0.00001
                        ? Math.atan2(turnRate * safeDt * metresToWorld(3.9), stepMoved) * sign : 0;
                    pose.steer = (pose.steer ?? 0) + (Math.max(-0.52, Math.min(0.52, steer)) - (pose.steer ?? 0)) * (1 - Math.exp(-safeDt * 9));
                }
                const targetBank = item.bucketKey === 'aircraft'
                    ? Math.max(-aircraftMotion.bank, Math.min(aircraftMotion.bank, -turnRate * aircraftMotion.turnBank))
                    : 0;
                pose.bankRoll = (pose.bankRoll || 0) + (targetBank - (pose.bankRoll || 0)) * (1 - Math.exp(-7.0 * safeDt));
                pose.isPhysicallyMoving = stepMoved > 0.0018 || Boolean(item.routeMeta && moveDist > 0.004);
            } else {
                pose.isPhysicallyMoving = false;
            }
            if (navalModel) followNavalCourse(pose, anchor, item.mission, safeDt, speedScale, isPaused);
            if (physicalFlightPose) {
                pose.entityId = item.id;
                followAircraftCourse(pose, anchor, item.mission, bucket, elev, safeDt, speedScale, isPaused, sampleSurfaceElev);
            } else {
                pose.flightGear = pose.flightRotorSpeed = undefined;
            }
            seenIds.add(item.id);

            const movingAnim = Boolean(pose.isPhysicallyMoving || (anchor.isMoving && !isPaused));
            if (!isPaused) {
                pose.animPhase = (Number.isFinite(pose.animPhase) ? pose.animPhase : (i * 0.73))
                    + safeDt * (movingAnim ? 5.2 : 2.0) * Math.max(0.5, Math.min(2.5, speedScale));
            }
            const phase = Number.isFinite(pose.animPhase) ? pose.animPhase : (i * 0.73);
            let bobY = 0;
            let rollZ = pose.bankRoll || 0;
            let pitchX = 0;
            if (physicalFlightPose) {
                pitchX = pose.airPitch;
            } else if (item.bucketKey === 'aircraft') {
                const currentGround = fieldAircraft && sampleSurfaceElev ? sampleSurfaceElev(...worldToPlane(pose.wx, pose.wz)) : elev;
                pose.heightAbovePad = Math.max(0, pose.wy - (currentGround + padOffset));
                const airborne = fieldAircraft ? Math.min(1, pose.heightAbovePad / 0.48) : 1;
                bobY = Math.sin(phase) * 0.035 * unitScale * airborne;
                const climbPitch = fieldAircraft && anchor.isMoving ? -Math.cos(Math.PI * flightProgress) * aircraftMotion.climb : 0;
                pitchX = ((pose.airPitch || 0) + climbPitch) * airborne;
                rollZ = (rollZ + Math.sin(phase * 0.65) * 0.07) * airborne;
            } else if (item.bucketKey === 'naval') {
                const sea = bucket.motion ?? getFormationNavalPoseProfile(bucket.assetId);
                const swell = phase * sea.swellSpeed;
                const depth = pose.depth ?? 0;
                const surfaceMotion = Math.exp(-depth * 0.27);
                bobY = Math.sin(swell) * metresToWorld(sea.heave) * surfaceMotion - (pose.draft ?? 0) - metresToWorld(depth);
                const turnHeel = Math.max(-0.12, Math.min(0.12, (pose.turnRate ?? 0) * (pose.navalSpeed ?? 0) * 0.055));
                rollZ += Math.sin(swell * 0.82) * sea.roll * surfaceMotion + turnHeel;
                pitchX = (pose.divePitch ?? 0) + Math.cos(swell * 0.86) * sea.pitch * surfaceMotion * (movingAnim ? 1 : 0.40);
            } else if (!isBoardPiece && (movingAnim || (isPaused && anchor.isMoving))) {
                bobY = Math.abs(Math.sin(phase)) * 0.034 * unitScale;
                pitchX = Math.sin(phase) * 0.032;
            }

            // Root pose applies to the primary body AND its visible articulated parts.
            // Frozen campaign/Worker time keeps this layer inert on pause and replay.
            pose.rotorDetail = null;
            pose.largeWingDetail = null;
            if (hasQualifiedFormationDetail(bucket.assetId)) {
                const cursor = pose.detailCursor ??= createDetailCursor();
                const snap = pose.detailSettings ??= {};
                snap.palette = bucket.detailPalette ??= resolveDetailActions({entityKind:'formation',assetId:bucket.assetId});
                snap.moving = Boolean(pose.isPhysicallyMoving || anchor.isMoving);
                snap.worldX=pose.wx; snap.worldZ=pose.wz; snap.height=pose.wy;
                const waterProfile=navalModel && SHIP_MOTION_PROFILES[item.formation?.type];
                const flightProfile=physicalFlightPose && AIRCRAFT_MOTION_PROFILES[item.formation?.type];
                snap.yaw=pose.yaw;
                // Normalize *animation* turn power to this model. A real large-hull turn is not a
                // foot-scale yaw change; this selects a visible secondary accent only.
                snap.turnRate=waterProfile?pose.turnRate/Math.max(.01,waterProfile.turningSpeed/waterProfile.turnRadius):pose.turnRate;
                snap.grade=physicalFlightPose?pose.airPitch:navalModel?pose.divePitch:undefined;
                snap.bank=physicalFlightPose?pose.bankRoll:undefined;
                snap.speed=physicalFlightPose && Number.isFinite(pose.detailFlightSpeed)?pose.detailFlightSpeed/Math.max(1,flightProfile?.maneuverSpeed??40)
                    :navalModel && Number.isFinite(pose.navalSpeed)?pose.navalSpeed/Math.max(1,waterProfile?.turningSpeed??7):undefined;
                snap.phase=physicalFlightPose?pose.detailFlightPhase:item.mission?.status;
                snap.afloat=Boolean(navalModel); snap.guard='dock';
                snap.reducedMotion = limitDetails;
                snap.protectedPose = Boolean((physicalFlightPose && pose.detailFlightContact)
                    || battlefieldSim?.equipmentCrews?.get(item.id)?.accessOpen > 0.01);
                const durationMs=item.mission?.metadata?.durationMs, progress=item.mission?.progress;
                const campaignSeconds=Number.isFinite(durationMs)&&Number.isFinite(progress)?durationMs*progress/1000:NaN;
                const detailTime = Number.isFinite(battlefieldSim?.simTimeSec)?battlefieldSim.simTimeSec:campaignSeconds;
                const basic=sampleActorDetail(snap,item.id,detailTime,cursor);
                const voyage=item.mission?.metadata?.navalVoyagesById?.[item.id];
                snap.flight=physicalFlightPose;snap.water=Boolean(navalModel);
                snap.rotor=item.formation?.type===VEHICLE_ENTITY_TYPES.HELICOPTER;
                snap.gear=pose.flightGear;snap.hook=pose.hook;snap.climbRate=flightProfile?.climbRate;
                snap.vertical=pose.detailVerticalSpeed;snap.depth=pose.depth??0;
                snap.divePitch=pose.divePitch??0;snap.voyage=Boolean(pose.voyageKey);
                snap.station=Boolean(voyage && Number.isFinite(voyage.onStationSec) && progress*voyage.totalSec>=voyage.onStationSec);
                let service=sampleFormationService(pose.serviceAccent??={},snap,item.id,detailTime);
                // Genuine observed navigation always interrupts a cosmetic idle/glide trace.
                if(service?.ambient && basic && cursor.cue!=='rest' && cursor.cue!=='joinTravel'){
                    pose.serviceAccent.clip=null;pose.serviceAccent.stableAt=detailTime;service=null;
                }
                const gesture=service??basic;
                pose.detailPose = gesture;
                pose.shownDetailId=service?.id??(basic?cursor.id:null);
                pose.shownDetailCue=service?.cue??(basic?cursor.cue:null);
                if (gesture) {pitchX+=gesture.pitch;rollZ+=gesture.roll;bobY+=metresToWorld((gesture.heave??0)*8);}
            } else if (isBoardPiece) {
                const production = item.formation?.metadata?.producedAtMs;
                if (pose.boardSim !== battlefieldSim || pose.boardProduction !== production) {
                    pose.boardSim = battlefieldSim;
                    pose.boardProduction = production;
                    pose.detailCursor = null;
                    pose.detailPose = null;
                    pose.previousBoardUses = null;
                    pose.previousBoardVersion = null;
                    pose.boardCueSec = 0;
                }
                // Reuse ground presentation for observed travel only. The counter
                // and the game action are not inputs to this cosmetic chassis pose.
                const snap = pose.detailSettings ??= {};
                snap.palette = bucket.detailPalette ??= resolveDetailActions({ entityKind: 'formation', assetId: bucket.assetId });
                snap.moving = pose.isPhysicallyMoving; snap.grounded = true;
                snap.worldX = pose.wx; snap.worldZ = pose.wz; snap.height = pose.wy; snap.yaw = pose.yaw;
                snap.turnRate = snap.moving ? pose.turnRate : 0;
                snap.reducedMotion = limitDetails;
                snap.protectedPose = battlefieldSim?.equipmentCrews?.get(item.id)?.accessOpen > .01;
                const cursor = pose.detailCursor ??= createDetailCursor();
                if (!isPaused || limitDetails || snap.protectedPose) {
                    pose.detailPose = sampleActorDetail(snap, item.id, battlefieldSim?.simTimeSec, cursor);
                }
                const gesture = pose.detailPose;
                pose.shownDetailId = gesture ? cursor.id : null;
                pose.shownDetailCue = gesture ? cursor.cue : null;
                if (gesture) { pitchX += gesture.pitch; rollZ += gesture.roll; }
            } else if (bucket.assetId === TACTICAL_UNIT_ASSET_IDS.HELICOPTER && physicalFlightPose) {
                const crew = battlefieldSim?.equipmentCrews?.get(item.id);
                const locked = item.mission?.status !== 'running' || crew?.accessOpen > .01 || crew?.prevAccessOpen > .01;
                const duration = item.mission?.metadata?.durationMs, progress = item.mission?.progress;
                const detailTime = Number.isFinite(battlefieldSim?.simTimeSec) ? battlefieldSim.simTimeSec
                    : Number.isFinite(duration) && Number.isFinite(progress) ? duration*progress/1000 : NaN;
                const detail = sampleRotorFormationDetail(pose.rotorAccent ??= {}, pose, AIRCRAFT_MOTION_PROFILES[item.formation?.type],
                    bucket.motion, item.id, detailTime, locked, limitDetails);
                pose.rotorDetail = detail;
                pose.detailPose = null;
                pose.shownDetailId = detail?.id ?? null;
                pose.shownDetailCue = detail?.reason ?? null;
                if (detail) {
                    pitchX += detail.pitch; rollZ += detail.roll;
                    bobY += metresToWorld(detail.heave * 8);
                }
            } else if (bucket.assetId === TACTICAL_UNIT_ASSET_IDS.BOMBER && physicalFlightPose
                && largeWingDetailAllowed(item.mission, item.formation, territories?.[item.mission?.targetTerritoryId],
                    pose.detailFlightPhase)) {
                const crew = battlefieldSim?.equipmentCrews?.get(item.id);
                const locked = crew?.accessOpen > .01 || crew?.prevAccessOpen > .01;
                const duration = item.mission.metadata.durationMs, progress = item.mission.progress;
                const detailTime = Number.isFinite(battlefieldSim?.simTimeSec) ? battlefieldSim.simTimeSec
                    : Number.isFinite(duration) && Number.isFinite(progress) ? duration*progress/1000 : NaN;
                const detail = sampleLargeWingDetail(pose.largeWingAccent ??= {}, pose, AIRCRAFT_MOTION_PROFILES[item.formation.type],
                    bucket.motion, item.id, detailTime, locked, limitDetails);
                pose.largeWingDetail = detail;
                pose.detailPose = null;
                pose.shownDetailId = detail?.id ?? null;
                pose.shownDetailCue = detail?.cue ?? null;
                if (detail) {
                    pitchX += detail.pitch; rollZ += detail.roll;
                    bobY += metresToWorld(detail.heave * 8);
                }
            } else {
                if (bucket.assetId === TACTICAL_UNIT_ASSET_IDS.BOMBER) pose.largeWingAccent = null;
                pose.detailPose = null;
                pose.shownDetailId = null;
                pose.shownDetailCue = null;
            }

            const airScaleMul = item.bucketKey === 'aircraft' && !item.model ? (pose.airScale ?? 0.92) : 1.0;
            const finalScale = unitScale * bucket.scaleBoost * (item.isPioneer ? 0.96 : 1.0) * airScaleMul;
            dummy.position.set(pose.wx, pose.wy + bobY + (item.bucketKey === 'aircraft' ? 0 : (bucket.metric?.groundOffset ?? 0)), pose.wz);
            dummy.rotation.order = 'YXZ';
            dummy.rotation.set(pitchX, pose.yaw, rollZ);
            if (isCarrier(item)) deckFrames.set(item.id, captureDeckFrame(dummy, pose.yaw));
            if (physicalFlightPose && pose.carrierId) followFlightDeck(dummy, pose, deckFrames.get(pose.carrierId));
            if (bucket.metric) dummy.scale.copy(bucket.metric.scale);
            else dummy.scale.setScalar(finalScale);
            dummy.updateMatrix();

            const idx = bucket.count;
            bucket.primary.setMatrixAt(idx, dummy.matrix);
            bucket.secondary.setMatrixAt(idx, dummy.matrix);
            const spentCounter = isBoardPiece
                && bucket.accent.geometry?.userData?.isBoardCounter === true
                && item.formation?.metadata?.gameUsesLeft !== 1;
            bucket.accent.setMatrixAt(idx, spentCounter ? SPENT_BOARD_COUNTER : dummy.matrix);
            if (bucket.assetId === TACTICAL_UNIT_ASSET_IDS.INFANTRY) {
                const route = bucket.classicTravelBinding
                    ? classicFigureRoute(item, humanFactionId, territories, campaignMap, limitDetails, onlySpecialized) : null;
                if (route || pose.classicInfantryCursor) {
                    const detail = sampleClassicFigureTravel(pose.classicInfantryCursor ??= {}, item, route,
                        pose.isPhysicallyMoving, isPaused, pose.turnRate);
                    if (detail) {
                        bucket.classicInfantryRig ??= createClassicInfantryRig(this.group, bucket, MAX_UNITS_PER_BUCKET);
                        writeClassicInfantryRig(bucket, idx, dummy.matrix, detail);
                    }
                }
            }
            if (bucket.hasParts) {
                const targetRegion = regionsById[item.mission?.targetTerritoryId];
                const [tx, , tz] = targetRegion ? planeToWorld(targetRegion.planeX, targetRegion.planeY) : [pose.wx, 0, pose.wz];
                writeFormationArticulation(bucket, item, dummy.matrix, pose, idx, {
                    access: equipmentAccessPose(battlefieldSim?.equipmentCrews?.get(item.id), battlefieldPoseAlpha(battlefieldSim)),
                    targetYaw: targetRegion ? Math.atan2(tx - pose.wx, tz - pose.wz) : null,
                    dt: isPaused ? 0 : safeDt,
                });
            }

            const hex = item.isPioneer
                ? (factions?.[item.factionId]?.color || '#d4a94f')
                : (factions?.[item.factionId]?.color || '#64748b');
            const [r, g, b] = parseHexRgb255(hex);
            if (item.isPioneer) {
                this.tmpColor.setRGB(
                    (r / 255) * 0.52 + 0.34,
                    (g / 255) * 0.52 + 0.27,
                    (b / 255) * 0.52 + 0.10,
                );
            } else {
                // 沉稳军工哑光烤漆涂装（低白度混合，避免红/蓝阵营泛粉发灰）
                this.tmpColor.setRGB(
                    (r / 255) * 0.72 + 0.08,
                    (g / 255) * 0.72 + 0.08,
                    (b / 255) * 0.72 + 0.07,
                );
            }
            if (isBoardPiece) {
                // Only a live one-version consumption flashes. A different save or refill does not replay it.
                const remaining = item.formation?.metadata?.gameUsesLeft === 1 ? 1 : 0;
                const version = boardPieceChargeVersion(item.formation);
                if (!isPaused && !limitDetails && pose.previousBoardUses === 1 && remaining === 0
                    && version !== null && version === pose.previousBoardVersion + 1) pose.boardCueSec = 0.65;
                pose.previousBoardUses = remaining;
                pose.previousBoardVersion = version;
                if (remaining || limitDetails || isPaused) pose.boardCueSec = 0;
                if (pose.boardCueSec > 0) {
                    this.tmpColor.lerp(BOARD_CONFIRM_COLOR, Math.min(1, pose.boardCueSec / 0.65) * 0.55);
                    pose.boardCueSec = Math.max(0, pose.boardCueSec - safeDt * speedScale);
                }
            }
            bucket.primary.setColorAt(idx, this.tmpColor);
            if (item.formation) {
                bucket.formations[idx] = item.formation;
                this.renderedFormationIds.add(item.id);
            }
            bucket.count += 1;
        }

        for (const uid of this._poseByUnitId.keys()) {
            if (!seenIds.has(uid)) {
                this._poseByUnitId.delete(uid);
            }
        }

        let totalRendered = 0;
        for (const b of Object.values(this.buckets)) {
            if (b.count > 0 || b._lastCommittedCount > 0) {
                commitInstancedRange(b.primary, b.count, Boolean(b.primary.instanceColor));
                for (const slot of VEHICLE_PART_SLOTS) {
                    if (!b[slot]) continue;
                    commitInstancedRange(b[slot], b.count, false);
                    if (b[slot].userData.wheels) commitAnimStateRange(b[slot].userData.wheels, b.count);
                }
                commitInstancedRange(b.secondary, b.count, false);
                commitInstancedRange(b.accent, b.count, false);
                b._lastCommittedCount = b.count;
                if (b.count > 0 && b.formations) {
                    for (const slot of MODEL_GEOMETRY_SLOTS) {
                        if (b[slot]) b[slot].boundingSphere = null;
                    }
                }
            }
            finishClassicInfantryRig(b.classicInfantryRig);
            totalRendered += b.count;
        }

        this.renderedUnitCount = totalRendered;
        return totalRendered;
    }

    dispose() {
        this._unsubAssets?.();
        this.group.traverse((obj) => {
            if (obj.isInstancedMesh) obj.dispose();
            if (obj.geometry) obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
                obj.material.forEach((m) => m?.dispose?.());
            } else if (obj.material) {
                obj.material.dispose();
            }
        });
        this._poseByUnitId.clear();
        this._formationMotionCache.clear();
        this.renderedFormationIds.clear();
        this.renderedUnitCount = 0;
    }
}
