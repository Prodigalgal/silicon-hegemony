/**
 * @file webglRailTrainLayer.js
 * @description 3D 沙盘三栖实时补给物流动画层（铁路专列 / 公路货运车队 / 空中运输机）：
 *              1. 铁路专列 (`rail`)：沿已建成铁轨贝塞尔弧线平滑运行，车厢长度（1~6 节挂车）随单次运输物资量动态增减；
 *              2. 公路车队 (`road`)：沿陆路六角格平滑行进，无铁轨也可直接发车，编组辆数 (1~3 辆) 随运量变化；
 *              3. 空中运输机 (`air`)：起飞爬升 -> 高空巡航 -> 降落滑进目的机场，机体按实体尺寸绘制，附带地面投影与高空凝结尾迹。
 */

import * as THREE from 'three';
import {
    getAirConvoyBodyScale, getSurfaceConvoyBodyScale,
    RAIL_BODY_WIDTH_FACTOR, RAIL_BODY_HEIGHT_FACTOR, ROAD_TRUCK_SCALE,
} from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { computeTransportLoadMetrics } from '@silicon-hegemony/core/game/tactical/tacticalRailLogistics.js';
import { LAND_SEAM_BASE_Y, parseHexRgb255, planeToWorld } from './webglSandtableLayout.js';
import { CONVOY_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';
import { computeAircraftFlightPose } from './webglAircraftMotion.js';

const MAX_TRAINS = 48;
const MAX_CARS_PER_TYPE = MAX_TRAINS * 3; // 单列最多 6 节车厢 (每种最多 2 节)，留足容量
const MAX_SMOKE_PUFFS = MAX_TRAINS * 3;
const MAX_ROAD_TRUCKS = MAX_TRAINS * 3;
const MAX_ROAD_DUST = MAX_TRAINS * 3;
const MAX_AIR_PLANES = 48;
const MAX_AIR_CONTRAILS = MAX_AIR_PLANES * 4;

const BASE_RAIL_SPEED_STEPS_PER_SEC = 0.24;
const BASE_ROAD_SPEED_STEPS_PER_SEC = 0.12;
const BASE_AIR_SPEED_TILES_PER_SEC = 0.65;

const TERRAIN_RAIL_SPEED_MULT = Object.freeze({
    PLAINS: 1.05,
    URBAN: 1.05,
    DESERT: 0.90,
    FOREST: 0.84,
    SWAMP: 0.72,
    MOUNTAINS: 0.62,
    MOUNTAIN: 0.62,
});

const TERRAIN_ROAD_SPEED_MULT = Object.freeze({
    PLAINS: 1.00,
    URBAN: 1.08,
    DESERT: 0.82,
    FOREST: 0.72,
    SWAMP: 0.58,
    MOUNTAINS: 0.50,
    MOUNTAIN: 0.50,
});

function buildSmoothRouteWorldPoints(routeTileIds, tilesById, tileElevById, regionElevById, sampleSurfaceElev) {
    const raw = [];
    for (let i = 0; i < routeTileIds.length; i += 1) {
        const tile = tilesById?.[routeTileIds[i]];
        if (!tile) continue;
        const y = (tileElevById?.[tile.id] ?? regionElevById?.[tile.stateId] ?? LAND_SEAM_BASE_Y) + 0.128;
        const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, y);
        raw.push({
            wx,
            y,
            wz,
            px: tile.planeX,
            py: tile.planeY,
            terrain: String(tile.terrain || 'PLAINS').toUpperCase(),
        });
    }
    if (raw.length < 2) return null;

    // 构造丝滑二次贝塞尔倒角曲线：在每个中间转折站前后 26% 处以 6 段圆弧柔滑转弯
    const pts = [];
    const stepArc = new Float32Array(raw.length);
    const stepTerrains = raw.map((r) => r.terrain);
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
        return Number.isFinite(s) ? s + 0.128 : fallbackY;
    };

    pushPt(raw[0].wx, raw[0].y, raw[0].wz);
    stepArc[0] = 0;

    const CORNER_TRIM = 0.26;
    const CORNER_SUBDIVS = 6;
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
    const prevLast = raw[raw.length - 2];
    const midEndPx = (prevLast.px + last.px) * 0.5;
    const midEndPy = (prevLast.py + last.py) * 0.5;
    const midEndY = sampleY(midEndPx, midEndPy, (prevLast.y + last.y) * 0.5);
    const [mwx, , mwz] = planeToWorld(midEndPx, midEndPy, midEndY);
    if (raw.length === 2) {
        pushPt(mwx, midEndY, mwz);
    }
    pushPt(last.wx, last.y, last.wz);
    stepArc[raw.length - 1] = totalArc;

    return { pts, stepArc, stepTerrains, totalArc };
}

function samplePointAtArc(routeData, targetArc) {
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

function samplePoseAtArc(routeData, targetArc, wheelbase = 0.28) {
    const halfWb = Math.max(0.06, wheelbase * 0.5);
    const center = samplePointAtArc(routeData, targetArc);
    const front = samplePointAtArc(routeData, targetArc + halfWb);
    const rear = samplePointAtArc(routeData, targetArc - halfWb);
    let dx = front.wx - rear.wx;
    let dz = front.wz - rear.wz;
    if (Math.hypot(dx, dz) < 1e-5) {
        const p2 = samplePointAtArc(routeData, targetArc + 0.08);
        dx = p2.wx - center.wx;
        dz = p2.wz - center.wz;
    }
    const yaw = Math.atan2(dx, dz);
    return { wx: center.wx, wy: center.wy, wz: center.wz, yaw };
}

export class WebglRailTrainLayer {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-rail-trains';
        this.dummy = new THREE.Object3D();
        this.dummy.rotation.order = 'YXZ';
        this.tmpColor = new THREE.Color();
        this._motionByTrainId = new Map();
        this._routeCache = new Map();
        this.activeTrainCount = 0;
        this.activeRailCount = 0;
        this.activeRoadCount = 0;
        this.activeAirCount = 0;

        this._initMeshes();
    }

    _initMeshes() {
        const makeInst = (geo, mat, maxCount = MAX_TRAINS, order = 6) => {
            const m = new THREE.InstancedMesh(geo, mat, maxCount);
            m.count = 0;
            m.renderOrder = order;
            m.frustumCulled = false;
            return m;
        };

        const ironTrimMat = new THREE.MeshStandardMaterial({
            color: 0x262e38,
            roughness: 0.56,
            metalness: 0.52,
            flatShading: true,
        });
        const brassAccentMat = new THREE.MeshStandardMaterial({
            color: 0xd9ad4e,
            roughness: 0.36,
            metalness: 0.65,
            flatShading: true,
        });

        // === 一、铁路补给专列（动态 1~6 节挂车长度） ===
        const locoBundle = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.LOCOMOTIVE);
        const locoMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.44,
            metalness: 0.48,
            flatShading: true,
        });
        const lampMat = new THREE.MeshStandardMaterial({
            color: 0xfde68a,
            emissive: 0xd97706,
            emissiveIntensity: 0.65,
            roughness: 0.28,
            metalness: 0.55,
            flatShading: true,
        });
        this.locoMesh = makeInst(locoBundle.primary, locoMat, MAX_TRAINS, 6);
        this.locoTrimMesh = makeInst(locoBundle.secondary, ironTrimMat, MAX_TRAINS, 6);
        this.lampMesh = makeInst(locoBundle.accent, lampMat, MAX_TRAINS, 6);

        const ammoBundle = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.MUNITIONS_BOXCAR);
        const ammoMat = new THREE.MeshStandardMaterial({
            color: 0x4b6332,
            roughness: 0.68,
            metalness: 0.24,
            flatShading: true,
        });
        this.ammoCarMesh = makeInst(ammoBundle.primary, ammoMat, MAX_CARS_PER_TYPE, 6);
        this.ammoTrimMesh = makeInst(ammoBundle.secondary, ironTrimMat.clone(), MAX_CARS_PER_TYPE, 6);
        this.ammoAccentMesh = makeInst(ammoBundle.accent, brassAccentMat.clone(), MAX_CARS_PER_TYPE, 6);

        const fuelBundle = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.FUEL_TANKER);
        const fuelMat = new THREE.MeshStandardMaterial({
            color: 0xc97b28,
            roughness: 0.38,
            metalness: 0.54,
            flatShading: true,
        });
        this.fuelCarMesh = makeInst(fuelBundle.primary, fuelMat, MAX_CARS_PER_TYPE, 6);
        this.fuelTrimMesh = makeInst(fuelBundle.secondary, ironTrimMat.clone(), MAX_CARS_PER_TYPE, 6);
        this.fuelAccentMesh = makeInst(fuelBundle.accent, brassAccentMat.clone(), MAX_CARS_PER_TYPE, 6);

        const cargoBundle = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.CARGO_WAGON);
        const foodMat = new THREE.MeshStandardMaterial({
            color: 0xdfd0a8,
            roughness: 0.82,
            metalness: 0.06,
            flatShading: true,
        });
        const crateMat = new THREE.MeshStandardMaterial({
            color: 0x8f6236,
            roughness: 0.80,
            flatShading: true,
        });
        this.foodCarMesh = makeInst(cargoBundle.primary, foodMat, MAX_CARS_PER_TYPE, 6);
        this.foodTrimMesh = makeInst(cargoBundle.secondary, ironTrimMat.clone(), MAX_CARS_PER_TYPE, 6);
        this.foodAccentMesh = makeInst(cargoBundle.accent, crateMat, MAX_CARS_PER_TYPE, 6);

        const smokeGeo = new THREE.DodecahedronGeometry(0.085, 0);
        const smokeMat = new THREE.MeshBasicMaterial({
            color: 0xf4f6f8,
            transparent: true,
            opacity: 0.50,
            depthWrite: false,
        });
        this.smokeMesh = makeInst(smokeGeo, smokeMat, MAX_SMOKE_PUFFS, 7);

        // 公路补给卡车保持米制尺寸，车辆数量随运量变化。
        const truckBundle = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.SUPPORT_TRUCK);
        const truckMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.58,
            metalness: 0.24,
            flatShading: true,
        });
        const truckTrimMat = new THREE.MeshStandardMaterial({
            color: 0xd4c79c,
            roughness: 0.78,
            metalness: 0.08,
            flatShading: true,
        });
        const truckAccentMat = new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: 0xca8a04,
            emissiveIntensity: 0.38,
            roughness: 0.32,
            metalness: 0.45,
            flatShading: true,
        });
        this.roadTruckMesh = makeInst(truckBundle.primary, truckMat, MAX_ROAD_TRUCKS, 6);
        this.roadTruckTrimMesh = makeInst(truckBundle.secondary, truckTrimMat, MAX_ROAD_TRUCKS, 6);
        this.roadTruckAccentMesh = makeInst(truckBundle.accent, truckAccentMat, MAX_ROAD_TRUCKS, 6);

        const dustGeo = new THREE.DodecahedronGeometry(0.072, 0);
        const dustMat = new THREE.MeshBasicMaterial({
            color: 0xd9cbb1,
            transparent: true,
            opacity: 0.38,
            depthWrite: false,
        });
        this.roadDustMesh = makeInst(dustGeo, dustMat, MAX_ROAD_DUST, 6);

        // 空中补给运输机保持米制尺寸，绘制地面投影和尾迹。
        const planeBundle = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.CARGO_PLANE);
        const planeMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.36,
            metalness: 0.42,
            flatShading: true,
        });
        const planeTrimMat = new THREE.MeshStandardMaterial({
            color: 0x334155,
            roughness: 0.45,
            metalness: 0.62,
            flatShading: true,
        });
        const planeAccentMat = new THREE.MeshStandardMaterial({
            color: 0xf0d38a,
            emissive: 0xb45309,
            emissiveIntensity: 0.35,
            roughness: 0.30,
            metalness: 0.55,
            flatShading: true,
        });
        this.airPlaneMesh = makeInst(planeBundle.primary, planeMat, MAX_AIR_PLANES, 9);
        this.airPlaneTrimMesh = makeInst(planeBundle.secondary, planeTrimMat, MAX_AIR_PLANES, 9);
        this.airPlaneAccentMesh = makeInst(planeBundle.accent, planeAccentMat, MAX_AIR_PLANES, 9);

        const shadowGeo = new THREE.CircleGeometry(0.56, 12);
        shadowGeo.rotateX(-Math.PI * 0.5);
        const shadowMat = new THREE.MeshBasicMaterial({
            color: 0x09111f,
            transparent: true,
            opacity: 0.24,
            depthWrite: false,
        });
        this.airShadowMesh = makeInst(shadowGeo, shadowMat, MAX_AIR_PLANES, 5);

        const contrailGeo = new THREE.DodecahedronGeometry(0.068, 0);
        const contrailMat = new THREE.MeshBasicMaterial({
            color: 0xf8fafc,
            transparent: true,
            opacity: 0.42,
            depthWrite: false,
        });
        this.airContrailMesh = makeInst(contrailGeo, contrailMat, MAX_AIR_CONTRAILS, 8);

        this.group.add(
            this.locoMesh,
            this.locoTrimMesh,
            this.lampMesh,
            this.ammoCarMesh,
            this.ammoTrimMesh,
            this.ammoAccentMesh,
            this.fuelCarMesh,
            this.fuelTrimMesh,
            this.fuelAccentMesh,
            this.foodCarMesh,
            this.foodTrimMesh,
            this.foodAccentMesh,
            this.smokeMesh,
            this.roadTruckMesh,
            this.roadTruckTrimMesh,
            this.roadTruckAccentMesh,
            this.roadDustMesh,
            this.airPlaneMesh,
            this.airPlaneTrimMesh,
            this.airPlaneAccentMesh,
            this.airShadowMesh,
            this.airContrailMesh,
        );
    }

    _clearCounts() {
        this.locoMesh.count = 0;
        this.locoTrimMesh.count = 0;
        this.lampMesh.count = 0;
        this.ammoCarMesh.count = 0;
        this.ammoTrimMesh.count = 0;
        this.ammoAccentMesh.count = 0;
        this.fuelCarMesh.count = 0;
        this.fuelTrimMesh.count = 0;
        this.fuelAccentMesh.count = 0;
        this.foodCarMesh.count = 0;
        this.foodTrimMesh.count = 0;
        this.foodAccentMesh.count = 0;
        this.smokeMesh.count = 0;
        this.roadTruckMesh.count = 0;
        this.roadTruckTrimMesh.count = 0;
        this.roadTruckAccentMesh.count = 0;
        this.roadDustMesh.count = 0;
        this.airPlaneMesh.count = 0;
        this.airPlaneTrimMesh.count = 0;
        this.airPlaneAccentMesh.count = 0;
        this.airShadowMesh.count = 0;
        this.airContrailMesh.count = 0;
        this.activeTrainCount = 0;
        this.activeRailCount = 0;
        this.activeRoadCount = 0;
        this.activeAirCount = 0;
    }

    sync({
        campaignMap,
        tacticalTiles = null,
        factions = {},
        regionElevById = {},
        tileElevById = {},
        sampleSurfaceElev = null,
        elapsedSec = 0,
        dt = 0.016,
        isPaused = false,
        simulationSpeed = 1,
        enabled = true,
    }) {
        this.group.visible = Boolean(enabled);
        const trains = Array.isArray(tacticalTiles?.railTrains) ? tacticalTiles.railTrains : [];
        const tilesById = campaignMap?.tilesById;
        if (!enabled || !tilesById || trains.length === 0) {
            this._clearCounts();
            this._motionByTrainId.clear();
            return 0;
        }

        const tileCount = campaignMap?.tileCount || Object.keys(tilesById).length;
        const baseScale = tileCount > 900 ? 1.12 : (tileCount > 380 ? 1.48 : 1.72);
        const safeDt = Math.max(0.001, Math.min(0.1, Number(dt) || 0.016));
        const speedScale = isPaused ? 0 : Math.max(0.25, Math.min(8, Number(simulationSpeed) || 1));

        const seenIds = new Set();
        let railCount = 0;
        let ammoCount = 0;
        let fuelCount = 0;
        let foodCount = 0;
        let smokeCount = 0;

        let roadConvoyCount = 0;
        let roadTruckCount = 0;
        let roadDustCount = 0;

        let airPlaneCount = 0;
        let airContrailCount = 0;

        const dummy = this.dummy;

        for (let i = 0; i < trains.length; i += 1) {
            const tr = trains[i];
            if (!tr?.id || !Array.isArray(tr.routeTileIds) || tr.routeTileIds.length < 2) continue;
            seenIds.add(tr.id);

            const mode = tr.transportMode || 'rail';
            const loadMetrics = tr.loadMetrics || computeTransportLoadMetrics(tr.cargo, mode);
            const hex = factions?.[tr.factionId]?.color || '#d97706';
            const [r, g, b] = parseHexRgb255(hex);

            // =================================================================
            // 模式 1：空中运输机（高空起降弧线 + 动态体型缩放 + 地面阴影 + 尾迹）
            // =================================================================
            if (mode === 'air') {
                if (airPlaneCount >= MAX_AIR_PLANES) continue;
                const origTile = tilesById[tr.routeTileIds[0]];
                const dstTile = tilesById[tr.routeTileIds[tr.routeTileIds.length - 1]];
                if (!origTile || !dstTile) continue;

                const origElev = (tileElevById?.[origTile.id] ?? regionElevById?.[origTile.stateId] ?? LAND_SEAM_BASE_Y) + 0.18;
                const dstElev = (tileElevById?.[dstTile.id] ?? regionElevById?.[dstTile.stateId] ?? LAND_SEAM_BASE_Y) + 0.18;
                const [ox, , oz] = planeToWorld(origTile.planeX, origTile.planeY, origElev);
                const [dxW, , dzW] = planeToWorld(dstTile.planeX, dstTile.planeY, dstElev);
                const totalWorldDist = Math.max(0.5, Math.hypot(dxW - ox, dzW - oz));
                const flightDistTiles = Math.max(1, Number(tr.flightDistanceTiles) || 3);
                const logicProg = Math.max(0, Math.min(1, Number(tr.stepProgress) || 0));
                const nominalProgSpeed = (BASE_AIR_SPEED_TILES_PER_SEC / flightDistTiles) * speedScale;
                const routeKey = `air|${tr.id}|${origTile.id}|${dstTile.id}`;

                let motion = this._motionByTrainId.get(tr.id);
                if (!motion || motion.routeKey !== routeKey) {
                    motion = {
                        routeKey,
                        visualArc: logicProg * totalWorldDist,
                        visualProg: logicProg,
                        lastRawStep: logicProg,
                        lastSnapshotSec: elapsedSec,
                        estStepSpeed: Math.max(0.04, nominalProgSpeed),
                    };
                    this._motionByTrainId.set(tr.id, motion);
                } else {
                    if (Math.abs(logicProg - motion.lastRawStep) > 1e-4) {
                        const dtSnap = Math.max(0.12, elapsedSec - motion.lastSnapshotSec);
                        const deltaProg = logicProg - motion.lastRawStep;
                        if (deltaProg > 0 && dtSnap < 4.0) {
                            const obsSpeed = deltaProg / dtSnap;
                            if (obsSpeed > 0.01 && obsSpeed < 8) {
                                motion.estStepSpeed = motion.estStepSpeed * 0.6 + obsSpeed * 0.4;
                            }
                        }
                        motion.lastRawStep = logicProg;
                        motion.lastSnapshotSec = elapsedSec;
                    }
                    if (!isPaused) {
                        const blendedSpeed = motion.estStepSpeed * 0.45 + nominalProgSpeed * 0.55;
                        const dtSinceSnap = Math.max(0, Math.min(1.2, elapsedSec - motion.lastSnapshotSec));
                        const predProg = Math.min(1, logicProg + blendedSpeed * dtSinceSnap);
                        const err = predProg - motion.visualProg;
                        const trim = Math.max(-blendedSpeed * 0.22, Math.min(blendedSpeed * 0.25, err * 0.9));
                        motion.visualProg = Math.min(1, motion.visualProg + Math.max(blendedSpeed * 0.72, blendedSpeed + trim) * safeDt);
                        motion.visualArc = motion.visualProg * totalWorldDist;
                    }
                }

                const t = Math.max(0, Math.min(1, motion.visualProg));
                const px = origTile.planeX + (dstTile.planeX - origTile.planeX) * t;
                const py = origTile.planeY + (dstTile.planeY - origTile.planeY) * t;
                const sampledSurf = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(px, py) : null;
                const groundY = Number.isFinite(sampledSurf)
                    ? sampledSurf + 0.14
                    : origElev + (dstElev - origElev) * t;

                // 统一三段精致起降动画：起飞昂头由小变大 -> 高空平飞巡航微倾 -> 降落低头由大变小！
                const cruiseAlt = (2.15 + Math.min(1.1, flightDistTiles * 0.12)) * Math.min(1.25, baseScale * 0.78);
                const wx = ox + (dxW - ox) * t;
                const wz = oz + (dzW - oz) * t;
                const yaw = Math.atan2(dxW - ox, dzW - oz);
                const pose = computeAircraftFlightPose({
                    progress: t,
                    elapsedSec,
                    seed: i + 1,
                    groundY,
                    cruiseAlt,
                    baseScale: getAirConvoyBodyScale(),
                });

                dummy.position.set(wx, pose.altitudeY, wz);
                dummy.rotation.set(pose.pitchX, yaw, pose.rollZ);
                dummy.scale.setScalar(pose.scale);
                dummy.updateMatrix();
                this.airPlaneMesh.setMatrixAt(airPlaneCount, dummy.matrix);
                this.airPlaneTrimMesh.setMatrixAt(airPlaneCount, dummy.matrix);
                this.airPlaneAccentMesh.setMatrixAt(airPlaneCount, dummy.matrix);

                this.tmpColor.setRGB(
                    (r / 255) * 0.42 + 0.50,
                    (g / 255) * 0.42 + 0.50,
                    (b / 255) * 0.42 + 0.50,
                );
                this.airPlaneMesh.setColorAt(airPlaneCount, this.tmpColor);

                // 地面动态投影（随起降高度与阳光偏移平滑收放）
                dummy.position.set(wx + pose.shadowOffsetX, groundY + 0.04, wz + pose.shadowOffsetZ);
                dummy.rotation.set(0, yaw, 0);
                dummy.scale.set(pose.shadowScale, 1, pose.shadowScale * 1.1);
                dummy.updateMatrix();
                this.airShadowMesh.setMatrixAt(airPlaneCount, dummy.matrix);

                // 高空双翼凝结尾迹（起飞爬升拉出、降落淡去，顺机身俯仰角自然拖曳）
                if (pose.contrailStrength > 0.08) {
                    const dirX = Math.sin(yaw);
                    const dirZ = Math.cos(yaw);
                    const rightX = Math.cos(yaw);
                    const rightZ = -Math.sin(yaw);
                    const pitchSin = Math.sin(pose.pitchX);
                    for (let p = 0; p < 4 && airContrailCount < MAX_AIR_CONTRAILS; p += 1) {
                        const phase = (elapsedSec * 1.8 + i * 0.29 + p * 0.25) % 1;
                        const side = p % 2 === 0 ? -1 : 1;
                        const backDist = (0.36 + phase * 1.25) * pose.scale;
                        const wingOff = side * 0.42 * pose.scale;
                        const puffScale = (0.24 + Math.sin(phase * Math.PI) * 0.62) * pose.scale * pose.contrailStrength;
                        dummy.position.set(
                            wx - dirX * backDist + rightX * wingOff,
                            pose.altitudeY + pitchSin * backDist - 0.04,
                            wz - dirZ * backDist + rightZ * wingOff,
                        );
                        dummy.rotation.set(phase, yaw + phase * 1.7, 0);
                        dummy.scale.setScalar(Math.max(0.01, puffScale));
                        dummy.updateMatrix();
                        this.airContrailMesh.setMatrixAt(airContrailCount, dummy.matrix);
                        airContrailCount += 1;
                    }
                }

                airPlaneCount += 1;
                continue;
            }

            // =================================================================
            // 地面路径缓存与恒速弧长插值（铁路专列 & 公路车队共用丝滑曲线引擎）
            // =================================================================
            const cacheKey = `${mode}|${tr.id}|${tr.routeTileIds.length}|${tr.routeTileIds[0]}|${tr.routeTileIds[tr.routeTileIds.length - 1]}`;
            let routeData = this._routeCache.get(cacheKey);
            if (!routeData) {
                routeData = buildSmoothRouteWorldPoints(tr.routeTileIds, tilesById, tileElevById, regionElevById, sampleSurfaceElev);
                if (!routeData) continue;
                if (this._routeCache.size > 128) this._routeCache.clear();
                this._routeCache.set(cacheKey, routeData);
            }

            const maxStep = Math.max(1, tr.routeTileIds.length - 1);
            const rawStepPos = Math.max(0, Math.min(maxStep, (Number(tr.currentStepIndex) || 0) + (Number(tr.stepProgress) || 0)));
            const logicIdx = Math.min(maxStep - 1, Math.floor(rawStepPos));
            const logicFrac = rawStepPos - logicIdx;
            const segArcA = routeData.stepArc[logicIdx] ?? 0;
            const segArcB = routeData.stepArc[logicIdx + 1] ?? routeData.totalArc;
            const segArcLen = Math.max(0.25, segArcB - segArcA);
            const logicArc = segArcA + segArcLen * logicFrac;

            const curTerrain = routeData.stepTerrains[logicIdx] || 'PLAINS';
            const nominalStepSpeed = mode === 'road'
                ? BASE_ROAD_SPEED_STEPS_PER_SEC * (TERRAIN_ROAD_SPEED_MULT[curTerrain] ?? 0.9) * speedScale
                : BASE_RAIL_SPEED_STEPS_PER_SEC * (TERRAIN_RAIL_SPEED_MULT[curTerrain] ?? 1.0) * speedScale;

            let motion = this._motionByTrainId.get(tr.id);
            if (!motion || motion.routeKey !== cacheKey) {
                motion = {
                    routeKey: cacheKey,
                    visualArc: logicArc,
                    lastRawStep: rawStepPos,
                    lastSnapshotSec: elapsedSec,
                    estStepSpeed: Math.max(0.08, nominalStepSpeed),
                };
                this._motionByTrainId.set(tr.id, motion);
            } else {
                if (Math.abs(rawStepPos - motion.lastRawStep) > 1e-4) {
                    const dtSnap = Math.max(0.12, elapsedSec - motion.lastSnapshotSec);
                    const deltaStep = rawStepPos - motion.lastRawStep;
                    if (deltaStep > 0 && dtSnap < 4.0) {
                        const obsSpeed = deltaStep / dtSnap;
                        if (obsSpeed > 0.03 && obsSpeed < 12) {
                            motion.estStepSpeed = motion.estStepSpeed * 0.65 + obsSpeed * 0.35;
                        }
                    }
                    motion.lastRawStep = rawStepPos;
                    motion.lastSnapshotSec = elapsedSec;
                }
                if (!isPaused) {
                    const blendedStepSpeed = motion.estStepSpeed * 0.45 + nominalStepSpeed * 0.55;
                    const baseArcSpeed = blendedStepSpeed * segArcLen;
                    const dtSinceSnap = Math.max(0, Math.min(1.35, elapsedSec - motion.lastSnapshotSec));
                    const predictedArc = Math.min(routeData.totalArc, logicArc + baseArcSpeed * dtSinceSnap);
                    const phaseErr = predictedArc - motion.visualArc;
                    if (Math.abs(phaseErr) > segArcLen * 2.4) {
                        motion.visualArc = predictedArc;
                    } else {
                        const trim = Math.max(-baseArcSpeed * 0.18, Math.min(baseArcSpeed * 0.22, phaseErr * 0.85));
                        const cruiseSpeed = Math.max(baseArcSpeed * 0.72, baseArcSpeed + trim);
                        motion.visualArc = Math.min(routeData.totalArc, motion.visualArc + cruiseSpeed * safeDt);
                    }
                }
            }

            const headArc = motion.visualArc;

            // =================================================================
            // 模式 2：公路货运卡车车队（尺寸 0.78x~1.46x + 1~3 辆动态编组）
            // =================================================================
            if (mode === 'road') {
                const truckNum = Math.max(1, Math.min(3, loadMetrics.roadTruckCount || 2));
                const truckScale = ROAD_TRUCK_SCALE;
                const truckSpacing = 0.72 * truckScale;
                const truckWb = 0.32 * truckScale;

                this.tmpColor.setRGB(
                    (r / 255) * 0.66 + 0.14,
                    (g / 255) * 0.66 + 0.14,
                    (b / 255) * 0.66 + 0.12,
                );

                let leadPose = null;
                for (let tIdx = 0; tIdx < truckNum && roadTruckCount < MAX_ROAD_TRUCKS; tIdx += 1) {
                    const tPose = samplePoseAtArc(routeData, Math.max(0, headArc - tIdx * truckSpacing), truckWb);
                    if (tIdx === 0) leadPose = tPose;
                    dummy.position.set(tPose.wx, tPose.wy + 0.02, tPose.wz);
                    dummy.rotation.set(0, tPose.yaw, 0);
                    dummy.scale.setScalar(truckScale);
                    dummy.updateMatrix();
                    this.roadTruckMesh.setMatrixAt(roadTruckCount, dummy.matrix);
                    this.roadTruckTrimMesh.setMatrixAt(roadTruckCount, dummy.matrix);
                    this.roadTruckAccentMesh.setMatrixAt(roadTruckCount, dummy.matrix);
                    this.roadTruckMesh.setColorAt(roadTruckCount, this.tmpColor);
                    roadTruckCount += 1;
                }

                // 车队扬尘尾迹
                if (leadPose) {
                    for (let p = 0; p < 2 && roadDustCount < MAX_ROAD_DUST; p += 1) {
                        const phase = (elapsedSec * 0.9 + i * 0.41 + p * 0.5) % 1;
                        const tailBack = (0.42 + (truckNum - 1) * 0.62 + phase * 0.55) * truckScale;
                        dummy.position.set(
                            leadPose.wx - Math.sin(leadPose.yaw) * tailBack,
                            leadPose.wy + (0.08 + phase * 0.22) * truckScale,
                            leadPose.wz - Math.cos(leadPose.yaw) * tailBack,
                        );
                        dummy.rotation.set(phase, phase * 1.4, 0);
                        dummy.scale.setScalar((0.36 + Math.sin(phase * Math.PI) * 0.52) * truckScale);
                        dummy.updateMatrix();
                        this.roadDustMesh.setMatrixAt(roadDustCount, dummy.matrix);
                        roadDustCount += 1;
                    }
                }

                roadConvoyCount += 1;
                continue;
            }

            // =================================================================
            // 模式 3：铁路补给专列（动态长度 1~6 节挂车，随运量实时增减编组！）
            // =================================================================
            if (railCount >= MAX_TRAINS) continue;
            const trainScale = getSurfaceConvoyBodyScale({ mode: 'rail' });
            const carSpacing = 0.65 * trainScale;
            const wheelbase = 0.38 * trainScale;
            const carCount = Math.max(1, Math.min(6, loadMetrics.railCarCount || 3));

            const pose0 = samplePoseAtArc(routeData, headArc, wheelbase);
            dummy.position.set(pose0.wx, pose0.wy + 0.03, pose0.wz);
            dummy.rotation.set(0, pose0.yaw, 0);
            dummy.scale.set(trainScale * RAIL_BODY_WIDTH_FACTOR, trainScale * RAIL_BODY_HEIGHT_FACTOR, trainScale);
            dummy.updateMatrix();
            this.locoMesh.setMatrixAt(railCount, dummy.matrix);
            this.locoTrimMesh.setMatrixAt(railCount, dummy.matrix);
            this.lampMesh.setMatrixAt(railCount, dummy.matrix);

            this.tmpColor.setRGB(
                (r / 255) * 0.74 + 0.08,
                (g / 255) * 0.74 + 0.08,
                (b / 255) * 0.74 + 0.07,
            );
            this.locoMesh.setColorAt(railCount, this.tmpColor);

            // 动态编挂 1~6 节车厢（当 carCount===3 时严格为 1 弹药 + 1 燃油 + 1 口粮）
            const carPattern = carCount === 2
                ? ['ammo', 'food']
                : ['ammo', 'fuel', 'food', 'ammo', 'fuel', 'food'];
            for (let c = 0; c < carCount; c += 1) {
                const carArc = Math.max(0, headArc - carSpacing * (c + 1) * 0.99);
                const carPose = samplePoseAtArc(routeData, carArc, wheelbase);
                dummy.position.set(carPose.wx, carPose.wy + 0.03, carPose.wz);
                dummy.rotation.set(0, carPose.yaw, 0);
                dummy.scale.set(trainScale * RAIL_BODY_WIDTH_FACTOR, trainScale * RAIL_BODY_HEIGHT_FACTOR, trainScale);
                dummy.updateMatrix();

                const carType = carPattern[c % carPattern.length];
                if (carType === 'ammo' && ammoCount < MAX_CARS_PER_TYPE) {
                    this.ammoCarMesh.setMatrixAt(ammoCount, dummy.matrix);
                    this.ammoTrimMesh.setMatrixAt(ammoCount, dummy.matrix);
                    this.ammoAccentMesh.setMatrixAt(ammoCount, dummy.matrix);
                    ammoCount += 1;
                } else if (carType === 'fuel' && fuelCount < MAX_CARS_PER_TYPE) {
                    this.fuelCarMesh.setMatrixAt(fuelCount, dummy.matrix);
                    this.fuelTrimMesh.setMatrixAt(fuelCount, dummy.matrix);
                    this.fuelAccentMesh.setMatrixAt(fuelCount, dummy.matrix);
                    fuelCount += 1;
                } else if (foodCount < MAX_CARS_PER_TYPE) {
                    this.foodCarMesh.setMatrixAt(foodCount, dummy.matrix);
                    this.foodTrimMesh.setMatrixAt(foodCount, dummy.matrix);
                    this.foodAccentMesh.setMatrixAt(foodCount, dummy.matrix);
                    foodCount += 1;
                }
            }

            // 机车蒸汽烟羽
            for (let p = 0; p < 3 && smokeCount < MAX_SMOKE_PUFFS; p += 1) {
                const phase = (elapsedSec * 1.15 + i * 0.37 + p * 0.333) % 1;
                const chimneyFwd = 0.24 * trainScale;
                const trailBack = phase * 0.48 * trainScale;
                const liftY = (0.46 + phase * 0.56) * trainScale;
                const puffScale = (0.38 + Math.sin(phase * Math.PI) * 0.88) * trainScale;
                dummy.position.set(
                    pose0.wx + Math.sin(pose0.yaw) * (chimneyFwd - trailBack),
                    pose0.wy + liftY,
                    pose0.wz + Math.cos(pose0.yaw) * (chimneyFwd - trailBack),
                );
                dummy.rotation.set(phase * 1.4, phase * 2.1, 0);
                dummy.scale.setScalar(puffScale);
                dummy.updateMatrix();
                this.smokeMesh.setMatrixAt(smokeCount, dummy.matrix);
                smokeCount += 1;
            }

            railCount += 1;
        }

        // 清理已到站或被截断物流实体的插值缓存
        for (const tid of this._motionByTrainId.keys()) {
            if (!seenIds.has(tid)) {
                this._motionByTrainId.delete(tid);
            }
        }

        this.locoMesh.count = railCount;
        this.locoTrimMesh.count = railCount;
        this.lampMesh.count = railCount;
        this.ammoCarMesh.count = ammoCount;
        this.ammoTrimMesh.count = ammoCount;
        this.ammoAccentMesh.count = ammoCount;
        this.fuelCarMesh.count = fuelCount;
        this.fuelTrimMesh.count = fuelCount;
        this.fuelAccentMesh.count = fuelCount;
        this.foodCarMesh.count = foodCount;
        this.foodTrimMesh.count = foodCount;
        this.foodAccentMesh.count = foodCount;
        this.smokeMesh.count = smokeCount;

        this.roadTruckMesh.count = roadTruckCount;
        this.roadTruckTrimMesh.count = roadTruckCount;
        this.roadTruckAccentMesh.count = roadTruckCount;
        this.roadDustMesh.count = roadDustCount;

        this.airPlaneMesh.count = airPlaneCount;
        this.airPlaneTrimMesh.count = airPlaneCount;
        this.airPlaneAccentMesh.count = airPlaneCount;
        this.airShadowMesh.count = airPlaneCount;
        this.airContrailMesh.count = airContrailCount;

        this.activeRailCount = railCount;
        this.activeRoadCount = roadConvoyCount;
        this.activeAirCount = airPlaneCount;
        this.activeTrainCount = railCount + roadConvoyCount + airPlaneCount;

        if (railCount > 0) {
            this.locoMesh.instanceMatrix.needsUpdate = true;
            if (this.locoMesh.instanceColor) this.locoMesh.instanceColor.needsUpdate = true;
            this.locoTrimMesh.instanceMatrix.needsUpdate = true;
            this.lampMesh.instanceMatrix.needsUpdate = true;
        }
        if (ammoCount > 0) {
            this.ammoCarMesh.instanceMatrix.needsUpdate = true;
            this.ammoTrimMesh.instanceMatrix.needsUpdate = true;
            this.ammoAccentMesh.instanceMatrix.needsUpdate = true;
        }
        if (fuelCount > 0) {
            this.fuelCarMesh.instanceMatrix.needsUpdate = true;
            this.fuelTrimMesh.instanceMatrix.needsUpdate = true;
            this.fuelAccentMesh.instanceMatrix.needsUpdate = true;
        }
        if (foodCount > 0) {
            this.foodCarMesh.instanceMatrix.needsUpdate = true;
            this.foodTrimMesh.instanceMatrix.needsUpdate = true;
            this.foodAccentMesh.instanceMatrix.needsUpdate = true;
        }
        if (smokeCount > 0) {
            this.smokeMesh.instanceMatrix.needsUpdate = true;
        }
        if (roadTruckCount > 0) {
            this.roadTruckMesh.instanceMatrix.needsUpdate = true;
            if (this.roadTruckMesh.instanceColor) this.roadTruckMesh.instanceColor.needsUpdate = true;
            this.roadTruckTrimMesh.instanceMatrix.needsUpdate = true;
            this.roadTruckAccentMesh.instanceMatrix.needsUpdate = true;
        }
        if (roadDustCount > 0) {
            this.roadDustMesh.instanceMatrix.needsUpdate = true;
        }
        if (airPlaneCount > 0) {
            this.airPlaneMesh.instanceMatrix.needsUpdate = true;
            if (this.airPlaneMesh.instanceColor) this.airPlaneMesh.instanceColor.needsUpdate = true;
            this.airPlaneTrimMesh.instanceMatrix.needsUpdate = true;
            this.airPlaneAccentMesh.instanceMatrix.needsUpdate = true;
            this.airShadowMesh.instanceMatrix.needsUpdate = true;
        }
        if (airContrailCount > 0) {
            this.airContrailMesh.instanceMatrix.needsUpdate = true;
        }

        return this.activeTrainCount;
    }

    dispose() {
        this.group.traverse((obj) => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) obj.material.dispose();
        });
        this._motionByTrainId.clear();
        this._routeCache.clear();
    }
}
