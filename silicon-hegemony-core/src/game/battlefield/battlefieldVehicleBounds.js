import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../sovereignty/worldSiteCatalog.js';
import { metresToWorld } from '../physicalScale.js';
import { sampleRailTrail } from './navigation/routeGeometry.js';
import { getRoadTroopProfile } from './logistics/roadTroopProfiles.js';
import { ROAD_WHEELS } from './logistics/roadLoadingLayout.js';

export const VEHICLE_ALTITUDE_WORLD_SCALE = 88;
export const AIRCRAFT_BODY_PROJECTILE_OFFSET_Z = (0.14 - 0.09) / VEHICLE_ALTITUDE_WORLD_SCALE;
export const GROUNDED_AIRCRAFT_ALTITUDE = 0.0005;
export const CONVOY_WAGON_SPACING = 0.68;
export const CONVOY_WAGON_SCALE = 0.96;
export const ROAD_TRUCK_SCALE = metresToWorld(6) / 0.845;
const ROAD_CART_SCALE = metresToWorld(4.6) / 2.1483;
export const ROAD_TRUCK_WHEEL_RADIUS = ROAD_WHEELS.truck.radius * ROAD_TRUCK_SCALE;
export const ROAD_TRUCK_AXLE_DISTANCE = ROAD_WHEELS.truck.axleZ[0] - ROAD_WHEELS.truck.axleZ[2];
export const RAIL_BODY_WIDTH_FACTOR = 0.47;
export const RAIL_BODY_HEIGHT_FACTOR = 0.58;
export const RAIL_GAUGE_WORLD = metresToWorld(1.435);
export const RAIL_HEAD_WORLD = metresToWorld(0.38);

// 原始模型局部坐标，+Z 指向车头或机头。尺寸来自 WebGL 程序化资产的实体网格。
const TRUCK = [0.188, -0.370, 0.475];
const CART = [0.425, -0.800, 1.348];
const LOCOMOTIVE = [0.170, -0.370, 0.380];
const WAGON = [0.130, -0.295, 0.295];
const WOODEN_FERRY = [[-0.499, -0.238], [-0.16, -0.62], [-0.02, -0.74], [0.02, -0.74], [0.16, -0.62],
    [0.499, -0.238], [0.499, 0.238], [0, 0.72], [-0.499, 0.238]];
const MODERN_FERRY = [[-0.36, -0.64], [-0.24, -0.78], [0.24, -0.78], [0.36, -0.64],
    [0.36, 0.54], [0.16, 0.833], [-0.16, 0.833], [-0.36, 0.54]];

// 机身和尾翼分别建包围盒，机翼投影沿后掠边缘裁切。
const TRANSPORT_PARTS = [
    [0.150, -0.115, 0.160, -0.717, 0.631],
    [0.340, 0.100, 0.389, -0.690, -0.407],
];
const DRONE_PARTS = [
    [0.070, -0.089, 0.105, -0.482, 0.551],
    [0.150, 0.000, 0.159, -0.485, -0.265],
];
const TRANSPORT_WING = {
    low: 0.001,
    high: 0.217,
    outline: [[-0.786, -0.156], [-0.74, -0.18], [0.74, -0.18], [0.786, -0.156], [0.786, -0.045],
        [0.78, -0.02], [0.585, 0.183], [0.369, 0.253], [-0.369, 0.253], [-0.585, 0.183], [-0.78, -0.02], [-0.786, -0.045]],
};
const DRONE_WING = {
    low: -0.047,
    high: 0.030,
    outline: [[-0.72, -0.1], [-0.703, -0.181], [-0.68, -0.2], [0.68, -0.2], [0.703, -0.181], [0.72, -0.1],
        [0.273, 0.09], [0.07, 0.14], [-0.07, 0.14], [-0.273, 0.09]],
};

export function getConvoyCargoScale(cargoScale) {
    return Math.max(0.5, Math.min(2.2, Number(cargoScale) || 1));
}

export function getConvoyWagonCount(cargoScale) {
    return Math.max(1, Math.min(3, Math.round(getConvoyCargoScale(cargoScale) * 1.35)));
}

const AIR_CONVOY_CLIMB_FRACTION = 0.28;

function getAirConvoyProgress(convoy) {
    if (Number.isFinite(convoy.flightProgress)) return Math.max(0, Math.min(1, convoy.flightProgress));
    const returnLeg = convoy.status === 'returning';
    const originX = (returnLeg ? convoy.returnOriginX : convoy.originX) ?? convoy.originX ?? 0;
    const originY = (returnLeg ? convoy.returnOriginY : convoy.originY) ?? convoy.originY ?? 0;
    const targetX = convoy.targetX ?? 0;
    const targetY = convoy.targetY ?? 0;
    const totalD = Math.max(0.01, Math.hypot(targetX - originX, targetY - originY));
    const remD = Math.hypot(targetX - (convoy.x ?? 0), targetY - (convoy.y ?? 0));
    return Math.max(0, Math.min(1, 1 - remD / totalD));
}

export function getAirConvoyAltitude(convoy) {
    if (Number.isFinite(convoy.z)) return convoy.z;
    const progress = getAirConvoyProgress(convoy);
    const climb = Math.min(1, Math.min(progress, 1 - progress) / AIR_CONVOY_CLIMB_FRACTION);
    return 0.002 + 0.034 * (1 - Math.cos(climb * Math.PI)) / 2;
}

export function getAirConvoyPitch(convoy) {
    if (Number.isFinite(convoy.pitch)) return convoy.pitch;
    if (Number.isFinite(convoy.z)) return 0;
    const progress = getAirConvoyProgress(convoy);
    if (progress < AIR_CONVOY_CLIMB_FRACTION) {
        return -0.54 * Math.sin(((progress / AIR_CONVOY_CLIMB_FRACTION) ** 0.72) * Math.PI);
    }
    if (progress > 1 - AIR_CONVOY_CLIMB_FRACTION) {
        const descent = 1 - (1 - progress) / AIR_CONVOY_CLIMB_FRACTION;
        return 0.48 * Math.sin((descent ** 0.85) * Math.PI);
    }
    return 0;
}

export function getAirConvoyBodyScale() {
    return metresToWorld(32) / 1.3482;
}

export function getAircraftGroundedBodyOffset(z = GROUNDED_AIRCRAFT_ALTITUDE) {
    const clearance = 0.173 * getAirConvoyBodyScale();
    return clearance + Math.max(0, z - GROUNDED_AIRCRAFT_ALTITUDE) * VEHICLE_ALTITUDE_WORLD_SCALE;
}

export function getStrikeAircraftBodyScale(sortie) {
    const silicon = sortie.kind === 'silicon_ucav' || (sortie.eraIndex ?? 3) >= 4;
    return metresToWorld(silicon ? 10 : 8) / 1.0332;
}

export function getSurfaceConvoyBodyScale(convoy, eraIndex = convoy.eraIndex ?? 3) {
    if (convoy.mode === 'sea') return eraIndex <= 1 ? metresToWorld(8.4) / 1.46 : metresToWorld(32) / 1.6121;
    if (convoy.mode === 'rail') return metresToWorld(14.4) / 0.75;
    if (convoy.purpose === 'road_troops') return getRoadTroopProfile(eraIndex).scale;
    return eraIndex <= 1 ? ROAD_CART_SCALE : ROAD_TRUCK_SCALE;
}

function getRoadBodyProfile([width, stern, bow], scale) {
    const length = bow - stern;
    const centers = [stern + width * 0.5, stern + length / 3, bow - length / 3, bow - width * 0.5];
    const spacing = Math.max(width, length / 3);
    return Object.freeze({
        radius: Math.hypot(width, spacing / 2) * scale,
        centers: Object.freeze(centers.map((z) => z * scale)),
        clearance: Math.hypot(width, Math.max(bow, -stern)) * scale,
    });
}

const ROAD_CART_BODY = getRoadBodyProfile(CART, ROAD_CART_SCALE);
const ROAD_TRUCK_BODY = getRoadBodyProfile(TRUCK, ROAD_TRUCK_SCALE);
const ROAD_TROOP_BODIES = Array.from({ length: 5 }, (_, era) => getRoadBodyProfile(era <= 1 ? CART : TRUCK, getRoadTroopProfile(era).scale));

export function getRoadConvoySweptBody(convoy) {
    if (convoy.purpose === 'road_troops') return ROAD_TROOP_BODIES[convoy.eraIndex] ?? ROAD_TROOP_BODIES[3];
    return convoy.eraIndex <= 1 ? ROAD_CART_BODY : ROAD_TRUCK_BODY;
}

export function getRoadConvoyClearance(convoy) {
    return getRoadConvoySweptBody(convoy).clearance;
}

function enterAxis(from, to, min, max) {
    if (from === to) return from >= min && from <= max ? 0 : Infinity;
    return ((to > from ? min : max) - from) / (to - from);
}

function leaveAxis(from, to, min, max) {
    if (from === to) return from >= min && from <= max ? 1 : -Infinity;
    return ((to > from ? max : min) - from) / (to - from);
}

function enterFootprint(ax, az, bx, bz, [halfWidth, stern, bow], lengthScale = 1, centerZ = 0) {
    const minX = -halfWidth * lengthScale;
    const maxX = halfWidth * lengthScale;
    const minZ = stern * lengthScale + centerZ;
    const maxZ = bow * lengthScale + centerZ;
    const enter = Math.max(0, enterAxis(ax, bx, minX, maxX), enterAxis(az, bz, minZ, maxZ));
    const leave = Math.min(1, leaveAxis(ax, bx, minX, maxX), leaveAxis(az, bz, minZ, maxZ));
    return enter <= leave ? enter : Infinity;
}

function enterConvexFootprint(ax, az, bx, bz, points, near = 0, far = 1) {
    if (near > far) return Infinity;
    const dx = bx - ax;
    const dz = bz - az;
    for (let index = 0; index < points.length; index += 1) {
        const [x, z] = points[index];
        const [nextX, nextZ] = points[(index + 1) % points.length];
        const edgeX = nextX - x;
        const edgeZ = nextZ - z;
        const start = edgeX * (az - z) - edgeZ * (ax - x);
        const travel = edgeX * dz - edgeZ * dx;
        if (Math.abs(travel) < 1e-10) {
            if (start < 0) return Infinity;
            continue;
        }
        const hitAt = -start / travel;
        if (travel > 0) near = Math.max(near, hitAt);
        else far = Math.min(far, hitAt);
        if (near > far) return Infinity;
    }
    return near;
}

/** 相对车队的直瞄弹段扫掠，保留炮弹爆炸的独立范围。 */
export function intersectSurfaceConvoy(convoy, eraIndex, fromX, fromY, toX, toY) {
    const ax = (fromX - convoy.x) * SANDTABLE_WORLD_W;
    const az = (fromY - convoy.y) * SANDTABLE_WORLD_H;
    const bx = (toX - convoy.x) * SANDTABLE_WORLD_W;
    const bz = (toY - convoy.y) * SANDTABLE_WORLD_H;
    const scale = getSurfaceConvoyBodyScale(convoy, eraIndex);
    const extent = scale * (convoy.mode === 'rail' ? 2.61 : 1.45);
    if ((ax > extent && bx > extent) || (ax < -extent && bx < -extent)
        || (az > extent && bz > extent) || (az < -extent && bz < -extent)) return Infinity;
    const cos = Math.cos(convoy.yaw || 0);
    const sin = Math.sin(convoy.yaw || 0);
    const widthScale = convoy.mode === 'rail' ? scale * RAIL_BODY_WIDTH_FACTOR : scale;
    const fromSide = (ax * cos - az * sin) / widthScale;
    const fromFore = (ax * sin + az * cos) / scale;
    const toSide = (bx * cos - bz * sin) / widthScale;
    const toFore = (bx * sin + bz * cos) / scale;
    if (convoy.mode === 'rail') {
        let firstHit = enterFootprint(fromSide, fromFore, toSide, toFore, LOCOMOTIVE);
        const cars = getConvoyWagonCount(convoy.cargoScale);
        for (let i = 1; i <= cars; i += 1) {
            const [x, y, yaw] = sampleRailTrail(convoy, convoy.x, convoy.y, convoy.yaw || 0, i * CONVOY_WAGON_SPACING * scale);
            const dx = (x - convoy.x) * SANDTABLE_WORLD_W;
            const dz = (y - convoy.y) * SANDTABLE_WORLD_H;
            const cos = Math.cos(yaw);
            const sin = Math.sin(yaw);
            const wagonAx = ax - dx;
            const wagonAz = az - dz;
            const wagonBx = bx - dx;
            const wagonBz = bz - dz;
            firstHit = Math.min(firstHit, enterFootprint(
                (wagonAx * cos - wagonAz * sin) / widthScale, (wagonAx * sin + wagonAz * cos) / scale,
                (wagonBx * cos - wagonBz * sin) / widthScale, (wagonBx * sin + wagonBz * cos) / scale,
                WAGON, CONVOY_WAGON_SCALE,
            ));
        }
        return firstHit;
    }
    if (convoy.mode === 'sea') {
        const outline = eraIndex <= 1 ? WOODEN_FERRY : MODERN_FERRY;
        return enterConvexFootprint(fromSide, fromFore, toSide, toFore, outline);
    }
    return enterFootprint(fromSide, fromFore, toSide, toFore, eraIndex <= 1 ? CART : TRUCK);
}

/** 把空中直射弹段逆变换到机体 YXZ 旋转的局部坐标，返回最先接触机体的位置参数。 */
export function intersectAircraftBody(aircraft, altitude, fromX, fromY, fromZ, toX, toY, toZ) {
    const transport = aircraft.mode === 'air';
    const parts = transport ? TRANSPORT_PARTS : DRONE_PARTS;
    const bodyScale = transport ? getAirConvoyBodyScale() : getStrikeAircraftBodyScale(aircraft);
    const yawCos = Math.cos(aircraft.yaw || 0);
    const yawSin = Math.sin(aircraft.yaw || 0);
    const pitch = transport ? getAirConvoyPitch(aircraft) : (aircraft.pitch || 0);
    const pitchCos = Math.cos(pitch);
    const pitchSin = Math.sin(pitch);
    const rollCos = Math.cos(aircraft.roll || 0);
    const rollSin = Math.sin(aircraft.roll || 0);
    const ax = (fromX - aircraft.x) * SANDTABLE_WORLD_W / bodyScale;
    const az = (fromY - aircraft.y) * SANDTABLE_WORLD_H / bodyScale;
    const bodyAltitude = transport
        ? getAircraftGroundedBodyOffset(altitude) / VEHICLE_ALTITUDE_WORLD_SCALE
        : Math.max(0.002, altitude) + AIRCRAFT_BODY_PROJECTILE_OFFSET_Z;
    const ay = (fromZ - bodyAltitude) * VEHICLE_ALTITUDE_WORLD_SCALE / bodyScale;
    const bx = (toX - aircraft.x) * SANDTABLE_WORLD_W / bodyScale;
    const bz = (toY - aircraft.y) * SANDTABLE_WORLD_H / bodyScale;
    const by = (toZ - bodyAltitude) * VEHICLE_ALTITUDE_WORLD_SCALE / bodyScale;
    const aSide = ax * yawCos - az * yawSin;
    const aFore = ax * yawSin + az * yawCos;
    const aUp = ay * pitchCos + aFore * pitchSin;
    const bSide = bx * yawCos - bz * yawSin;
    const bFore = bx * yawSin + bz * yawCos;
    const bUp = by * pitchCos + bFore * pitchSin;
    const x0 = aSide * rollCos + aUp * rollSin;
    const y0 = aUp * rollCos - aSide * rollSin;
    const z0 = aFore * pitchCos - ay * pitchSin;
    const x1 = bSide * rollCos + bUp * rollSin;
    const y1 = bUp * rollCos - bSide * rollSin;
    const z1 = bFore * pitchCos - by * pitchSin;
    const wing = transport ? TRANSPORT_WING : DRONE_WING;
    let firstHit = enterConvexFootprint(x0, z0, x1, z1, wing.outline,
        Math.max(0, enterAxis(y0, y1, wing.low, wing.high)),
        Math.min(1, leaveAxis(y0, y1, wing.low, wing.high)));
    for (const [halfWidth, low, high, stern, bow] of parts) {
        const enter = Math.max(0, enterAxis(x0, x1, -halfWidth, halfWidth), enterAxis(y0, y1, low, high), enterAxis(z0, z1, stern, bow));
        const leave = Math.min(1, leaveAxis(x0, x1, -halfWidth, halfWidth), leaveAxis(y0, y1, low, high), leaveAxis(z0, z1, stern, bow));
        if (enter <= leave) firstHit = Math.min(firstHit, enter);
    }
    return firstHit;
}
