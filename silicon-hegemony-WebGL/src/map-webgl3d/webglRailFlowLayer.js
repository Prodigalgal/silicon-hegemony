/**
 * @file webglRailFlowLayer.js
 * @description 3D 沙盘战略铁路大动脉渲染层：
 *              使用单一合批 Shader 丝带在真实铁路走廊上叠加渲染“通畅绿蓝流光 / 过载琥珀告警 / 战火或断补切断绯红闪烁”
 *              后勤流向脉冲，支持一键开关且对大规模战区保持极低 Draw Call。
 */

import * as THREE from 'three';
import { isImpassableObstacleTile } from '@silicon-hegemony/core/game/campaignMap/hexPathing.js';
import { LAND_SEAM_BASE_Y, parseHexRgb255, planeToWorld } from './webglSandtableLayout.js';
import { mergeBufferGeometries } from '../assets/index.js';

export const RAIL_FLOW_STATUS = Object.freeze({
    INACTIVE: 0,
    FLOWING: 1,
    STRAINED: 2,
    SEVERED: 3,
    UNDER_CONSTRUCTION: 4,
});

const RAIL_SUBDIVS = 8;

function computeHubScore(territory = {}) {
    return (territory?.is_capital ? 1000 : 0)
        + (Number(territory?.supply_depots) || 0) * 120
        + (Number(territory?.hubTier) || 1) * 40
        + (Number(territory?.supply_capacity) || 0) * 0.2;
}

export function classifyRailLinkStatus(fromTerritory, toTerritory, occByTerritory = {}) {
    const fromOwner = fromTerritory?.owner ?? null;
    const toOwner = toTerritory?.owner ?? null;
    if (!fromOwner && !toOwner) {
        return { status: RAIL_FLOW_STATUS.INACTIVE, ownerId: null, flowDir: 1 };
    }

    const fromContested = Boolean(fromTerritory?.id && occByTerritory?.[fromTerritory.id]?.contested);
    const toContested = Boolean(toTerritory?.id && occByTerritory?.[toTerritory.id]?.contested);
    const fromCut = Boolean(fromOwner && fromTerritory?.is_supplied === false);
    const toCut = Boolean(toOwner && toTerritory?.is_supplied === false);

    if ((fromOwner && toOwner && fromOwner !== toOwner) || fromContested || toContested || fromCut || toCut) {
        return {
            status: RAIL_FLOW_STATUS.SEVERED,
            ownerId: fromOwner || toOwner,
            flowDir: 1,
        };
    }

    if (!fromOwner || !toOwner) {
        return {
            status: RAIL_FLOW_STATUS.INACTIVE,
            ownerId: fromOwner || toOwner,
            flowDir: fromOwner ? 1 : -1,
        };
    }

    const flowDir = computeHubScore(fromTerritory) >= computeHubScore(toTerritory) ? 1 : -1;
    const isStrained = Boolean(
        fromTerritory.has_supply_shortage
        || toTerritory.has_supply_shortage
        || fromTerritory.is_blackout
        || toTerritory.is_blackout
        || (Number(fromTerritory.supply_load_ratio) || 0) > 1.05
        || (Number(toTerritory.supply_load_ratio) || 0) > 1.05,
    );

    return {
        status: isStrained ? RAIL_FLOW_STATUS.STRAINED : RAIL_FLOW_STATUS.FLOWING,
        ownerId: fromOwner,
        flowDir,
    };
}

/**
 * 六角格铁路走廊状态判定：逐格检查 `tilePath` 上每一块六边形微地块是否被敌军切断、交火或断补。
 */
export function classifyHexRailCorridorStatus(link, territories = {}, tacticalTiles = null, occByTerritory = {}) {
    const fromT = territories[link?.fromId];
    const toT = territories[link?.toId];
    const tilePath = Array.isArray(link?.tilePath) ? link.tilePath : null;
    const ownerByTileId = tacticalTiles?.ownerByTileId || null;
    if (!tilePath || tilePath.length < 2 || !ownerByTileId) {
        return classifyRailLinkStatus(fromT, toT, occByTerritory);
    }

    const combatByTileId = tacticalTiles?.combatByTileId || {};
    const encircledSet = tacticalTiles?.encircledTileIds?.length
        ? new Set(tacticalTiles.encircledTileIds)
        : null;
    let firstOwner = null;
    let hasUnowned = false;
    let hasConflict = false;
    let hasCombatOrCut = false;

    for (let i = 0; i < tilePath.length; i += 1) {
        const tid = tilePath[i];
        const owner = ownerByTileId[tid] ?? null;
        if (combatByTileId[tid] || encircledSet?.has(tid)) {
            hasCombatOrCut = true;
        }
        if (!owner) {
            hasUnowned = true;
        } else if (!firstOwner) {
            firstOwner = owner;
        } else if (owner !== firstOwner) {
            hasConflict = true;
        }
    }

    if (!firstOwner) {
        return { status: RAIL_FLOW_STATUS.INACTIVE, ownerId: null, flowDir: 1 };
    }
    if (hasConflict || hasCombatOrCut) {
        return { status: RAIL_FLOW_STATUS.SEVERED, ownerId: firstOwner, flowDir: 1 };
    }
    if (hasUnowned) {
        const startOwner = ownerByTileId[tilePath[0]] ?? null;
        return { status: RAIL_FLOW_STATUS.INACTIVE, ownerId: firstOwner, flowDir: startOwner ? 1 : -1 };
    }

    const fromCut = Boolean(fromT?.owner === firstOwner && fromT?.is_supplied === false);
    const toCut = Boolean(toT?.owner === firstOwner && toT?.is_supplied === false);
    if (fromCut || toCut) {
        return { status: RAIL_FLOW_STATUS.SEVERED, ownerId: firstOwner, flowDir: 1 };
    }

    const flowDir = computeHubScore(fromT) >= computeHubScore(toT) ? 1 : -1;
    const isStrained = Boolean(
        fromT?.has_supply_shortage
        || toT?.has_supply_shortage
        || fromT?.is_blackout
        || toT?.is_blackout
        || (Number(fromT?.supply_load_ratio) || 0) > 1.05
        || (Number(toT?.supply_load_ratio) || 0) > 1.05,
    );
    return {
        status: isStrained ? RAIL_FLOW_STATUS.STRAINED : RAIL_FLOW_STATUS.FLOWING,
        ownerId: firstOwner,
        flowDir,
    };
}

function buildHexRailWorldSamples(tilePath, tilesById, tileElevById, regionElevById, sampleSurfaceElev) {
    const rawPts = [];
    for (let i = 0; i < tilePath.length; i += 1) {
        const tile = tilesById[tilePath[i]];
        if (!tile) continue;
        const y = (tileElevById?.[tile.id] ?? regionElevById?.[tile.stateId] ?? LAND_SEAM_BASE_Y) + 0.095;
        const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, y);
        rawPts.push({ wx, y, wz, px: tile.planeX, py: tile.planeY });
    }
    if (rawPts.length < 2) return null;

    // 在每个共享六角格边中点插值并保留极克制格内折角圆滑，确保铁轨严格留在陆地六角格内部且 60° 转弯自然顺滑
    const enriched = [rawPts[0]];
    for (let i = 0; i < rawPts.length - 1; i += 1) {
        const a = rawPts[i];
        const b = rawPts[i + 1];
        const midPx = (a.px + b.px) * 0.5;
        const midPy = (a.py + b.py) * 0.5;
        const sMid = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(midPx, midPy) : null;
        const midY = Number.isFinite(sMid) ? sMid + 0.095 : (a.y + b.y) * 0.5;
        const [mwx, , mwz] = planeToWorld(midPx, midPy, midY);
        enriched.push({ wx: mwx, y: midY, wz: mwz });
        enriched.push({ wx: b.wx, y: b.y, wz: b.wz });
    }

    // 单次格内切角平滑（严格落在原六角格凸包内，绝不外甩入海）
    const smoothed = [enriched[0]];
    for (let i = 1; i < enriched.length - 1; i += 1) {
        const prev = enriched[i - 1];
        const curr = enriched[i];
        const next = enriched[i + 1];
        const r = 0.22;
        smoothed.push({
            wx: curr.wx + (prev.wx - curr.wx) * r,
            y: curr.y + (prev.y - curr.y) * r,
            wz: curr.wz + (prev.wz - curr.wz) * r,
        });
        smoothed.push({
            wx: curr.wx + (next.wx - curr.wx) * r,
            y: curr.y + (next.y - curr.y) * r,
            wz: curr.wz + (next.wz - curr.wz) * r,
        });
    }
    smoothed.push(enriched[enriched.length - 1]);

    // 按真实世界弧长生成 u 坐标（每 8.5 世界单位 = 1.0 uv 周期），保证跨多格铁路枕木与流光速度均匀一致
    let totalLen = 0;
    const out = [{ wx: smoothed[0].wx, y: smoothed[0].y, wz: smoothed[0].wz, t: 0 }];
    for (let i = 1; i < smoothed.length; i += 1) {
        const p = smoothed[i];
        const prev = smoothed[i - 1];
        totalLen += Math.hypot(p.wx - prev.wx, p.wz - prev.wz);
        out.push({ wx: p.wx, y: p.y, wz: p.wz, t: totalLen / 8.5 });
    }
    return out;
}

const RAIL_VERT = /* glsl */ `
attribute float aStatus;
attribute float aFlowDir;
attribute vec3 aFactionColor;
attribute float aSlopeShade;
varying vec2 vUv;
varying float vStatus;
varying float vFlowDir;
varying vec3 vFactionColor;
varying float vSlopeShade;

void main() {
    vUv = uv;
    vStatus = aStatus;
    vFlowDir = aFlowDir;
    vFactionColor = aFactionColor;
    vSlopeShade = aSlopeShade;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RAIL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIsDark;
varying vec2 vUv;
varying float vStatus;
varying float vFlowDir;
varying vec3 vFactionColor;
varying float vSlopeShade;

void main() {
    float crossPos = abs(vUv.y - 0.5) * 2.0; // 0=centerline, 0.58=top shoulder, 1=embankment toe
    float crossAa = max(fwidth(crossPos) * 1.15, 0.035);
    float edgeFade = 1.0 - smoothstep(0.90 - crossAa, 1.0, crossPos);
    float sleeperFreq = vUv.x * 58.0;
    float sleeperAa = clamp(fwidth(sleeperFreq) * 0.45, 0.0, 0.44);
    float sleeperVis = 1.0 - smoothstep(0.28, 0.45, sleeperAa);
    float sleeperWave = smoothstep(0.46, 0.80, sin(sleeperFreq)) * sleeperVis;
    float tieBand = 1.0 - smoothstep(0.50, 0.62, crossPos);
    float gravelNoise = fract(sin(dot(floor(vec2(vUv.x * 96.0, vUv.y * 18.0)), vec2(12.9898, 78.233))) * 43758.5453);
    float railBedShadow = smoothstep(0.26 - crossAa, 0.36, crossPos) * (1.0 - smoothstep(0.42, 0.50 + crossAa, crossPos));

    // 立体碎石道砟路基（带斜坡明暗与微砾石肌理）+ 深胡桃防腐枕木
    vec3 ballastBase = uIsDark > 0.5 ? vec3(0.24, 0.27, 0.33) : vec3(0.58, 0.53, 0.45);
    vec3 ballastCol = ballastBase * (0.86 + gravelNoise * 0.16) * vSlopeShade;
    vec3 woodCol = (uIsDark > 0.5 ? vec3(0.30, 0.21, 0.14) : vec3(0.34, 0.23, 0.15)) * (0.92 + 0.08 * vSlopeShade);

    if (vStatus > 3.5) {
        // 4: 正在修筑/抢修中的工程路基
        float buildDashUv = fract(vUv.x * 5.2 - uTime * 0.45);
        float buildDash = smoothstep(0.16, 0.28, buildDashUv) * (1.0 - smoothstep(0.76, 0.88, buildDashUv));
        float pulse = 0.78 + 0.22 * sin(uTime * 2.2 + vUv.x * 3.0);
        vec3 engBallast = (uIsDark > 0.5 ? vec3(0.30, 0.27, 0.20) : vec3(0.64, 0.56, 0.39)) * vSlopeShade;
        vec3 col = mix(engBallast, vec3(0.84, 0.65, 0.26), tieBand * sleeperWave * buildDash * 0.65);
        gl_FragColor = vec4(col, edgeFade * pulse * 0.88);
        return;
    }

    if (vStatus < 2.5) {
        // 0/1/2: 完好立体碎石道砟 + 防腐木枕 + 轨底阴影
        vec3 col = mix(ballastCol, woodCol, sleeperWave * tieBand * 0.90);
        col *= (1.0 - railBedShadow * 0.22);
        gl_FragColor = vec4(col, edgeFade * 0.96);
        return;
    }

    // 3: 铁轨损毁或被敌截断（焦黑弹坑道砟 + 暗红断口警示）
    float dashUv = fract(vUv.x * 4.2);
    float dash = smoothstep(0.24, 0.34, dashUv) * (1.0 - smoothstep(0.76, 0.86, dashUv));
    float alarm = 0.5 + 0.5 * sin(uTime * 2.4);
    vec3 scorched = vec3(0.32, 0.24, 0.21) * vSlopeShade;
    vec3 crimson = uIsDark > 0.5 ? vec3(0.86, 0.28, 0.26) : vec3(0.76, 0.21, 0.19);
    vec3 col = mix(scorched, crimson, tieBand * dash * (0.45 + 0.42 * alarm));
    gl_FragColor = vec4(col, edgeFade * (0.68 + 0.22 * dash));
}
`;

const STEEL_RAIL_VERT = /* glsl */ `
attribute float aStatus;
attribute vec3 aFactionColor;
attribute float aRailFace;
varying vec2 vUv;
varying float vStatus;
varying vec3 vFactionColor;
varying float vRailFace;

void main() {
    vUv = uv;
    vStatus = aStatus;
    vFactionColor = aFactionColor;
    vRailFace = aRailFace;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const STEEL_RAIL_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIsDark;
varying vec2 vUv;
varying float vStatus;
varying vec3 vFactionColor;
varying float vRailFace;

void main() {
    // 真实立体工字钢轨面（顶面抛光金属反光 + 侧面深铁阴影）
    float topGleam = smoothstep(0.65, 1.0, vRailFace);
    vec3 railTop = uIsDark > 0.5 ? vec3(0.84, 0.89, 0.94) : vec3(0.90, 0.92, 0.94);
    vec3 railSide = uIsDark > 0.5 ? vec3(0.36, 0.42, 0.49) : vec3(0.42, 0.45, 0.49);

    if (vStatus > 3.5) {
        // 施工中：铜金色段装虚线钢轨
        float dashUv = fract(vUv.x * 5.2 - uTime * 0.45);
        float dash = smoothstep(0.18, 0.28, dashUv) * (1.0 - smoothstep(0.74, 0.84, dashUv));
        if (dash < 0.2) discard;
        vec3 gold = mix(vec3(0.62, 0.46, 0.18), vec3(0.95, 0.78, 0.34), topGleam);
        gl_FragColor = vec4(gold, 0.94);
        return;
    }

    if (vStatus > 2.5) {
        // 损毁断轨：间断锈蚀暗红钢轨
        float dashUv = fract(vUv.x * 4.2);
        float dash = smoothstep(0.28, 0.36, dashUv) * (1.0 - smoothstep(0.72, 0.80, dashUv));
        if (dash < 0.25) discard;
        float alarm = 0.5 + 0.5 * sin(uTime * 2.4);
        vec3 col = mix(vec3(0.45, 0.20, 0.16), vec3(0.86, 0.26, 0.22), alarm * 0.6 + topGleam * 0.25);
        gl_FragColor = vec4(col, 0.92);
        return;
    }

    vec3 baseCol = mix(railSide, railTop, topGleam);
    if (vStatus > 1.5) {
        // 运力过载：琥珀暖铜光泽
        baseCol = mix(baseCol, vec3(0.92, 0.68, 0.24), 0.45 * topGleam + 0.20);
    } else if (vStatus > 0.5) {
        // 通畅干线：轻微融进势力钢蓝微调，保持真实金属质感
        baseCol = mix(baseCol, mix(baseCol, vFactionColor, 0.20), topGleam);
    }
    gl_FragColor = vec4(baseCol, 0.98);
}
`;

function buildJunctionTurntableGeo(halfWidth) {
    const rOuter = halfWidth * 0.92;
    const rInner = halfWidth * 0.72;
    const baseRim = new THREE.CylinderGeometry(rOuter * 0.96, rOuter * 1.06, 0.048, 8);
    baseRim.translate(0, 0.024, 0);
    const crossA = new THREE.BoxGeometry(rInner * 1.9, 0.028, halfWidth * 0.24);
    crossA.translate(0, 0.058, 0);
    const crossB = new THREE.BoxGeometry(halfWidth * 0.24, 0.028, rInner * 1.9);
    crossB.translate(0, 0.058, 0);
    const post = new THREE.CylinderGeometry(0.018, 0.024, 0.34, 6);
    post.translate(rOuter * 0.68, 0.18, rOuter * 0.42);
    const arm = new THREE.BoxGeometry(0.14, 0.032, 0.022);
    arm.translate(rOuter * 0.68 + 0.05, 0.31, rOuter * 0.42);
    return mergeBufferGeometries([baseRim, crossA, crossB, post, arm]);
}

function classifyHexEdgeStatus(rec, territories = {}, tacticalTiles = null, occByTerritory = {}, encircledSet = null) {
    const ownerByTileId = tacticalTiles?.ownerByTileId || null;
    if (!ownerByTileId) {
        return classifyRailLinkStatus(territories[rec.fromStateId], territories[rec.toStateId], occByTerritory);
    }
    const combatByTileId = tacticalTiles?.combatByTileId || {};
    const railByTileId = tacticalTiles?.railByTileId || null;
    const ownerA = ownerByTileId[rec.aId] ?? null;
    const ownerB = ownerByTileId[rec.bId] ?? null;
    const aEntry = railByTileId ? railByTileId[rec.aId] : null;
    const bEntry = railByTileId ? railByTileId[rec.bId] : null;
    const aBuilding = Boolean(aEntry && typeof aEntry === 'object' && aEntry.underConstruction);
    const bBuilding = Boolean(bEntry && typeof bEntry === 'object' && bEntry.underConstruction);
    const aDamaged = Boolean(aEntry && typeof aEntry === 'object' && aEntry.damaged);
    const bDamaged = Boolean(bEntry && typeof bEntry === 'object' && bEntry.damaged);
    const aCut = Boolean(combatByTileId[rec.aId] || encircledSet?.has(rec.aId) || aDamaged);
    const bCut = Boolean(combatByTileId[rec.bId] || encircledSet?.has(rec.bId) || bDamaged);

    if (!ownerA && !ownerB) {
        return { status: RAIL_FLOW_STATUS.INACTIVE, ownerId: null, flowDir: 1 };
    }
    if (aBuilding || bBuilding) {
        return { status: RAIL_FLOW_STATUS.UNDER_CONSTRUCTION, ownerId: ownerA || ownerB, flowDir: 1 };
    }
    if ((ownerA && ownerB && ownerA !== ownerB) || aCut || bCut) {
        return { status: RAIL_FLOW_STATUS.SEVERED, ownerId: ownerA || ownerB, flowDir: 1 };
    }
    if (!ownerA || !ownerB) {
        return { status: RAIL_FLOW_STATUS.INACTIVE, ownerId: ownerA || ownerB, flowDir: ownerA ? 1 : -1 };
    }

    const fromT = territories[rec.fromStateId];
    const toT = territories[rec.toStateId];
    if ((fromT?.owner === ownerA && fromT?.is_supplied === false) || (toT?.owner === ownerA && toT?.is_supplied === false)) {
        return { status: RAIL_FLOW_STATUS.SEVERED, ownerId: ownerA, flowDir: 1 };
    }
    const flowDir = computeHubScore(fromT) >= computeHubScore(toT) ? 1 : -1;
    const isStrained = Boolean(
        fromT?.has_supply_shortage
        || toT?.has_supply_shortage
        || fromT?.is_blackout
        || toT?.is_blackout
        || (Number(fromT?.supply_load_ratio) || 0) > 1.05
        || (Number(toT?.supply_load_ratio) || 0) > 1.05,
    );
    return {
        status: isStrained ? RAIL_FLOW_STATUS.STRAINED : RAIL_FLOW_STATUS.FLOWING,
        ownerId: ownerA,
        flowDir,
    };
}

export class WebglRailFlowLayer {
    constructor() {
        this.group = new THREE.Group();
        this.group.name = 'sandtable-rail-flow';
        this.mesh = null;
        this.steelRailsMesh = null;
        this.steelRailsMaterial = null;
        this.hubNodesMesh = null;
        this.material = null;
        this.linkRecords = [];
        this.hexEdgeRecords = [];
        this.lastWorldKey = '';
        this.lastStateSignature = '';
        this.lastSegmentCount = 0;
        this._lastTerritoriesRef = null;
        this._lastOccRef = null;
        this._lastThemeKey = '';
        this._lastTilesKey = '';
    }

    _disposeMesh() {
        if (this.mesh) {
            this.group.remove(this.mesh);
            this.mesh.geometry?.dispose?.();
            this.mesh.material?.dispose?.();
            this.mesh = null;
            this.material = null;
        }
        if (this.steelRailsMesh) {
            this.group.remove(this.steelRailsMesh);
            this.steelRailsMesh.geometry?.dispose?.();
            this.steelRailsMesh.material?.dispose?.();
            this.steelRailsMesh = null;
            this.steelRailsMaterial = null;
        }
        if (this.hubNodesMesh) {
            this.group.remove(this.hubNodesMesh);
            this.hubNodesMesh.geometry?.dispose?.();
            this.hubNodesMesh.material?.dispose?.();
            this.hubNodesMesh = null;
        }
        this.linkRecords = [];
        this.hexEdgeRecords = [];
        this.lastSegmentCount = 0;
    }

    _rebuildGeometry({ campaignMap, tacticalTiles = null, regionElevById = {}, tileElevById = {}, sampleSurfaceElev = null, theme }) {
        this._disposeMesh();
        const rails = Array.isArray(campaignMap?.rails) ? campaignMap.rails : [];
        const regionsById = campaignMap?.regionsById || {};
        const tilesById = campaignMap?.tilesById || null;
        const hasDynamicRailNet = Boolean(tilesById && tacticalTiles?.railByTileId && Object.keys(tacticalTiles.railByTileId).length > 0);
        if (!hasDynamicRailNet && rails.length === 0) return;

        const isDenseWorld = Object.keys(regionsById).length > 260;
        const halfWidth = isDenseWorld ? 0.29 : 0.37;
        const topHalfW = halfWidth * 0.62;
        const railCenterOff = halfWidth * 0.36;
        const railHalfW = halfWidth * 0.068;
        const embTopDy = 0.032;
        const embToeDy = -0.044;
        const railTopDy = embTopDy + 0.040;

        // 1. 立体梯形道砟路基（每采样点 4 顶点：左脚、左肩、右肩、右脚）
        const positions = [];
        const uvs = [];
        const statuses = [];
        const flowDirs = [];
        const factionColors = [];
        const slopeShades = [];
        const indices = [];

        // 2. 物理隆起双列立体工字钢轨（每采样点 8 顶点：左轨 4 点 + 右轨 4 点）
        const railPos = [];
        const railUvs = [];
        const railStatuses = [];
        const railColors = [];
        const railFaces = [];
        const railIndices = [];

        const linkRecords = [];
        const hexEdgeRecords = [];
        const seenHexEdges = new Set();
        const railTileDegree = new Map();

        let vCursor = 0;
        let rCursor = 0;

        const appendRibbonSamples = (pts) => {
            const nPts = pts.length;
            const startVert = vCursor;
            const railStartVert = rCursor;
            for (let s = 0; s < nPts; s += 1) {
                const prev = pts[Math.max(0, s - 1)];
                const next = pts[Math.min(nPts - 1, s + 1)];
                let tx = next.wx - prev.wx;
                let tz = next.wz - prev.wz;
                const len = Math.hypot(tx, tz) || 1;
                tx /= len;
                tz /= len;
                const nx = -tz;
                const nz = tx;

                const cur = pts[s];
                // 4 顶点梯形立体道砟断面
                positions.push(
                    cur.wx + nx * halfWidth, cur.y + embToeDy, cur.wz + nz * halfWidth,
                    cur.wx + nx * topHalfW, cur.y + embTopDy, cur.wz + nz * topHalfW,
                    cur.wx - nx * topHalfW, cur.y + embTopDy, cur.wz - nz * topHalfW,
                    cur.wx - nx * halfWidth, cur.y + embToeDy, cur.wz - nz * halfWidth,
                );
                uvs.push(cur.t, 0.0, cur.t, 0.21, cur.t, 0.79, cur.t, 1.0);
                statuses.push(0, 0, 0, 0);
                flowDirs.push(1, 1, 1, 1);
                slopeShades.push(0.76, 1.04, 1.04, 0.72);
                factionColors.push(
                    0.4, 0.5, 0.6,
                    0.4, 0.5, 0.6,
                    0.4, 0.5, 0.6,
                    0.4, 0.5, 0.6,
                );

                if (s < nPts - 1) {
                    const b0 = startVert + s * 4;
                    const b1 = b0 + 4;
                    // 左斜坡、顶面、右斜坡（3 组四边形）
                    indices.push(
                        b0, b1, b0 + 1, b1, b1 + 1, b0 + 1,
                        b0 + 1, b1 + 1, b0 + 2, b1 + 1, b1 + 2, b0 + 2,
                        b0 + 2, b1 + 2, b0 + 3, b1 + 2, b1 + 3, b0 + 3,
                    );
                }
                vCursor += 4;

                // 物理双钢轨立体断面（左右各 4 顶点：外脚、外顶、内顶、内脚）
                for (let side = 0; side < 2; side += 1) {
                    const sign = side === 0 ? 1 : -1;
                    const cOff = sign * railCenterOff;
                    const oOff = cOff + sign * railHalfW;
                    const iOff = cOff - sign * railHalfW;
                    railPos.push(
                        cur.wx + nx * oOff, cur.y + embTopDy, cur.wz + nz * oOff,
                        cur.wx + nx * oOff, cur.y + railTopDy, cur.wz + nz * oOff,
                        cur.wx + nx * iOff, cur.y + railTopDy, cur.wz + nz * iOff,
                        cur.wx + nx * iOff, cur.y + embTopDy, cur.wz + nz * iOff,
                    );
                    railUvs.push(cur.t, 0, cur.t, 0.35, cur.t, 0.65, cur.t, 1);
                    railStatuses.push(0, 0, 0, 0);
                    railFaces.push(0.25, 1.0, 1.0, 0.25);
                    railColors.push(
                        0.4, 0.5, 0.6,
                        0.4, 0.5, 0.6,
                        0.4, 0.5, 0.6,
                        0.4, 0.5, 0.6,
                    );
                }
                if (s < nPts - 1) {
                    const rb0 = railStartVert + s * 8;
                    const rb1 = rb0 + 8;
                    for (let side = 0; side < 2; side += 1) {
                        const o0 = rb0 + side * 4;
                        const o1 = rb1 + side * 4;
                        railIndices.push(
                            o0, o1, o0 + 1, o1, o1 + 1, o0 + 1,
                            o0 + 1, o1 + 1, o0 + 2, o1 + 1, o1 + 2, o0 + 2,
                            o0 + 2, o1 + 2, o0 + 3, o1 + 2, o1 + 3, o0 + 2,
                        );
                    }
                }
                rCursor += 8;
            }
            return {
                startVert,
                vertCount: nPts * 4,
                railStartVert,
                railVertCount: nPts * 8,
            };
        };

        let validCorridors = 0;
        if (hasDynamicRailNet) {
            const dynEdges = Array.isArray(tacticalTiles.railEdges) ? tacticalTiles.railEdges : [];
            for (let i = 0; i < dynEdges.length; i += 1) {
                const edge = dynEdges[i];
                const sep = edge.indexOf('|');
                if (sep <= 0) continue;
                const aId = edge.slice(0, sep);
                const bId = edge.slice(sep + 1);
                const aTile = tilesById[aId];
                const bTile = tilesById[bId];
                if (!aTile || !bTile || aId === bId) continue;
                if (isImpassableObstacleTile(aTile) || isImpassableObstacleTile(bTile)) continue;
                const edgeKey = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
                if (seenHexEdges.has(edgeKey)) continue;
                seenHexEdges.add(edgeKey);
                railTileDegree.set(aId, (railTileDegree.get(aId) || 0) + 1);
                railTileDegree.set(bId, (railTileDegree.get(bId) || 0) + 1);

                const pts = buildHexRailWorldSamples([aId, bId], tilesById, tileElevById, regionElevById, sampleSurfaceElev);
                if (!pts || pts.length < 2) continue;
                const span = appendRibbonSamples(pts);
                hexEdgeRecords.push({
                    edgeKey,
                    aId,
                    bId,
                    fromStateId: aTile.stateId,
                    toStateId: bTile.stateId,
                    startVert: span.startVert,
                    vertCount: span.vertCount,
                    railStartVert: span.railStartVert,
                    railVertCount: span.railVertCount,
                });
                validCorridors += 1;
            }
            // 所有已建成铁路格（含单格新建起点站）都纳入枢纽道岔节点，建一格立即可见！
            Object.keys(tacticalTiles.railByTileId).forEach((tid) => {
                if (!railTileDegree.has(tid) && tilesById[tid]) {
                    railTileDegree.set(tid, 1);
                }
            });
        } else {
            rails.forEach((link) => {
                const from = regionsById[link?.fromId];
                const to = regionsById[link?.toId];
                if (!from || !to || from.id === to.id) return;
                validCorridors += 1;

                // 六角格模式：按唯一共享六角格边去重构建丝带，根除多条干线共线时的 Z-fighting 闪烁与过曝
                if (tilesById && Array.isArray(link?.tilePath) && link.tilePath.length >= 2) {
                    for (let k = 0; k < link.tilePath.length - 1; k += 1) {
                        const aId = link.tilePath[k];
                        const bId = link.tilePath[k + 1];
                        const aTile = tilesById[aId];
                        const bTile = tilesById[bId];
                        if (!aTile || !bTile || aId === bId) continue;
                        if (isImpassableObstacleTile(aTile) || isImpassableObstacleTile(bTile)) continue;
                        const edgeKey = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
                        if (seenHexEdges.has(edgeKey)) continue;
                        seenHexEdges.add(edgeKey);
                        railTileDegree.set(aId, (railTileDegree.get(aId) || 0) + 1);
                        railTileDegree.set(bId, (railTileDegree.get(bId) || 0) + 1);

                        const pts = buildHexRailWorldSamples([aId, bId], tilesById, tileElevById, regionElevById, sampleSurfaceElev);
                        if (!pts || pts.length < 2) continue;
                        const span = appendRibbonSamples(pts);
                        hexEdgeRecords.push({
                            edgeKey,
                            aId,
                            bId,
                            fromStateId: aTile.stateId || from.id,
                            toStateId: bTile.stateId || to.id,
                            startVert: span.startVert,
                            vertCount: span.vertCount,
                            railStartVert: span.railStartVert,
                            railVertCount: span.railVertCount,
                        });
                    }
                    return;
                }

                const eFrom = (regionElevById[from.id] ?? LAND_SEAM_BASE_Y) + 0.068;
                const eTo = (regionElevById[to.id] ?? LAND_SEAM_BASE_Y) + 0.068;
                const pts = [];
                for (let s = 0; s <= RAIL_SUBDIVS; s += 1) {
                    const t = s / RAIL_SUBDIVS;
                    const px = from.planeX + (to.planeX - from.planeX) * t;
                    const py = from.planeY + (to.planeY - from.planeY) * t;
                    const sampled = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(px, py) : null;
                    const y = Number.isFinite(sampled) ? sampled + 0.068 : eFrom + (eTo - eFrom) * t;
                    const [wx, , wz] = planeToWorld(px, py, y);
                    pts.push({ t, wx, y, wz });
                }
                const span = appendRibbonSamples(pts);
                linkRecords.push({
                    fromId: from.id,
                    toId: to.id,
                    tilePath: null,
                    startVert: span.startVert,
                    vertCount: span.vertCount,
                    railStartVert: span.railStartVert,
                    railVertCount: span.railVertCount,
                });
            });
        }

        if (positions.length === 0 || indices.length === 0) return;

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setAttribute('aStatus', new THREE.Float32BufferAttribute(statuses, 1));
        geo.setAttribute('aFlowDir', new THREE.Float32BufferAttribute(flowDirs, 1));
        geo.setAttribute('aFactionColor', new THREE.Float32BufferAttribute(factionColors, 3));
        geo.setAttribute('aSlopeShade', new THREE.Float32BufferAttribute(slopeShades, 1));
        geo.setIndex(indices);
        geo.computeBoundingSphere();

        const mat = new THREE.ShaderMaterial({
            vertexShader: RAIL_VERT,
            fragmentShader: RAIL_FRAG,
            extensions: { derivatives: true },
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            uniforms: {
                uTime: { value: 0 },
                uIsDark: { value: theme?.key === 'dark_ops' ? 1 : 0 },
            },
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 3;
        mesh.frustumCulled = false;
        this.group.add(mesh);
        this.mesh = mesh;
        this.material = mat;

        // 物理隆起双列 3D 工字钢轨 Mesh
        if (railPos.length > 0 && railIndices.length > 0) {
            const rGeo = new THREE.BufferGeometry();
            rGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
            rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(railUvs, 2));
            rGeo.setAttribute('aStatus', new THREE.Float32BufferAttribute(railStatuses, 1));
            rGeo.setAttribute('aFactionColor', new THREE.Float32BufferAttribute(railColors, 3));
            rGeo.setAttribute('aRailFace', new THREE.Float32BufferAttribute(railFaces, 1));
            rGeo.setIndex(railIndices);
            rGeo.computeBoundingSphere();

            const rMat = new THREE.ShaderMaterial({
                vertexShader: STEEL_RAIL_VERT,
                fragmentShader: STEEL_RAIL_FRAG,
                transparent: true,
                depthWrite: true,
                side: THREE.DoubleSide,
                uniforms: {
                    uTime: { value: 0 },
                    uIsDark: { value: theme?.key === 'dark_ops' ? 1 : 0 },
                },
            });
            const rMesh = new THREE.Mesh(rGeo, rMat);
            rMesh.renderOrder = 4;
            rMesh.frustumCulled = false;
            this.group.add(rMesh);
            this.steelRailsMesh = rMesh;
            this.steelRailsMaterial = rMat;
        }

        this.linkRecords = linkRecords;
        this.hexEdgeRecords = hexEdgeRecords;
        this.lastSegmentCount = validCorridors;

        // 精致铁路道岔转盘与信号臂柱（仅在 >= 2 条轨段汇合枢纽处绘制）
        if (tilesById && railTileDegree.size > 0) {
            const hubTiles = [];
            railTileDegree.forEach((deg, tid) => {
                const tile = tilesById[tid];
                if (tile && deg >= 2) hubTiles.push(tile);
            });
            if (hubTiles.length > 0) {
                const nodeGeo = buildJunctionTurntableGeo(halfWidth);
                const nodeMat = new THREE.MeshStandardMaterial({
                    color: theme?.key === 'dark_ops' ? 0x475569 : 0x625a4e,
                    roughness: 0.68,
                    metalness: 0.34,
                    flatShading: true,
                });
                const nodeMesh = new THREE.InstancedMesh(nodeGeo, nodeMat, hubTiles.length);
                const dummy = new THREE.Object3D();
                hubTiles.forEach((tile, i) => {
                    const y = (tileElevById?.[tile.id] ?? regionElevById?.[tile.stateId] ?? LAND_SEAM_BASE_Y) + 0.068;
                    const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, y);
                    dummy.position.set(wx, y, wz);
                    dummy.rotation.set(0, (i * 0.55) % Math.PI, 0);
                    const sc = tile.isHub ? 1.06 : 0.88;
                    dummy.scale.set(sc, 1, sc);
                    dummy.updateMatrix();
                    nodeMesh.setMatrixAt(i, dummy.matrix);
                });
                nodeMesh.instanceMatrix.needsUpdate = true;
                nodeMesh.renderOrder = 4;
                this.group.add(nodeMesh);
                this.hubNodesMesh = nodeMesh;
            }
        }
    }

    sync({
        campaignMap,
        territories = {},
        factions = {},
        sandbox = {},
        tacticalTiles = null,
        regionElevById = {},
        tileElevById = {},
        sampleSurfaceElev = null,
        theme,
        elapsedSec = 0,
        enabled = true,
    }) {
        this.group.visible = Boolean(enabled);
        if (!campaignMap?.regionsById) {
            return 0;
        }

        const dynRailRev = tacticalTiles?.railByTileId
            ? `${tacticalTiles.railRevision ?? 0}|${tacticalTiles.railEdges?.length ?? 0}|${Object.keys(tacticalTiles.railByTileId).length}`
            : 'static';
        const worldKey = `${campaignMap.seed || 'none'}|${campaignMap.rails?.length || 0}|${campaignMap.tileCount || 0}|${campaignMap.railTileEdgeKeys?.length || 0}|${dynRailRev}`;
        if (worldKey !== this.lastWorldKey) {
            this.lastWorldKey = worldKey;
            this.lastStateSignature = '';
            this._rebuildGeometry({ campaignMap, tacticalTiles, regionElevById, tileElevById, sampleSurfaceElev, theme });
        }

        if (!this.mesh || !this.material) {
            return 0;
        }

        this.material.uniforms.uTime.value = elapsedSec;
        this.material.uniforms.uIsDark.value = theme?.key === 'dark_ops' ? 1 : 0;
        if (this.steelRailsMaterial) {
            this.steelRailsMaterial.uniforms.uTime.value = elapsedSec;
            this.steelRailsMaterial.uniforms.uIsDark.value = theme?.key === 'dark_ops' ? 1 : 0;
        }

        const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
        const themeKey = theme?.key || '';
        const tilesKey = tacticalTiles
            ? `${tacticalTiles.ownerRevision ?? tacticalTiles.revision ?? 0}|${tacticalTiles.railRevision ?? 0}|${Object.keys(tacticalTiles.combatByTileId || {}).length}|${tacticalTiles.encircledTileIds?.length || 0}`
            : '';
        if (
            this._lastTerritoriesRef === territories
            && this._lastOccRef === occByTerritory
            && this._lastThemeKey === themeKey
            && this._lastTilesKey === tilesKey
            && this.lastStateSignature !== ''
        ) {
            return this.lastSegmentCount;
        }
        this._lastTerritoriesRef = territories;
        this._lastOccRef = occByTerritory;
        this._lastThemeKey = themeKey;
        this._lastTilesKey = tilesKey;

        const statusAttr = this.mesh.geometry.getAttribute('aStatus');
        const dirAttr = this.mesh.geometry.getAttribute('aFlowDir');
        const colorAttr = this.mesh.geometry.getAttribute('aFactionColor');
        const statusArr = statusAttr.array;
        const dirArr = dirAttr.array;
        const colorArr = colorAttr.array;

        const rStatusAttr = this.steelRailsMesh?.geometry?.getAttribute?.('aStatus') || null;
        const rColorAttr = this.steelRailsMesh?.geometry?.getAttribute?.('aFactionColor') || null;
        const rStatusArr = rStatusAttr?.array || null;
        const rColorArr = rColorAttr?.array || null;

        const encircledSet = tacticalTiles?.encircledTileIds?.length
            ? new Set(tacticalTiles.encircledTileIds)
            : null;
        const sigParts = [];

        const applyRecord = (rec, info) => {
            const hex = (info.ownerId && factions?.[info.ownerId]?.color) || '#38bdf8';
            const [cr, cg, cb] = parseHexRgb255(hex);
            const nr = cr / 255;
            const ng = cg / 255;
            const nb = cb / 255;

            sigParts.push(`${info.status}:${info.flowDir}:${hex}`);

            const endVert = rec.startVert + rec.vertCount;
            for (let v = rec.startVert; v < endVert; v += 1) {
                statusArr[v] = info.status;
                dirArr[v] = info.flowDir;
                const c3 = v * 3;
                colorArr[c3] = nr;
                colorArr[c3 + 1] = ng;
                colorArr[c3 + 2] = nb;
            }
            if (rStatusArr && rColorArr && Number.isFinite(rec.railStartVert) && rec.railVertCount > 0) {
                const rEnd = rec.railStartVert + rec.railVertCount;
                for (let rv = rec.railStartVert; rv < rEnd; rv += 1) {
                    rStatusArr[rv] = info.status;
                    const rc3 = rv * 3;
                    rColorArr[rc3] = nr;
                    rColorArr[rc3 + 1] = ng;
                    rColorArr[rc3 + 2] = nb;
                }
            }
        };

        for (let i = 0; i < this.hexEdgeRecords.length; i += 1) {
            const rec = this.hexEdgeRecords[i];
            applyRecord(rec, classifyHexEdgeStatus(rec, territories, tacticalTiles, occByTerritory, encircledSet));
        }
        for (let i = 0; i < this.linkRecords.length; i += 1) {
            const rec = this.linkRecords[i];
            applyRecord(rec, classifyHexRailCorridorStatus(rec, territories, tacticalTiles, occByTerritory));
        }

        const nextSig = sigParts.join('|');
        if (nextSig !== this.lastStateSignature) {
            this.lastStateSignature = nextSig;
            statusAttr.needsUpdate = true;
            dirAttr.needsUpdate = true;
            colorAttr.needsUpdate = true;
            if (rStatusAttr) rStatusAttr.needsUpdate = true;
            if (rColorAttr) rColorAttr.needsUpdate = true;
        }

        return this.lastSegmentCount;
    }

    dispose() {
        this._disposeMesh();
    }
}
