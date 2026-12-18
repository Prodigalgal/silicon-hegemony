/**
 * @file webglSiteGeometries.js
 * @description 3A 级微缩沙盘多部件建筑几何体库（含顶点色 PBR 写实主体 + 少量特征势力缀色 + 自发光点缀）：
 * - 严格贯彻「85% 写实建筑材质（金黄麦浪、原木、茅草、灰石、红砖、沥青、白钢、深钛）+ 15% 势力特征缀色（旗帜、徽盾、檐条、能量镶边）」原则；
 * - 每类建筑仅输出 2~3 个合批 BufferGeometry（natural 写实顶点色主体 / accent 势力特征缀色 / glow 自发光灯窗火晶），保持极低 DrawCall！
 */

import { buildBundle, flagBannerAccent, flagPoleNatural } from './models/siteGeometryParts.js';
import { FIELD_COVER_PROFILES } from '@silicon-hegemony/core/game/battlefield/fieldCoverProfiles.js';

export { createCapitalPrimitiveBundle, createCapitalClassicalBundle, createCapitalModernBundle, createCapitalSiliconBundle, createTownAncientBundle, createTownModernBundle, createTownSiliconBundle, createFarmsteadAncientBundle, createFarmsteadSiliconBundle, createGranaryAncientBundle, createGranaryModernBundle, createWarehouseAncientBundle, createWarehouseModernBundle, createResidentialAncientBundle, createResidentialModernBundle, createResidentialSiliconBundle, createFarmlandBundle, createRuinRubbleBundle } from './models/civicSiteModels.js';

/* ============================================================================
 * 7. 野战要塞（原始木栅哨塔 / 钢筋混凝土碉堡 / 硅基青金护盾棱堡）
 * ============================================================================ */

export function createFortAncientBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.05, z: 0, rt: 0.48, rb: 0.56, h: 0.10, seg: 8, color: 0x8a7052 },
        // 四角原木哨塔腿柱 + 望楼木台 + 倾斜木瓦顶
        ...[[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]].map(([lx, lz]) => ({
            type: 'cyl', x: lx, y: 0.26, z: lz, rt: 0.036, rb: 0.044, h: 0.40, seg: 6, color: 0x633c1b,
        })),
        { type: 'box', x: 0, y: 0.46, z: 0, w: 0.44, h: 0.16, d: 0.44, color: 0x85552c },
        { type: 'cone', x: 0, y: 0.66, z: 0, r: 0.36, h: 0.24, seg: 4, ry: Math.PI * 0.25, color: 0x9c6e3b },
        // 外围一圈矮木栅栏
        { type: 'box', x: 0, y: 0.17, z: 0.36, w: 0.56, h: 0.16, d: 0.05, color: 0x6e4724 },
        { type: 'box', x: 0, y: 0.17, z: -0.36, w: 0.56, h: 0.16, d: 0.05, color: 0x6e4724 },
        ...flagPoleNatural(0, 0.76, 0, 0.34, 0x5c361a),
    ];
    const accent = [
        ...flagBannerAccent(0, 1.09, 0, 0.24, 0.13),
        { type: 'box', x: 0, y: 0.46, z: 0.23, w: 0.14, h: 0.12, d: 0.03 },
    ];
    return buildBundle({ natural, accent });
}

export function createFortModernBundle() {
    const natural = [
        // 沙袋防爆土堤底座
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.56, rb: 0.64, h: 0.12, seg: 8, color: 0x9c8b6e },
        // 厚重斜角钢筋混凝土暗堡主体 + 深黑机枪射孔 + 装甲炮塔穹顶
        { type: 'cyl', x: 0, y: 0.20, z: 0, rt: 0.40, rb: 0.48, h: 0.24, seg: 6, color: 0x94a3b8 },
        { type: 'box', x: 0, y: 0.22, z: 0.40, w: 0.28, h: 0.06, d: 0.08, color: 0x0f172a },
        { type: 'box', x: 0.35, y: 0.22, z: -0.18, w: 0.08, h: 0.06, d: 0.24, ry: 0.5, color: 0x0f172a },
        { type: 'sphere', x: 0, y: 0.32, z: 0, r: 0.20, ws: 8, hs: 5, thetaLen: Math.PI * 0.5, color: 0x64748b },
        { type: 'cyl', x: 0, y: 0.36, z: 0.22, rt: 0.028, rb: 0.032, h: 0.32, seg: 6, rx: Math.PI * 0.5, color: 0x334155 },
        ...flagPoleNatural(-0.30, 0.28, -0.18, 0.34, 0xcbd5e1),
    ];
    const accent = [
        ...flagBannerAccent(-0.30, 0.61, -0.18, 0.20, 0.11),
        { type: 'cyl', x: 0, y: 0.31, z: 0, rt: 0.41, rb: 0.41, h: 0.03, seg: 6 },
    ];
    return buildBundle({ natural, accent });
}

export function createFortSiliconBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.56, rb: 0.64, h: 0.12, seg: 6, color: 0x1e293b },
        { type: 'cyl', x: 0, y: 0.22, z: 0, rt: 0.38, rb: 0.50, h: 0.24, seg: 6, color: 0x475569 },
        ...[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((ang) => ({
            type: 'box',
            x: Math.sin(ang) * 0.42,
            y: 0.30,
            z: Math.cos(ang) * 0.42,
            w: 0.12,
            h: 0.34,
            d: 0.14,
            ry: ang,
            rx: 0.25,
            color: 0x334155,
        })),
    ];
    const accent = [
        ...[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((ang) => ({
            type: 'box',
            x: Math.sin(ang) * 0.46,
            y: 0.24,
            z: Math.cos(ang) * 0.46,
            w: 0.14,
            h: 0.08,
            d: 0.06,
            ry: ang,
        })),
    ];
    const glow = [
        { type: 'sphere', x: 0, y: 0.36, z: 0, r: 0.22, ws: 10, hs: 6, thetaLen: Math.PI * 0.55, color: 0x67e8f9 },
    ];
    return buildBundle({ natural, accent, glow });
}

/* ============================================================================
 * 8. 兵营 / 军工厂 / 民用工厂 / 弹药库 / 油料库 / 补给枢纽
 * ============================================================================ */

export function createFieldCoverBundle(kind) {
    const { width, depth } = FIELD_COVER_PROFILES[kind];
    const natural = [{ w: width, d: depth, y: 0.025, h: 0.05, color: 0x7b6d55 }];

    if (kind === 'timber_barricade') {
        for (let post = 0; post < 9; post += 1) {
            const x = (post - 4) * 0.126;
            const h = post % 2 === 0 ? 0.31 : 0.36;
            natural.push({ w: 0.089, h, d: 0.112, x, y: 0.05 + h / 2, color: post % 2 === 0 ? 0x80603c : 0x67492e });
        }
        natural.push(
            { w: width * 0.93, h: 0.062, d: 0.085, y: 0.15, z: -0.085, color: 0x68452d },
            { w: width * 0.93, h: 0.066, d: 0.075, y: 0.25, z: 0.08, color: 0x9b744b },
        );
    } else if (kind === 'sandbag_wall') {
        natural[0].color = 0x73654e;
        for (let row = 0; row < 2; row += 1) {
            const count = row === 0 ? 6 : 5;
            for (let bag = 0; bag < count; bag += 1) {
                const x = (bag - (count - 1) / 2) * 0.205;
                natural.push({
                    type: 'sphere', ws: 8, hs: 6, r: 0.088, sx: 1.12, sy: 0.62, sz: 1.28,
                    x, y: 0.095 + row * 0.082, z: row % 2 === 0 ? 0.02 : -0.025,
                    color: (bag + row) % 2 === 0 ? 0xb8a37b : 0x998460,
                });
            }
        }
        for (let stake = -2; stake <= 2; stake += 1) {
            natural.push({ w: 0.042, h: 0.24, d: 0.042, x: stake * 0.27, y: 0.145, z: -0.125, color: 0x6d4c30 });
        }
    } else if (kind === 'city_wall') {
        natural[0].color = 0x78746d;
        // 主石砌城墙墙体 + 内侧垛道 + 6 座凸起女墙垛口 + 两翼护墙扶壁（全部严格收敛于 width×depth 基座轮廓内）
        natural.push(
            { w: width * 0.96, h: 0.38, d: depth * 0.78, y: 0.24, color: 0x9ca3af },
            { w: width * 0.94, h: 0.06, d: depth * 0.86, y: 0.44, color: 0x8b9199 },
            { w: 0.18, h: 0.44, d: depth * 0.90, x: -width * 0.43, y: 0.27, color: 0x858b94 },
            { w: 0.18, h: 0.44, d: depth * 0.90, x: width * 0.43, y: 0.27, color: 0x858b94 },
        );
        for (let m = 0; m < 6; m += 1) {
            const mx = (m - 2.5) * 0.285;
            natural.push({
                w: 0.17, h: 0.13, d: 0.105, x: mx, y: 0.525, z: -depth * 0.34,
                color: m % 2 === 0 ? 0xbec3ca : 0xaab0b8,
            });
        }
    } else if (kind === 'sandbag_emplacement') {
        for (let row = 0; row < 3; row += 1) {
            const count = row === 1 ? 5 : 6;
            for (let bag = 0; bag < count; bag += 1) {
                const x = (bag - (count - 1) / 2) * 0.218;
                natural.push({
                    type: 'sphere', ws: 8, hs: 6, r: 0.10, sx: 1.16, sy: 0.63, sz: 1.47,
                    x, y: 0.11 + row * 0.09, z: row % 2 === 0 ? 0.025 : -0.036,
                    color: (bag + row) % 2 === 0 ? 0xab9872 : 0x907c60,
                });
            }
        }
    } else {
        natural[0].color = 0x6b706b;
        natural.push(
            { w: width * 0.86, h: 0.29, d: depth * 0.78, y: 0.183, color: 0x9ba1a0 },
            { w: width * 0.94, h: 0.11, d: depth * 0.9, y: 0.345, color: 0xbfc3bf },
            { w: width * 0.62, h: 0.057, d: 0.035, z: depth * 0.40, y: 0.235, color: 0x2d3436 },
            { w: width * 0.62, h: 0.057, d: 0.035, z: -depth * 0.40, y: 0.235, color: 0x2d3436 },
        );
    }

    return buildBundle({ natural });
}

/**
 * 8b. 工人埋设地雷阵（LANDMINE 专属低矮地雷簇建模：压实浮土方形基垫 + 5 枚压发式圆形反步兵/反装甲地雷 + 四角阵营警示标桩）
 */
export function createLandmineBundle() {
    const natural = [
        // 压实埋雷土层底垫（严格对齐 worldSiteGeometry MODEL_OUTLINES['site.landmine'] = ±0.28）
        { type: 'box', x: 0, y: 0.012, z: 0, w: 0.56, h: 0.024, d: 0.56, color: 0x6b5f4d },
    ];
    const mineOffsets = [
        [0, 0],
        [-0.145, -0.145],
        [0.145, -0.145],
        [-0.145, 0.145],
        [0.145, 0.145],
    ];
    for (let k = 0; k < mineOffsets.length; k += 1) {
        const [mx, mz] = mineOffsets[k];
        natural.push(
            // 军绿金属圆盘雷体
            { type: 'cyl', x: mx, y: 0.042, z: mz, rt: 0.056, rb: 0.066, h: 0.038, seg: 8, color: 0x4b5642 },
            // 顶部压发触发盘
            { type: 'cyl', x: mx, y: 0.066, z: mz, rt: 0.032, rb: 0.038, h: 0.014, seg: 8, color: 0x2f382a },
            // 中央引信帽
            { type: 'cyl', x: mx, y: 0.078, z: mz, rt: 0.012, rb: 0.014, h: 0.012, seg: 6, color: 0xb91c1c },
        );
    }
    const accent = [
        { type: 'box', x: -0.235, y: 0.058, z: -0.235, w: 0.028, h: 0.088, d: 0.028 },
        { type: 'box', x: 0.235, y: 0.058, z: -0.235, w: 0.028, h: 0.088, d: 0.028 },
        { type: 'box', x: -0.235, y: 0.058, z: 0.235, w: 0.028, h: 0.088, d: 0.028 },
        { type: 'box', x: 0.235, y: 0.058, z: 0.235, w: 0.028, h: 0.088, d: 0.028 },
    ];
    return buildBundle({ natural, accent });
}

export function createBarracksBundle() {
    const natural = [
        // 沙石检阅操场
        { type: 'box', x: 0, y: 0.025, z: 0, w: 0.92, h: 0.05, d: 0.78, color: 0xb0a48e },
        // 南北对称双座石砌营房 + 深板岩坡屋顶
        { type: 'box', x: 0, y: 0.17, z: -0.22, w: 0.72, h: 0.24, d: 0.24, color: 0xd9d2c5 },
        { type: 'box', x: 0, y: 0.31, z: -0.22, w: 0.76, h: 0.06, d: 0.28, color: 0x475569 },
        { type: 'box', x: 0, y: 0.17, z: 0.22, w: 0.72, h: 0.24, d: 0.24, color: 0xd9d2c5 },
        { type: 'box', x: 0, y: 0.31, z: 0.22, w: 0.76, h: 0.06, d: 0.28, color: 0x475569 },
        // 中央阅兵旗杆
        ...flagPoleNatural(0, 0.05, 0, 0.72, 0xd4d4d8),
    ];
    const accent = [
        ...flagBannerAccent(0, 0.76, 0, 0.28, 0.15),
        { type: 'box', x: 0, y: 0.28, z: -0.09, w: 0.30, h: 0.04, d: 0.02 },
        { type: 'box', x: 0, y: 0.28, z: 0.09, w: 0.30, h: 0.04, d: 0.02 },
    ];
    return buildBundle({ natural, accent });
}

export function createMilFactoryBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.035, z: 0, w: 0.94, h: 0.07, d: 0.74, color: 0x78716c },
        // 工业红砖与混凝土重型厂房 + 三连锯齿钢架天窗顶
        { type: 'box', x: -0.08, y: 0.24, z: 0, w: 0.66, h: 0.34, d: 0.54, color: 0x9a6b54 },
        ...[-0.26, -0.08, 0.10].map((rx) => ({
            type: 'box', x: rx, y: 0.45, z: 0, w: 0.18, h: 0.11, d: 0.56, rz: 0.35, color: 0x475569,
        })),
        // 高耸工业砖钢大烟囱 + 红白警戒环
        { type: 'cyl', x: 0.34, y: 0.44, z: -0.18, rt: 0.065, rb: 0.10, h: 0.76, seg: 8, color: 0x64748b },
        { type: 'cyl', x: 0.34, y: 0.72, z: -0.18, rt: 0.075, rb: 0.075, h: 0.06, seg: 8, color: 0xd97706 },
        // 室外重装履带/装甲板材堆放区
        { type: 'box', x: 0.34, y: 0.13, z: 0.16, w: 0.18, h: 0.12, d: 0.20, color: 0x52525b },
        ...flagPoleNatural(-0.40, 0.07, 0.28, 0.50, 0x94a3b8),
    ];
    const accent = [
        ...flagBannerAccent(-0.40, 0.56, 0.28, 0.22, 0.12),
        { type: 'box', x: -0.08, y: 0.38, z: 0.28, w: 0.60, h: 0.045, d: 0.025 },
    ];
    const glow = [
        { type: 'box', x: -0.08, y: 0.16, z: 0.28, w: 0.20, h: 0.12, d: 0.02, color: 0xfb923c },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createCivFactoryBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.03, z: 0, w: 0.86, h: 0.06, d: 0.70, color: 0x94a3b8 },
        // 洁净浅灰现代制造厂房 + 弧形钢拱顶 + 玻璃办公附楼
        { type: 'box', x: -0.08, y: 0.20, z: -0.04, w: 0.58, h: 0.28, d: 0.44, color: 0xe2e8f0 },
        { type: 'cyl', x: -0.08, y: 0.34, z: -0.04, rt: 0.22, rb: 0.22, h: 0.58, seg: 10, rz: Math.PI * 0.5, sy: 0.52, color: 0x64748b },
        { type: 'box', x: 0.28, y: 0.17, z: 0.10, w: 0.22, h: 0.22, d: 0.30, color: 0xf1f5f9 },
        { type: 'cyl', x: 0.28, y: 0.38, z: -0.20, rt: 0.05, rb: 0.07, h: 0.56, seg: 8, color: 0x94a3b8 },
    ];
    const accent = [
        { type: 'box', x: 0.28, y: 0.29, z: 0.10, w: 0.24, h: 0.04, d: 0.32 },
        { type: 'box', x: -0.08, y: 0.30, z: 0.19, w: 0.52, h: 0.04, d: 0.02 },
    ];
    return buildBundle({ natural, accent });
}

export function createAmmoDepotBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.03, z: 0, w: 0.86, h: 0.06, d: 0.68, color: 0x847a66 },
        // 双座覆土混凝土拱形弹药掩体库
        { type: 'cyl', x: -0.18, y: 0.15, z: -0.04, rt: 0.18, rb: 0.20, h: 0.44, seg: 8, rx: Math.PI * 0.5, color: 0x6b7264 },
        { type: 'cyl', x: 0.18, y: 0.15, z: -0.04, rt: 0.18, rb: 0.20, h: 0.44, seg: 8, rx: Math.PI * 0.5, color: 0x6b7264 },
        // 防爆钢门 + 军绿弹药箱托盘
        { type: 'box', x: -0.18, y: 0.14, z: 0.19, w: 0.14, h: 0.14, d: 0.03, color: 0x334155 },
        { type: 'box', x: 0.18, y: 0.14, z: 0.19, w: 0.14, h: 0.14, d: 0.03, color: 0x334155 },
        { type: 'box', x: 0, y: 0.10, z: 0.26, w: 0.18, h: 0.08, d: 0.10, color: 0x4d6b3b },
        ...flagPoleNatural(0, 0.06, -0.28, 0.44, 0x94a3b8),
    ];
    const accent = [
        ...flagBannerAccent(0, 0.49, -0.28, 0.20, 0.11),
    ];
    return buildBundle({ natural, accent });
}

export function createFuelDepotBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.035, z: 0, w: 0.88, h: 0.07, d: 0.66, color: 0x78716c },
        // 三座洁净银白立式储油罐 + 钢管道桥
        { type: 'cyl', x: -0.24, y: 0.24, z: -0.04, rt: 0.15, rb: 0.15, h: 0.34, seg: 12, color: 0xf1f5f9 },
        { type: 'cyl', x: 0.04, y: 0.24, z: -0.04, rt: 0.15, rb: 0.15, h: 0.34, seg: 12, color: 0xe2e8f0 },
        { type: 'cyl', x: 0.30, y: 0.21, z: -0.04, rt: 0.13, rb: 0.13, h: 0.28, seg: 12, color: 0xf1f5f9 },
        { type: 'box', x: 0.04, y: 0.42, z: -0.04, w: 0.56, h: 0.03, d: 0.08, color: 0x64748b },
        // 泵站房
        { type: 'box', x: -0.10, y: 0.14, z: 0.22, w: 0.28, h: 0.14, d: 0.14, color: 0xcbd5e1 },
    ];
    const accent = [
        // 仅中罐窄腰线 + 泵房饰条带势力色
        { type: 'cyl', x: 0.04, y: 0.30, z: -0.04, rt: 0.156, rb: 0.156, h: 0.045, seg: 12 },
        { type: 'box', x: -0.10, y: 0.22, z: 0.22, w: 0.30, h: 0.03, d: 0.16 },
    ];
    return buildBundle({ natural, accent });
}

export function createSupplyDepotBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.03, z: 0, w: 0.84, h: 0.06, d: 0.68, color: 0x9ca3af },
        // 拱形后勤大棚 + 木货箱 + 通信天线杆
        { type: 'cyl', x: -0.08, y: 0.18, z: -0.04, rt: 0.22, rb: 0.24, h: 0.52, seg: 10, rz: Math.PI * 0.5, color: 0xd6cfc2 },
        { type: 'box', x: 0.28, y: 0.13, z: 0.08, w: 0.16, h: 0.12, d: 0.18, color: 0xc98a3c },
        { type: 'box', x: 0.28, y: 0.12, z: -0.14, w: 0.14, h: 0.10, d: 0.14, color: 0x6b7280 },
        ...flagPoleNatural(0.32, 0.06, -0.26, 0.54, 0xcbd5e1),
    ];
    const accent = [
        ...flagBannerAccent(0.32, 0.59, -0.26, 0.20, 0.11),
        { type: 'box', x: -0.08, y: 0.39, z: -0.04, w: 0.50, h: 0.035, d: 0.07 },
    ];
    return buildBundle({ natural, accent });
}

/* ============================================================================
 * 9. 空军基地 / 海军码头 / 算力节点 / 导弹防空发射井
 * ============================================================================ */

export function createAirbaseBundle(separateRunway = false) {
    const natural = [
        { type: 'box', x: 0, y: 0.035, z: 0.08, w: 1.32, h: 0.07, d: 0.34, color: separateRunway ? 0x73726a : 0x334155 },
        ...[-0.44, -0.16, 0.16, 0.44].map((mx) => separateRunway
            ? { type: 'box', x: mx, y: 0.073, z: 0.08, w: 0.012, h: 0.005, d: 0.22, color: 0xd0a850 }
            : { type: 'box', x: mx, y: 0.073, z: 0.08, w: 0.14, h: 0.008, d: 0.03, color: 0xf8fafc }),
        // 弧形波纹钢机库
        { type: 'cyl', x: -0.24, y: 0.17, z: -0.24, rt: 0.18, rb: 0.18, h: 0.44, seg: 10, rz: Math.PI * 0.5, color: 0xcbd5e1 },
        { type: 'box', x: -0.24, y: 0.13, z: -0.06, w: 0.32, h: 0.18, d: 0.03, color: 0x1e293b },
        // 空管塔台 + 顶部白色球形雷达罩
        { type: 'cyl', x: 0.32, y: 0.24, z: -0.24, rt: 0.07, rb: 0.10, h: 0.42, seg: 8, color: 0xe2e8f0 },
        { type: 'cyl', x: 0.32, y: 0.48, z: -0.24, rt: 0.13, rb: 0.10, h: 0.10, seg: 8, color: 0x38bdf8 },
        { type: 'sphere', x: 0.32, y: 0.59, z: -0.24, r: 0.08, ws: 8, hs: 6, color: 0xf8fafc },
    ];
    const accent = [
        // 仅机库顶部窄条 + 塔台小旗带势力色
        { type: 'box', x: -0.24, y: 0.35, z: -0.24, w: 0.42, h: 0.035, d: 0.08 },
        ...flagBannerAccent(0.44, 0.48, -0.24, 0.18, 0.10),
    ];
    const glow = [
        { type: 'box', x: -0.60, y: 0.08, z: -0.06, w: 0.04, h: 0.03, d: 0.04, color: 0x4ade80 },
        { type: 'box', x: 0.60, y: 0.08, z: 0.22, w: 0.04, h: 0.03, d: 0.04, color: 0xfbbf24 },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createNavalBaseAncientBundle() {
    const natural = [
        // 原始/古典石木岸堤基座 + 深入水底的深棕圆木桥墩（防斜坡悬空！）
        { type: 'box', x: -0.26, y: -0.06, z: 0, w: 0.50, h: 0.42, d: 0.70, color: 0x8d7b68 },
        { type: 'box', x: -0.26, y: 0.14, z: 0, w: 0.44, h: 0.05, d: 0.64, color: 0x9c7246 },
        // 伸向蓝海 (+X) 的实木栈桥甲板与两侧系泊木桩
        { type: 'box', x: 0.34, y: 0.09, z: -0.06, w: 0.84, h: 0.06, d: 0.25, color: 0xa17347 },
        { type: 'box', x: 0.34, y: 0.125, z: -0.17, w: 0.82, h: 0.025, d: 0.03, color: 0x6b4423 },
        { type: 'box', x: 0.34, y: 0.125, z: 0.05, w: 0.82, h: 0.025, d: 0.03, color: 0x6b4423 },
        // 6 根深插海床的粗圆木桩（y = -0.80..+0.15，陡岸也绝不悬空！）
        { type: 'cyl', x: 0.08, y: -0.32, z: -0.16, rt: 0.036, rb: 0.044, h: 0.96, seg: 6, color: 0x5c3a21 },
        { type: 'cyl', x: 0.08, y: -0.32, z: 0.04, rt: 0.036, rb: 0.044, h: 0.96, seg: 6, color: 0x5c3a21 },
        { type: 'cyl', x: 0.38, y: -0.32, z: -0.16, rt: 0.036, rb: 0.044, h: 0.96, seg: 6, color: 0x5c3a21 },
        { type: 'cyl', x: 0.38, y: -0.32, z: 0.04, rt: 0.036, rb: 0.044, h: 0.96, seg: 6, color: 0x5c3a21 },
        { type: 'cyl', x: 0.68, y: -0.32, z: -0.16, rt: 0.036, rb: 0.044, h: 0.96, seg: 6, color: 0x5c3a21 },
        { type: 'cyl', x: 0.68, y: -0.32, z: 0.04, rt: 0.036, rb: 0.044, h: 0.96, seg: 6, color: 0x5c3a21 },
        // 岸边木质渡口船棚 + 茅草斜顶 + 堆放木箱货物
        { type: 'box', x: -0.28, y: 0.24, z: 0.12, w: 0.28, h: 0.16, d: 0.24, color: 0x8b5a2b },
        { type: 'cone', x: -0.28, y: 0.39, z: 0.12, r: 0.24, h: 0.16, seg: 4, ry: Math.PI * 0.25, color: 0xc29b61 },
        { type: 'box', x: -0.20, y: 0.20, z: -0.18, w: 0.11, h: 0.10, d: 0.11, color: 0xd99b43 },
        { type: 'box', x: -0.32, y: 0.19, z: -0.16, w: 0.09, h: 0.08, d: 0.09, color: 0xb47936 },
        // 系泊在栈桥南侧的一艘待发独木小舟
        { type: 'box', x: 0.36, y: 0.02, z: 0.23, w: 0.36, h: 0.06, d: 0.11, color: 0x7c4a21 },
        { type: 'box', x: 0.36, y: 0.055, z: 0.23, w: 0.24, h: 0.02, d: 0.08, color: 0xc49a6c },
        // 渡口木灯柱与势力旗杆
        { type: 'cyl', x: 0.68, y: 0.22, z: -0.16, rt: 0.018, rb: 0.022, h: 0.24, seg: 6, color: 0x4a2f18 },
        ...flagPoleNatural(-0.10, 0.16, 0.24, 0.42, 0x7c4a21),
    ];
    const accent = [
        ...flagBannerAccent(-0.10, 0.56, 0.24, 0.22, 0.12),
        { type: 'box', x: 0.36, y: 0.08, z: 0.23, w: 0.08, h: 0.03, d: 0.08 },
    ];
    const glow = [
        { type: 'oct', x: 0.68, y: 0.36, z: -0.16, r: 0.055, color: 0xfde047 },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createNavalBaseBundle() {
    const natural = [
        // 混凝土防波堤岸壁 + 深插海底的稳固混凝土桥墩 + 伸入水域的栈桥码头
        { type: 'box', x: -0.24, y: -0.06, z: 0, w: 0.48, h: 0.48, d: 0.68, color: 0x94a3b8 },
        { type: 'box', x: 0.32, y: 0.08, z: -0.14, w: 0.76, h: 0.07, d: 0.20, color: 0x9c7246 },
        { type: 'box', x: 0.32, y: 0.08, z: 0.16, w: 0.76, h: 0.07, d: 0.18, color: 0x9c7246 },
        { type: 'cyl', x: 0.20, y: -0.35, z: -0.14, rt: 0.045, rb: 0.056, h: 0.86, seg: 6, color: 0x475569 },
        { type: 'cyl', x: 0.58, y: -0.35, z: -0.14, rt: 0.045, rb: 0.056, h: 0.86, seg: 6, color: 0x475569 },
        { type: 'cyl', x: 0.20, y: -0.35, z: 0.16, rt: 0.045, rb: 0.056, h: 0.86, seg: 6, color: 0x475569 },
        { type: 'cyl', x: 0.58, y: -0.35, z: 0.16, rt: 0.045, rb: 0.056, h: 0.86, seg: 6, color: 0x475569 },
        // 港务仓库 + 明黄港口龙门吊臂
        { type: 'box', x: -0.26, y: 0.24, z: 0.10, w: 0.32, h: 0.18, d: 0.26, color: 0xe2e8f0 },
        { type: 'box', x: 0.02, y: 0.26, z: -0.14, w: 0.08, h: 0.32, d: 0.08, color: 0xeab308 },
        { type: 'box', x: 0.16, y: 0.40, z: -0.14, w: 0.36, h: 0.05, d: 0.06, rz: 0.16, color: 0xeab308 },
        // 白色灯塔
        { type: 'cyl', x: -0.34, y: 0.34, z: -0.22, rt: 0.065, rb: 0.10, h: 0.44, seg: 8, color: 0xf8fafc },
        ...flagPoleNatural(-0.10, 0.18, 0.24, 0.44, 0xcbd5e1),
    ];
    const accent = [
        ...flagBannerAccent(-0.10, 0.61, 0.24, 0.22, 0.12),
        { type: 'cyl', x: -0.34, y: 0.38, z: -0.22, rt: 0.078, rb: 0.084, h: 0.08, seg: 8 },
    ];
    const glow = [
        { type: 'oct', x: -0.34, y: 0.60, z: -0.22, r: 0.075, color: 0xfef08a },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createServerNodeBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.36, rb: 0.44, h: 0.12, seg: 8, color: 0x1e293b },
        { type: 'box', x: 0, y: 0.40, z: 0, w: 0.24, h: 0.62, d: 0.24, color: 0x0f172a },
        ...[[-0.16, 0], [0.16, 0], [0, -0.16], [0, 0.16]].map(([fx, fz]) => ({
            type: 'box', x: fx, y: 0.36, z: fz, w: fx ? 0.06 : 0.16, h: 0.52, d: fz ? 0.06 : 0.16, color: 0x475569,
        })),
    ];
    const accent = [
        { type: 'cyl', x: 0, y: 0.13, z: 0, rt: 0.38, rb: 0.39, h: 0.035, seg: 8 },
    ];
    const glow = [
        { type: 'oct', x: 0, y: 0.84, z: 0, r: 0.13, sy: 1.6, color: 0x67e8f9 },
        { type: 'box', x: 0, y: 0.42, z: 0.13, w: 0.08, h: 0.42, d: 0.02, color: 0x22d3ee },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createMissileSiloBundle() {
    const opening = { type: 'cyl', x: -0.06, y: 0.18, z: 0, rt: 0.15, rb: 0.15, h: 0.06, seg: 10, color: 0x0f172a };
    const natural = [
        // 厚重钢筋混凝土发射坪 + 装甲发射井圆口盖 + 紧凑雷达罩（可旋转俯仰导弹发射架由动画层 60 FPS 独立驱动！）
        { type: 'cyl', x: 0, y: 0.05, z: 0, rt: 0.48, rb: 0.54, h: 0.10, seg: 8, color: 0x64748b },
        { type: 'cyl', x: -0.06, y: 0.14, z: 0, rt: 0.22, rb: 0.26, h: 0.12, seg: 10, color: 0x334155 },
        opening,
        { type: 'sphere', x: 0.26, y: 0.18, z: 0.12, r: 0.12, ws: 8, hs: 6, color: 0xe2e8f0 },
    ];
    const accent = [
        { type: 'cyl', x: 0, y: 0.10, z: 0, rt: 0.49, rb: 0.49, h: 0.025, seg: 8 },
    ];
    const glow = [
        { type: 'oct', x: 0.26, y: 0.33, z: 0.12, r: 0.045, color: 0x38bdf8 },
    ];
    const bundle = buildBundle({ natural, accent, glow });
    bundle.natural.userData.projectileSockets = [{ point: [opening.x, opening.y + opening.h / 2, opening.z] }];
    return bundle;
}

/**
 * 9b. 防空导弹雷达阵地（AIR_DEFENSE_SITE 专属独立建模：六角基座 + 追踪火控雷达方舱；四联装防空导弹转台与仰角发射箱由动画层实时转向俯仰！）
 */
export function createAirDefenseSamBundle() {
    const natural = [
        // 六角钢筋混凝土阵地基台与护坡
        { type: 'cyl', x: 0, y: 0.05, z: 0, rt: 0.48, rb: 0.55, h: 0.10, seg: 6, color: 0x64748b },
        // 中央液压转台底环
        { type: 'cyl', x: -0.10, y: 0.11, z: 0.02, rt: 0.20, rb: 0.23, h: 0.06, seg: 8, color: 0x334155 },
        // 侧边相控阵火控雷达塔 + 指挥方舱
        { type: 'box', x: 0.24, y: 0.18, z: -0.10, w: 0.22, h: 0.16, d: 0.24, color: 0x475569 },
        { type: 'cyl', x: 0.24, y: 0.36, z: -0.10, rt: 0.04, rb: 0.055, h: 0.24, seg: 6, color: 0x94a3b8 },
        { type: 'box', x: 0.24, y: 0.50, z: -0.08, w: 0.26, h: 0.16, d: 0.05, rx: -0.22, color: 0xe2e8f0 },
        ...flagPoleNatural(-0.34, 0.10, -0.26, 0.38, 0x94a3b8),
    ];
    const accent = [
        { type: 'cyl', x: -0.10, y: 0.145, z: 0.02, rt: 0.205, rb: 0.205, h: 0.025, seg: 8 },
        ...flagBannerAccent(-0.34, 0.46, -0.26, 0.18, 0.10),
    ];
    const glow = [
        { type: 'oct', x: 0.24, y: 0.62, z: -0.08, r: 0.045, color: 0x38bdf8 },
    ];
    return buildBundle({ natural, accent, glow });
}

/**
 * 9c. 防空机枪阵地（AA_MG_TURRET 专属独立建模：八角沙袋掩体基座 + 环形胸墙；装甲炮塔与四联装长管速射防空机枪由动画层 60 FPS 实时转向与俯仰！）
 */
export function createAaMgTurretBundle() {
    const natural = [
        // 八角沙袋掩体基座与环形胸墙护盾
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.44, rb: 0.50, h: 0.12, seg: 8, color: 0xa8926d },
        { type: 'cyl', x: 0, y: 0.15, z: 0, rt: 0.36, rb: 0.40, h: 0.10, seg: 8, color: 0x78716c },
        // 角落备弹木箱堆
        { type: 'box', x: 0.28, y: 0.16, z: 0.22, w: 0.13, h: 0.10, d: 0.12, color: 0x854d0e },
        { type: 'box', x: -0.28, y: 0.16, z: -0.22, w: 0.12, h: 0.10, d: 0.12, color: 0x713f12 },
        ...flagPoleNatural(-0.30, 0.12, 0.24, 0.34, 0x78716c),
    ];
    const accent = [
        { type: 'cyl', x: 0, y: 0.205, z: 0, rt: 0.35, rb: 0.35, h: 0.025, seg: 8 },
        ...flagBannerAccent(-0.30, 0.44, 0.24, 0.16, 0.09),
    ];
    const glow = [
        { type: 'oct', x: 0, y: 0.24, z: 0, r: 0.025, color: 0xfbbf24 },
    ];
    return buildBundle({ natural, accent, glow });
}

/**
 * 9d. 货运停车场 / 车马驿站（MOTOR_POOL 专属独立建模：沥青停放广场 + 洁白停车位标线 + 钢棚车库雨棚 + 黄色调度岗亭与道闸 + 待命货车剪影）
 */
export function createMotorPoolBundle() {
    const natural = [
        // 宽阔硬化停放广场基坪
        { type: 'box', x: 0, y: 0.035, z: 0, w: 0.96, h: 0.07, d: 0.86, color: 0x475569 },
        { type: 'box', x: 0, y: 0.072, z: 0.04, w: 0.88, h: 0.012, d: 0.74, color: 0x334155 },
        // 清晰洁白停车位标线（4 条车位分隔线 + 横向车位标线，一眼认出停车场！）
        ...[-0.30, -0.10, 0.10, 0.30].map((lx) => ({
            type: 'box', x: lx, y: 0.082, z: 0.18, w: 0.022, h: 0.008, d: 0.30, color: 0xf8fafc,
        })),
        { type: 'box', x: 0, y: 0.082, z: 0.02, w: 0.76, h: 0.008, d: 0.024, color: 0xf8fafc },
        // 后排开放式钢结构车辆检修车棚（立柱 + 斜顶雨棚）
        { type: 'box', x: -0.10, y: 0.30, z: -0.24, w: 0.68, h: 0.04, d: 0.30, rx: 0.10, color: 0x94a3b8 },
        { type: 'box', x: -0.41, y: 0.18, z: -0.35, w: 0.04, h: 0.22, d: 0.04, color: 0x64748b },
        { type: 'box', x: -0.10, y: 0.18, z: -0.35, w: 0.04, h: 0.22, d: 0.04, color: 0x64748b },
        { type: 'box', x: 0.21, y: 0.18, z: -0.35, w: 0.04, h: 0.22, d: 0.04, color: 0x64748b },
        { type: 'box', x: -0.41, y: 0.18, z: -0.12, w: 0.04, h: 0.20, d: 0.04, color: 0x64748b },
        { type: 'box', x: 0.21, y: 0.18, z: -0.12, w: 0.04, h: 0.20, d: 0.04, color: 0x64748b },
        // 车棚内 1 辆停泊待命的微型厢式货车剪影
        { type: 'box', x: -0.22, y: 0.14, z: -0.24, w: 0.14, h: 0.11, d: 0.22, color: 0xd6c89d },
        { type: 'box', x: -0.22, y: 0.13, z: -0.10, w: 0.13, h: 0.09, d: 0.08, color: 0xeab308 },
        // 入口调度岗亭 + 黄白起落道闸杆
        { type: 'box', x: 0.36, y: 0.17, z: -0.20, w: 0.18, h: 0.18, d: 0.20, color: 0xe2e8f0 },
        { type: 'box', x: 0.36, y: 0.27, z: -0.20, w: 0.22, h: 0.035, d: 0.24, color: 0xd97706 },
        { type: 'box', x: 0.34, y: 0.14, z: 0.34, w: 0.06, h: 0.13, d: 0.06, color: 0xeab308 },
        { type: 'box', x: 0.22, y: 0.18, z: 0.34, w: 0.22, h: 0.022, d: 0.022, rz: 0.20, color: 0xf8fafc },
        ...flagPoleNatural(0.38, 0.28, -0.26, 0.34, 0xcbd5e1),
    ];
    const accent = [
        { type: 'box', x: -0.10, y: 0.33, z: -0.24, w: 0.66, h: 0.026, d: 0.07 },
        ...flagBannerAccent(0.38, 0.60, -0.26, 0.18, 0.10),
    ];
    const glow = [
        { type: 'oct', x: 0.34, y: 0.24, z: 0.34, r: 0.035, color: 0x4ade80 },
    ];
    return buildBundle({ natural, accent, glow });
}
