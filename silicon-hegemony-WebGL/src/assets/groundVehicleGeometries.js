import { bindVehicle } from './rig/bindVehicle.js';
import { makeArmoredWheel, makeTrackedUndercarriage } from './voxelPrimitiveBuilder.js';
import { accessJoint, barrelJoint, radarJoint, sideCabinDoor, turretJoint } from './rig/vehicleJoints.js';

/**
 * 2. 主战体素坦克（厚实履带+滚动负重轮 dark + 倾斜装甲车体 hull + 独立 360° 旋转炮塔与主炮管 accent！）
 */
export function createVoxelTankBundle(presentation) {
    const roadZ = [0.38, 0.13, -0.13, -0.38];
    const turret = [0, 0.44, -0.04];
    const barrel = barrelJoint(turret, [0, 0.58, 0.22], 0, 0.13);
    const hatch = accessJoint([0.12, 0.716, -0.184], -1.48, { axis: 'x', turret });
    return bindVehicle({
        hull: [
            { x: 0, y: 0.30, z: 0, w: 0.72, h: 0.28, d: 1.06 }, // 主装甲车体
            { x: 0, y: 0.39, z: 0.44, w: 0.62, h: 0.11, d: 0.22, rx: 0.28 }, // 倾斜首上装甲
        ],
        accent: [
            { x: 0, y: 0.56, z: -0.04, w: 0.54, h: 0.24, d: 0.58, ...turretJoint(turret) },
            { x: 0, y: 0.58, z: 0.48, w: 0.11, h: 0.10, d: 0.62, ...barrel },
            { x: 0.12, y: 0.705, z: -0.10, w: 0.19, h: 0.051, d: 0.19, ...turretJoint(turret) },
            { x: 0.12, y: 0.742, z: -0.10, w: 0.178, h: 0.026, d: 0.184, ...hatch },
            { x: 0.12, y: 0.765, z: -0.046, w: 0.068, h: 0.028, d: 0.018, ...hatch, decorative: true },
            { x: 0, y: 0.58, z: 0.80, w: 0.14, h: 0.13, d: 0.08, ...barrel, projectileSocket: 'front' },
        ],
        dark: [
            ...makeTrackedUndercarriage({ halfTrack: 0.38, width: 0.18, height: 0.16, radius: 0.12,
                rear: -0.44, front: 0.44, thickness: 0.020, roadZ, roadY: 0.14, roadRadius: 0.09 }),
            { x: 0, y: 0.46, z: -0.44, w: 0.46, h: 0.08, d: 0.16 }, // 引擎散热栅
        ],
    }, { era: 3, style: 'crawler' }, presentation);
}

/**
 * 3. 自行体素火炮（履带底盘+滚动负重轮 + 后置高仰角长管重炮）
 */
export function createVoxelArtilleryBundle(presentation) {
    const roadZ = [0.36, 0.12, -0.12, -0.36];
    const carriage = [0, 0.55, -0.18];
    const barrel = barrelJoint(carriage, [0, 0.54, -0.12], 0.46, 0.17, 0.72);
    return bindVehicle({
        hull: [
            { x: 0, y: 0.26, z: 0.02, w: 0.68, h: 0.22, d: 1.04 },
            { x: 0, y: 0.46, z: -0.18, w: 0.54, h: 0.24, d: 0.48 }, // 后置炮室
        ],
        accent: [
            { x: 0, y: 0.72, z: 0.24, w: 0.10, h: 0.10, d: 0.84, rx: -0.46, ...barrel, projectileSocket: 'front' },
            { x: 0, y: 0.81, z: 0.42, w: 0.132, h: 0.132, d: 0.19, rx: -0.46, ...barrel },
            ...sideCabinDoor(-0.275, 0.46, -0.16, 0.20, 0.23),
        ],
        dark: [
            ...makeTrackedUndercarriage({ halfTrack: 0.36, width: 0.16, height: 0.14, radius: 0.10,
                rear: -0.42, front: 0.46, thickness: 0.020, roadZ, roadY: 0.12, roadRadius: 0.08 }),
            { x: 0, y: 0.14, z: -0.58, w: 0.56, h: 0.16, d: 0.12 }, // 驻锄
        ],
    }, { era: 3, style: 'trackedBox' }, presentation);
}

/**
 * 4. 野战防空体素车（6×6 真实滚动越野轮组 + 双联高射炮 + 雷达天幕）
 */
export function createVoxelAaBundle(presentation) {
    const zAxles = [0.30, -0.02, -0.32];
    const turret = [0, 0.54, -0.18];
    const barrels = barrelJoint(turret, [0, 0.53, -0.12], 0.55, 0.06);
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeArmoredWheel(-0.31, 0.12, zAxles[i], { w: 0.11, r: 0.115, steer: i === 0 }),
            ...makeArmoredWheel(0.31, 0.12, zAxles[i], { w: 0.11, r: 0.115, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.26, z: 0, w: 0.58, h: 0.22, d: 0.96 },
            { x: 0, y: 0.44, z: 0.24, w: 0.50, h: 0.20, d: 0.30 }, // 驾驶室
            { x: 0, y: 0.46, z: -0.18, w: 0.42, h: 0.18, d: 0.38 }, // 防空炮座
        ],
        accent: [
            { x: 0, y: 0.68, z: -0.34, w: 0.34, h: 0.18, d: 0.06, rx: -0.25, ...radarJoint([0, 0.59, -0.34]) },
            { x: 0, y: 0.53, z: -0.18, w: 0.33, h: 0.11, d: 0.28, ...turretJoint(turret) },
            { x: -0.10, y: 0.64, z: 0.06, w: 0.06, h: 0.06, d: 0.52, rx: -0.55, ...barrels, projectileSocket: 'front' },
            { x: 0.10, y: 0.64, z: 0.06, w: 0.06, h: 0.06, d: 0.52, rx: -0.55, ...barrels, projectileSocket: 'front' },
            ...sideCabinDoor(-0.253, 0.44, 0.237, 0.165, 0.23),
        ],
        dark: wheels,
    }, { era: 3, style: 'truck', cab: 1 }, presentation);
}

/**
 * 19. 步兵战车 / 蒸汽装甲车 / 脉冲突击战车（CHARIOT 现代线：6×6 真实滚动越野装甲轮 + 独立 360° 快炮塔）
 */
export function createVoxelIfvBundle(presentation) {
    const zAxles = [0.30, -0.02, -0.34];
    const turret = [0, 0.465, 0.04];
    const ramp = accessJoint([0, 0.23, -0.495], -1.32, { axis: 'x' });
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeArmoredWheel(-0.34, 0.14, zAxles[i], { w: 0.13, r: 0.13, steer: i === 0 }),
            ...makeArmoredWheel(0.34, 0.14, zAxles[i], { w: 0.13, r: 0.13, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.32, z: -0.02, w: 0.64, h: 0.31, d: 0.96 }, // 倾斜高机动载员车体
            { x: 0, y: 0.38, z: 0.44, w: 0.56, h: 0.17, d: 0.22, rx: 0.34 }, // 楔形防弹车首
            { x: 0, y: 0.36, z: -0.50, w: 0.50, h: 0.26, d: 0.045, ...ramp },
            { x: 0, y: 0.445, z: -0.529, w: 0.15, h: 0.018, d: 0.026, ...ramp, decorative: true },
        ],
        accent: [
            { x: 0, y: 0.56, z: 0.04, w: 0.42, h: 0.20, d: 0.44, ...turretJoint(turret) },
            { x: 0, y: 0.57, z: 0.46, w: 0.08, h: 0.08, d: 0.54, ...barrelJoint(turret, [0, 0.57, 0.23]), projectileSocket: 'front' },
            { x: 0.25, y: 0.58, z: 0.02, w: 0.12, h: 0.12, d: 0.28, ...turretJoint(turret) },
        ],
        dark: wheels,
    }, { era: 3, style: 'carrier' }, presentation);
}

/**
 * 24. 防空导弹车 / 激光防空导弹车（SAM_VEHICLE 独立新载具：8×8 真实滚动越野轮胎 + 独立旋转四联防空导弹转台）
 */
export function createVoxelSamVehicleBundle(presentation) {
    const zAxles = [0.38, 0.12, -0.14, -0.40];
    const turret = [0, 0.41, -0.16];
    const rack = barrelJoint(turret, [0, 0.48, -0.32], 0.52, 0);
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeArmoredWheel(-0.38, 0.13, zAxles[i], { w: 0.13, r: 0.12, steer: i === 0 }),
            ...makeArmoredWheel(0.38, 0.13, zAxles[i], { w: 0.13, r: 0.12, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.28, z: 0, w: 0.72, h: 0.24, d: 1.12 }, // 重型 8×8 防空导弹载车底盘
            { x: 0, y: 0.44, z: 0.36, w: 0.62, h: 0.20, d: 0.34 }, // 前置装甲驾驶室
        ],
        accent: [
            { x: 0, y: 0.46, z: -0.16, w: 0.48, h: 0.14, d: 0.46, ...turretJoint(turret) },
            { x: -0.14, y: 0.66, z: -0.14, w: 0.14, h: 0.15, d: 0.62, rx: -0.52, ...rack, projectileSocket: 'front' },
            { x: 0.14, y: 0.66, z: -0.14, w: 0.14, h: 0.15, d: 0.62, rx: -0.52, ...rack, projectileSocket: 'front' },
            { x: -0.14, y: 0.56, z: -0.08, w: 0.14, h: 0.14, d: 0.60, rx: -0.52, ...rack, projectileSocket: 'front' },
            { x: 0.14, y: 0.56, z: -0.08, w: 0.14, h: 0.14, d: 0.60, rx: -0.52, ...rack, projectileSocket: 'front' },
            { x: 0, y: 0.58, z: -0.34, w: 0.045, h: 0.39, d: 0.045 },
            { x: 0, y: 0.84, z: -0.34, w: 0.34, h: 0.16, d: 0.08, rx: 0.18, ...radarJoint([0, 0.72, -0.34]) },
            ...sideCabinDoor(-0.312, 0.446, 0.35, 0.166, 0.25),
        ],
        dark: [
            ...wheels,
            { x: 0, y: 0.46, z: 0.53, w: 0.52, h: 0.09, d: 0.04 }, // 驾驶室防弹风挡
        ],
    }, { era: 3, style: 'eight', cab: 1 }, presentation);
}
