import { bindVehicle } from '../assets/rig/bindVehicle.js';
/**
 * @file webglVoxelGeometries.js
 * @description 《世界盒子》× 精致 3D 沙盘风格的体素像素士兵与微缩混编载具几何体构造器：
 * - 每类单位拆分为 3 层合批 BufferGeometry（hull 阵营染色层 / accent 皮肤与高光金属层 / dark 武器、靴腿与车轮层）；
 * - 每个可动肢体、马腿（上腿+小腿/马蹄二段关节）、马首、马尾、车轮、投石机抛臂与战旗均烘焙精确关节枢轴 `aLimbPivot` 与 `aLimbMeta`，
 *   由 GPU 顶点着色器零额外 DrawCall 实时驱动 60/120 FPS 丝滑骨骼动作！
 */

import { BATTLEFIELD_ROLES as FIGURE_ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createHumanFigure } from '../assets/figureAsset.js';
import { LIMB_IDS } from './units/voxelLimbRig.js';
import { DRAFT_HORSE } from '../assets/rig/draftHorse.js';
import { cartDriver, harnessDetails } from '../assets/vehicles/draftHarness.js';
import { benchParts, cartWheel, cartAxleCap, cartShafts, tiedSheaves } from '../assets/vehicles/woodenCart.js';
import { cartTailboard } from '../assets/vehicles/freightBody.js';
import { draftLegPair } from '../assets/vehicles/draftHorseLegs.js';
import {
    mergeBoxSpecs,
    makeArticulatedHorseLegs,
    makeSpokedWheel,
    mergeColoredPrimitives,
} from '../assets/voxelPrimitiveBuilder.js';

export {
    createVoxelTankBundle,
    createVoxelArtilleryBundle,
    createVoxelAaBundle,
    createVoxelIfvBundle,
    createVoxelSamVehicleBundle,
} from '../assets/groundVehicleGeometries.js';

/**
 * 0. 步枪兵的钢盔、战术背包与可动持枪关节。
 */
export function createVoxelRiflemanBundle() {
    return createHumanFigure(FIGURE_ROLE.RIFLEMAN, 3);
}

/**
 * 1. 重机枪/反坦重火力体素兵（宽肩装甲背心 + 长管重机枪/火箭筒）
 */
export function createVoxelMgTrooperBundle() {
    return createHumanFigure(FIGURE_ROLE.MG_TROOPER, 3);
}

/**
 * 5. 战地工兵开拓班专属精致建模（工程装甲背心 + 探照灯工程盔 + 飘动测绘旗 + 挥舞宽口工兵铲）
 */
export function createVoxelPioneerBundle() {
    return createHumanFigure(FIGURE_ROLE.PIONEER, 3);
}

/**
 * 6. 军团长/战旗指挥官（高大军官体素小人 + 挥动金色旗杆 + 迎风猎猎飘动阵营大战旗）
 */
export function createVoxelCaptainBundle() {
    return createHumanFigure(FIGURE_ROLE.CAPTAIN, 3);
}

/**
 * 7. 智能建筑工人（亮黄安全帽 + 橙色反光马甲 + 深蓝背带工装裤 + 二段步态双腿 + 搬箱/蓄力抡锤双臂）
 */
export function createVoxelWorkerBundle() {
    return createHumanFigure(FIGURE_ROLE.WORKER, 3);
}

/**
 * 8. 普通平民 / 市民农民（深栗色发顶 + 淡青白亚麻常服 + 围裙 + 摆臂挥锄/搬粮双臂）
 */
export function createVoxelCivilianBundle() {
    return createHumanFigure(FIGURE_ROLE.CIVILIAN, 3);
}

/**
 * 9. 自治民兵（布帽/头巾 + 轻便阵营臂章夹克 + 摆臂卡宾枪 + 敬礼动作）
 */
export function createVoxelMilitiaBundle() {
    return createHumanFigure(FIGURE_ROLE.MILITIA, 3);
}

/**
 * 10. 原始/古典长矛盾牌武士（Era 0-1 RIFLEMAN：青铜盔 + 持盾左臂 + 突刺长矛右臂 + 二段关节双腿！）
 */
export function createVoxelSpearmanBundle() {
    return createHumanFigure(FIGURE_ROLE.RIFLEMAN, 0);
}

/**
 * 11. 古典弓弩手（Era 1 ARCHER / MG_TROOPER：游侠帽 + 持弓稳瞄左臂 + 真实拉弦放箭右臂！）
 */
export function createVoxelArcherBundle() {
    return createHumanFigure(FIGURE_ROLE.ARCHER, 0);
}

/**
 * 12. 古典重装铁骑（Era 1 TANK：精致雕塑感奔腾战马 + 四条二段关节真实飞奔马腿 + 昂扬点头马颈马耳 + 飘动马尾 + 铁甲骑手与夹枪突刺长骑枪！）
 */
export function createVoxelCavalryBundle(presentation) {
    const horseHeadPv = [0, 0.48, 0.30];
    const horseTailPv = [0, 0.47, -0.44];
    const riderLSh = [-0.20, 0.87, -0.02];
    const riderRSh = [0.21, 0.87, -0.02];
    const riderNeck = [0, 0.92, -0.04];
    const pennantPv = [0.24, 0.88, 0.82];
    return bindVehicle({
        hull: [
            { x: 0, y: 0.45, z: 0.02, w: 0.44, h: 0.26, d: 0.88 }, // 战马阵营色披甲马衣
            { x: 0, y: 0.47, z: 0.37, w: 0.38, h: 0.22, d: 0.18 }, // 战马厚实胸甲
            { x: 0, y: 0.78, z: -0.04, w: 0.34, h: 0.30, d: 0.26, joint: [0, 0.63, -0.04, 4] },
            { x: -0.20, y: 0.78, z: 0.04, w: 0.10, h: 0.22, d: 0.14, rx: -0.35, limb: LIMB_IDS.LEFT_ARM, pivot: riderLSh, amp: 0.35 }, // 骑手牵缰左臂
            { x: 0.21, y: 0.79, z: 0.04, w: 0.10, h: 0.22, d: 0.14, rx: -0.32, limb: LIMB_IDS.RIGHT_ARM, pivot: riderRSh, amp: 0.45 }, // 骑手夹枪右臂
            { x: 0, y: 1.07, z: -0.04, w: 0.30, h: 0.14, d: 0.30, limb: LIMB_IDS.HEAD, pivot: riderNeck }, // 铁骑头盔
            // 迎风猎猎飘动长骑枪阵营三角旗
            { x: 0.25, y: 0.88, z: 0.72, w: 0.055, h: 0.20, d: 0.18, limb: LIMB_IDS.BANNER, pivot: pennantPv, amp: 1.1, decorative: true },
            { x: 0.25, y: 0.87, z: 0.56, w: 0.045, h: 0.14, d: 0.16, limb: LIMB_IDS.BANNER, pivot: pennantPv, amp: 1.25, decorative: true },
        ],
        accent: [
            { x: 0, y: 0.96, z: -0.01, w: 0.24, h: 0.14, d: 0.24, limb: LIMB_IDS.HEAD, pivot: riderNeck }, // 骑手面甲/脸
            { x: 0, y: 0.70, z: 0.50, w: 0.20, h: 0.18, d: 0.28, rx: 0.26, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 1.0 }, // 战马铁面马头护甲
            { x: 0, y: 0.65, z: 0.64, w: 0.15, h: 0.12, d: 0.12, rx: 0.22, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 1.0, decorative: true }, // 战马吻部
            { x: 0.24, y: 0.80, z: 0.96, w: 0.08, h: 0.08, d: 0.24, limb: LIMB_IDS.RIGHT_ARM, pivot: riderRSh, amp: 0.45, decorative: true }, // 骑枪钢尖
        ],
        dark: [
            // 昂首奔腾马颈 + 鬃毛 + 竖起双耳（整体绕颈基起伏！）
            { x: 0, y: 0.58, z: 0.38, w: 0.22, h: 0.28, d: 0.22, rx: 0.38, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 1.0, decorative: true },
            { x: 0, y: 0.64, z: 0.29, w: 0.07, h: 0.24, d: 0.09, rx: 0.38, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 1.0, decorative: true }, // 深褐马鬃
            { x: -0.07, y: 0.82, z: 0.46, w: 0.05, h: 0.10, d: 0.05, rz: 0.16, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 1.0, decorative: true }, // 左马耳
            { x: 0.07, y: 0.82, z: 0.46, w: 0.05, h: 0.10, d: 0.05, rz: -0.16, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 1.0, decorative: true }, // 右马耳
            // 四条真实 4 拍奔腾 + 膝/跗关节弯曲战马长腿！
            ...makeArticulatedHorseLegs({ xOff: 0.16, zFront: 0.30, zRear: -0.30, topY: 0.36, w: 0.11, d: 0.12, amp: 1.08 }),
            // 驰骋飘扬马尾
            { x: 0, y: 0.43, z: -0.49, w: 0.11, h: 0.28, d: 0.10, rx: 0.42, limb: LIMB_IDS.HORSE_TAIL, pivot: horseTailPv, amp: 1.0, decorative: true },
            // 长骑枪枪杆（与骑手右臂肩关节刚性联动，冲锋突刺不脱手！）
            { x: 0.24, y: 0.78, z: 0.38, w: 0.06, h: 0.06, d: 1.06, limb: LIMB_IDS.RIGHT_ARM, pivot: riderRSh, amp: 0.45, decorative: true },
        ],
    }, { era: 1, style: 'rider', rider: true }, presentation);
}

/**
 * 13. 古典木制投石机（Era 1 ARTILLERY：厚重原木车架 + 4 只真实滚动辐条大木轮 + 绕真实扭力轴 105° 猛甩抛臂巨石！）
 */
export function createVoxelCatapultBundle(presentation) {
    const armPivot = [0, 0.34, 0.14];
    return bindVehicle({
        hull: [
            { x: -0.32, y: 0.24, z: 0, w: 0.12, h: 0.16, d: 0.96 }, // 左纵木梁
            { x: 0.32, y: 0.24, z: 0, w: 0.12, h: 0.16, d: 0.96 }, // 右纵木梁
            { x: 0, y: 0.24, z: 0.34, w: 0.64, h: 0.14, d: 0.14 }, // 前横木
            { x: 0, y: 0.24, z: -0.34, w: 0.64, h: 0.14, d: 0.14 }, // 后横木
            { x: -0.28, y: 0.50, z: 0.12, w: 0.11, h: 0.46, d: 0.14, rx: -0.24 }, // 左立柱
            { x: 0.28, y: 0.50, z: 0.12, w: 0.11, h: 0.46, d: 0.14, rx: -0.24 }, // 右立柱
            { x: 0, y: 0.68, z: 0.06, w: 0.68, h: 0.12, d: 0.14 }, // 顶部缓冲横梁
        ],
        accent: [
            { x: 0, y: 0.56, z: -0.14, w: 0.11, h: 0.11, d: 0.92, rx: 0.52, limb: LIMB_IDS.CATAPULT_ARM, pivot: armPivot, amp: 1.0 }, // 绕扭力轴猛甩抛石木臂
            { x: 0, y: 0.80, z: -0.46, w: 0.26, h: 0.14, d: 0.26, limb: LIMB_IDS.CATAPULT_ARM, pivot: armPivot, amp: 1.0 }, // 抛石木斗
            { x: 0, y: 0.92, z: -0.46, w: 0.20, h: 0.18, d: 0.20, limb: LIMB_IDS.CATAPULT_ARM, pivot: armPivot, amp: 1.0, projectileSocket: 'center' }, // 待发灰白巨石
        ],
        dark: [
            ...makeSpokedWheel(-0.42, 0.15, 0.30, { w: 0.09, r: 0.15, seg: 10, physical: true }),
            ...makeSpokedWheel(0.42, 0.15, 0.30, { w: 0.09, r: 0.15, seg: 10, physical: true }),
            ...makeSpokedWheel(-0.42, 0.15, -0.30, { w: 0.09, r: 0.15, seg: 10, physical: true }),
            ...makeSpokedWheel(0.42, 0.15, -0.30, { w: 0.09, r: 0.15, seg: 10, physical: true }),
        ],
    }, { era: 1, style: 'towed' }, presentation);
}

/**
 * 14. 原始/古典石棒乡勇（Era 0-1 MILITIA：粗麻战裙 + 头巾 + 蓄力过顶重砸石棒双臂 + 二段迈腿）
 */
export function createVoxelClubMilitiaBundle() {
    return createHumanFigure(FIGURE_ROLE.MILITIA, 0);
}

/**
 * 15. 部落酋长/古代将领（Era 0-1 CAPTAIN：羽饰头冠 + 持盾左臂 + 高举图腾旗杆右臂 + 飘动部落大战旗）
 */
export function createVoxelTribalChiefBundle() {
    return createHumanFigure(FIGURE_ROLE.CAPTAIN, 0);
}

/**
 * 原始、古典时代的公路货运与乘员底盘。车身和两组对角马腿分别绑定。
 */
export function createVoxelWoodenCartBundle() {
    const cartFlagPv = [-0.32, 0.78, -0.57];
    const horseHeadPv = DRAFT_HORSE.neck;
    const horseTailPv = [0, 0.46, 0.44];

    // 1. 势力特征色小部件（马背鞍毯 + 迎风飘动车尾小三角旗帜）
    const primary = mergeBoxSpecs([
        { x: 0, y: 0.56, z: 0.72, w: 0.30, h: 0.05, d: 0.24 }, // 挽马马背阵营鞍毯
        { x: -0.32, y: 0.78, z: -0.62, w: 0.03, h: 0.14, d: 0.16, limb: LIMB_IDS.BANNER, pivot: cartFlagPv, amp: 1.0 },
        { x: -0.32, y: 0.76, z: -0.73, w: 0.03, h: 0.09, d: 0.11, limb: LIMB_IDS.BANNER, pivot: cartFlagPv, amp: 1.15 },
    ]);

    // 2. 写实多材质车架 + 滚动辐条大木轮 + 坐姿车夫 + 昂首栗色挽马躯干/马首/鬃尾/缰绳
    const cartAndHorseSpecs = [
        // ---- 橡木车斗底板与横梁 ----
        { x: 0, y: 0.23, z: -0.22, w: 0.62, h: 0.07, d: 0.76, color: 0x8b5a2b },
        { x: 0, y: 0.19, z: -0.22, w: 0.76, h: 0.06, d: 0.07, color: 0x5c3616 },
        { x: -0.20, y: 0.20, z: -0.22, w: 0.06, h: 0.05, d: 0.78, color: 0x6b3f1a },
        { x: 0.20, y: 0.20, z: -0.22, w: 0.06, h: 0.05, d: 0.78, color: 0x6b3f1a },

        // ---- 镂空栅栏侧帮与四角立柱 ----
        { x: -0.30, y: 0.39, z: -0.57, w: 0.055, h: 0.30, d: 0.055, color: 0x633816 },
        { x: 0.30, y: 0.39, z: -0.57, w: 0.055, h: 0.30, d: 0.055, color: 0x633816 },
        { x: -0.30, y: 0.39, z: -0.22, w: 0.05, h: 0.28, d: 0.05, color: 0x633816 },
        { x: 0.30, y: 0.39, z: -0.22, w: 0.05, h: 0.28, d: 0.05, color: 0x633816 },
        { x: -0.30, y: 0.39, z: 0.13, w: 0.055, h: 0.30, d: 0.055, color: 0x633816 },
        { x: 0.30, y: 0.39, z: 0.13, w: 0.055, h: 0.30, d: 0.055, color: 0x633816 },
        { x: -0.31, y: 0.34, z: -0.22, w: 0.04, h: 0.06, d: 0.74, color: 0x9c6633 },
        { x: -0.31, y: 0.47, z: -0.22, w: 0.04, h: 0.06, d: 0.74, color: 0xa6703b },
        { x: 0.31, y: 0.34, z: -0.22, w: 0.04, h: 0.06, d: 0.74, color: 0x9c6633 },
        { x: 0.31, y: 0.47, z: -0.22, w: 0.04, h: 0.06, d: 0.74, color: 0xa6703b },
        ...cartTailboard(),
        { x: 0, y: 0.36, z: 0.14, w: 0.62, h: 0.20, d: 0.05, color: 0x855326 },
        ...benchParts(),
        { x: -0.32, y: 0.62, z: -0.57, w: 0.032, h: 0.48, d: 0.032, color: 0x5c3616 },

        ...cartDriver(),
        ...harnessDetails(),
        ...cartShafts(),
        ...cartWheel(-1),
        ...cartWheel(1),

        // ---- 前方栗色健壮挽马（马身 + 昂首点头马颈/头/耳/鬃 + 甩动马尾） ----
        { x: 0, y: 0.43, z: 0.72, w: 0.28, h: 0.24, d: 0.56, color: 0x8f4e25 },
        { x: 0, y: 0.44, z: 0.96, w: 0.26, h: 0.22, d: 0.14, color: 0x9e592d },
        { x: 0, y: 0.45, z: 0.92, w: 0.31, h: 0.27, d: 0.07, rx: 0.22, color: 0x3b2010 },
        { x: 0, y: 0.59, z: 1.04, w: 0.16, h: 0.28, d: 0.18, rx: 0.38, color: 0x83441f, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.82 },
        { x: 0, y: 0.64, z: 0.96, w: 0.06, h: 0.24, d: 0.08, rx: 0.38, color: 0x2b1509, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.82 },
        { x: 0, y: 0.69, z: 1.17, w: 0.15, h: 0.14, d: 0.26, rx: 0.36, color: 0x8b4a22, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.82 },
        { x: 0, y: 0.64, z: 1.28, w: 0.12, h: 0.10, d: 0.11, rx: 0.32, color: 0x4b2916, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.82 },
        { x: -0.055, y: 0.79, z: 1.12, w: 0.04, h: 0.09, d: 0.045, rz: 0.14, color: 0x6b3516, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.82 },
        { x: 0.055, y: 0.79, z: 1.12, w: 0.04, h: 0.09, d: 0.045, rz: -0.14, color: 0x6b3516, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.82 },
        { x: 0, y: 0.38, z: 0.40, w: 0.075, h: 0.26, d: 0.075, rx: 0.42, color: 0x281308, limb: LIMB_IDS.HORSE_TAIL, pivot: horseTailPv, amp: 0.85 },
    ];
    const secondary = mergeColoredPrimitives(cartAndHorseSpecs);
    secondary.userData.draftTransportDetailRig = true;

    const horseLegsA = draftLegPair(true);
    const horseLegsB = draftLegPair(false);

    // 4. 黄铜车灯与随轮旋转的车轮轴帽高光件
    const accent = mergeBoxSpecs([
        cartAxleCap(-1),
        cartAxleCap(1),
        { x: 0.22, y: 0.36, z: -0.61, w: 0.10, h: 0.12, d: 0.09 },
        { x: 0, y: 0.45, z: 0.96, w: 0.08, h: 0.07, d: 0.05 },
    ]);

    // 5. 五套按实际货物精准切换的 3D 立体货载
    const cargoGrain = mergeColoredPrimitives([
        { type: 'dodeca', x: -0.13, y: 0.37, z: -0.36, r: 0.14, sx: 1.05, sy: 0.86, sz: 1.35, color: 0xd9b368 },
        { type: 'dodeca', x: 0.13, y: 0.37, z: -0.34, r: 0.14, sx: 1.05, sy: 0.86, sz: 1.35, color: 0xc99c4e },
        { type: 'dodeca', x: -0.12, y: 0.37, z: -0.08, r: 0.14, sx: 1.05, sy: 0.88, sz: 1.30, color: 0xcba154 },
        { type: 'dodeca', x: 0.12, y: 0.37, z: -0.06, r: 0.14, sx: 1.05, sy: 0.86, sz: 1.30, color: 0xdcb870 },
        ...tiedSheaves(),
    ]);

    const cargoMaterials = mergeColoredPrimitives([
        { type: 'cyl', x: -0.16, y: 0.34, z: -0.26, r: 0.075, h: 0.82, seg: 8, rx: Math.PI * 0.5, color: 0x7c4821 },
        { type: 'cyl', x: 0.0, y: 0.34, z: -0.26, r: 0.075, h: 0.84, seg: 8, rx: Math.PI * 0.5, color: 0x8b5226 },
        { type: 'cyl', x: 0.16, y: 0.34, z: -0.26, r: 0.075, h: 0.80, seg: 8, rx: Math.PI * 0.5, color: 0x73411d },
        { type: 'cyl', x: -0.16, y: 0.34, z: -0.675, r: 0.068, h: 0.02, seg: 8, rx: Math.PI * 0.5, color: 0xe6c891 },
        { type: 'cyl', x: 0.0, y: 0.34, z: -0.685, r: 0.068, h: 0.02, seg: 8, rx: Math.PI * 0.5, color: 0xebd19f },
        { type: 'cyl', x: 0.16, y: 0.34, z: -0.665, r: 0.068, h: 0.02, seg: 8, rx: Math.PI * 0.5, color: 0xe2c288 },
        { type: 'cyl', x: -0.09, y: 0.46, z: -0.28, r: 0.07, h: 0.78, seg: 8, rx: Math.PI * 0.5, color: 0x8c5427 },
        { type: 'cyl', x: -0.09, y: 0.46, z: -0.675, r: 0.063, h: 0.02, seg: 8, rx: Math.PI * 0.5, color: 0xe8cc96 },
        { x: 0.11, y: 0.47, z: -0.34, w: 0.22, h: 0.15, d: 0.26, color: 0x9ca3af },
        { x: 0.10, y: 0.47, z: -0.06, w: 0.21, h: 0.15, d: 0.24, color: 0xb0b8c4 },
        { x: 0.0, y: 0.56, z: -0.22, w: 0.54, h: 0.03, d: 0.045, color: 0xd6b478 },
    ]);

    const cargoAmmo = mergeColoredPrimitives([
        { type: 'cyl', x: -0.13, y: 0.41, z: -0.08, r: 0.115, h: 0.30, seg: 9, color: 0x7c461f },
        { type: 'cyl', x: -0.13, y: 0.47, z: -0.08, r: 0.122, h: 0.035, seg: 9, color: 0x334155 },
        { type: 'cyl', x: -0.13, y: 0.34, z: -0.08, r: 0.122, h: 0.035, seg: 9, color: 0x334155 },
        { type: 'cyl', x: 0.13, y: 0.41, z: -0.08, r: 0.115, h: 0.30, seg: 9, color: 0x874e23 },
        { type: 'cyl', x: 0.13, y: 0.47, z: -0.08, r: 0.122, h: 0.035, seg: 9, color: 0x334155 },
        { x: 0.0, y: 0.39, z: -0.37, w: 0.48, h: 0.24, d: 0.30, color: 0x8c5a2b },
        { x: 0.0, y: 0.52, z: -0.37, w: 0.50, h: 0.04, d: 0.32, color: 0x633a18 },
        { x: -0.14, y: 0.39, z: -0.37, w: 0.04, h: 0.25, d: 0.32, color: 0x334155 },
        { x: 0.14, y: 0.39, z: -0.37, w: 0.04, h: 0.25, d: 0.32, color: 0x334155 },
        { x: -0.10, y: 0.58, z: -0.46, w: 0.035, h: 0.035, d: 0.52, rx: -0.35, color: 0x6b4220 },
        { x: 0.02, y: 0.60, z: -0.48, w: 0.035, h: 0.035, d: 0.54, rx: -0.38, color: 0x6b4220 },
        { x: 0.12, y: 0.57, z: -0.45, w: 0.035, h: 0.035, d: 0.50, rx: -0.32, color: 0x6b4220 },
        { type: 'cone', x: -0.10, y: 0.68, z: -0.71, r: 0.04, h: 0.13, seg: 4, rx: -Math.PI * 0.5 - 0.35, color: 0xdbeafe },
        { type: 'cone', x: 0.02, y: 0.71, z: -0.74, r: 0.04, h: 0.13, seg: 4, rx: -Math.PI * 0.5 - 0.38, color: 0xe2e8f0 },
        { type: 'cone', x: 0.12, y: 0.66, z: -0.69, r: 0.04, h: 0.13, seg: 4, rx: -Math.PI * 0.5 - 0.32, color: 0xdbeafe },
    ]);

    const cargoTrade = mergeColoredPrimitives([
        { type: 'cyl', x: 0, y: 0.54, z: -0.22, r: 0.28, h: 0.72, seg: 10, rx: Math.PI * 0.5, color: 0xf4e3bd },
        { type: 'cyl', x: 0, y: 0.56, z: -0.22, r: 0.285, h: 0.16, seg: 10, rx: Math.PI * 0.5, color: 0xe59f1f },
        { type: 'cyl', x: 0, y: 0.56, z: -0.50, r: 0.285, h: 0.07, seg: 10, rx: Math.PI * 0.5, color: 0xd97706 },
        { type: 'cyl', x: 0, y: 0.56, z: 0.06, r: 0.285, h: 0.07, seg: 10, rx: Math.PI * 0.5, color: 0xd97706 },
        { type: 'cyl', x: -0.11, y: 0.36, z: -0.52, r: 0.07, h: 0.22, seg: 8, rx: Math.PI * 0.5, color: 0xbe123c },
        { type: 'cyl', x: 0.04, y: 0.36, z: -0.52, r: 0.07, h: 0.22, seg: 8, rx: Math.PI * 0.5, color: 0x1d4ed8 },
        { type: 'dodeca', x: 0.17, y: 0.39, z: -0.51, r: 0.085, sx: 0.9, sy: 1.25, sz: 0.9, color: 0xc25934 },
    ]);

    const cargoRefugee = mergeColoredPrimitives([
        { type: 'cyl', x: 0, y: 0.50, z: -0.24, r: 0.25, h: 0.62, seg: 9, rx: Math.PI * 0.5, color: 0xd6d3d1 },
        { x: -0.10, y: 0.37, z: -0.50, w: 0.22, h: 0.18, d: 0.18, color: 0x7c4a24 },
        { type: 'cyl', x: 0.12, y: 0.38, z: -0.49, r: 0.075, h: 0.24, seg: 8, rz: Math.PI * 0.5, color: 0x64748b },
        { type: 'dodeca', x: 0.02, y: 0.45, z: -0.54, r: 0.09, sx: 1.1, sy: 0.9, sz: 0.9, color: 0xa89b84 },
    ]);

    return {
        primary,
        secondary,
        accent,
        horseLegsA,
        horseLegsB,
        cargoGrain,
        cargoMaterials,
        cargoAmmo,
        cargoTrade,
        cargoRefugee,
    };
}

/**
 * 17. 精确狙击兵 / 线列神枪手 / 激光狙击兵（ARCHER 现代/工业/硅基线）
 */
export function createVoxelSniperBundle() {
    return createHumanFigure(FIGURE_ROLE.ARCHER, 3);
}

/**
 * 18. 原始战车 / 青铜战车（CHARIOT 原始/古典线：四足二段关节飞奔战马 + 真实旋转辐条战车大轮 + 突刺驭手！）
 */
export function createVoxelChariotBundle(presentation) {
    const horseHeadPv = [0, 0.41, 0.58];
    const horseTailPv = [0, 0.39, 0.16];
    return bindVehicle({
        hull: [
            { x: 0, y: 0.52, z: 0.38, w: 0.30, h: 0.08, d: 0.26, horse: true }, // 战马披挂马衣
        ],
        accent: [
            { x: -0.38, y: 0.23, z: -0.18, w: 0.07, h: 0.16, d: 0.16, socket: 'leftWheel1' }, // 随轮旋转青铜轴毂
            { x: 0.38, y: 0.23, z: -0.18, w: 0.07, h: 0.16, d: 0.16, socket: 'rightWheel1' },
        ],
        dark: [
            // 双侧真实旋转十字辐条战车大木轮与车轴
            ...makeSpokedWheel(-0.35, 0.23, -0.18, { w: 0.085, r: 0.22, seg: 20, physical: true }),
            ...makeSpokedWheel(0.35, 0.23, -0.18, { w: 0.085, r: 0.22, seg: 20, physical: true }),
            { x: 0, y: 0.22, z: -0.18, w: 0.76, h: 0.08, d: 0.10 },
            // 车辕与前方拉车奔腾战马
            { x: 0, y: 0.38, z: 0.42, w: 0.28, h: 0.24, d: 0.54, horse: true }, // 战马躯干
            // 昂扬起伏马颈 + 马首 + 竖耳 + 鬃毛
            { x: 0, y: 0.50, z: 0.63, w: 0.16, h: 0.22, d: 0.16, rx: 0.34, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.95 },
            { x: 0, y: 0.60, z: 0.72, w: 0.16, h: 0.14, d: 0.24, rx: 0.26, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.95 },
            { x: -0.055, y: 0.70, z: 0.68, w: 0.04, h: 0.08, d: 0.04, rz: 0.15, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.95 },
            { x: 0.055, y: 0.70, z: 0.68, w: 0.04, h: 0.08, d: 0.04, rz: -0.15, limb: LIMB_IDS.HORSE_HEAD, pivot: horseHeadPv, amp: 0.95 },
            // 马尾甩动
            { x: 0, y: 0.34, z: 0.12, w: 0.08, h: 0.22, d: 0.08, rx: 0.40, limb: LIMB_IDS.HORSE_TAIL, pivot: horseTailPv, amp: 0.95 },
            // 四条二段关节飞奔战马腿！
            ...makeArticulatedHorseLegs({ xOff: 0.11, zFront: 0.56, zRear: 0.24, topY: 0.29, w: 0.085, d: 0.095, amp: 1.05 }),
        ],
    }, { era: 0, style: 'cart' }, presentation);
}


/**
 * 20. 投矛猎手 / 破甲标枪手（ROCKET_TROOPER 原始/古典反载具线：持轻盾左臂 + 蓄力掷矛右臂 + 轻捷双腿）
 */
export function createVoxelJavelinBundle() {
    return createHumanFigure(FIGURE_ROLE.ROCKET_TROOPER, 0);
}

/**
 * 21. 火箭兵 / 反坦爆破兵 / 反装甲导弹兵（ROCKET_TROOPER 工业/现代/硅基线）
 */
export function createVoxelRocketTrooperBundle() {
    return createHumanFigure(FIGURE_ROLE.ROCKET_TROOPER, 3);
}

/**
 * 22. 巨盾勇士 / 重甲盾卫（VANGUARD 原始/古典重步线：正面可猛撞巨塔盾 + 侧刺短剑 + 重甲腿）
 */
export function createVoxelShieldbearerBundle() {
    return createHumanFigure(FIGURE_ROLE.VANGUARD, 0);
}

/**
 * 23. 重装防爆步兵 / 钢铁突击兵 / 泰坦护盾兵（VANGUARD 现代/硅基重步线）
 */
export function createVoxelBreacherBundle() {
    return createHumanFigure(FIGURE_ROLE.VANGUARD, 3);
}


/**
 * 25. 丧尸感染体（ZOMBIE 独立体素建模：弓背躯干 + 蹒跚二段关节双腿 + 异相摇晃扑抓双臂与毒爪！）
 */
export function createVoxelZombieBundle(era = 3) {
    return createHumanFigure(FIGURE_ROLE.ZOMBIE, era);
}
