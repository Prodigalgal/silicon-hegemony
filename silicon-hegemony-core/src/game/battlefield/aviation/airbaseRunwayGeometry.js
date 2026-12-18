/**
 * @file airbaseRunwayGeometry.js
 * @description 从机场的实体跑道计算起飞、进近、接地与滑停坐标。
 */

import { getAirfieldRunwayFootprint, getSiteModelScale, getSiteModelYaw } from '../../sovereignty/worldSiteGeometry.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '../../physicalScale.js';

export const AIRBASE_RUNWAY_LOCAL_Z = 0.08;
export const AIRBASE_RUNWAY_HALF_LEN = 0.66;
export const AIRBASE_RUNWAY_HALF_WIDTH = 0.17;
export const AIRBASE_RUNWAY_TOUCHDOWN_LOCAL_X = 0.46;
export const AIRBASE_RUNWAY_ROLLOUT_LOCAL_X = 0.44;
export const AIRBASE_APPROACH_FIX_WORLD_DIST = 4.8;
export const AIRBASE_LIFTOFF_WORLD_DIST = 2.4;

function clampPlaneCoord(v) {
    return Math.max(0.012, Math.min(0.988, v));
}

/**
 * 计算从 (ax, ay) 指向 (bx, by) 的 3D 世界空间航向角（严格对应 Three.js +Z 机头与 rotation.y = yaw）。
 */
export function computeWorldHeadingYaw(ax, ay, bx, by, fallbackYaw = 0) {
    const dWx = (bx - ax) * SANDTABLE_WORLD_W;
    const dWz = (by - ay) * SANDTABLE_WORLD_H;
    if (dWx * dWx + dWz * dWz < 1e-10) return fallbackYaw;
    return Math.atan2(dWx, dWz);
}

/**
 * 将机场局部坐标 (localX, localZ) 精确映射到归一化战役平面 [0..1]×[0..1]。
 */
export function airbaseLocalToPlane(airbaseSite, campaignMap, localX, localZ = AIRBASE_RUNWAY_LOCAL_Z) {
    const scale = getSiteModelScale(airbaseSite);
    const rotY = getSiteModelYaw(airbaseSite, campaignMap);
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const wxOff = (cos * localX + sin * localZ) * scale;
    const wzOff = (-sin * localX + cos * localZ) * scale;
    return [
        clampPlaneCoord(airbaseSite.planeX + wxOff / SANDTABLE_WORLD_W),
        clampPlaneCoord(airbaseSite.planeY + wzOff / SANDTABLE_WORLD_H),
    ];
}

function runwayFrame(site, campaignMap) {
    const runway = getAirfieldRunwayFootprint(site);
    const scale = Math.max(0.24, getSiteModelScale(site));
    const rotY = runway ? site.runway.yaw : getSiteModelYaw(site, campaignMap);
    return {
        runway, scale, rotY, cos: Math.cos(rotY), sin: Math.sin(rotY),
        x: runway?.x ?? site.planeX,
        y: runway?.y ?? site.planeY,
        halfLength: runway ? site.runway.length * 0.5 : AIRBASE_RUNWAY_HALF_LEN * scale,
        halfWidth: runway ? site.runway.width * 0.5 : AIRBASE_RUNWAY_HALF_WIDTH * scale,
        centerZ: runway ? 0 : AIRBASE_RUNWAY_LOCAL_Z * scale,
    };
}

/**
 * 根据飞机当前位置/目标方向，为指定空军基地生成严格沿跑道中线的起飞或降落航线计划。
 * - forTakeoff = false（降落）：自动选择离来机较近的一端跑道入口，规划
 *   `approachFix（进近对正点） -> touchdownPt（跑道端头接地点） -> rolloutStopPt（跑道滑停点）`；
 * - forTakeoff = true（起飞）：自动选择顺向目标一端，规划
 *   `startPt（跑道起点） -> rolloutStopPt（拉起端） -> liftoffPt（跑道延长线爬升点）`。
 */
export function computeAirbaseRunwayPlan(airbaseSite, campaignMap, refPlaneX, refPlaneY, {
    forTakeoff = false,
    lateralOffsetLocalZ = 0,
    approachWorldDist = AIRBASE_APPROACH_FIX_WORLD_DIST,
    liftoffWorldDist = AIRBASE_LIFTOFF_WORLD_DIST,
} = {}) {
    if (!airbaseSite) return null;
    const { runway, scale, rotY, cos, sin, x, y, halfLength, centerZ } = runwayFrame(airbaseSite, campaignMap);

    // 机场局部 +X 跑道主轴在 3D 世界 XZ 中的单位方向向量
    const axisWx = cos;
    const axisWz = -sin;
    const refDxW = ((Number.isFinite(refPlaneX) ? refPlaneX : x) - x) * SANDTABLE_WORLD_W;
    const refDzW = ((Number.isFinite(refPlaneY) ? refPlaneY : y) - y) * SANDTABLE_WORLD_H;
    const dot = refDxW * axisWx + refDzW * axisWz;

    // 降落时从较近端飞向较远端；起飞时顺目标方向沿跑道加速离地
    const dirSign = forTakeoff
        ? (dot >= 0 ? 1 : -1)
        : (dot >= 0 ? -1 : 1);

    const lz = centerZ + Math.max(-0.08, Math.min(0.08, lateralOffsetLocalZ)) * scale;
    const toPlane = (lx) => {
        const wxOff = cos * lx + sin * lz;
        const wzOff = -sin * lx + cos * lz;
        return [
            clampPlaneCoord(x + wxOff / SANDTABLE_WORLD_W),
            clampPlaneCoord(y + wzOff / SANDTABLE_WORLD_H),
        ];
    };

    const entryLocalX = -dirSign * (runway ? halfLength - metresToWorld(forTakeoff ? 19 : 24) : AIRBASE_RUNWAY_TOUCHDOWN_LOCAL_X * scale);
    const exitLocalX = dirSign * (runway
        ? (forTakeoff ? halfLength - metresToWorld(12) : halfLength * 0.30)
        : AIRBASE_RUNWAY_ROLLOUT_LOCAL_X * scale);
    const approachFix = toPlane(-dirSign * (halfLength + approachWorldDist));
    const thresholdPt = toPlane(-dirSign * halfLength);
    const touchdownPt = toPlane(entryLocalX);
    const centerPt = toPlane(0);
    const rolloutStopPt = toPlane(exitLocalX);
    const liftoffPt = toPlane(dirSign * (halfLength + liftoffWorldDist));
    const runwayHeadingWorldYaw = Math.atan2(dirSign * axisWx, dirSign * axisWz);
    const trackLength = halfLength + liftoffWorldDist - entryLocalX * dirSign;
    const rotateAt = halfLength - metresToWorld(33);

    return {
        airbaseSiteId: airbaseSite.id,
        scale,
        rotY,
        dirSign,
        runwayHeadingWorldYaw,
        approachFix,
        thresholdPt,
        touchdownPt,
        centerPt,
        rolloutStopPt,
        liftoffPt,
        startPt: touchdownPt,
        rotationProgress: runway && forTakeoff ? Math.max(0.54, Math.min(0.79, (rotateAt - entryLocalX * dirSign) / trackLength)) : 0.34,
    };
}

/**
 * 计算任意平面点 (px, py) 到指定空军基地跑道中心线段（世界坐标）的垂直偏离距离与是否处于跑道沥青区域内。
 */
export function measurePointOnAirbaseRunway(airbaseSite, campaignMap, px, py) {
    if (!airbaseSite) return { lateralWorld: Infinity, alongWorld: Infinity, onRunwayTarmac: false };
    const { runway, scale, cos, sin, x, y, halfLength, halfWidth, centerZ } = runwayFrame(airbaseSite, campaignMap);
    const dxW = (px - x) * SANDTABLE_WORLD_W;
    const dzW = (py - y) * SANDTABLE_WORLD_H;
    const along = cos * dxW - sin * dzW;
    const lateral = sin * dxW + cos * dzW;
    const lateralWorld = Math.abs(lateral - centerZ);
    const alongOvershootWorld = Math.max(0, Math.abs(along) - halfLength);
    const onRunwayTarmac = alongOvershootWorld <= (runway ? 1e-7 : 0.08 * scale)
        && lateralWorld <= halfWidth + (runway ? 1e-7 : 0.06 * scale);
    return {
        localX: along / scale,
        localZ: lateral / scale,
        lateralWorld,
        alongOvershootWorld,
        onRunwayTarmac,
    };
}
