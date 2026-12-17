import { bindVehicle } from './rig/bindVehicle.js';
/**
 * @file eraUnitGeometriesEarly.js
 * @description Era 0（原始部落补全）与 Era 1（古典铁器专属）全套骨骼绑定 3D 体素单位几何体构造器：
 * - Era 0：原始部落斥候工兵（图腾标桩）、石锛工匠、编篮采集平民；
 * - Era 1：青铜羽冠方阵重装枪兵（Hoplite）、铁盔长弓手、横臂钢弩手、金饰双旗重战车、羽盔轻标枪兵（Peltast）、
 *   罗马塔盾重步兵（Scutum）、铁锅盔征召民兵、青铜攻城工兵、横羽冠百夫长（鹰旗）、石匠工人、斗笠农夫。
 */

import { BATTLEFIELD_ROLES as FIGURE_ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { createHumanFigure } from './figureAsset.js';
import { LIMB_IDS } from './rigAssetCatalog.js';
import {
    makeArticulatedHorseLegs,
    makeSpokedWheel,
} from './voxelPrimitiveBuilder.js';

// ═══════════════════════════════════════════════════════════════════
// Era 0：原始部落补全（工兵 / 工人 / 平民专属原始造型）
// ═══════════════════════════════════════════════════════════════════

export function createVoxelPrimitivePioneerBundle() {
    return createHumanFigure(FIGURE_ROLE.PIONEER, 0);
}

export function createVoxelPrimitiveWorkerBundle() {
    return createHumanFigure(FIGURE_ROLE.WORKER, 0);
}

export function createVoxelPrimitiveCivilianBundle() {
    return createHumanFigure(FIGURE_ROLE.CIVILIAN, 0);
}

// ═══════════════════════════════════════════════════════════════════
// Era 1：古典铁器专属模型（11 套全新青铜/精铁古典造型）
// ═══════════════════════════════════════════════════════════════════

export function createVoxelClassicalHopliteBundle() {
    return createHumanFigure(FIGURE_ROLE.RIFLEMAN, 1);
}

export function createVoxelClassicalLongbowBundle() {
    return createHumanFigure(FIGURE_ROLE.ARCHER, 1);
}

export function createVoxelClassicalCrossbowBundle() {
    return createHumanFigure(FIGURE_ROLE.MG_TROOPER, 1);
}

export function createVoxelClassicalWarChariotBundle(presentation) {
    const hHeadPv = [0, 0.50, 0.56];
    const hTailPv = [0, 0.45, -0.02];
    const flagPvL = [-0.263, 1.02, -0.39];
    const flagPvR = [0.263, 1.02, -0.39];
    return bindVehicle({
        hull: [
            // 战马身披阵营色马铠披挂
            { x: 0, y: 0.52, z: 0.30, w: 0.38, h: 0.22, d: 0.52, horse: true },
            { x: -0.263, y: 1.02, z: -0.49, w: 0.012, h: 0.13, d: 0.20, limb: LIMB_IDS.BANNER, pivot: flagPvL, amp: 1.0, decorative: true },
            { x: 0.263, y: 1.02, z: -0.49, w: 0.012, h: 0.13, d: 0.20, limb: LIMB_IDS.BANNER, pivot: flagPvR, amp: 1.0, phaseOff: 1.4, decorative: true },
        ],
        accent: [
            // 战马青铜面甲与昂首颈部
            { x: 0, y: 0.64, z: 0.62, w: 0.19, h: 0.24, d: 0.22, rx: -0.36, limb: LIMB_IDS.HORSE_HEAD, pivot: hHeadPv, amp: 1.0 },
            { x: 0, y: 0.72, z: 0.74, w: 0.16, h: 0.14, d: 0.24, rx: 0.25, limb: LIMB_IDS.HORSE_HEAD, pivot: hHeadPv, amp: 1.0 },
        ],
        dark: [
            // 战马躯干、四条奔腾马腿、马尾
            { x: 0, y: 0.44, z: 0.30, w: 0.34, h: 0.26, d: 0.64, horse: true },
            ...makeArticulatedHorseLegs({ xOff: 0.14, zFront: 0.56, zRear: 0.04, topY: 0.34, w: 0.095, d: 0.11, amp: 1.05 }),
            { x: 0, y: 0.40, z: -0.06, w: 0.07, h: 0.22, d: 0.07, rx: 0.55, limb: LIMB_IDS.HORSE_TAIL, pivot: hTailPv, amp: 1.0 },
            // 双侧大型辐条战车轮
            ...makeSpokedWheel(-0.34, 0.24, -0.34, { w: 0.08, r: 0.24, seg: 20, physical: true }),
            ...makeSpokedWheel(0.34, 0.24, -0.34, { w: 0.08, r: 0.24, seg: 20, physical: true }),
            // 旗杆
            { x: -0.263, y: 0.76, z: -0.39, w: 0.024, h: 0.67, d: 0.024, decorative: true },
            { x: 0.263, y: 0.76, z: -0.39, w: 0.024, h: 0.67, d: 0.024, decorative: true },
        ],
    }, { era: 1, style: 'cart' }, presentation);
}

export function createVoxelClassicalPeltastBundle() {
    return createHumanFigure(FIGURE_ROLE.ROCKET_TROOPER, 1);
}

export function createVoxelClassicalTowerShieldBundle() {
    return createHumanFigure(FIGURE_ROLE.VANGUARD, 1);
}

export function createVoxelClassicalLevyMilitiaBundle() {
    return createHumanFigure(FIGURE_ROLE.MILITIA, 1);
}

export function createVoxelClassicalSapperBundle() {
    return createHumanFigure(FIGURE_ROLE.PIONEER, 1);
}

export function createVoxelClassicalCenturionBundle() {
    return createHumanFigure(FIGURE_ROLE.CAPTAIN, 1);
}

export function createVoxelClassicalMasonBundle() {
    return createHumanFigure(FIGURE_ROLE.WORKER, 1);
}

export function createVoxelClassicalPeasantBundle() {
    return createHumanFigure(FIGURE_ROLE.CIVILIAN, 1);
}
