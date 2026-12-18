import { box, cone, cyl, extrudePoly2D, frontSocket, makeBundle, mergeBufferGeometries, sphere } from './detailedGeometryParts.js';
import { setVehiclePart } from '../../assets/rig/vehiclePartSlots.js';
import { addShipPropellers } from '../../assets/rig/shipPropellers.js';
import { freightTailgate, freightTruckTrim } from '../../assets/vehicles/freightBody.js';
import { cabShell, cabDoor, seatedDriver } from '../../assets/vehicles/freightCab.js';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { Float32BufferAttribute } from 'three';

// ============================================================================
// 三、精致化 3D 军队微缩模型簇（统一朝向 +Z 前进方向！）
// ============================================================================

/** 17. 主战坦克（装甲师：双侧履带裙板 + 倾斜首上车体 + 楔形炮塔 + 长身管抽烟装置主炮 + 车长塔） */
export function createTankUnitBundle() {
    const primary = [
        // 倾斜车体 + 侧裙板 + 低矮楔形主战炮塔 + 炮塔尾舱
        box(0.42, 0.16, 0.78, { y: 0.17, z: -0.02 }),
        box(0.38, 0.11, 0.18, { y: 0.16, z: 0.39, rx: 0.42 }),
        box(0.07, 0.14, 0.80, { x: -0.24, y: 0.15, z: -0.01 }),
        box(0.07, 0.14, 0.80, { x: 0.24, y: 0.15, z: -0.01 }),
        cyl(0.20, 0.25, 0.15, 6, { y: 0.31, z: 0.02, ry: Math.PI / 6 }),
        box(0.28, 0.12, 0.20, { y: 0.31, z: -0.18 }),
    ];
    const secondary = [
        // 双侧重型履带本体 + 负重轮 + 长身管主炮 + 抽烟装置 + 炮口制退器 + 车尾散热栅
        box(0.11, 0.15, 0.84, { x: -0.21, y: 0.08, z: 0.0 }),
        box(0.11, 0.15, 0.84, { x: 0.21, y: 0.08, z: 0.0 }),
        cyl(0.068, 0.068, 0.12, 8, { x: -0.21, y: 0.08, z: 0.36, rz: Math.PI * 0.5 }),
        cyl(0.068, 0.068, 0.12, 8, { x: 0.21, y: 0.08, z: 0.36, rz: Math.PI * 0.5 }),
        cyl(0.068, 0.068, 0.12, 8, { x: -0.21, y: 0.08, z: -0.36, rz: Math.PI * 0.5 }),
        cyl(0.068, 0.068, 0.12, 8, { x: 0.21, y: 0.08, z: -0.36, rz: Math.PI * 0.5 }),
        // 主炮长身管 + 抽烟筒 + 制退器
        cyl(0.032, 0.040, 0.68, 8, { y: 0.32, z: 0.50, rx: Math.PI * 0.5 }),
        cyl(0.048, 0.048, 0.14, 8, { y: 0.32, z: 0.44, rx: Math.PI * 0.5 }),
        box(0.075, 0.065, 0.09, { y: 0.32, z: 0.85 }),
        box(0.32, 0.04, 0.20, { y: 0.26, z: -0.28 }),
    ];
    const accent = [
        // 车长指挥塔 + 炮盾机枪 + 车灯
        cyl(0.075, 0.085, 0.07, 8, { x: -0.07, y: 0.41, z: -0.02 }),
        cyl(0.016, 0.016, 0.20, 6, { x: 0.08, y: 0.42, z: 0.08, rx: Math.PI * 0.5 }),
        box(0.06, 0.04, 0.04, { x: -0.15, y: 0.23, z: 0.37 }),
        box(0.06, 0.04, 0.04, { x: 0.15, y: 0.23, z: 0.37 }),
    ];
    return makeBundle(primary, secondary, accent);
}

/** 18. 步兵师/守备旅战术班组（V字阵型 3 名武装士兵 + 轻型装甲指挥车） */
export const CLASSIC_INFANTRY_BINDINGS = Object.freeze([
    Object.freeze({ x: 0.0, z: 0.26 }),
    Object.freeze({ x: -0.25, z: -0.02 }),
    Object.freeze({ x: 0.25, z: -0.02 }),
]);

export function createInfantrySquadBundle() {
    return buildInfantrySquad(false);
}

export function createClassicInfantryTravelGeometry() {
    return buildInfantrySquad(true);
}

function buildInfantrySquad(travelDetail) {
    const primary = [];
    const secondary = [];
    const accent = [];

    // 3 名微缩战斗步兵（头盔 + 装甲胸挂 + 双腿 + 突击步枪 + 战术背包）
    CLASSIC_INFANTRY_BINDINGS.forEach((s) => {
        // The existing figure torsos, base rings and shared vehicle stay in the primary mesh.
        if (!travelDetail) primary.push(
            box(0.14, 0.18, 0.10, { x: s.x, y: 0.23, z: s.z }),
            cyl(0.11, 0.125, 0.025, 8, { x: s.x, y: 0.015, z: s.z }),
        );
        // 双腿 + 斜端突击步枪
        if (!travelDetail) secondary.push(
            cyl(0.032, 0.036, 0.15, 6, { x: s.x - 0.035, y: 0.085, z: s.z }),
            cyl(0.032, 0.036, 0.15, 6, { x: s.x + 0.035, y: 0.085, z: s.z }),
        );
        secondary.push(
            cyl(0.018, 0.020, 0.30, 6, { x: s.x + 0.065, y: 0.24, z: s.z + 0.10, rx: Math.PI * 0.44 }),
        );
        // Moving copies use the same surfaces with their own local pivots.
        if (!travelDetail) accent.push(
            sphere(0.068, 8, 6, { x: s.x, y: 0.37, z: s.z, sy: 0.90 }),
            box(0.10, 0.12, 0.06, { x: s.x, y: 0.24, z: s.z - 0.075 }),
        );
    });

    // Shared rigid scenery remains at the original squad root.
    if (!travelDetail) primary.push(
        box(0.28, 0.14, 0.42, { x: 0, y: 0.13, z: -0.26 }),
        box(0.24, 0.09, 0.22, { x: 0, y: 0.24, z: -0.28 }),
    );
    secondary.push(
        cyl(0.055, 0.055, 0.05, 8, { x: -0.15, y: 0.055, z: -0.12, rz: Math.PI * 0.5 }),
        cyl(0.055, 0.055, 0.05, 8, { x: 0.15, y: 0.055, z: -0.12, rz: Math.PI * 0.5 }),
        cyl(0.055, 0.055, 0.05, 8, { x: -0.15, y: 0.055, z: -0.38, rz: Math.PI * 0.5 }),
        cyl(0.055, 0.055, 0.05, 8, { x: 0.15, y: 0.055, z: -0.38, rz: Math.PI * 0.5 }),
    );
    accent.push(
        box(0.21, 0.06, 0.05, { x: 0, y: 0.24, z: -0.16 }),
    );
    if (travelDetail) return {
        secondary: mergeBufferGeometries(secondary),
        accent: mergeBufferGeometries(accent),
        leg: cyl(0.032, 0.036, 0.15, 6, { y: -0.075 }),
        head: sphere(0.068, 8, 6, { y: 0.02, sy: 0.90 }),
        pack: box(0.10, 0.12, 0.06, { y: -0.03, z: -0.015 }),
    };
    const bundle = makeBundle(primary, secondary, accent);
    for (const geometry of Object.values(bundle)) geometry.userData.classicInfantryTravel = true;
    return bundle;
}

/** 19. 自行重炮 / 火箭炮旅（履带底盘 + 后置装甲炮塔 + 大仰角长身管榴弹炮 + 驻锄） */
export function createArtilleryUnitBundle() {
    const primary = [
        box(0.42, 0.16, 0.78, { y: 0.16, z: 0.02 }),
        box(0.36, 0.22, 0.34, { y: 0.32, z: -0.16 }),
    ];
    const secondary = [
        box(0.10, 0.14, 0.80, { x: -0.21, y: 0.08, z: 0.02 }),
        box(0.10, 0.14, 0.80, { x: 0.21, y: 0.08, z: 0.02 }),
        // 32° 仰角超长榴弹炮身管 + 粗壮炮口制退器 + 后部接地驻锄
        cyl(0.036, 0.048, 0.86, 8, { y: 0.52, z: 0.28, rx: 1.02 }),
        box(0.09, 0.08, 0.11, { y: 0.74, z: 0.64, rx: -0.55 }),
        box(0.36, 0.08, 0.09, { y: 0.06, z: -0.44, rx: 0.55 }),
    ];
    const accent = [
        // 制退复进机双筒 + 炮塔观瞄窗 + 侧面弹药箱
        cyl(0.024, 0.024, 0.28, 6, { x: -0.06, y: 0.42, z: 0.10, rx: 1.02 }),
        cyl(0.024, 0.024, 0.28, 6, { x: 0.06, y: 0.42, z: 0.10, rx: 1.02 }),
        box(0.12, 0.08, 0.18, { x: 0.22, y: 0.28, z: -0.18 }),
        box(0.12, 0.08, 0.18, { x: -0.22, y: 0.28, z: -0.18 }),
    ];
    return makeBundle(primary, secondary, accent);
}

/** 20. 6x6 军用战术工程/防空/后勤/开拓车（倾斜驾驶室 + 6 轮三轴 + 后厢货棚/工兵吊臂） */
export function createSupportTruckBundle() {
    const primary = [
        // 车头驾驶室 + 后部装备厢
        mergeBoxSpecs(cabShell()),
        box(0.28, 0.13, 0.14, { y: 0.17, z: 0.38 }),
        box(0.34, 0.055, 0.44, { y: 0.143, z: -0.14 }),
        box(0.025, 0.10, 0.44, { x: -0.158, y: 0.201, z: -0.14 }),
        box(0.025, 0.10, 0.44, { x: 0.158, y: 0.201, z: -0.14 }),
    ];
    const secondary = freightTruckTrim();
    const accent = [
        // 双前照灯
        box(0.055, 0.04, 0.03, { x: -0.10, y: 0.16, z: 0.46 }),
        box(0.055, 0.04, 0.03, { x: 0.10, y: 0.16, z: 0.46 }),
    ];
    const bundle = { primary: mergeBufferGeometries(primary), secondary, accent: mergeBufferGeometries(accent) };
    bundle.articulated = freightTailgate();
    bundle.access = cabDoor();
    bundle.control = seatedDriver();
    return bundle;
}

export function landingGear(x, noseZ, mainZ, y, scale = 1) {
    const parts = [];
    const pivots = [];
    const axleY = y - 0.027 * scale;
    const radius = 0.032 * scale;
    for (const [side, z] of [[0, noseZ], [-x, mainZ], [x, mainZ]]) {
        const strut = cyl(0.012 * scale, 0.018 * scale, 0.076 * scale, 6, { x: side, y: y + 0.020 * scale, z });
        const wheel = cyl(radius, radius, 0.026 * scale, 16, { x: side, y: axleY, z, rz: Math.PI / 2 });
        const hub = box(0.032 * scale, 0.010 * scale, 0.031 * scale, { x: side, y: axleY + 0.006 * scale, z });
        for (const part of [strut, wheel, hub]) {
            const count = part.index?.count ?? part.getAttribute('position').count;
            const motion = part === strut ? 0 : side === 0 ? 2 : 1;
            for (let vertex = 0; vertex < count; vertex += 1) pivots.push(side, axleY, z, motion);
            parts.push(part);
        }
    }
    const geometry = mergeBufferGeometries(parts);
    geometry.setAttribute('aWheelPivot', new Float32BufferAttribute(pivots, 4));
    geometry.userData.wheelRadius = radius;
    geometry.userData.mainWheelContact = [axleY - radius, mainZ, noseZ];
    return setVehiclePart(geometry, 'gear', 'y', [0, 0, 0], { slide: true, amount: 0.112 * scale });
}

function addAilerons(bundle, x, y, z, width, sweep) {
    for (const [side, slot] of [[-1, 'leftControl'], [1, 'rightControl']]) {
        bundle[slot] = setVehiclePart(box(width, 0.014, 0.055, { x: side * x, y, z, ry: side * sweep }),
            'aileron', 'x', [side * x, y, z + 0.025], { amount: side });
    }
}

/** 21. 现代双垂尾后掠翼战机。 */
export function createJetFighterBundle() {
    // 主翼平面多边形（X=翼展, Y=机长, 随后绕 X 转平到 XZ 平面）
    const mainWingPts = [
        [-0.08, 0.22],
        [0.08, 0.22],
        [0.64, -0.22],
        [0.60, -0.34],
        [0.10, -0.26],
        [-0.10, -0.26],
        [-0.60, -0.34],
        [-0.64, -0.22],
    ];
    const tailPlanePts = [
        [-0.07, -0.30],
        [0.07, -0.30],
        [0.32, -0.48],
        [0.26, -0.56],
        [-0.26, -0.56],
        [-0.32, -0.48],
    ];
    const primary = [
        // 流线型机身 + 尖锐机头雷达罩 + 后掠三角主翼 + 平尾 + 双外倾垂尾
        cyl(0.085, 0.11, 0.84, 10, { y: 0.0, z: -0.02, rx: Math.PI * 0.5, sy: 0.72 }),
        cone(0.085, 0.34, 10, { y: 0.0, z: 0.56, rx: Math.PI * 0.5, sy: 0.78 }),
        extrudePoly2D(mainWingPts, 0.036, { rx: Math.PI * 0.5 }),
        extrudePoly2D(tailPlanePts, 0.028, { rx: Math.PI * 0.5 }),
        box(0.026, 0.22, 0.20, { x: -0.14, y: 0.11, z: -0.40, rz: 0.28 }),
        box(0.026, 0.22, 0.20, { x: 0.14, y: 0.11, z: -0.40, rz: -0.28 }),
    ];
    const mounts = [-0.34, 0.34].map(x => cyl(0.018, 0.018, 0.24, 6, { x, y: -0.04, z: -0.10, rx: Math.PI * 0.5 }));
    const secondary = [
        // 双发尾喷口 + 翼下导弹挂架 + 翼尖导轨
        cyl(0.044, 0.052, 0.14, 8, { x: -0.052, y: -0.01, z: -0.48, rx: Math.PI * 0.5 }),
        cyl(0.044, 0.052, 0.14, 8, { x: 0.052, y: -0.01, z: -0.48, rx: Math.PI * 0.5 }),
        ...mounts,
        box(0.022, 0.022, 0.22, { x: -0.62, y: 0, z: -0.26 }),
        box(0.022, 0.022, 0.22, { x: 0.62, y: 0, z: -0.26 }),
    ];
    const accent = [
        box(0.065, 0.027, 0.135, { y: 0.041, z: 0.24 }),
    ];
    const sockets = mounts.map(frontSocket);
    const bundle = makeBundle(primary, secondary, accent);
    bundle.secondary.userData.projectileSockets = sockets;
    bundle.access = setVehiclePart(sphere(0.072, 10, 8, { y: 0.068, z: 0.24, sx: 0.78, sy: 0.72, sz: 2.1 }),
        'access', 'x', [0, 0.075, 0.098], { amount: -0.93 });
    bundle.control = setVehiclePart(box(0.49, 0.020, 0.10, { y: -0.001, z: -0.55 }), 'elevator', 'x', [0, 0, -0.50]);
    bundle.landingGear = landingGear(0.10, 0.29, -0.115, -0.096);
    addAilerons(bundle, 0.445, -0.013, -0.309, 0.24, 0.17);
    return bundle;
}

export function createBomberBundle() {
    const wing = [[0, 0.73], [0.78, -0.15], [0.68, -0.36], [0.35, -0.29], [0.20, -0.47],
        [0.08, -0.39], [0, -0.57], [-0.08, -0.39], [-0.20, -0.47], [-0.35, -0.29], [-0.68, -0.36], [-0.78, -0.15]];
    const bundle = makeBundle([
        extrudePoly2D(wing, 0.062, { y: 0.025, rx: Math.PI / 2 }),
        sphere(0.15, 10, 7, { y: 0.026, z: 0.04, sx: 1.42, sy: 0.54, sz: 3.5 }),
    ], [-0.228, 0.228].flatMap((x) => [box(0.138, 0.057, 0.245, { x, y: 0.061, z: -0.075 }),
        box(0.129, 0.034, 0.076, { x, y: 0.06, z: -0.213 })]), [
        box(0.136, 0.032, 0.077, { y: 0.078, z: 0.343 }),
    ]);
    bundle.access = setVehiclePart(box(0.016, 0.056, 0.115, { x: -0.134, y: -0.009, z: 0.255 }),
        'access', 'y', [-0.134, -0.009, 0.31], { amount: 1.24 });
    const bay = { y: -0.055, z: 0.045 };
    bundle.primary.userData.projectileSockets = [{ point: [0, bay.y, bay.z] }];
    for (const [side, slot] of [[-1, 'leftBayDoor'], [1, 'rightBayDoor']]) {
        bundle[slot] = setVehiclePart(box(0.093, 0.014, 0.255, { x: side * 0.046, ...bay }),
            'bombBay', 'z', [side * 0.086, bay.y, bay.z], { amount: side * 1.20 });
    }
    bundle.control = setVehiclePart(mergeBufferGeometries([-1, 1].map((side) => box(0.265, 0.019, 0.078,
        { x: side * 0.504, y: 0, z: -0.329, ry: side * 0.18 }))), 'elevator', 'x', [0, 0, -0.299]);
    bundle.landingGear = landingGear(0.17, 0.33, -0.145, -0.097);
    addAilerons(bundle, 0.652, -0.011, -0.322, 0.19, 0.17);
    return bundle;
}

/** 21b. 机场起飞察打一体攻击无人机 / 硅基隐身飞翼 UCAV（修长机腹 + 后掠大展弦比主翼 + V 型双尾翼 + 光电瞄准球 + 翼下精确导弹） */
export function createStrikeDroneBundle() {
    const wingPts = [
        [-0.07, 0.14],
        [0.07, 0.14],
        [0.72, -0.10],
        [0.68, -0.20],
        [0.09, -0.14],
        [-0.09, -0.14],
        [-0.68, -0.20],
        [-0.72, -0.10],
    ];
    const primary = [
        // 纤细流线隐身机身 + 隆起卫星通讯整流罩 + 大展弦比察打主翼 + 外倾 V 型双尾翼
        cyl(0.052, 0.068, 0.72, 8, { y: 0.01, z: 0.0, rx: Math.PI * 0.5, sy: 0.72 }),
        cone(0.052, 0.24, 8, { y: 0.01, z: 0.46, rx: Math.PI * 0.5, sy: 0.76 }),
        sphere(0.065, 8, 6, { y: 0.052, z: 0.22, sx: 0.85, sy: 0.65, sz: 1.9 }),
        extrudePoly2D(wingPts, 0.024, { rx: Math.PI * 0.5 }),
        box(0.020, 0.17, 0.14, { x: -0.09, y: 0.08, z: -0.34, rz: 0.52 }),
        box(0.020, 0.17, 0.14, { x: 0.09, y: 0.08, z: -0.34, rz: -0.52 }),
    ];
    const mounts = [
        cyl(0.014, 0.014, 0.22, 6, { x: -0.26, y: -0.032, z: -0.02, rx: Math.PI * 0.5 }),
        cyl(0.014, 0.014, 0.22, 6, { x: 0.26, y: -0.032, z: -0.02, rx: Math.PI * 0.5 }),
        cyl(0.012, 0.012, 0.18, 6, { x: -0.44, y: -0.030, z: -0.08, rx: Math.PI * 0.5 }),
        cyl(0.012, 0.012, 0.18, 6, { x: 0.44, y: -0.030, z: -0.08, rx: Math.PI * 0.5 }),
    ];
    const secondary = [
        ...mounts,
        cyl(0.036, 0.044, 0.12, 8, { y: 0.01, z: -0.40, rx: Math.PI * 0.5 }),
    ];
    const accent = [
        // 机背核心导航光条 + 翼尖频闪编队灯 + 尾喷核心亮光
        box(0.045, 0.018, 0.22, { y: 0.068, z: 0.06 }),
        box(0.045, 0.018, 0.08, { x: -0.68, y: 0.012, z: -0.14 }),
        box(0.045, 0.018, 0.08, { x: 0.68, y: 0.012, z: -0.14 }),
        sphere(0.032, 8, 6, { y: 0.01, z: -0.45 }),
    ];
    const sockets = mounts.map(frontSocket);
    const bundle = makeBundle(primary, secondary, accent);
    bundle.secondary.userData.projectileSockets = sockets;
    bundle.sensor = setVehiclePart(mergeBufferGeometries([sphere(0.038, 8, 6, { y: -0.045, z: 0.24 }),
        box(0.041, 0.032, 0.015, { y: -0.054, z: 0.269 })]), 'sensorPitch', 'x', [0, -0.045, 0.24]);
    bundle.control = setVehiclePart(box(0.59, 0.016, 0.045, { y: -0.009, z: -0.155 }), 'elevator', 'x', [0, 0, -0.132]);
    addAilerons(bundle, 0.480, -0.012, -0.170, 0.27, 0.12);
    return bundle;
}

/** 22. 现代导弹驱逐舰（海军特混舰队：锐利外飘舰艏 + 阶梯舰桥 + 雷达主桅 + 舰炮 + 直升机甲板） */
export function createWarshipBundle() {
    const hullPts = [
        [0, 0.74],
        [0.14, 0.42],
        [0.19, 0.06],
        [0.17, -0.58],
        [0.12, -0.68],
        [-0.12, -0.68],
        [-0.17, -0.58],
        [-0.19, 0.06],
        [-0.14, 0.42],
    ];
    const primary = [
        // 主舰体 + 阶梯式上层建筑舰桥 + 机库
        extrudePoly2D(hullPts, 0.16, { y: 0.08, rx: Math.PI * 0.5 }),
        box(0.24, 0.15, 0.46, { y: 0.22, z: 0.02 }),
        box(0.18, 0.14, 0.22, { y: 0.34, z: 0.10 }),
        box(0.20, 0.12, 0.24, { y: 0.20, z: -0.28 }),
    ];
    const secondary = [
        // 前主舰炮 + 双烟囱 + 格构主桅杆 + 尾甲板直升机坪
        box(0.09, 0.14, 0.10, { y: 0.32, z: -0.10, rx: -0.16 }),
        cyl(0.022, 0.042, 0.36, 6, { y: 0.54, z: 0.08 }),
        box(0.16, 0.022, 0.022, { y: 0.58, z: 0.08 }),
        box(0.22, 0.02, 0.26, { y: 0.168, z: -0.52 }),
    ];
    const accent = [
        // 舰桥环绕舷窗 + 顶桅预警雷达球 + 垂发单元盖板
        box(0.195, 0.045, 0.09, { y: 0.36, z: 0.18 }),
        sphere(0.048, 8, 6, { y: 0.72, z: 0.08 }),
        box(0.14, 0.025, 0.12, { y: 0.17, z: 0.30 }),
    ];
    const bundle = makeBundle(primary, secondary, accent);
    const ring = { channel: 'turret', axis: 'y', pivot: [0, 0.18, 0.42] };
    bundle.articulated = setVehiclePart(box(0.10, 0.063, 0.11, { y: 0.194, z: 0.42 }), 'turret', 'y', ring.pivot);
    bundle.control = setVehiclePart(cyl(0.015, 0.018, 0.20, 6, { y: 0.23, z: 0.52, rx: Math.PI / 2 }),
        'gunPitch', 'x', [0, 0.23, 0.435], { parent: ring });
    bundle.control.userData.projectileSockets = [frontSocket(bundle.control)];
    bundle.sensor = setVehiclePart(box(0.139, 0.035, 0.062, { y: 0.67, z: 0.08 }), 'radar', 'y', [0, 0.67, 0.08]);
    bundle.access = setVehiclePart(box(0.079, 0.020, 0.083, { x: -0.093, y: 0.168, z: 0.25 }),
        'access', 'x', [-0.093, 0.168, 0.21], { amount: -1.31 });
    bundle.drive = setVehiclePart(box(0.019, 0.081, 0.088, { y: 0.002, z: -0.652 }), 'rudder', 'y', [0, 0.002, -0.610]);
    addShipPropellers(bundle, { spread: 0.062, y: -0.011, z: -0.619, radius: 0.039 });
    return bundle;
}

/** 23. 战略军用大型运输机（宽体上单翼机身 + 高平尾 T 型垂尾 + 四发翼吊短舱 + 上翘尾货舱门 + 宽景驾驶舱） */
export function createCargoPlaneBundle() {
    const highWingPts = [
        [-0.12, 0.16],
        [0.12, 0.16],
        [0.78, -0.02],
        [0.74, -0.18],
        [0.14, -0.14],
        [-0.14, -0.14],
        [-0.74, -0.18],
        [-0.78, -0.02],
    ];
    const tTailPts = [
        [-0.06, -0.44],
        [0.06, -0.44],
        [0.34, -0.56],
        [0.30, -0.64],
        [-0.30, -0.64],
        [-0.34, -0.56],
    ];
    const primary = [
        // 粗壮宽体货舱机身 + 圆润机头 + 上翘后尾锥
        cyl(0.125, 0.135, 0.88, 12, { y: 0.02, z: 0.02, rx: Math.PI * 0.5, sy: 0.92 }),
        sphere(0.124, 10, 8, { y: 0.02, z: 0.46, sz: 1.45 }),
        cone(0.125, 0.32, 10, { y: 0.06, z: -0.56, rx: -Math.PI * 0.44 }),
        // 高置宽展上单翼 + 机身起落架整流鼓包 + 高耸垂尾 + T 型平尾
        extrudePoly2D(highWingPts, 0.036, { y: 0.115, rx: Math.PI * 0.5 }),
        box(0.30, 0.09, 0.34, { y: -0.04, z: -0.02 }),
        box(0.036, 0.30, 0.24, { y: 0.22, z: -0.52, rx: -0.18 }),
        extrudePoly2D(tTailPts, 0.028, { y: 0.35, rx: Math.PI * 0.5 }),
    ];
    const secondary = [
        // 四具翼下吊挂涡扇/涡桨发动机短舱 + 螺旋桨盘/进气口 + 翼尖小翼
        cyl(0.046, 0.042, 0.24, 8, { x: -0.32, y: 0.055, z: 0.12, rx: Math.PI * 0.5 }),
        cyl(0.046, 0.042, 0.24, 8, { x: 0.32, y: 0.055, z: 0.12, rx: Math.PI * 0.5 }),
        cyl(0.042, 0.038, 0.22, 8, { x: -0.54, y: 0.055, z: 0.06, rx: Math.PI * 0.5 }),
        cyl(0.042, 0.038, 0.22, 8, { x: 0.54, y: 0.055, z: 0.06, rx: Math.PI * 0.5 }),
        box(0.026, 0.11, 0.11, { x: -0.76, y: 0.15, z: -0.10, rz: 0.24 }),
        box(0.026, 0.11, 0.11, { x: 0.76, y: 0.15, z: -0.10, rz: -0.24 }),
    ];
    const accent = [
        // 环绕式驾驶舱玻璃 + 尾翼高可见航标色带 + 四具进气口金环
        box(0.17, 0.058, 0.10, { y: 0.082, z: 0.44 }),
        box(0.044, 0.08, 0.22, { y: 0.28, z: -0.52 }),
        cyl(0.048, 0.048, 0.024, 8, { x: -0.32, y: 0.055, z: 0.24, rx: Math.PI * 0.5 }),
        cyl(0.048, 0.048, 0.024, 8, { x: 0.32, y: 0.055, z: 0.24, rx: Math.PI * 0.5 }),
        cyl(0.044, 0.044, 0.024, 8, { x: -0.54, y: 0.055, z: 0.17, rx: Math.PI * 0.5 }),
        cyl(0.044, 0.044, 0.024, 8, { x: 0.54, y: 0.055, z: 0.17, rx: Math.PI * 0.5 }),
    ];
    const bundle = makeBundle(primary, secondary, accent);
    bundle.control = setVehiclePart(box(0.51, 0.018, 0.10, { y: 0.346, z: -0.62 }), 'elevator', 'x', [0, 0.35, -0.575]);
    bundle.landingGear = landingGear(0.145, 0.34, -0.066, -0.114);
    bundle.access = setVehiclePart(box(0.172, 0.045, 0.184, { y: -0.026, z: -0.519, rx: 0.18 }),
        'cargoDoor', 'x', [0, -0.039, -0.435], { amount: 1.18 });
    bundle.articulated = setVehiclePart(box(0.020, 0.079, 0.126, { x: -0.118, y: 0.033, z: 0.347 }),
        'access', 'y', [-0.119, 0.033, 0.410], { amount: 1.33 });
    addAilerons(bundle, 0.60, 0.102, -0.168, 0.29, 0.065);
    return bundle;
}
