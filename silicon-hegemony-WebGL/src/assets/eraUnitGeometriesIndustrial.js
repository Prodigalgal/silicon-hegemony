import { bindVehicle } from './rig/bindVehicle.js';
/**
 * @file eraUnitGeometriesIndustrial.js
 * @description Era 2（蒸汽工业）全套 15 兵种专属骨骼绑定 3D 体素建模构造器：
 * - 宽檐布罗迪钢盔/军大衣刺刀步枪兵、铜镜线列神枪手、水冷黄铜套筒马克沁重机枪手、
 *   铆接六轮蒸汽装甲车（黄铜烟囱）、战壕反坦榴弹手、铁甲胸铠突击队、
 *   标志性菱形 Mark-IV 陆地战舰坦克（两侧炮廓+双烟囱）、大辐条轮式黄铜野战榴弹炮（带防盾）、
 *   平板蒸汽双管高射炮卡车、铁轨滑架火箭车、鸭舌帽民兵、蒸汽铁道工兵、大檐帽团长、背带工装技师、圆顶礼帽市民！
 */

import { BATTLEFIELD_ROLES as FIGURE_ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createHumanFigure } from './figureAsset.js';
import { accessJoint, barrelJoint, sideCabinDoor, turretJoint } from './rig/vehicleJoints.js';
import {
    makeArmoredWheel,
    makeSpokedWheel,
    makeTrackedUndercarriage,
} from './voxelPrimitiveBuilder.js';

export function createVoxelIndustrialRiflemanBundle() {
    return createHumanFigure(FIGURE_ROLE.RIFLEMAN, 2);
}

export function createVoxelIndustrialSharpshooterBundle() {
    return createHumanFigure(FIGURE_ROLE.ARCHER, 2);
}

export function createVoxelIndustrialMaximMgBundle() {
    return createHumanFigure(FIGURE_ROLE.MG_TROOPER, 2);
}

export function createVoxelIndustrialArmoredCarBundle(presentation) {
    const zAxles = [0.34, 0.0, -0.34];
    const turret = [0, 0.55, -0.06];
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeSpokedWheel(-0.33, 0.14, zAxles[i], { w: 0.10, r: 0.14, seg: 8, physical: true, steer: i === 0 }),
            ...makeSpokedWheel(0.33, 0.14, zAxles[i], { w: 0.10, r: 0.14, seg: 8, physical: true, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.30, z: 0.0, w: 0.56, h: 0.26, d: 0.98 }, // 铆接高耸蒸汽装甲车身
            { x: 0, y: 0.46, z: 0.16, w: 0.48, h: 0.20, d: 0.42 }, // 梯形装甲驾驶仓
        ],
        accent: [
            // 顶部圆柱机枪炮塔 + 黄铜烟囱！
            { type: 'cyl', x: 0, y: 0.64, z: -0.06, r: 0.22, h: 0.22, seg: 8, ...turretJoint(turret) },
            { x: 0, y: 0.66, z: 0.28, w: 0.075, h: 0.075, d: 0.48, ...barrelJoint(turret, [0, 0.66, 0.10]), projectileSocket: 'front' },
            { type: 'cyl', x: -0.18, y: 0.58, z: -0.36, r: 0.06, h: 0.34, seg: 8 }, // 蒸汽锅炉黄铜排气管
            ...sideCabinDoor(-0.244, 0.457, 0.21, 0.172, 0.24),
        ],
        dark: [
            ...wheels,
            { x: 0, y: 0.28, z: 0.50, w: 0.46, h: 0.14, d: 0.08 }, // 前置防撞钢梁
        ],
    }, { era: 2, style: 'tourer', cab: 1 }, presentation);
}

export function createVoxelIndustrialAtGrenadierBundle() {
    return createHumanFigure(FIGURE_ROLE.ROCKET_TROOPER, 2);
}

export function createVoxelIndustrialStormtrooperBundle() {
    return createHumanFigure(FIGURE_ROLE.VANGUARD, 2);
}

/**
 * Era 2 坦克：标志性一战 Mark-IV 菱形陆地战舰（超高过顶双侧环绕履带 + 两侧炮廓 + 双蒸汽烟囱）！
 */
export function createVoxelIndustrialLandshipBundle(presentation) {
    const roadZ = [0.38, 0.14, -0.14, -0.38];
    const turret = [0, 0.52, 0.06];
    const hatch = accessJoint([-0.085, 0.69, 0.012], -1.39, { axis: 'x', turret, traverse: 0.55 });
    return bindVehicle({
        hull: [
            { x: 0, y: 0.36, z: 0.0, w: 0.56, h: 0.34, d: 1.02 }, // 高大菱形主装甲舱
            { x: 0, y: 0.46, z: 0.34, w: 0.50, h: 0.18, d: 0.26, rx: 0.42 }, // 前斜坡爬壕车首
            { x: -0.44, y: 0.34, z: 0.04, w: 0.22, h: 0.22, d: 0.34 }, // 左舷侧翼炮廓（Sponson）
            { x: 0.44, y: 0.34, z: 0.04, w: 0.22, h: 0.22, d: 0.34 },  // 右舷侧翼炮廓
        ],
        accent: [
            // 顶部观察指挥塔 + 炮廓双侧 6 磅炮 + 车尾双黄铜蒸汽烟囱
            { x: 0, y: 0.60, z: 0.06, w: 0.38, h: 0.16, d: 0.40, ...turretJoint(turret, 0.55) },
            { x: 0, y: 0.58, z: 0.48, w: 0.10, h: 0.10, d: 0.50, ...barrelJoint(turret, [0, 0.58, 0.24], 0, 0.08, 0.55), projectileSocket: 'front' },
            { x: -0.085, y: 0.697, z: 0.104, w: 0.16, h: 0.034, d: 0.18, ...hatch },
            { x: -0.46, y: 0.34, z: 0.34, w: 0.075, h: 0.075, d: 0.34, ...barrelJoint([-0.46, 0.34, 0.19], [-0.46, 0.34, 0.19], 0, 0.04, 0.16) },
            { x: 0.46, y: 0.34, z: 0.34, w: 0.075, h: 0.075, d: 0.34, ...barrelJoint([0.46, 0.34, 0.19], [0.46, 0.34, 0.19], 0, 0.04, 0.16) },
            { type: 'cyl', x: -0.14, y: 0.66, z: -0.34, r: 0.055, h: 0.32, seg: 8 }, // 双蒸汽烟囱
            { type: 'cyl', x: 0.14, y: 0.66, z: -0.34, r: 0.055, h: 0.32, seg: 8 },
        ],
        dark: [
            ...makeTrackedUndercarriage({ halfTrack: 0.36, width: 0.18, height: 0.26, radius: 0.194,
                rear: -0.355, front: 0.355, thickness: 0.032, roadZ, roadY: 0.14, roadRadius: 0.09 }),
        ],
    }, { era: 2, style: 'crawler' }, presentation);
}

/**
 * Era 2 火炮：轮式黄铜野战榴弹炮（一对巨大辐条炮轮 + 倾斜装甲防盾 + 后拖炮架驻锄 + 黄铜重炮筒）！
 */
export function createVoxelIndustrialHowitzerBundle(presentation) {
    const trunnion = [0, 0.52, 0.05];
    const barrel = barrelJoint(trunnion, trunnion, 0.42, 0.12, 0);
    return bindVehicle({
        hull: [
            // 炮盾（倾斜钢盾，工业牵引野战炮核心剪影！）
            { x: 0, y: 0.44, z: 0.12, w: 0.64, h: 0.44, d: 0.08, rx: -0.18 },
            { x: 0, y: 0.24, z: 0.08, w: 0.52, h: 0.14, d: 0.32 }, // 炮架大梁
        ],
        accent: [
            // 醒目黄铜高仰角榴弹炮身管 + 液压复进筒！
            { type: 'cyl', x: 0, y: 0.62, z: 0.28, rt: 0.072, rb: 0.095, h: 0.86, seg: 10, rx: Math.PI * 0.5 - 0.42, ...barrel, projectileSocket: 'top' },
            { type: 'cyl', x: 0, y: 0.50, z: 0.20, r: 0.06, h: 0.50, seg: 8, rx: Math.PI * 0.5 - 0.42, ...barrel },
        ],
        dark: [
            // 左右大型辐条炮轮
            ...makeSpokedWheel(-0.38, 0.26, 0.08, { w: 0.10, r: 0.26, seg: 10, physical: true }),
            ...makeSpokedWheel(0.38, 0.26, 0.08, { w: 0.10, r: 0.26, seg: 10, physical: true }),
            // 八字分叉大架拖尾 + 驻锄
            { x: -0.16, y: 0.14, z: -0.32, w: 0.10, h: 0.10, d: 0.72, ry: 0.18 },
            { x: 0.16, y: 0.14, z: -0.32, w: 0.10, h: 0.10, d: 0.72, ry: -0.18 },
            { x: 0, y: 0.10, z: -0.64, w: 0.52, h: 0.14, d: 0.10 },
        ],
    }, { era: 2, style: 'towed' }, presentation);
}

export function createVoxelIndustrialFlakTruckBundle(presentation) {
    const zAxles = [0.32, -0.26];
    const turret = [0, 0.47, -0.16];
    const barrels = barrelJoint(turret, [0, 0.53, -0.16], 0.58, 0.055);
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeSpokedWheel(-0.31, 0.14, zAxles[i], { w: 0.10, r: 0.14, seg: 8, physical: true, steer: i === 0 }),
            ...makeSpokedWheel(0.31, 0.14, zAxles[i], { w: 0.10, r: 0.14, seg: 8, physical: true, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.26, z: 0, w: 0.58, h: 0.16, d: 0.98 }, // 木钢平板货斗
            { x: 0, y: 0.44, z: 0.30, w: 0.48, h: 0.26, d: 0.30 }, // 方正蒸汽卡车驾驶室
        ],
        accent: [
            // 后车厢高射转台 + 双联大口径黄铜高射炮！
            { type: 'cyl', x: 0, y: 0.44, z: -0.16, r: 0.22, h: 0.18, seg: 8, ...turretJoint(turret) },
            { type: 'cyl', x: -0.09, y: 0.66, z: 0.04, r: 0.045, h: 0.62, seg: 8, rx: Math.PI * 0.5 - 0.58, ...barrels, projectileSocket: 'top' },
            { type: 'cyl', x: 0.09, y: 0.66, z: 0.04, r: 0.045, h: 0.62, seg: 8, rx: Math.PI * 0.5 - 0.58, ...barrels, projectileSocket: 'top' },
            { type: 'cyl', x: -0.24, y: 0.60, z: 0.16, r: 0.04, h: 0.28, seg: 6 }, // 驾驶室侧烟囱
            ...sideCabinDoor(-0.244, 0.43, 0.305, 0.21, 0.22),
        ],
        dark: wheels,
    }, { era: 2, style: 'truck', cab: 1 }, presentation);
}

export function createVoxelIndustrialSamTruckBundle(presentation) {
    const zAxles = [0.30, -0.02, -0.32];
    const turret = [0, 0.41, -0.16];
    const rack = barrelJoint(turret, [0, 0.46, -0.33], 0.48, 0);
    const wheels = [];
    for (let i = 0; i < zAxles.length; i += 1) {
        wheels.push(
            ...makeArmoredWheel(-0.31, 0.13, zAxles[i], { w: 0.11, r: 0.125, steer: i === 0 }),
            ...makeArmoredWheel(0.31, 0.13, zAxles[i], { w: 0.11, r: 0.125, steer: i === 0 }),
        );
    }
    return bindVehicle({
        hull: [
            { x: 0, y: 0.25, z: 0, w: 0.58, h: 0.18, d: 0.96 },
            { x: 0, y: 0.44, z: 0.28, w: 0.48, h: 0.22, d: 0.30 },
        ],
        accent: [
            // 喀秋莎式斜角铁轨火箭滑架！
            { x: -0.14, y: 0.58, z: -0.14, w: 0.08, h: 0.08, d: 0.58, rx: -0.48, ...rack, projectileSocket: 'front' },
            { x: 0.0, y: 0.60, z: -0.14, w: 0.08, h: 0.08, d: 0.58, rx: -0.48, ...rack, projectileSocket: 'front' },
            { x: 0.14, y: 0.58, z: -0.14, w: 0.08, h: 0.08, d: 0.58, rx: -0.48, ...rack, projectileSocket: 'front' },
            ...sideCabinDoor(-0.244, 0.44, 0.277, 0.17, 0.24),
        ],
        dark: [
            ...wheels,
            { x: 0, y: 0.44, z: -0.16, w: 0.44, h: 0.10, d: 0.44, ...turretJoint(turret) },
        ],
    }, { era: 2, style: 'eight', cab: 1 }, presentation);
}

export function createVoxelIndustrialMilitiaBundle() {
    return createHumanFigure(FIGURE_ROLE.MILITIA, 2);
}

export function createVoxelIndustrialPioneerBundle() {
    return createHumanFigure(FIGURE_ROLE.PIONEER, 2);
}

export function createVoxelIndustrialOfficerBundle() {
    return createHumanFigure(FIGURE_ROLE.CAPTAIN, 2);
}

export function createVoxelIndustrialWorkerBundle() {
    return createHumanFigure(FIGURE_ROLE.WORKER, 2);
}

export function createVoxelIndustrialCivilianBundle() {
    return createHumanFigure(FIGURE_ROLE.CIVILIAN, 2);
}
