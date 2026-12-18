import { getResidentialDoor } from '@silicon-hegemony/core/game/sovereignty/residentialEntrances.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { receivingShell } from './receivingBayModels.js';
import { buildBundle, flagBannerAccent, flagPoleNatural } from './siteGeometryParts.js';

/* ============================================================================
 * 1. 首都（按 4 时代视觉谱系精细雕刻：原始篝火长屋 → 古典石砌城堡 → 现代穹顶议会 → 硅基光塔）
 * ============================================================================ */

export function createCapitalPrimitiveBundle() {
    const natural = [
        // 夯土碎石议事广场底座
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.92, rb: 1.04, h: 0.12, seg: 12, color: 0x9c8260 },
        { type: 'cyl', x: 0, y: 0.12, z: 0, rt: 0.80, rb: 0.84, h: 0.03, seg: 12, color: 0xb29874 },
        // 酋长原木长屋主体 + 门廊梁柱 + 深色拱门
        { type: 'box', x: 0, y: 0.27, z: -0.18, w: 0.72, h: 0.28, d: 0.44, color: 0x8a5a32 },
        { type: 'box', x: -0.34, y: 0.28, z: 0.03, w: 0.07, h: 0.30, d: 0.07, color: 0x5c381c },
        { type: 'box', x: 0.34, y: 0.28, z: 0.03, w: 0.07, h: 0.30, d: 0.07, color: 0x5c381c },
        { type: 'box', x: 0, y: 0.22, z: 0.04, w: 0.16, h: 0.18, d: 0.04, color: 0x2b190d },
        // 层叠金黄茅草尖顶 + 深木屋脊梁与部落牛角脊饰
        { type: 'cone', x: 0, y: 0.56, z: -0.18, r: 0.54, h: 0.36, seg: 4, ry: Math.PI * 0.25, sx: 1.24, sz: 0.86, color: 0xdcb25a },
        { type: 'cone', x: 0, y: 0.67, z: -0.18, r: 0.34, h: 0.22, seg: 4, ry: Math.PI * 0.25, sx: 1.24, sz: 0.84, color: 0xc99c42 },
        { type: 'box', x: 0, y: 0.76, z: -0.18, w: 0.56, h: 0.05, d: 0.06, color: 0x4e2d16 },
        // 广场左侧石砌储粮棚与木桶
        { type: 'cyl', x: -0.56, y: 0.20, z: 0.16, rt: 0.13, rb: 0.14, h: 0.16, seg: 7, color: 0xa68966 },
        { type: 'cone', x: -0.56, y: 0.34, z: 0.16, r: 0.18, h: 0.14, seg: 7, color: 0xd9ad50 },
        { type: 'cyl', x: -0.34, y: 0.18, z: 0.34, rt: 0.06, rb: 0.06, h: 0.10, seg: 6, color: 0x7c4a21 },
        // 部落中央石圈篝火塘 + 焦黑柴火
        { type: 'cyl', x: 0, y: 0.15, z: 0.36, rt: 0.24, rb: 0.27, h: 0.08, seg: 10, color: 0x78716c },
        { type: 'cyl', x: 0, y: 0.17, z: 0.36, rt: 0.17, rb: 0.17, h: 0.05, seg: 8, color: 0x292524 },
        { type: 'box', x: 0, y: 0.21, z: 0.36, w: 0.22, h: 0.04, d: 0.05, ry: 0.5, color: 0x451a03 },
        { type: 'box', x: 0, y: 0.21, z: 0.36, w: 0.22, h: 0.04, d: 0.05, ry: -0.7, color: 0x451a03 },
        // 外围一圈削尖橡木护栏木桩（留出南侧入口）
        ...[-2.4, -1.9, -1.4, -0.9, -0.4, 0.4, 0.9, 1.4, 1.9, 2.4].map((ang) => ({
            type: 'cyl',
            x: Math.sin(ang) * 0.86,
            y: 0.24,
            z: -Math.cos(ang) * 0.86,
            rt: 0.032,
            rb: 0.045,
            h: 0.28,
            seg: 5,
            color: 0x6b4423,
        })),
        // 右侧高耸雕木图腾旗杆
        ...flagPoleNatural(0.54, 0.12, 0.18, 0.96, 0x5c361a),
        { type: 'box', x: 0.54, y: 0.72, z: 0.18, w: 0.22, h: 0.05, d: 0.05, color: 0x784421 },
    ];

    const accent = [
        // 仅图腾飘旗 + 长屋门楣徽盾 + 屋脊小饰带使用势力色（约 12%）
        ...flagBannerAccent(0.54, 1.06, 0.18, 0.30, 0.18),
        { type: 'box', x: 0, y: 0.35, z: 0.06, w: 0.14, h: 0.11, d: 0.03 },
        { type: 'box', x: 0, y: 0.79, z: -0.18, w: 0.24, h: 0.035, d: 0.075 },
    ];

    const glow = [
        { type: 'oct', x: 0, y: 0.32, z: 0.36, r: 0.16, sy: 1.55, color: 0xfef08a },
        { type: 'oct', x: 0.05, y: 0.26, z: 0.39, r: 0.11, sy: 1.35, color: 0xf97316 },
    ];

    return buildBundle({ natural, accent, glow });
}

export function createCapitalClassicalBundle() {
    const natural = [
        // 阶梯青石城基
        { type: 'box', x: 0, y: 0.07, z: 0, w: 1.34, h: 0.14, d: 1.34, color: 0x9ca3af },
        // 四面外城墙 + 垛口女墙
        { type: 'box', x: 0, y: 0.26, z: -0.54, w: 1.12, h: 0.28, d: 0.14, color: 0xcbd5e1 },
        { type: 'box', x: 0, y: 0.26, z: 0.54, w: 1.12, h: 0.28, d: 0.14, color: 0xcbd5e1 },
        { type: 'box', x: -0.54, y: 0.26, z: 0, w: 0.14, h: 0.28, d: 1.12, color: 0xcbd5e1 },
        { type: 'box', x: 0.54, y: 0.26, z: 0, w: 0.14, h: 0.28, d: 1.12, color: 0xcbd5e1 },
        // 南侧突出拱形城门楼 + 橡木铁栅门
        { type: 'box', x: 0, y: 0.34, z: 0.58, w: 0.36, h: 0.42, d: 0.22, color: 0xd6d3d1 },
        { type: 'box', x: 0, y: 0.22, z: 0.68, w: 0.16, h: 0.22, d: 0.05, color: 0x3f230e },
        // 四角圆柱角楼 + 深岩灰尖顶
        ...[[-0.56, -0.56], [0.56, -0.56], [-0.56, 0.56], [0.56, 0.56]].flatMap(([tx, tz]) => [
            { type: 'cyl', x: tx, y: 0.38, z: tz, rt: 0.16, rb: 0.18, h: 0.54, seg: 8, color: 0xd6d3d1 },
            { type: 'cyl', x: tx, y: 0.66, z: tz, rt: 0.19, rb: 0.17, h: 0.06, seg: 8, color: 0x94a3b8 },
            { type: 'cone', x: tx, y: 0.84, z: tz, r: 0.21, h: 0.30, seg: 8, color: 0x475569 },
        ]),
        // 中央高耸石砌主堡（Keep）+ 扶壁 + 深灰石瓦坡顶
        { type: 'box', x: 0, y: 0.52, z: -0.04, w: 0.64, h: 0.72, d: 0.58, color: 0xe7e5e4 },
        { type: 'box', x: -0.34, y: 0.42, z: -0.04, w: 0.08, h: 0.52, d: 0.42, color: 0xcbd5e1 },
        { type: 'box', x: 0.34, y: 0.42, z: -0.04, w: 0.08, h: 0.52, d: 0.42, color: 0xcbd5e1 },
        { type: 'cone', x: 0, y: 1.08, z: -0.04, r: 0.50, h: 0.40, seg: 4, ry: Math.PI * 0.25, sx: 1.08, sz: 0.98, color: 0x334155 },
        // 主堡与城门楼旗杆
        ...flagPoleNatural(0, 1.24, -0.04, 0.44, 0xd4d4d8),
        ...flagPoleNatural(0, 0.55, 0.58, 0.34, 0xd4d4d8),
    ];

    const accent = [
        // 仅主堡战旗、城门旗、城门徽盾与主堡屋脊饰带使用势力色
        ...flagBannerAccent(0, 1.66, -0.04, 0.34, 0.17),
        ...flagBannerAccent(0, 0.88, 0.58, 0.22, 0.12),
        { type: 'box', x: 0, y: 0.44, z: 0.70, w: 0.14, h: 0.14, d: 0.03 },
        { type: 'box', x: 0, y: 0.89, z: -0.04, w: 0.68, h: 0.04, d: 0.62 },
    ];

    const glow = [
        { type: 'box', x: -0.14, y: 0.66, z: 0.26, w: 0.06, h: 0.12, d: 0.03, color: 0xfde68a },
        { type: 'box', x: 0.14, y: 0.66, z: 0.26, w: 0.06, h: 0.12, d: 0.03, color: 0xfde68a },
    ];

    return buildBundle({ natural, accent, glow });
}

export function createCapitalModernBundle() {
    const natural = [
        // 宽阔花岗岩阶梯广场
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 1.02, rb: 1.14, h: 0.12, seg: 8, color: 0xbcb8ad },
        { type: 'box', x: 0, y: 0.16, z: 0.04, w: 1.28, h: 0.08, d: 0.92, color: 0xdcd7cb },
        // 主议会大厅 + 左右翼楼（典雅米白石灰岩）
        { type: 'box', x: 0, y: 0.42, z: -0.04, w: 0.84, h: 0.44, d: 0.66, color: 0xf3eee3 },
        { type: 'box', x: -0.54, y: 0.34, z: 0.02, w: 0.32, h: 0.30, d: 0.52, color: 0xe6dfd0 },
        { type: 'box', x: 0.54, y: 0.34, z: 0.02, w: 0.32, h: 0.30, d: 0.52, color: 0xe6dfd0 },
        // 正门古典白色柱廊（4 根石柱 + 山花门楣）
        ...[-0.24, -0.08, 0.08, 0.24].map((cx) => ({
            type: 'cyl', x: cx, y: 0.36, z: 0.34, rt: 0.032, rb: 0.038, h: 0.32, seg: 6, color: 0xfaf7f0,
        })),
        { type: 'box', x: 0, y: 0.54, z: 0.34, w: 0.62, h: 0.06, d: 0.14, color: 0xe5dec9 },
        // 穹顶柱鼓 + 经典铜绿/石青色优雅大穹顶 + 金色避雷尖塔
        { type: 'cyl', x: 0, y: 0.72, z: -0.04, rt: 0.36, rb: 0.39, h: 0.22, seg: 12, color: 0xf1ece0 },
        { type: 'sphere', x: 0, y: 0.82, z: -0.04, r: 0.36, ws: 12, hs: 6, thetaLen: Math.PI * 0.52, color: 0x4b7a78 },
        { type: 'cyl', x: 0, y: 1.20, z: -0.04, rt: 0.07, rb: 0.09, h: 0.12, seg: 8, color: 0xf3eee3 },
        { type: 'cone', x: 0, y: 1.40, z: -0.04, r: 0.045, h: 0.32, seg: 6, color: 0xf6c959 },
        // 左右广场礼仪旗杆
        ...flagPoleNatural(-0.48, 0.16, 0.42, 0.58, 0xd4d4d8),
        ...flagPoleNatural(0.48, 0.16, 0.42, 0.58, 0xd4d4d8),
    ];

    const accent = [
        // 仅双侧礼仪国旗 + 穹顶鼓座细饰环 + 门廊垂幅使用势力色
        ...flagBannerAccent(-0.48, 0.73, 0.42, 0.24, 0.13),
        ...flagBannerAccent(0.48, 0.73, 0.42, 0.24, 0.13),
        { type: 'cyl', x: 0, y: 0.82, z: -0.04, rt: 0.38, rb: 0.38, h: 0.045, seg: 12 },
        { type: 'box', x: 0, y: 0.44, z: 0.39, w: 0.12, h: 0.18, d: 0.025 },
    ];

    const glow = [
        { type: 'box', x: -0.54, y: 0.36, z: 0.29, w: 0.24, h: 0.09, d: 0.02, color: 0xfef08a },
        { type: 'box', x: 0.54, y: 0.36, z: 0.29, w: 0.24, h: 0.09, d: 0.02, color: 0xfef08a },
        { type: 'box', x: 0, y: 0.72, z: 0.34, w: 0.18, h: 0.10, d: 0.02, color: 0xfde68a },
    ];

    return buildBundle({ natural, accent, glow });
}

export function createCapitalSiliconBundle() {
    const natural = [
        // 多层深钛合金六边形超算基座
        { type: 'cyl', x: 0, y: 0.07, z: 0, rt: 1.02, rb: 1.14, h: 0.14, seg: 6, color: 0x1e293b },
        { type: 'cyl', x: 0, y: 0.18, z: 0, rt: 0.78, rb: 0.90, h: 0.10, seg: 6, color: 0x334155 },
        // 中央陶瓷白 + 深蓝玻璃复合尖塔核心
        { type: 'cyl', x: 0, y: 0.68, z: 0, rt: 0.20, rb: 0.46, h: 0.96, seg: 6, color: 0xe2e8f0 },
        { type: 'cyl', x: 0, y: 0.66, z: 0, rt: 0.26, rb: 0.42, h: 0.68, seg: 6, ry: Math.PI / 6, color: 0x0f172a },
        // 3 翼斜掠钛合金支撑翼鳍
        ...[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((ang) => ({
            type: 'box',
            x: Math.sin(ang) * 0.52,
            y: 0.54,
            z: Math.cos(ang) * 0.52,
            w: 0.14,
            h: 0.86,
            d: 0.36,
            ry: ang,
            rx: -0.22,
            color: 0x475569,
        })),
        // 悬浮金属光环颈箍
        { type: 'cyl', x: 0, y: 1.18, z: 0, rt: 0.36, rb: 0.36, h: 0.06, seg: 6, color: 0x94a3b8 },
    ];

    const accent = [
        // 仅 3 翼翼鳍肩部徽条 + 基座外沿窄装饰边使用势力色
        ...[0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].map((ang) => ({
            type: 'box',
            x: Math.sin(ang) * 0.62,
            y: 0.66,
            z: Math.cos(ang) * 0.62,
            w: 0.16,
            h: 0.28,
            d: 0.08,
            ry: ang,
            rx: -0.22,
        })),
        { type: 'cyl', x: 0, y: 0.15, z: 0, rt: 0.94, rb: 0.96, h: 0.035, seg: 6 },
    ];

    const glow = [
        // 顶端悬浮青金超算棱晶 + 垂直能量导槽
        { type: 'oct', x: 0, y: 1.56, z: 0, r: 0.24, sx: 0.85, sy: 1.85, sz: 0.85, color: 0x67e8f9 },
        { type: 'cyl', x: 0, y: 0.72, z: 0, rt: 0.29, rb: 0.45, h: 0.08, seg: 6, color: 0x22d3ee },
        { type: 'cyl', x: 0, y: 1.02, z: 0, rt: 0.22, rb: 0.30, h: 0.06, seg: 6, color: 0x22d3ee },
    ];

    return buildBundle({ natural, accent, glow });
}

/* ============================================================================
 * 2. 地方重镇 / 新建主城（古代城镇 / 现代市政厅 / 硅基枢纽塔）
 * ============================================================================ */

export function createTownAncientBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.74, rb: 0.84, h: 0.12, seg: 8, color: 0xa18868 },
        { type: 'box', x: -0.06, y: 0.28, z: -0.04, w: 0.56, h: 0.34, d: 0.44, color: 0xe6dcc8 },
        { type: 'box', x: -0.06, y: 0.28, z: 0.19, w: 0.58, h: 0.05, d: 0.04, color: 0x6b4423 },
        { type: 'cone', x: -0.06, y: 0.60, z: -0.04, r: 0.46, h: 0.32, seg: 4, ry: Math.PI * 0.25, sx: 1.15, sz: 0.92, color: 0xb4532a },
        // 侧翼石砌钟楼 + 尖顶
        { type: 'box', x: 0.34, y: 0.44, z: -0.10, w: 0.24, h: 0.64, d: 0.24, color: 0xd6d3d1 },
        { type: 'cone', x: 0.34, y: 0.88, z: -0.10, r: 0.20, h: 0.26, seg: 4, ry: Math.PI * 0.25, color: 0x475569 },
        // 门前市集木摊
        { type: 'box', x: -0.24, y: 0.19, z: 0.32, w: 0.22, h: 0.12, d: 0.14, color: 0x8a5a32 },
        ...flagPoleNatural(0.34, 0.98, -0.10, 0.34, 0x9ca3af),
    ];
    const accent = [
        ...flagBannerAccent(0.34, 1.30, -0.10, 0.26, 0.14),
        { type: 'box', x: -0.24, y: 0.27, z: 0.32, w: 0.26, h: 0.04, d: 0.18 },
    ];
    return buildBundle({ natural, accent });
}

export function createTownModernBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.06, z: 0, rt: 0.78, rb: 0.90, h: 0.12, seg: 8, color: 0xbfb8aa },
        { type: 'box', x: -0.08, y: 0.32, z: 0, w: 0.62, h: 0.40, d: 0.48, color: 0xf0e9dc },
        { type: 'box', x: -0.08, y: 0.56, z: 0, w: 0.66, h: 0.08, d: 0.52, color: 0x526375 },
        // 市政钟楼
        { type: 'box', x: 0.34, y: 0.48, z: -0.06, w: 0.28, h: 0.72, d: 0.28, color: 0xe6dfd0 },
        { type: 'cone', x: 0.34, y: 0.98, z: -0.06, r: 0.22, h: 0.30, seg: 4, ry: Math.PI * 0.25, color: 0x3b6064 },
        // 侧翼配楼
        { type: 'box', x: -0.44, y: 0.24, z: 0.14, w: 0.26, h: 0.24, d: 0.28, color: 0xe2d9c6 },
        ...flagPoleNatural(0.34, 1.10, -0.06, 0.36, 0xd4d4d8),
    ];
    const accent = [
        ...flagBannerAccent(0.34, 1.44, -0.06, 0.26, 0.14),
        { type: 'box', x: -0.08, y: 0.59, z: 0.25, w: 0.34, h: 0.04, d: 0.04 },
    ];
    const glow = [
        { type: 'box', x: -0.08, y: 0.36, z: 0.25, w: 0.42, h: 0.08, d: 0.02, color: 0xfef08a },
        { type: 'box', x: 0.34, y: 0.72, z: 0.09, w: 0.12, h: 0.12, d: 0.02, color: 0xfef3c7 },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createTownSiliconBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.07, z: 0, rt: 0.76, rb: 0.88, h: 0.14, seg: 6, color: 0x1e293b },
        { type: 'cyl', x: 0, y: 0.52, z: 0, rt: 0.18, rb: 0.36, h: 0.78, seg: 6, color: 0xe2e8f0 },
        { type: 'box', x: -0.34, y: 0.42, z: 0, w: 0.12, h: 0.64, d: 0.24, rz: -0.16, color: 0x475569 },
        { type: 'box', x: 0.34, y: 0.42, z: 0, w: 0.12, h: 0.64, d: 0.24, rz: 0.16, color: 0x475569 },
    ];
    const accent = [
        { type: 'box', x: -0.38, y: 0.54, z: 0, w: 0.14, h: 0.20, d: 0.08, rz: -0.16 },
        { type: 'box', x: 0.38, y: 0.54, z: 0, w: 0.14, h: 0.20, d: 0.08, rz: 0.16 },
    ];
    const glow = [
        { type: 'oct', x: 0, y: 1.08, z: 0, r: 0.18, sy: 1.45, color: 0x67e8f9 },
        { type: 'cyl', x: 0, y: 0.54, z: 0, rt: 0.27, rb: 0.34, h: 0.06, seg: 6, color: 0x22d3ee },
    ];
    return buildBundle({ natural, accent, glow });
}

/* ============================================================================
 * 3. 农庄 / 原始农棚 / 垂直水培塔（绝不把麦田涂红！！写实金黄麦浪 + 木谷仓 + 风车底座）
 * ============================================================================ */

export function createFarmsteadAncientBundle() {
    const natural = [
        // 翻耕沃土田基
        { type: 'box', x: 0, y: 0.025, z: 0, w: 1.02, h: 0.05, d: 0.98, color: 0x735232 },
        // 5 道高低起伏的金黄成熟麦浪垄
        ...[-0.32, -0.16, 0.0, 0.16, 0.32].map((rz, idx) => ({
            type: 'box',
            x: -0.16,
            y: 0.07,
            z: rz,
            w: 0.56,
            h: 0.055 + (idx % 2) * 0.015,
            d: 0.10,
            color: idx % 2 === 0 ? 0xe5b83b : 0xd4a12a,
        })),
        // 田边木围栏立柱与横栏
        { type: 'box', x: -0.46, y: 0.09, z: 0, w: 0.03, h: 0.08, d: 0.90, color: 0x6b4423 },
        { type: 'box', x: 0, y: 0.09, z: 0.46, w: 0.94, h: 0.08, d: 0.03, color: 0x6b4423 },
        // 右侧石基木农舍谷仓 + 暖陶瓦/茅草坡顶
        { type: 'box', x: 0.28, y: 0.15, z: -0.20, w: 0.34, h: 0.22, d: 0.30, color: 0xdfd3bc },
        { type: 'cone', x: 0.28, y: 0.34, z: -0.20, r: 0.28, h: 0.18, seg: 4, ry: Math.PI * 0.25, color: 0xb85a32 },
        // 右前石砌风车塔身（精确承接 animate() 中 60 FPS 旋转的风车十字翼！）
        { type: 'cyl', x: 0.24, y: 0.26, z: 0.14, rt: 0.09, rb: 0.15, h: 0.44, seg: 8, color: 0xd6cbb8 },
        { type: 'cone', x: 0.24, y: 0.53, z: 0.14, r: 0.12, h: 0.12, seg: 8, color: 0x784421 },
        // 堆放的金黄干草垛
        { type: 'cyl', x: 0.04, y: 0.09, z: 0.30, rt: 0.08, rb: 0.09, h: 0.09, seg: 7, color: 0xe6c15a },
        ...flagPoleNatural(0.28, 0.40, -0.20, 0.26, 0x6b4423),
    ];
    const accent = [
        // 仅农舍顶小三角旗 + 农舍门框小饰条带势力色
        ...flagBannerAccent(0.28, 0.65, -0.20, 0.18, 0.10),
        { type: 'box', x: 0.28, y: 0.14, z: -0.04, w: 0.10, h: 0.14, d: 0.025 },
    ];
    return buildBundle({ natural, accent });
}

export function createFarmsteadSiliconBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.04, z: 0, w: 0.96, h: 0.08, d: 0.92, color: 0x334155 },
        // 3 层阶梯翠绿垂直水培生态架
        { type: 'box', x: -0.14, y: 0.14, z: 0, w: 0.54, h: 0.08, d: 0.72, color: 0x22c55e },
        { type: 'box', x: -0.14, y: 0.28, z: 0, w: 0.44, h: 0.08, d: 0.58, color: 0x4ade80 },
        { type: 'box', x: -0.14, y: 0.42, z: 0, w: 0.32, h: 0.07, d: 0.42, color: 0x86efac },
        // 玻璃温室拱顶与右侧营养循环罐
        { type: 'cyl', x: 0.30, y: 0.22, z: -0.16, rt: 0.13, rb: 0.13, h: 0.30, seg: 10, color: 0xe2e8f0 },
        { type: 'cyl', x: 0.30, y: 0.22, z: 0.18, rt: 0.13, rb: 0.13, h: 0.30, seg: 10, color: 0xe2e8f0 },
    ];
    const accent = [
        { type: 'box', x: 0.47, y: 0.08, z: 0, w: 0.04, h: 0.06, d: 0.66 },
    ];
    const glow = [
        { type: 'box', x: -0.14, y: 0.21, z: 0.32, w: 0.42, h: 0.025, d: 0.03, color: 0x67e8f9 },
        { type: 'box', x: -0.14, y: 0.35, z: 0.24, w: 0.34, h: 0.025, d: 0.03, color: 0x67e8f9 },
    ];
    return buildBundle({ natural, accent, glow });
}

/* ============================================================================
 * 4. 粮仓 / 贮粮地窖 / 智能营养库
 * ============================================================================ */

export function createGranaryAncientBundle() {
    const hall = receivingShell(SITE.GRANARY, 0, {
        halfWidth: 0.40, bottom: 0.055, baseColor: 0x7c4e24, wallColor: 0xb89064, capColor: 0x754322,
    });
    const natural = [
        ...hall.natural,
        ...[[-0.32, -0.20], [0.32, -0.20], [-0.32, 0.20], [0.32, 0.20]].map(([px, pz]) => ({
            type: 'cyl', x: px, y: 0.0275, z: pz, rt: 0.035, rb: 0.04, h: 0.055, seg: 6, color: 0x523116,
        })),
        // 两座粮囤由下层收粮间承托，前后各留三条进货通道。
        { type: 'cyl', x: -0.18, y: (hall.top + 0.42) / 2, z: -0.02, rt: 0.19, rb: 0.20, h: 0.42 - hall.top, seg: 10, color: 0xd9cbb1 },
        { type: 'cone', x: -0.18, y: 0.52, z: -0.02, r: 0.24, h: 0.22, seg: 10, color: 0xdcb25a },
        { type: 'cyl', x: 0.20, y: (hall.top + 0.36) / 2, z: 0.04, rt: 0.16, rb: 0.17, h: 0.36 - hall.top, seg: 10, color: 0xcfc0a3 },
        { type: 'cone', x: 0.20, y: 0.45, z: 0.04, r: 0.21, h: 0.19, seg: 10, color: 0xc99c42 },
        ...flagPoleNatural(-0.18, 0.60, -0.02, 0.24, 0x6b4423),
    ];
    const accent = [
        ...flagBannerAccent(-0.18, 0.83, -0.02, 0.18, 0.09),
        { type: 'cyl', x: -0.18, y: 0.41, z: -0.02, rt: 0.205, rb: 0.205, h: 0.03, seg: 10 },
    ];
    return buildBundle({ natural, accent });
}

export function createGranaryModernBundle() {
    const hall = receivingShell(SITE.GRANARY, 3, {
        halfWidth: 0.43, baseColor: 0x94a3b8, wallColor: 0xc4d0d7, capColor: 0x516876,
    });
    const natural = [
        ...hall.natural,
        // 3 座拉丝银白钢铁圆筒粮仓 + 顶部传输天桥
        ...[-0.26, 0, 0.26].flatMap((sx) => [
            { type: 'cyl', x: sx, y: (hall.top + 0.61) / 2, z: -0.04, rt: 0.13, rb: 0.13, h: 0.61 - hall.top, seg: 12, color: 0xe2e8f0 },
            { type: 'cone', x: sx, y: 0.66, z: -0.04, r: 0.14, h: 0.10, seg: 12, color: 0xcbd5e1 },
        ]),
        { type: 'box', x: 0, y: 0.72, z: -0.04, w: 0.62, h: 0.07, d: 0.11, color: 0x64748b },
        ...flagPoleNatural(0.36, hall.top, 0.18, 0.54 - hall.top, 0x94a3b8),
    ];
    const accent = [
        ...flagBannerAccent(0.36, 0.53, 0.18, 0.18, 0.10),
        { type: 'cyl', x: 0, y: 0.52, z: -0.04, rt: 0.138, rb: 0.138, h: 0.045, seg: 12 },
    ];
    return buildBundle({ natural, accent });
}

/* ============================================================================
 * 5. 建材仓库 / 木石堆场 / 纳米材储站
 * ============================================================================ */

export function createWarehouseAncientBundle() {
    const hall = receivingShell(SITE.MATERIAL_WAREHOUSE, 0, {
        halfWidth: 0.43, baseColor: 0x8f7758, wallColor: 0xb88454, capColor: 0x633c1b,
    });
    const natural = [
        ...hall.natural,
        // 敞开式原木棚屋（四柱 + 坡木顶）
        ...[[-0.30, -0.22], [0.16, -0.22], [-0.30, 0.14], [0.16, 0.14]].map(([px, pz]) => ({
            type: 'box', x: px, y: 0.20, z: pz, w: 0.055, h: 0.30, d: 0.055, color: 0x633c1b,
        })),
        { type: 'box', x: -0.07, y: 0.38, z: -0.03, w: 0.58, h: 0.06, d: 0.48, rz: 0.12, color: 0x9c6b3b },
        // 整齐码放的原木圆材 + 右侧青灰切割石块
        { type: 'cyl', x: -0.08, y: 0.11, z: -0.08, rt: 0.045, rb: 0.045, h: 0.38, seg: 6, rz: Math.PI * 0.5, color: 0xc49562 },
        { type: 'cyl', x: -0.08, y: 0.11, z: 0.04, rt: 0.045, rb: 0.045, h: 0.38, seg: 6, rz: Math.PI * 0.5, color: 0xb3824d },
        { type: 'cyl', x: -0.08, y: 0.18, z: -0.02, rt: 0.045, rb: 0.045, h: 0.36, seg: 6, rz: Math.PI * 0.5, color: 0xd1a470 },
        { type: 'box', x: 0.30, y: 0.12, z: -0.08, w: 0.16, h: 0.12, d: 0.14, color: 0xa8a29e },
        { type: 'box', x: 0.30, y: 0.11, z: 0.10, w: 0.15, h: 0.10, d: 0.14, color: 0x9ca3af },
        { type: 'box', x: 0.30, y: 0.22, z: 0.01, w: 0.13, h: 0.10, d: 0.13, color: 0xb8b2ac },
        ...flagPoleNatural(-0.32, 0.34, 0.18, 0.34, 0x5c361a),
    ];
    const accent = [
        ...flagBannerAccent(-0.32, 0.67, 0.18, 0.20, 0.11),
    ];
    return buildBundle({ natural, accent });
}

export function createWarehouseModernBundle() {
    const hall = receivingShell(SITE.MATERIAL_WAREHOUSE, 3, {
        halfWidth: 0.45, baseColor: 0x94a3b8, wallColor: 0xb8c5cf, capColor: 0x475569,
    });
    const natural = [
        ...hall.natural,
        // 灰白波纹钢大跨仓库主体 + 深灰人字钢顶
        { type: 'box', x: -0.08, y: 0.22, z: -0.04, w: 0.64, h: 0.30, d: 0.44, color: 0xdbe2ea },
        { type: 'cone', x: -0.08, y: 0.44, z: -0.04, r: 0.44, h: 0.16, seg: 4, ry: Math.PI * 0.25, sx: 1.15, sz: 0.80, color: 0x475569 },
        // 右侧室外堆场木质集装箱与钢梁
        { type: 'box', x: 0.34, y: 0.14, z: -0.06, w: 0.16, h: 0.14, d: 0.22, color: 0xd9943b },
        { type: 'box', x: 0.34, y: 0.13, z: 0.18, w: 0.14, h: 0.12, d: 0.16, color: 0x64748b },
        ...flagPoleNatural(0.36, 0.07, -0.26, 0.44, 0xcbd5e1),
    ];
    const accent = [
        ...flagBannerAccent(0.36, 0.50, -0.26, 0.20, 0.10),
        { type: 'box', x: -0.08, y: 0.34, z: 0.19, w: 0.62, h: 0.045, d: 0.03 },
    ];
    return buildBundle({ natural, accent });
}

/* ============================================================================
 * 6. 居民区（草棚聚落 / 现代多层公寓楼群 / 硅基生态方舟社区）
 * ============================================================================ */

function residentialShell(eraIndex, centerX, width, depth, height, color) {
    const door = getResidentialDoor(eraIndex);
    const sill = door.floorY;
    const top = sill + height;
    const gateTop = sill + door.localHeight;
    const doorLeft = door.x - door.localWidth / 2;
    const doorRight = door.x + door.localWidth / 2;
    const left = centerX - width / 2;
    const right = centerX + width / 2;
    const wall = 0.038;
    const front = door.z - wall / 2;
    const y = sill + height / 2;
    return [
        { type: 'box', x: (left + doorLeft) / 2, y, z: front, w: doorLeft - left, h: height, d: wall, color },
        { type: 'box', x: (right + doorRight) / 2, y, z: front, w: right - doorRight, h: height, d: wall, color },
        { type: 'box', x: door.x, y: (top + gateTop) / 2, z: front, w: door.localWidth, h: top - gateTop, d: wall, color },
        { type: 'box', x: centerX, y, z: door.z - depth + wall / 2, w: width, h: height, d: wall, color },
        ...[-1, 1].map((side) => ({ type: 'box', x: centerX + side * (width - wall) / 2, y,
            z: door.z - depth / 2, w: wall, h: height, d: depth - 2 * wall, color })),
    ];
}

export function createResidentialAncientBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.02, z: 0, rt: 0.56, rb: 0.62, h: 0.04, seg: 10, color: 0xa48c6a },
        ...residentialShell(0, 0, 0.744, 0.5787, 0.236, 0xc9ad7c),
        { type: 'cone', x: 0, y: 0.395, z: -0.06, r: 0.43, h: 0.25, seg: 4,
            ry: Math.PI / 4, sx: 1.13, sz: 0.94, color: 0xd4ab52 },
        { type: 'box', x: 0, y: 0.05, z: 0.246, w: 0.21, h: 0.032, d: 0.09, color: 0x7d694d },
        ...[-0.34, 0.34].map((x) => ({ type: 'box', x, y: 0.16, z: 0.216,
            w: 0.023, h: 0.24, d: 0.026, color: 0x70482c })),
        ...flagPoleNatural(-0.40, 0.04, 0.24, 0.37, 0x6b4423),
    ];
    const accent = flagBannerAccent(-0.40, 0.43, 0.24, 0.15, 0.08);
    return buildBundle({ natural, accent });
}

export function createResidentialModernBundle() {
    const door = getResidentialDoor(3);
    const canopy = door.floorY + door.localHeight + 0.029;
    const natural = [
        { type: 'box', x: 0, y: 0.025, z: 0, w: 0.88, h: 0.05, d: 0.72, color: 0x9ca3af },
        // 高层米白住宅楼 A + 女儿墙 + 屋顶空调设备箱
        { type: 'box', x: -0.14, y: 0.34, z: -0.06, w: 0.44, h: 0.60, d: 0.36, color: 0xeee6d8 },
        { type: 'box', x: -0.14, y: 0.66, z: -0.06, w: 0.46, h: 0.05, d: 0.38, color: 0x64748b },
        { type: 'box', x: -0.22, y: 0.71, z: -0.10, w: 0.12, h: 0.07, d: 0.10, color: 0x94a3b8 },
        // 中层浅灰公寓楼 B
        ...residentialShell(3, 0.22, 0.30, 0.32, 0.42, 0xe2e8f0),
        { type: 'box', x: 0.22, y: 0.48, z: 0.10, w: 0.32, h: 0.04, d: 0.34, color: 0x64748b },
        // 社区绿地小树
        { type: 'cone', x: -0.34, y: 0.17, z: 0.24, r: 0.09, h: 0.20, seg: 6, color: 0x3f7d3a },
        { type: 'cone', x: 0.34, y: 0.15, z: -0.22, r: 0.08, h: 0.18, seg: 6, color: 0x4d8c46 },
    ];
    const accent = [
        // 仅楼顶装饰条 + 门厅雨棚用势力色
        { type: 'box', x: -0.14, y: 0.62, z: 0.13, w: 0.42, h: 0.04, d: 0.025 },
        { type: 'box', x: door.x, y: canopy, z: door.z + 0.030, w: 0.14, h: 0.035, d: 0.078 },
    ];
    const glow = [
        { type: 'box', x: -0.14, y: 0.48, z: 0.13, w: 0.34, h: 0.06, d: 0.02, color: 0xfef08a },
        { type: 'box', x: -0.14, y: 0.32, z: 0.13, w: 0.34, h: 0.06, d: 0.02, color: 0xfde68a },
        { type: 'box', x: 0.22, y: 0.34, z: 0.27, w: 0.22, h: 0.06, d: 0.02, color: 0xfef08a },
    ];
    return buildBundle({ natural, accent, glow });
}

export function createResidentialSiliconBundle() {
    const natural = [
        { type: 'cyl', x: 0, y: 0.04, z: 0, rt: 0.48, rb: 0.54, h: 0.08, seg: 6, color: 0x1e293b },
        // 白色流线生态方舟主塔 + 空中生态绿台
        ...residentialShell(4, 0, 0.44, 0.38, 0.70, 0xe2e8f0),
        { type: 'box', x: 0, y: 0.28, z: 0.21, w: 0.38, h: 0.06, d: 0.09, color: 0x22c55e },
        { type: 'box', x: 0, y: 0.56, z: 0.21, w: 0.34, h: 0.06, d: 0.09, color: 0x4ade80 },
        { type: 'box', x: 0, y: 0.80, z: 0, w: 0.36, h: 0.08, d: 0.30, color: 0x334155 },
    ];
    const accent = [
        { type: 'box', x: 0, y: 0.85, z: 0, w: 0.40, h: 0.045, d: 0.08 },
    ];
    const glow = [
        { type: 'box', x: 0, y: 0.42, z: 0.20, w: 0.40, h: 0.08, d: 0.02, color: 0x67e8f9 },
        { type: 'box', x: 0, y: 0.68, z: 0.20, w: 0.36, h: 0.06, d: 0.02, color: 0x22d3ee },
    ];
    return buildBundle({ natural, accent, glow });
}

/* ============================================================================
 * 10. 群众自垦耕地（100% 写实金黄麦浪与泥土，零势力染色！） & 焦黑废墟残骸
 * ============================================================================ */

export function createFarmlandBundle() {
    // Flush path between crop beds. The worker and the crate both stand on terrain.
    const natural = [
        { type: 'box', x: 0, y: -0.004, z: 0, w: 0.94, h: 0.011, d: 0.88, color: 0x795332 },
        { type: 'box', x: 0, y: 0.0015, z: -0.027, w: 0.9, h: 0.001, d: 0.15, color: 0x986e44 },
        ...[-0.375, -0.125, 0.125, 0.375].map(x => ({
            type: 'box', x, y: 0.0015, z: 0, w: 0.032, h: 0.001, d: 0.83, color: 0x906742,
        })),
        { type: 'cyl', x: 0.41, y: 0.085, z: 0.34, rt: 0.004, rb: 0.006, h: 0.17, seg: 5, color: 0x5c381c },
        { type: 'box', x: 0.41, y: 0.127, z: 0.34, w: 0.096, h: 0.009, d: 0.009, color: 0x5c381c },
        { type: 'box', x: 0.41, y: 0.105, z: 0.34, w: 0.034, h: 0.055, d: 0.022, color: 0x96432c },
        { type: 'cyl', x: 0.41, y: 0.147, z: 0.34, rt: 0.01, rb: 0.012, h: 0.027, seg: 7, color: 0xddaf6f },
        { type: 'cyl', x: 0.41, y: 0.16, z: 0.34, rt: 0.011, rb: 0.025, h: 0.015, seg: 7, color: 0xc39641 },
    ];
    return buildBundle({ natural });
}

export function createRuinRubbleBundle() {
    const natural = [
        { type: 'box', x: 0, y: 0.04, z: 0, w: 0.78, h: 0.08, d: 0.66, color: 0x44403c },
        { type: 'box', x: -0.18, y: 0.15, z: -0.12, w: 0.26, h: 0.22, d: 0.14, rz: 0.22, color: 0x57534e },
        { type: 'box', x: 0.20, y: 0.12, z: 0.14, w: 0.22, h: 0.16, d: 0.16, rx: -0.18, color: 0x292524 },
        { type: 'box', x: 0.04, y: 0.11, z: -0.06, w: 0.38, h: 0.05, d: 0.06, ry: 0.6, rz: -0.25, color: 0x1c1917 },
        { type: 'oct', x: -0.24, y: 0.10, z: 0.20, r: 0.10, color: 0x6b7280 },
    ];
    return buildBundle({ natural });
}
