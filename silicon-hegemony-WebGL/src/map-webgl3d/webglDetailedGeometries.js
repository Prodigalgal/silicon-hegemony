/**
 * @file webglDetailedGeometries.js
 * @description 精细化多部件 3D 微缩沙盘几何体合批工厂（零外部依赖 BufferGeometry 合并）：
 *              将每个建筑、列车车厢、军事编队拆分为 3 个哑光材质层（主建筑/装甲、金属/屋顶/履带、铜饰/玻璃/标记），
 *              在保持极低 Draw Call（每个类别仅 2~3 个 InstancedMesh）的同时呈现《文明 VI》级精细建筑与微缩模型轮廓！
 */

import {
    box,
    cyl,
    extrudePoly2D,
    makeBundle,
    mergeBufferGeometries,
    mergeColoredBufferGeometries,
    paintVertexColor,
    prism,
    sphere,
} from './models/detailedGeometryParts.js';
import * as THREE from 'three';
import { setVehiclePart } from '../assets/rig/vehiclePartSlots.js';
import { makeAxleWheelGeometry } from '../assets/rig/axleWheelGeometry.js';

export { mergeBufferGeometries } from './models/detailedGeometryParts.js';
export { createCapitalCitadelBundle, createCivilianFactoryBundle, createMilitaryFactoryBundle, createServerNodeBundle, createSupplyDepotBundle, createFortificationBundle, createAirDefenseBundle, createAirbaseBundle, createNavalBaseBundle, createMissileSiloBundle, createUrbanDistrictBundle, createRailStationBundle } from './models/detailedStructureModels.js';
export { createTankUnitBundle, createInfantrySquadBundle, createArtilleryUnitBundle, createSupportTruckBundle, createJetFighterBundle, createStrikeDroneBundle, createWarshipBundle, createCargoPlaneBundle } from './models/detailedFormationModels.js';

// ============================================================================
// 二、精致化 3D 铁路专列机车与多型车厢模型簇（车头朝向 +Z）
// ============================================================================

/** 13. 装甲蒸汽/内燃牵引机车（排障器 + 铆接圆锅炉 + 蒸汽包 + 喇叭烟囱 + 驾驶室 + 6 轮轴 + 铜灯） */
export function createLocomotiveBundle() {
    const primary = [
        // 长圆柱锅炉 + 驾驶室车厢
        cyl(0.135, 0.135, 0.44, 12, { y: 0.21, z: 0.10, rx: Math.PI * 0.5 }),
        box(0.30, 0.26, 0.24, { y: 0.24, z: -0.20 }),
        // 侧边走台装甲裙板
        box(0.32, 0.06, 0.62, { y: 0.12, z: 0.02 }),
    ];
    const secondary = [
        // 铁质底盘 + 前排障器(牛栏) + 喇叭烟囱 + 双穹顶蒸汽包 + 屋顶遮阳檐 + 3 对轮组
        box(0.24, 0.07, 0.68, { y: 0.08, z: 0.03 }),
        prism(0.28, 0.10, 0.11, { y: 0.05, z: 0.38, rx: -Math.PI * 0.5 }),
        cyl(0.048, 0.036, 0.16, 10, { y: 0.38, z: 0.24 }),
        cyl(0.055, 0.062, 0.09, 10, { y: 0.35, z: 0.08 }),
        sphere(0.052, 8, 6, { y: 0.34, z: -0.03 }),
        box(0.34, 0.04, 0.29, { y: 0.38, z: -0.20 }),
        // 车尾联挂缓冲器
        cyl(0.025, 0.025, 0.06, 6, { x: -0.07, y: 0.09, z: -0.34, rx: Math.PI * 0.5 }),
        cyl(0.025, 0.025, 0.06, 6, { x: 0.07, y: 0.09, z: -0.34, rx: Math.PI * 0.5 }),
    ];
    const accent = [
        // 暖金头灯 + 锅炉双铜箍环 + 驾驶室侧窗亮条
        cyl(0.045, 0.045, 0.04, 10, { y: 0.25, z: 0.34, rx: Math.PI * 0.5 }),
        cyl(0.141, 0.141, 0.022, 12, { y: 0.21, z: 0.17, rx: Math.PI * 0.5 }),
        cyl(0.141, 0.141, 0.022, 12, { y: 0.21, z: 0.00, rx: Math.PI * 0.5 }),
        box(0.312, 0.08, 0.11, { y: 0.28, z: -0.19 }),
    ];
    const bundle = makeBundle(primary, secondary, accent);
    // The overlay is fitted only to this authored silhouette, never to an unknown replacement.
    bundle.primary.userData.civicRailDetailRig = true;
    bundle.articulated = makeAxleWheelGeometry({ axles: [0.22, 0.02, -0.20], gauge: 0.15902, radius: 0.062, width: 0.045 });
    bundle.access = setVehiclePart(box(0.013, 0.169, 0.135, { x: -0.150, y: 0.236, z: -0.201 }),
        'access', 'y', [-0.15, 0.236, -0.133], { amount: 1.35 });
    return bundle;
}

/** 14. 装甲军火闷罐车（转向架轮组 + 加强筋钢箱体 + 推拉门 + 车顶走道） */
export function createMunitionsBoxcarBundle() {
    const primary = [
        box(0.26, 0.22, 0.52, { y: 0.21 }),
        box(0.28, 0.18, 0.14, { y: 0.20, z: 0 }),
    ];
    const secondary = [
        box(0.23, 0.055, 0.58, { y: 0.08 }),
        prism(0.28, 0.045, 0.54, { y: 0.32 }),
        box(0.08, 0.02, 0.52, { y: 0.37 }),
        // 前后双转向架 8 轮
        cyl(0.048, 0.048, 0.04, 8, { x: -0.08282, y: 0.048, z: 0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        cyl(0.048, 0.048, 0.04, 8, { x: 0.08282, y: 0.048, z: 0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        cyl(0.048, 0.048, 0.04, 8, { x: -0.08282, y: 0.048, z: -0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        cyl(0.048, 0.048, 0.04, 8, { x: 0.08282, y: 0.048, z: -0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        // 车厢加强立柱筋
        box(0.275, 0.21, 0.028, { y: 0.21, z: 0.18 }),
        box(0.275, 0.21, 0.028, { y: 0.21, z: -0.18 }),
    ];
    const accent = [
        box(0.285, 0.035, 0.12, { y: 0.24, z: 0 }),
        cyl(0.022, 0.022, 0.05, 6, { x: 0, y: 0.08, z: 0.30, rx: Math.PI * 0.5 }),
        cyl(0.022, 0.022, 0.05, 6, { x: 0, y: 0.08, z: -0.30, rx: Math.PI * 0.5 }),
    ];
    return makeBundle(primary, secondary, accent);
}

/** 15. 圆柱油罐专列（14面圆罐 + 半球封头 + 顶部注油包 + 3 道铁箍带 + 底架轮组） */
export function createFuelTankerBundle() {
    const primary = [
        cyl(0.122, 0.122, 0.44, 14, { y: 0.21, rx: Math.PI * 0.5 }),
        sphere(0.12, 10, 8, { y: 0.21, z: 0.22, sz: 0.55 }),
        sphere(0.12, 10, 8, { y: 0.21, z: -0.22, sz: 0.55 }),
        cyl(0.055, 0.06, 0.07, 10, { y: 0.34, z: 0 }),
    ];
    const secondary = [
        box(0.23, 0.05, 0.58, { y: 0.075 }),
        box(0.24, 0.035, 0.10, { y: 0.11, z: 0.16 }),
        box(0.24, 0.035, 0.10, { y: 0.11, z: -0.16 }),
        cyl(0.048, 0.048, 0.04, 8, { x: -0.08282, y: 0.048, z: 0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        cyl(0.048, 0.048, 0.04, 8, { x: 0.08282, y: 0.048, z: 0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        cyl(0.048, 0.048, 0.04, 8, { x: -0.08282, y: 0.048, z: -0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        cyl(0.048, 0.048, 0.04, 8, { x: 0.08282, y: 0.048, z: -0.19, rz: Math.PI * 0.5, sz: 0.58 }),
        // 3 道钢箍带
        cyl(0.128, 0.128, 0.022, 14, { y: 0.21, z: 0.15, rx: Math.PI * 0.5 }),
        cyl(0.128, 0.128, 0.022, 14, { y: 0.21, z: 0, rx: Math.PI * 0.5 }),
        cyl(0.128, 0.128, 0.022, 14, { y: 0.21, z: -0.15, rx: Math.PI * 0.5 }),
    ];
    const accent = [
        cyl(0.062, 0.062, 0.025, 10, { y: 0.375, z: 0 }),
        box(0.26, 0.022, 0.42, { y: 0.21, z: 0 }),
    ];
    return makeBundle(primary, secondary, accent);
}

/** 16. 蓬布军需平板货运车（木板车厢 + 拱形帆布篷 + 肋骨支架 + 物资箱） */
export function createCargoWagonBundle() {
    const primary = [
        // 拱形军绿/帆布篷布
        cyl(0.125, 0.125, 0.44, 10, { y: 0.20, rx: Math.PI * 0.5, sy: 0.92 }),
        box(0.24, 0.09, 0.48, { y: 0.15 }),
    ];
    const secondary = [
        box(0.23, 0.05, 0.58, { y: 0.075 }),
        // 帆布肋骨捆绑绳
        cyl(0.130, 0.130, 0.018, 10, { y: 0.20, z: 0.14, rx: Math.PI * 0.5, sy: 0.92 }),
        cyl(0.130, 0.130, 0.018, 10, { y: 0.20, z: 0.0, rx: Math.PI * 0.5, sy: 0.92 }),
        cyl(0.130, 0.130, 0.018, 10, { y: 0.20, z: -0.14, rx: Math.PI * 0.5, sy: 0.92 }),
    ];
    const accent = [
        // 车尾露出的补给木箱
        box(0.16, 0.08, 0.09, { y: 0.15, z: -0.25 }),
        box(0.16, 0.08, 0.09, { y: 0.15, z: 0.25 }),
    ];
    const bundle = makeBundle(primary, secondary, accent);
    bundle.articulated = makeAxleWheelGeometry({ axles: [-0.19, 0.19], gauge: 0.16564, radius: 0.048, width: 0.04 });
    bundle.access = setVehiclePart(box(0.224, 0.125, 0.023, { y: 0.177, z: -0.251 }),
        'cargoDoor', 'x', [0, 0.118, -0.251], { amount: -1.43 });
    return bundle;
}

/**
 * 3A 精细空投军需物资箱 + 展开多瓣降落伞伞盖与伞绳 + 落地菱形信号信标（零圆形光环！）：
 * - `crate`: 军绿木质/铁框空投补给箱 + 十字加固绑带 + 顶盖锁扣；
 * - `parachute`: 上方展开拱形伞盖（半球穹顶 + 伞裙边沿）+ 4 根斜拉伞绳精准连接伞盖至箱顶四角；
 * - `beacon`: 落地待士兵领取时的微光菱形信标（悬浮于箱顶上方）。
 */
export function createAirdropSupplyCrateBundle() {
    const crateParts = [
        // 主箱体与底托木架
        box(0.34, 0.26, 0.34, { y: 0.15 }),
        box(0.38, 0.04, 0.38, { y: 0.02 }),
        // 顶盖外框与十字钢带绑扎
        box(0.37, 0.04, 0.37, { y: 0.28 }),
        box(0.36, 0.28, 0.045, { y: 0.15 }),
        box(0.045, 0.28, 0.36, { y: 0.15 }),
    ];

    // 多瓣张开降落伞穹顶 + 伞裙 + 4 根对角斜拉伞绳
    const canopyGeo = new THREE.SphereGeometry(0.46, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52);
    canopyGeo.scale(1.0, 0.72, 1.0);
    canopyGeo.translate(0, 0.86, 0);
    const parachuteParts = [canopyGeo];
    const cordCorners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
    ];
    for (let i = 0; i < cordCorners.length; i += 1) {
        const sx = cordCorners[i][0];
        const sz = cordCorners[i][1];
        parachuteParts.push(
            box(0.016, 0.62, 0.016, {
                x: sx * 0.20,
                y: 0.56,
                z: sz * 0.20,
                rx: sz * 0.26,
                rz: -sx * 0.26,
            }),
        );
    }

    const beaconGeo = new THREE.OctahedronGeometry(0.11, 0);
    beaconGeo.scale(0.85, 1.45, 0.85);
    beaconGeo.translate(0, 0.54, 0);

    return {
        crate: mergeBufferGeometries(crateParts),
        parachute: mergeBufferGeometries(parachuteParts),
        beacon: mergeBufferGeometries([beaconGeo]),
    };
}

/**
 * 24. 原始/古典木帆渡船（尖艏橡木船体 + 鼓风亚麻方帆 + 甲板木箱与长凳 + 两侧划桨 + 船尾舵 + 阵营帆徽旗帜）
 * - 船艏指向 +Z，适配 `vehicle_tri` 契约（secondary 含写实多色顶点色，primary 染势力识别色，accent 为船头航灯）。
 */
export function createWoodenFerryBundle() {
    const hullPts = [
        [0, 0.72],
        [0.24, 0.36],
        [0.26, -0.34],
        [0.16, -0.62],
        [-0.16, -0.62],
        [-0.26, -0.34],
        [-0.24, 0.36],
    ];
    const secondary = [
        // 深胡桃木尖艏船壳 + 暖橡木甲板 + 船舷围栏
        paintVertexColor(extrudePoly2D(hullPts, 0.16, { y: 0.06, rx: Math.PI * 0.5 }), 0x6b4226),
        paintVertexColor(box(0.40, 0.04, 0.92, { y: 0.16, z: -0.02 }), 0xb08352),
        paintVertexColor(box(0.05, 0.10, 0.78, { x: -0.22, y: 0.20, z: -0.02 }), 0x5c371d),
        paintVertexColor(box(0.05, 0.10, 0.78, { x: 0.22, y: 0.20, z: -0.02 }), 0x5c371d),
        // 船尾抬高舵楼 + 船尾舵板
        paintVertexColor(box(0.32, 0.12, 0.24, { y: 0.22, z: -0.44 }), 0x7c4d2b),
        // 主桅杆 + 横桁 + 鼓风微弯米白帆布方帆
        paintVertexColor(cyl(0.028, 0.036, 0.86, 6, { y: 0.56, z: 0.08 }), 0x5c371d),
        paintVertexColor(box(0.64, 0.036, 0.036, { y: 0.80, z: 0.11 }), 0x5c371d),
        paintVertexColor(box(0.58, 0.44, 0.045, { y: 0.56, z: 0.14, rx: 0.12 }), 0xf5ecd7),
        // 甲板货箱与登船长凳
        paintVertexColor(box(0.14, 0.11, 0.14, { x: -0.09, y: 0.23, z: -0.14 }), 0xd49b4b),
        paintVertexColor(box(0.13, 0.10, 0.13, { x: 0.09, y: 0.225, z: -0.18 }), 0xc5893e),
        paintVertexColor(box(0.16, 0.09, 0.14, { x: 0, y: 0.22, z: 0.28 }), 0xd9a050),
    ];
    const primary = [
        // 帆面势力色横徽 + 桅顶燕尾旗 + 船舷盾饰
        box(0.59, 0.12, 0.055, { y: 0.58, z: 0.148, rx: 0.12 }),
        box(0.035, 0.10, 0.24, { y: 0.96, z: -0.02 }),
        box(0.07, 0.08, 0.22, { x: -0.255, y: 0.20, z: 0.10 }),
        box(0.07, 0.08, 0.22, { x: 0.255, y: 0.20, z: 0.10 }),
    ];
    const accent = [
        // 船头暖黄航灯 + 船尾挂灯
        box(0.06, 0.08, 0.06, { y: 0.25, z: 0.64 }),
        box(0.05, 0.07, 0.05, { y: 0.32, z: -0.54 }),
    ];
    const oars = (side, channel) => setVehiclePart(mergeBufferGeometries([-0.22, 0, 0.22].flatMap((z) => [
        paintVertexColor(box(0.30, 0.018, 0.025, { x: side * 0.345, y: 0.156, z, rz: -side * 0.22 }), 0x9a6d40),
        paintVertexColor(box(0.110, 0.019, 0.063, { x: side * 0.483, y: 0.126, z, rz: -side * 0.22 }), 0x6a4523),
    ])), channel, 'z', [side * 0.232, 0.175, 0]);
    return {
        primary: mergeBufferGeometries(primary),
        secondary: mergeColoredBufferGeometries(secondary),
        accent: mergeBufferGeometries(accent),
        control: setVehiclePart(paintVertexColor(box(0.04, 0.16, 0.16, { y: 0.08, z: -0.66 }), 0x4a2c16), 'rudder', 'y', [0, 0.10, -0.61]),
        leftControl: oars(-1, 'leftStroke'),
        rightControl: oars(1, 'rightStroke'),
    };
}

/**
 * 25. 工业/现代/硅基跨岛滚装轮渡（红底吃水线钢船体 + 船艏放下跳板 + 宽敞车辆/兵员甲板 + 白色舰桥驾驶室 + 双烟囱）
 * - 船艏指向 +Z，适配 `vehicle_tri` 契约。
 */
export function createModernFerryBundle() {
    const hullPts = [
        [0.14, 0.80],
        [0.32, 0.44],
        [0.34, -0.58],
        [0.24, -0.78],
        [-0.24, -0.78],
        [-0.34, -0.58],
        [-0.32, 0.44],
        [-0.14, 0.80],
    ];
    const secondary = [
        // 暗红吃水线船底 + 军灰钢制船壳 + 宽敞深灰装载甲板
        paintVertexColor(extrudePoly2D(hullPts, 0.08, { y: 0.03, rx: Math.PI * 0.5 }), 0x991b1b),
        paintVertexColor(extrudePoly2D(hullPts, 0.14, { y: 0.12, rx: Math.PI * 0.5 }), 0x475569),
        paintVertexColor(box(0.56, 0.04, 1.24, { y: 0.20, z: 0.0 }), 0x64748b),
        // 船艏登陆滚装跳板
        paintVertexColor(box(0.32, 0.12, 0.08, { y: 0.22, z: 0.78, rx: 0.22 }), 0x334155),
        // 甲板集装箱与军用物资货载
        paintVertexColor(box(0.18, 0.12, 0.30, { x: -0.14, y: 0.28, z: 0.26 }), 0xd97706),
        paintVertexColor(box(0.18, 0.12, 0.30, { x: 0.14, y: 0.28, z: 0.24 }), 0x0f766e),
        paintVertexColor(box(0.20, 0.11, 0.26, { x: -0.13, y: 0.275, z: -0.06 }), 0x5c6b47),
        paintVertexColor(box(0.18, 0.11, 0.24, { x: 0.14, y: 0.275, z: -0.08 }), 0xb45309),
        // 白色上层建筑舰桥 + 深蓝玻璃窗带 + 双烟囱与雷达桅杆
        paintVertexColor(box(0.54, 0.20, 0.42, { y: 0.32, z: -0.44 }), 0xf1f5f9),
        paintVertexColor(box(0.46, 0.14, 0.28, { y: 0.48, z: -0.40 }), 0xe2e8f0),
        paintVertexColor(box(0.48, 0.06, 0.16, { y: 0.50, z: -0.32 }), 0x0f172a),
        paintVertexColor(cyl(0.055, 0.065, 0.24, 8, { x: -0.12, y: 0.60, z: -0.54 }), 0x334155),
        paintVertexColor(cyl(0.055, 0.065, 0.24, 8, { x: 0.12, y: 0.60, z: -0.54 }), 0x334155),
        paintVertexColor(cyl(0.022, 0.032, 0.28, 6, { y: 0.68, z: -0.38 }), 0x94a3b8),
    ];
    const primary = [
        // 船舷双侧阵营识别色带 + 双烟囱阵营涂装环 + 舰桥顶旗帜
        box(0.04, 0.08, 1.18, { x: -0.34, y: 0.17, z: -0.05 }),
        box(0.04, 0.08, 1.18, { x: 0.34, y: 0.17, z: -0.05 }),
        cyl(0.060, 0.062, 0.07, 8, { x: -0.12, y: 0.64, z: -0.54 }),
        cyl(0.060, 0.062, 0.07, 8, { x: 0.12, y: 0.64, z: -0.54 }),
        box(0.03, 0.09, 0.22, { y: 0.78, z: -0.48 }),
    ];
    const accent = [
        // 舰桥左右航行灯 + 桅顶信号灯 + 船艏探照灯
        box(0.06, 0.05, 0.06, { x: -0.25, y: 0.54, z: -0.30 }),
        box(0.06, 0.05, 0.06, { x: 0.25, y: 0.54, z: -0.30 }),
        box(0.07, 0.06, 0.06, { y: 0.84, z: -0.38 }),
        box(0.10, 0.05, 0.05, { y: 0.28, z: 0.74 }),
    ];
    return {
        primary: mergeBufferGeometries(primary),
        secondary: mergeColoredBufferGeometries(secondary),
        accent: mergeBufferGeometries(accent),
        control: setVehiclePart(box(0.043, 0.12, 0.13, { y: 0.052, z: -0.762 }), 'rudder', 'y', [0, 0.052, -0.724]),
        access: setVehiclePart(box(0.018, 0.152, 0.094, { x: -0.273, y: 0.326, z: -0.379 }),
            'access', 'y', [-0.273, 0.326, -0.333], { amount: 1.27 }),
    };
}

/**
 * 26. 高精度多部件空地/战术制导导弹（指向 +Z，适配 `missile_tri` 契约：body / accent / thruster）：
 * - body（写实多色顶点烘焙 PBR）：光学导引头黑曜石穹顶 + 银色导引环 + 卵形整流罩 + 十棱柱弹体 + 脊背线缆道 + 红/琥珀战斗部警戒环
 *   + 4 片前掠鸭翼舵面 + 4 片后掠梯形尾翼（带银灰前缘倒角）+ 收缩尾裙 + 金属矢量尾喷管；
 * - accent：弹体中段势力涂装色环 + 尾翼尖端涂装识别边（实例化染阵营色）；
 * - thruster：-Z 尾喷口后方双层马赫环超音速加力火焰锥（外部锥形喷焰 + 内层 2 节钻石马赫激波核，由渲染层做 50Hz 脉动与助推点火伸缩！）。
 */
export function createTacticalMissileBundle() {
    const body = [
        // 1. 导引头光学穹顶与金属环（+Z 前端）
        paintVertexColor(cyl(0.012, 0.036, 0.075, 10, { z: 0.545, rx: Math.PI * 0.5 }), 0x1e293b),
        paintVertexColor(cyl(0.036, 0.056, 0.095, 10, { z: 0.460, rx: Math.PI * 0.5 }), 0xdbeafe),
        paintVertexColor(cyl(0.056, 0.068, 0.115, 10, { z: 0.355, rx: Math.PI * 0.5 }), 0xf1f5f9),
        // 2. 战斗部与制导舱圆柱主弹体 + 警戒色环
        paintVertexColor(cyl(0.068, 0.068, 0.24, 10, { z: 0.178, rx: Math.PI * 0.5 }), 0xe2e8f0),
        paintVertexColor(cyl(0.070, 0.070, 0.042, 10, { z: 0.285, rx: Math.PI * 0.5 }), 0xdc2626), // 战斗部红环
        paintVertexColor(cyl(0.070, 0.070, 0.032, 10, { z: 0.035, rx: Math.PI * 0.5 }), 0xd97706), // 固体发动机琥珀环
        // 3. 推进舱后弹体 + 收缩尾裙 + 金属尾喷管收敛扩张段
        paintVertexColor(cyl(0.068, 0.068, 0.34, 10, { z: -0.155, rx: Math.PI * 0.5 }), 0xcbd5e1),
        paintVertexColor(cyl(0.068, 0.052, 0.095, 10, { z: -0.372, rx: Math.PI * 0.5 }), 0x475569),
        paintVertexColor(cyl(0.048, 0.062, 0.082, 10, { z: -0.455, rx: Math.PI * 0.5 }), 0x1e293b), // 扩张尾喷口罩
        paintVertexColor(cyl(0.036, 0.044, 0.024, 10, { z: -0.492, rx: Math.PI * 0.5 }), 0xf97316), // 炽热喉道口
        // 4. 弹背线缆整流脊条 + 腹部挂架卡扣
        paintVertexColor(box(0.022, 0.022, 0.56, { y: 0.072, z: -0.04 }), 0x334155),
        paintVertexColor(box(0.024, 0.024, 0.14, { y: -0.074, z: 0.06 }), 0x475569),
    ];

    // 5. 四片十字前掠控制鸭翼（+X/-X/+Y/-Y）
    const canardShape = [
        [0, -0.045],
        [0.095, -0.055],
        [0.068, 0.032],
        [0, 0.052],
    ];
    for (let k = 0; k < 4; k += 1) {
        const ang = k * (Math.PI * 0.5);
        const fin = extrudePoly2D(canardShape, 0.014, { rx: Math.PI * 0.5 });
        fin.translate(0.058, 0, 0.255);
        fin.rotateZ(ang);
        body.push(paintVertexColor(fin, 0x475569));
    }

    // 6. 四片大型后掠梯形安定尾翼 + 金属前缘加强筋
    const tailShape = [
        [0, -0.145],
        [0.195, -0.155],
        [0.145, 0.025],
        [0, 0.115],
    ];
    for (let k = 0; k < 4; k += 1) {
        const ang = k * (Math.PI * 0.5);
        const fin = extrudePoly2D(tailShape, 0.016, { rx: Math.PI * 0.5 });
        fin.translate(0.056, 0, -0.245);
        fin.rotateZ(ang);
        body.push(paintVertexColor(fin, 0x334155));

        const edge = box(0.16, 0.018, 0.022, { x: 0.132, z: -0.195, ry: 0.52 });
        edge.rotateZ(ang);
        body.push(paintVertexColor(edge, 0x94a3b8));
    }

    // 势力识别涂装环与尾翼尖端色标
    const accent = [
        cyl(0.071, 0.071, 0.088, 10, { z: 0.115, rx: Math.PI * 0.5 }),
        box(0.036, 0.019, 0.095, { x: 0.232, z: -0.325 }),
        box(0.036, 0.019, 0.095, { x: -0.232, z: -0.325 }),
        box(0.019, 0.036, 0.095, { y: 0.232, z: -0.325 }),
        box(0.019, 0.036, 0.095, { y: -0.232, z: -0.325 }),
    ];

    // 尾喷马赫环加力火焰锥（外部超音速喷流锥 + 2 节钻石激波马赫核）
    const diamondA = new THREE.OctahedronGeometry(0.048, 0);
    diamondA.scale(0.85, 0.85, 3.0);
    diamondA.translate(0, 0, -0.64);
    const diamondB = new THREE.OctahedronGeometry(0.034, 0);
    diamondB.scale(0.75, 0.75, 2.8);
    diamondB.translate(0, 0, -0.88);
    const outerPlume = cyl(0.008, 0.056, 0.62, 8, { z: -0.80, rx: Math.PI * 0.5 });

    return {
        body: mergeColoredBufferGeometries(body),
        accent: mergeBufferGeometries(accent),
        thruster: mergeBufferGeometries([outerPlume, diamondA, diamondB]),
    };
}

/**
 * 27. 高精度多部件防空追踪地空导弹（SAM 爱国者/S-400 风格，纤长高速气动布局，指向 +Z，适配 `missile_tri` 契约）：
 * - 更细长的针尖导引头 + 四条贯通式边条翼 + 锐利后掠十字尾舵 + 超音速双马赫钻石尾焰。
 */
export function createSamMissileBundle() {
    const body = [
        // 纤长尖锐雷达天线罩
        paintVertexColor(cyl(0.008, 0.030, 0.115, 10, { z: 0.615, rx: Math.PI * 0.5 }), 0x0f172a),
        paintVertexColor(cyl(0.030, 0.052, 0.145, 10, { z: 0.485, rx: Math.PI * 0.5 }), 0xf8fafc),
        // 高亮象牙白细长弹体 + 红色激光近炸引信窗口环
        paintVertexColor(cyl(0.052, 0.054, 0.78, 10, { z: 0.025, rx: Math.PI * 0.5 }), 0xf1f5f9),
        paintVertexColor(cyl(0.056, 0.056, 0.038, 10, { z: 0.34, rx: Math.PI * 0.5 }), 0xef4444),
        paintVertexColor(cyl(0.056, 0.056, 0.034, 10, { z: -0.14, rx: Math.PI * 0.5 }), 0x334155),
        // 尾裙 + 钛合金喷管
        paintVertexColor(cyl(0.054, 0.044, 0.095, 10, { z: -0.41, rx: Math.PI * 0.5 }), 0x475569),
        paintVertexColor(cyl(0.040, 0.052, 0.075, 10, { z: -0.495, rx: Math.PI * 0.5 }), 0x1e293b),
        paintVertexColor(cyl(0.030, 0.038, 0.022, 10, { z: -0.528, rx: Math.PI * 0.5 }), 0xfbbf24),
    ];

    // 4 条纵向高速边条翼 + 4 片尖锐后掠十字控制尾翼
    const tailShape = [
        [0, -0.125],
        [0.165, -0.135],
        [0.110, 0.015],
        [0, 0.085],
    ];
    for (let k = 0; k < 4; k += 1) {
        const ang = k * (Math.PI * 0.5);
        const strake = box(0.046, 0.012, 0.44, { x: 0.068, z: 0.04 });
        strake.rotateZ(ang);
        body.push(paintVertexColor(strake, 0x64748b));

        const fin = extrudePoly2D(tailShape, 0.013, { rx: Math.PI * 0.5 });
        fin.translate(0.046, 0, -0.305);
        fin.rotateZ(ang);
        body.push(paintVertexColor(fin, 0x334155));
    }

    const accent = [
        cyl(0.056, 0.056, 0.095, 10, { z: 0.16, rx: Math.PI * 0.5 }),
        box(0.028, 0.016, 0.075, { x: 0.195, z: -0.375 }),
        box(0.028, 0.016, 0.075, { x: -0.195, z: -0.375 }),
    ];

    // 纤长锐利高空超音速马赫钻石火焰
    const plume = cyl(0.006, 0.048, 0.72, 8, { z: -0.89, rx: Math.PI * 0.5 });
    const d1 = new THREE.OctahedronGeometry(0.042, 0);
    d1.scale(0.75, 0.75, 3.2);
    d1.translate(0, 0, -0.68);
    const d2 = new THREE.OctahedronGeometry(0.030, 0);
    d2.scale(0.68, 0.68, 3.0);
    d2.translate(0, 0, -0.96);

    return {
        body: mergeColoredBufferGeometries(body),
        accent: mergeBufferGeometries(accent),
        thruster: mergeBufferGeometries([plume, d1, d2]),
    };
}
