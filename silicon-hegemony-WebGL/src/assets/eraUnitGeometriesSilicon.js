import { bindVehicle } from './rig/bindVehicle.js';
/**
 * @file eraUnitGeometriesSilicon.js
 * @description Era 4（硅基霸权）全套 15 兵种专属骨骼绑定 3D 体素科幻建模构造器：
 * - 外骨骼脉冲突击兵（背部反应堆+发光面罩）、隐身兜帽双轨脉冲狙击手、高斯旋转多管机枪手（ROTARY_BARREL）、
 *   无轮流线型悬浮突击步战车（HOVER_THRUSTER）、双联肩扛等离子反坦兵、神盾全息塔盾重装卫士（ENERGY_SHIELD）、
 *   磁浮双轨电磁主战坦克（HOVER_THRUSTER+双平行轨炮）、9 联垂发精准多管火箭车（MLRS）、
 *   悬浮双联脉冲旋转防空车、棱镜聚焦激光防空车、赛博面罩民兵、全息信标纳米工兵、光环全息硅基指挥官、伺服机械建造师、光屏硅基市民！
 */

import { BATTLEFIELD_ROLES as FIGURE_ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createHumanFigure } from './figureAsset.js';
import { accessJoint, barrelJoint, radarJoint, sideCabinDoor, turretJoint } from './rig/vehicleJoints.js';
import {
    makeArmoredWheel,
    makeHoverThrusterPods,
} from './voxelPrimitiveBuilder.js';

export function createVoxelSiliconRiflemanBundle() {
    return createHumanFigure(FIGURE_ROLE.RIFLEMAN, 4);
}

export function createVoxelSiliconSniperBundle() {
    return createHumanFigure(FIGURE_ROLE.ARCHER, 4);
}

export function createVoxelSiliconMgTrooperBundle() {
    return createHumanFigure(FIGURE_ROLE.MG_TROOPER, 4);
}

/**
 * Era 4 战车/步战车：流线型无轮悬浮突击战车（Hover Assault IFV，带 HOVER_THRUSTER 磁浮喷口与双联等离子炮）！
 */
export function createVoxelSiliconIfvBundle(presentation) {
    const turret = [0, 0.40, -0.04];
    const barrels = barrelJoint(turret, [0, 0.50, 0.14], 0, 0.045);
    const ramp = accessJoint([0, 0.175, -0.514], -1.27, { axis: 'x' });
    return bindVehicle({
        hull: [
            { x: 0, y: 0.28, z: 0.02, w: 0.72, h: 0.22, d: 1.06 }, // 宽体流线悬浮楔形车体
            { x: 0, y: 0.34, z: 0.46, w: 0.56, h: 0.14, d: 0.24, rx: 0.36 }, // 锐角隐身车首
            { x: -0.38, y: 0.24, z: -0.02, w: 0.14, h: 0.14, d: 0.92 }, // 左右磁浮翼裙
            { x: 0.38, y: 0.24, z: -0.02, w: 0.14, h: 0.14, d: 0.92 },
        ],
        accent: [
            // 发光悬浮炮塔 + 双联等离子快炮 + 磁浮推进喷口
            { x: 0, y: 0.48, z: -0.04, w: 0.44, h: 0.16, d: 0.48, ...turretJoint(turret) },
            { x: -0.10, y: 0.50, z: 0.38, w: 0.065, h: 0.065, d: 0.52, ...barrels, projectileSocket: 'front' },
            { x: 0.10, y: 0.50, z: 0.38, w: 0.065, h: 0.065, d: 0.52, ...barrels, projectileSocket: 'front' },
            ...makeHoverThrusterPods(0.32, [0.34, -0.34], 0.11, 0.11),
        ],
        dark: [
            { x: -0.36, y: 0.18, z: 0.0, w: 0.16, h: 0.12, d: 1.02 }, // 悬浮装甲下裙边（定义清晰车宽）
            { x: 0.36, y: 0.18, z: 0.0, w: 0.16, h: 0.12, d: 1.02 },
            { x: 0, y: 0.285, z: -0.521, w: 0.44, h: 0.22, d: 0.045, ...ramp },
        ],
    }, { era: 4, style: 'carrier' }, presentation);
}

export function createVoxelSiliconRocketTrooperBundle() {
    return createHumanFigure(FIGURE_ROLE.ROCKET_TROOPER, 4);
}

/**
 * Era 4 先锋重步兵：神盾外骨骼重装卫士（标志性发光六角全息能量塔盾 ENERGY_SHIELD！）
 */
export function createVoxelSiliconVanguardBundle() {
    return createHumanFigure(FIGURE_ROLE.VANGUARD, 4);
}

/**
 * Era 4 主战坦克：磁浮双轨电磁主战坦克（无履带、宽扁隐身磁浮车体 + 双平行电磁轨道炮 + 发光电容核心）！
 */
export function createVoxelSiliconTankBundle(presentation) {
    const turret = [0, 0.40, -0.06];
    const barrel = barrelJoint(turret, [0, 0.52, 0.18], 0, 0.065);
    const hatch = accessJoint([-0.13, 0.605, -0.221], -1.35, { axis: 'x', turret });
    return bindVehicle({
        hull: [
            { x: 0, y: 0.28, z: 0.0, w: 0.78, h: 0.24, d: 1.08 }, // 宽体扁平隐身悬浮底盘
            { x: 0, y: 0.34, z: 0.48, w: 0.62, h: 0.14, d: 0.26, rx: 0.38 }, // 前掠装甲楔首
            { x: -0.40, y: 0.22, z: 0.0, w: 0.16, h: 0.16, d: 1.02 }, // 侧磁浮装甲翼
            { x: 0.40, y: 0.22, z: 0.0, w: 0.16, h: 0.16, d: 1.02 },
        ],
        accent: [
            // 流线型低矮隐身电磁炮塔 + 双平行超长电磁导轨 + 居中发光能量核心！
            { x: 0, y: 0.50, z: -0.06, w: 0.58, h: 0.20, d: 0.62, ...turretJoint(turret) },
            { x: -0.08, y: 0.52, z: 0.52, w: 0.065, h: 0.09, d: 0.78, ...barrel, projectileSocket: 'front' },
            { x: 0.08, y: 0.52, z: 0.52, w: 0.065, h: 0.09, d: 0.78, ...barrel, projectileSocket: 'front' },
            { x: 0, y: 0.52, z: 0.36, w: 0.07, h: 0.055, d: 0.44, ...barrel },
            { x: -0.13, y: 0.615, z: -0.14, w: 0.17, h: 0.028, d: 0.166, ...hatch, decorative: true },
            ...makeHoverThrusterPods(0.36, [0.36, 0.0, -0.36], 0.10, 0.11),
        ],
        dark: [
            { x: -0.39, y: 0.16, z: 0.0, w: 0.18, h: 0.12, d: 1.10 }, // 磁浮下裙
            { x: 0.39, y: 0.16, z: 0.0, w: 0.18, h: 0.12, d: 1.10 },
            { x: 0, y: 0.42, z: -0.48, w: 0.52, h: 0.10, d: 0.16 }, // 尾部热能散热口
        ],
    }, { era: 4, style: 'glider' }, presentation);
}

/**
 * Era 4 远程火炮：精准多管智能火箭炮车（8x8 轮式载体 + 倾斜 9 联垂发火箭巢 + 六角火控雷达）！
 */
export function createVoxelSiliconArtilleryBundle(presentation) {
    const zAxles = [0.38, 0.12, -0.14, -0.40];
    const rack = barrelJoint([0, 0.46, -0.26], [0, 0.53, -0.355], 0.42, 0, 0.6);
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeArmoredWheel(-0.34, 0.13, zAxles[i], { w: 0.12, r: 0.125, steer: i === 0 }),
            ...makeArmoredWheel(0.34, 0.13, zAxles[i], { w: 0.12, r: 0.125, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.26, z: 0.0, w: 0.66, h: 0.20, d: 1.06 },
            { x: 0, y: 0.42, z: 0.34, w: 0.56, h: 0.20, d: 0.34 }, // 前置隐身装甲驾驶舱
        ],
        accent: [
            // 后置大仰角 3×3 精准智能多管火箭发射巢！
            { x: 0, y: 0.62, z: -0.16, w: 0.52, h: 0.30, d: 0.58, rx: -0.42, ...rack, projectileSocket: 'front' },
            { x: 0, y: 0.56, z: 0.36, w: 0.34, h: 0.08, d: 0.12 }, // 驾驶舱全息宽窗
            { x: 0, y: 0.594, z: -0.34, w: 0.041, h: 0.492, d: 0.041 },
            { type: 'cyl', x: 0, y: 0.84, z: -0.34, r: 0.14, h: 0.06, seg: 6, rx: 0.35, ...radarJoint([0, 0.80, -0.34]) },
            ...sideCabinDoor(-0.286, 0.422, 0.34, 0.165, 0.25),
        ],
        dark: [
            ...wheels,
            { x: 0, y: 0.16, z: -0.56, w: 0.54, h: 0.14, d: 0.10 },
            { x: 0, y: 0.196, z: -0.591, w: 0.746, h: 0.052, d: 0.038, color: 0x526580 },
        ],
    }, { era: 4, style: 'truck', cab: 1 }, presentation);
}

/**
 * Era 4 防空车：磁浮双联脉冲旋转防空车（悬浮底盘 + 旋转多管脉冲炮 ROTARY_BARREL + 六角相控阵）！
 */
export function createVoxelSiliconAaBundle(presentation) {
    const turret = [0, 0.49, -0.05];
    return bindVehicle({
        hull: [
            { x: 0, y: 0.26, z: 0.0, w: 0.64, h: 0.20, d: 0.96 },
            { x: 0, y: 0.44, z: -0.06, w: 0.48, h: 0.20, d: 0.48 },
        ],
        accent: [
            { type: 'cyl', x: 0, y: 0.68, z: -0.26, r: 0.20, h: 0.07, seg: 6, rx: Math.PI * 0.45,
                ...radarJoint([0, 0.60, -0.26], 2.2) },
            { x: -0.14, y: 0.62, z: 0.26, w: 0.065, h: 0.065, d: 0.54, rx: -0.45,
                ...barrelJoint(turret, [-0.14, 0.52, 0.05], 0.45, 0.038, 1, 25), projectileSocket: 'front' },
            { x: 0.14, y: 0.62, z: 0.26, w: 0.065, h: 0.065, d: 0.54, rx: -0.45,
                ...barrelJoint(turret, [0.14, 0.52, 0.05], 0.45, 0.038, 1, 25), projectileSocket: 'front' },
            ...sideCabinDoor(-0.247, 0.445, 0.095, 0.162, 0.17),
            ...makeHoverThrusterPods(0.30, [0.30, -0.30], 0.10, 0.10),
        ],
        dark: [
            { x: -0.32, y: 0.17, z: 0.0, w: 0.14, h: 0.12, d: 0.94 },
            { x: 0.32, y: 0.17, z: 0.0, w: 0.14, h: 0.12, d: 0.94 },
        ],
    }, { era: 4, style: 'hover', cab: 1 }, presentation);
}

/**
 * Era 4 防空导弹车：磁浮激光防空棱镜塔车（晶格聚焦棱镜炮塔 + 双侧高能电容翼）！
 */
export function createVoxelSiliconSamBundle(presentation) {
    const prism = [0, 0.41, -0.06];
    return bindVehicle({
        hull: [
            { x: 0, y: 0.26, z: 0.0, w: 0.64, h: 0.20, d: 0.96 },
            { x: 0, y: 0.365, z: 0.27, w: 0.40, h: 0.16, d: 0.30 },
            { x: -0.24, y: 0.44, z: -0.14, w: 0.14, h: 0.24, d: 0.50 }, // 双侧高能电容翼
            { x: 0.24, y: 0.44, z: -0.14, w: 0.14, h: 0.24, d: 0.50 },
        ],
        accent: [
            // 中央水晶聚焦棱镜塔（一眼识别硅基激光防空！）
            { type: 'cyl', x: 0, y: 0.56, z: -0.06, rt: 0.12, rb: 0.20, h: 0.36, seg: 6, ...turretJoint(prism) },
            { type: 'dodeca', x: 0, y: 0.80, z: -0.06, r: 0.14, ...radarJoint([0, 0.8, -0.06], 1.1) },
            { x: 0, y: 0.77, z: 0.035, w: 0.114, h: 0.079, d: 0.14, ...barrelJoint(prism, [0, 0.77, -0.06], 0, 0), projectileSocket: 'front' },
            ...sideCabinDoor(-0.207, 0.365, 0.268, 0.128, 0.224),
            ...makeHoverThrusterPods(0.30, [0.30, -0.30], 0.10, 0.10),
        ],
        dark: [
            { x: -0.32, y: 0.17, z: 0.0, w: 0.14, h: 0.12, d: 0.94 },
            { x: 0.32, y: 0.17, z: 0.0, w: 0.14, h: 0.12, d: 0.94 },
        ],
    }, { era: 4, style: 'hover', cab: 1 }, presentation);
}

export function createVoxelSiliconMilitiaBundle() {
    return createHumanFigure(FIGURE_ROLE.MILITIA, 4);
}

export function createVoxelSiliconPioneerBundle() {
    return createHumanFigure(FIGURE_ROLE.PIONEER, 4);
}

export function createVoxelSiliconCaptainBundle() {
    return createHumanFigure(FIGURE_ROLE.CAPTAIN, 4);
}

export function createVoxelSiliconWorkerBundle() {
    return createHumanFigure(FIGURE_ROLE.WORKER, 4);
}

export function createVoxelSiliconCivilianBundle() {
    return createHumanFigure(FIGURE_ROLE.CIVILIAN, 4);
}
