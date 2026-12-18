import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpriteCanvas, encodePng } from './spritesheet-draw-helpers.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..');

const TILE_SIZE = 32;
const MAX_FRAMES = 4;
const GLYPHS = [
    {
        key: 'unit',
        label: 'Infantry / militia',
        signatureFeatures: ['rifle-muzzle-flash', 'walk-leg-cycle', 'faction-chest-mask'],
    },
    {
        key: 'specialist',
        label: 'Engineer / recon',
        signatureFeatures: ['tool-spark', 'sensor-pack', 'faction-chest-mask'],
    },
    {
        key: 'armor',
        label: 'Tank / armored car',
        signatureFeatures: ['cannon-muzzle-flash', 'track-tread-cycle', 'turret-recoil'],
    },
    {
        key: 'supply',
        label: 'Supply truck',
        signatureFeatures: ['cargo-panel', 'wheel-roll-cycle', 'repair-crate'],
    },
    {
        key: 'drone',
        label: 'Drone',
        signatureFeatures: ['rotor-spin-cycle', 'recon-cross', 'belly-strike-flash'],
    },
    {
        key: 'missile',
        label: 'Missile launcher / silo',
        signatureFeatures: ['launcher-rail', 'rocket-exhaust', 'missile-ready-light'],
    },
    {
        key: 'building',
        label: 'Building / factory',
        signatureFeatures: ['window-pulse', 'factory-work-spark', 'static-footprint'],
    },
    {
        key: 'defense',
        label: 'Air defense / server',
        signatureFeatures: ['radar-sweep', 'interceptor-flash', 'sensor-nodes'],
    },
];
const ACTIONS = [
    { key: 'idle', label: 'Idle / breathing', code: 0, frames: 2, fps: 5 },
    { key: 'walk', label: 'Move / walk', code: 1, frames: 4, fps: 10 },
    { key: 'attack', label: 'Fire / attack', code: 2, frames: 4, fps: 12 },
    { key: 'work', label: 'Build / work', code: 3, frames: 3, fps: 7 },
    { key: 'disabled', label: 'Disabled / wrecked', code: 4, frames: 1, fps: 0 },
    { key: 'death', label: 'Death / fall future contract', code: 5, frames: 1, fps: 0 },
];
const DIRECTIONS = [
    { key: 'E', label: 'East', octant: 0 },
    { key: 'NE', label: 'Northeast', octant: 1 },
    { key: 'N', label: 'North', octant: 2 },
    { key: 'NW', label: 'Northwest', octant: 3 },
    { key: 'W', label: 'West', octant: 4 },
    { key: 'SW', label: 'Southwest', octant: 5 },
    { key: 'S', label: 'South', octant: 6 },
    { key: 'SE', label: 'Southeast', octant: 7 },
];

const COLUMNS = GLYPHS.length * MAX_FRAMES;
const USED_ROWS = ACTIONS.length * DIRECTIONS.length;
const ROWS = 64;
const WIDTH = COLUMNS * TILE_SIZE;
const HEIGHT = ROWS * TILE_SIZE;
const IMAGE_PATH = '/assets/map-v3/entities/map-v3-entity-spritesheet.png';
const MASK_IMAGE_PATH = '/assets/map-v3/entities/map-v3-entity-spritesheet-mask.png';
const METADATA_PATH = '/assets/map-v3/entities/map-v3-entity-spritesheet.json';
const outputImagePath = resolve(projectRoot, `public${IMAGE_PATH}`);
const outputMaskPath = resolve(projectRoot, `public${MASK_IMAGE_PATH}`);
const outputMetadataPath = resolve(projectRoot, `public${METADATA_PATH}`);

// 现代战术材质色调：中性钢甲/战术服 + 阵营徽章高光 + 自发光电子元件
const PAL = {
    outline: [9, 14, 24, 255],
    shadow: [4, 8, 16, 92],
    steelHi: [204, 218, 234, 255],
    steelMid: [134, 150, 172, 255],
    steelDark: [74, 88, 110, 255],
    steelDeep: [40, 50, 68, 255],
    clothHi: [176, 192, 210, 255],
    clothMid: [116, 132, 152, 255],
    clothDark: [66, 78, 96, 255],
    tire: [34, 42, 54, 255],
    tireHi: [66, 76, 92, 255],
    gunmetal: [58, 68, 84, 255],
    gunHi: [148, 164, 184, 255],
    factionHi: [248, 252, 255, 255],
    factionMid: [214, 224, 236, 255],
    factionDark: [152, 164, 182, 255],
    visor: [110, 238, 255, 255],
    emerald: [64, 224, 160, 255],
    amber: [255, 204, 72, 255],
    fireHot: [255, 244, 184, 255],
    fireMid: [255, 148, 56, 255],
    fireRed: [244, 68, 92, 255],
    wreckChar: [52, 58, 68, 255],
    wreckRust: [98, 72, 66, 255],
    smokeLight: [156, 168, 184, 148],
    smokeMid: [108, 118, 134, 168],
};

// Mask channels: [R = faction tint 0..255, G = emissive 0..255, B = metallic specular 0..255, A]
const MASK = {
    none: [0, 0, 0, 255],
    metal: [0, 0, 140, 255],
    factionFull: [255, 0, 90, 255],
    factionSoft: [175, 0, 60, 255],
    glow: [0, 255, 40, 255],
    glowSoft: [0, 180, 40, 255],
};

const canvas = createSpriteCanvas(WIDTH, HEIGHT);
const { rect, ellipse, line, applyTileOutline } = canvas;

for (const [actionIndex, action] of ACTIONS.entries()) {
    for (const [directionIndex, direction] of DIRECTIONS.entries()) {
        const row = actionIndex * DIRECTIONS.length + directionIndex;
        for (const [glyphIndex, glyph] of GLYPHS.entries()) {
            for (let frame = 0; frame < MAX_FRAMES; frame += 1) {
                const col = glyphIndex * MAX_FRAMES + frame;
                drawFrame(col * TILE_SIZE, row * TILE_SIZE, glyph.key, action, direction, frame);
            }
        }
    }
}

mkdirSync(dirname(outputImagePath), { recursive: true });
writeFileSync(outputImagePath, encodePng(WIDTH, HEIGHT, canvas.colorPixels));
writeFileSync(outputMaskPath, encodePng(WIDTH, HEIGHT, canvas.maskPixels));
writeFileSync(outputMetadataPath, `${JSON.stringify(createMetadata(), null, 2)}\n`);

console.log(`Generated ${IMAGE_PATH} (${WIDTH}x${HEIGHT})`);
console.log(`Generated ${MASK_IMAGE_PATH} (${WIDTH}x${HEIGHT})`);
console.log(`Generated ${METADATA_PATH}`);

function drawFrame(originX, originY, glyphKey, action, direction, frame) {
    const effectiveFrame = Math.min(frame, Math.max(0, action.frames - 1));
    const facing = direction.octant;
    const sideward = facing !== 2 && facing !== 6;
    const horizontal = sideward ? 1 : 0;
    const vertical = facing >= 1 && facing <= 3 ? -1 : (facing >= 5 && facing <= 7 ? 1 : 0);
    const disabled = action.key === 'disabled' || action.key === 'death';

    if (disabled) {
        drawWreck(originX, originY, glyphKey);
        applyTileOutline(originX, originY, TILE_SIZE, PAL.outline);
        ellipse(originX + 16, originY + 27, 10, 2.5, PAL.shadow);
        return;
    }

    const walkBob = action.key === 'walk' ? [0, -1, 0, -1][effectiveFrame] : 0;
    const idleBob = action.key === 'idle' && effectiveFrame === 1 ? -1 : 0;
    const y = originY + walkBob + idleBob;
    const x = originX;

    if (glyphKey === 'armor') {
        drawArmor(x, y, horizontal, vertical, action, effectiveFrame);
    } else if (glyphKey === 'supply') {
        drawSupply(x, y, horizontal, vertical, action, effectiveFrame);
    } else if (glyphKey === 'drone') {
        drawDrone(x, y, action, effectiveFrame);
    } else if (glyphKey === 'missile') {
        drawMissile(x, y, horizontal, vertical, action, effectiveFrame);
    } else if (glyphKey === 'building') {
        drawBuilding(x, y, action, effectiveFrame);
    } else if (glyphKey === 'defense') {
        drawDefense(x, y, horizontal, vertical, action, effectiveFrame);
    } else {
        drawInfantry(x, y, horizontal, vertical, action, effectiveFrame, glyphKey === 'specialist');
    }

    if (action.key === 'work' && effectiveFrame === 1) {
        drawWorkSpark(originX + 23, originY + 10);
    }

    applyTileOutline(originX, originY, TILE_SIZE, PAL.outline);

    // 柔和接地接触影（轮廓之外，不参与硬描边）
    if (glyphKey === 'drone') {
        ellipse(originX + 16, originY + 28, 7, 1.8, [4, 8, 16, 68]);
    } else {
        ellipse(originX + 16, originY + 28, 10, 2.4, PAL.shadow);
    }
}

function drawInfantry(x, y, horizontal, vertical, action, frame, specialist) {
    const sideView = horizontal !== 0;
    const stride = action.key === 'walk' ? [0, 3, 0, -3][frame % 4] : 0;
    const aim = action.key === 'attack' && frame >= 1;
    const recoil = action.key === 'attack' && frame >= 2 ? -1 : 0;

    if (!sideView) {
        const backView = vertical < 0;
        // 腿
        rect(x + 11, y + 20, 4, 6 + (stride > 0 ? 1 : 0), PAL.clothDark, MASK.none);
        rect(x + 17, y + 20, 4, 6 + (stride < 0 ? 1 : 0), PAL.clothDark, MASK.none);
        rect(x + 11, y + 25, 4, 2, PAL.steelDeep, MASK.none);
        rect(x + 17, y + 25, 4, 2, PAL.steelDeep, MASK.none);
        // 躯干战术背心
        rect(x + 9, y + 11, 14, 10, PAL.clothMid, MASK.none);
        rect(x + 10, y + 11, 6, 8, PAL.clothHi, MASK.none);
        // 阵营肩章 & 胸甲标记
        rect(x + 8, y + 11, 3, 5, PAL.factionMid, MASK.factionFull);
        rect(x + 21, y + 11, 3, 5, PAL.factionDark, MASK.factionFull);
        rect(x + 12, y + 13, 8, 5, PAL.factionHi, MASK.factionFull);
        // 头盔
        ellipse(x + 16, y + 7, 5, 4.5, PAL.steelMid, MASK.metal);
        ellipse(x + 15, y + 5.5, 3.2, 2.2, PAL.steelHi, MASK.metal);
        rect(x + 13, y + 4, 6, 2, PAL.factionHi, MASK.factionSoft);
        if (!backView) {
            rect(x + 12, y + 7, 8, 2, PAL.visor, MASK.glow);
        } else {
            rect(x + 12, y + 12, 8, 7, PAL.steelDark, MASK.none);
        }
        // 专家背负天线与传感器
        if (specialist) {
            rect(x + 6, y + 12, 3, 7, PAL.steelMid, MASK.metal);
            line(x + 7, y + 4, x + 7, y + 12, 1.2, PAL.gunHi, MASK.metal);
            rect(x + 6, y + 3, 2, 2, PAL.amber, MASK.glow);
        }
        // 步枪
        rect(x + 14, y + 15, 4, 9, PAL.gunmetal, MASK.metal);
        rect(x + 15, y + 15, 2, 7, PAL.gunHi, MASK.metal);
        if (aim) {
            drawMuzzleFlash(x + 16, y + 25, 0, 1);
        }
        return;
    }

    // 侧向（朝东）
    const legFrontX = 15 + stride;
    const legBackX = 12 - stride;
    rect(x + legBackX, y + 20, 4, 6, PAL.clothDark, MASK.none);
    rect(x + legFrontX, y + 20, 4, 6, PAL.clothMid, MASK.none);
    rect(x + legBackX, y + 25, 5, 2, PAL.steelDeep, MASK.none);
    rect(x + legFrontX, y + 25, 5, 2, PAL.steelDark, MASK.none);

    // 躯干与胸甲
    rect(x + 10, y + 11, 10, 10, PAL.clothMid, MASK.none);
    rect(x + 14, y + 11, 6, 8, PAL.clothHi, MASK.none);
    // 阵营肩甲 + 胸牌
    rect(x + 13, y + 12, 6, 5, PAL.factionHi, MASK.factionFull);
    rect(x + 11, y + 12, 3, 4, PAL.factionMid, MASK.factionFull);

    // 专家背包 + 天线
    if (specialist) {
        rect(x + 6, y + 11, 4, 8, PAL.steelMid, MASK.metal);
        rect(x + 7, y + 12, 2, 3, PAL.amber, MASK.glow);
        line(x + 7, y + 4, x + 7, y + 11, 1.2, PAL.gunHi, MASK.metal);
        rect(x + 6, y + 3, 2, 2, PAL.visor, MASK.glow);
    }

    // 战术头盔 + 发光护目镜
    ellipse(x + 15, y + 7, 5, 4.2, PAL.steelMid, MASK.metal);
    ellipse(x + 15, y + 5.5, 3.5, 2, PAL.steelHi, MASK.metal);
    rect(x + 12, y + 4, 5, 2, PAL.factionHi, MASK.factionSoft);
    rect(x + 17, y + 6.5, 3, 2, PAL.visor, MASK.glow);

    // 步枪与枪口焰
    const gunY = y + 14 + (vertical < 0 ? -1 : vertical > 0 ? 1 : 0);
    rect(x + 15 + recoil, gunY, 10, 3, PAL.gunmetal, MASK.metal);
    rect(x + 16 + recoil, gunY, 7, 1, PAL.gunHi, MASK.metal);
    rect(x + 24 + recoil, gunY + 1, 3, 1, PAL.steelHi, MASK.metal);
    if (aim) {
        drawMuzzleFlash(x + 27, gunY + 1, 1, 0);
    }
}

function drawArmor(x, y, horizontal, vertical, action, frame) {
    const sideView = horizontal !== 0;
    const treadPhase = action.key === 'walk' ? frame % 2 : 0;
    const recoil = action.key === 'attack' && frame >= 2 ? -2 : 0;

    if (!sideView) {
        // 正/背向主战坦克
        rect(x + 6, y + 10, 20, 16, PAL.steelDark, MASK.metal);
        rect(x + 8, y + 11, 16, 13, PAL.steelMid, MASK.metal);
        rect(x + 9, y + 12, 14, 4, PAL.steelHi, MASK.metal);
        // 两侧履带
        for (let ty = 11; ty <= 24; ty += 3) {
            const c = ((ty + treadPhase) % 2 === 0) ? PAL.tireHi : PAL.tire;
            rect(x + 5, y + ty, 3, 2, c, MASK.none);
            rect(x + 24, y + ty, 3, 2, c, MASK.none);
        }
        // 阵营识别带
        rect(x + 9, y + 21, 14, 3, PAL.factionMid, MASK.factionFull);
        // 炮塔
        ellipse(x + 16, y + 16, 6, 5, PAL.steelMid, MASK.metal);
        ellipse(x + 15, y + 14.5, 4, 2.5, PAL.steelHi, MASK.metal);
        rect(x + 13, y + 14, 6, 3, PAL.factionHi, MASK.factionFull);
        // 炮管
        const dirY = vertical < 0 ? -1 : 1;
        if (dirY < 0) {
            rect(x + 15, y + 3 - recoil, 2, 10, PAL.gunHi, MASK.metal);
            if (action.key === 'attack' && frame >= 2) {
                drawMuzzleFlash(x + 16, y + 2, 0, -1);
            }
        } else {
            rect(x + 15, y + 18 + recoil, 2, 10, PAL.gunHi, MASK.metal);
            rect(x + 9, y + 23, 2, 1, PAL.visor, MASK.glow);
            rect(x + 21, y + 23, 2, 1, PAL.visor, MASK.glow);
            if (action.key === 'attack' && frame >= 2) {
                drawMuzzleFlash(x + 16, y + 28, 0, 1);
            }
        }
        return;
    }

    // 侧向主战坦克（朝东）
    // 履带底盘
    rect(x + 4, y + 21, 21, 5, PAL.tire, MASK.none);
    for (let tx = 5; tx <= 22; tx += 3) {
        const wheelColor = ((tx + treadPhase) % 2 === 0) ? PAL.steelMid : PAL.tireHi;
        rect(x + tx, y + 22, 2, 3, wheelColor, MASK.metal);
    }
    // 倾斜复合装甲车体
    rect(x + 4, y + 15, 22, 6, PAL.steelMid, MASK.metal);
    rect(x + 6, y + 15, 18, 2, PAL.steelHi, MASK.metal);
    rect(x + 4, y + 19, 22, 2, PAL.steelDark, MASK.metal);
    // 阵营侧裙装甲条纹
    rect(x + 8, y + 17, 13, 2, PAL.factionHi, MASK.factionFull);
    rect(x + 23, y + 16, 2, 2, PAL.amber, MASK.glow); // 前照灯

    // 炮塔 + 反应装甲
    rect(x + 8, y + 9, 12, 6, PAL.steelMid, MASK.metal);
    rect(x + 10, y + 9, 8, 2, PAL.steelHi, MASK.metal);
    rect(x + 11, y + 11, 5, 3, PAL.factionMid, MASK.factionFull);
    rect(x + 12, y + 7, 4, 2, PAL.steelDark, MASK.metal); // 车长塔
    rect(x + 14, y + 7, 2, 1, PAL.visor, MASK.glow);

    // 主炮管 + 炮口制退器
    const barrelY = y + 11 + (vertical < 0 ? -1 : vertical > 0 ? 1 : 0);
    rect(x + 19 + recoil, barrelY, 10, 2, PAL.gunHi, MASK.metal);
    rect(x + 27 + recoil, barrelY - 0.5, 2, 3, PAL.gunmetal, MASK.metal);
    if (action.key === 'attack' && frame >= 2) {
        drawMuzzleFlash(x + 29, barrelY + 1, 1, 0);
    }
}

function drawSupply(x, y, horizontal, vertical, action, frame) {
    const roll = action.key === 'walk' ? frame % 2 : 0;
    // 轮子
    rect(x + 6, y + 22, 5, 4, PAL.tire, MASK.none);
    rect(x + 20, y + 22, 5, 4, PAL.tire, MASK.none);
    rect(x + 7 + roll, y + 23, 2, 2, PAL.steelMid, MASK.metal);
    rect(x + 21 - roll, y + 23, 2, 2, PAL.steelMid, MASK.metal);

    // 货厢
    rect(x + 4, y + 11, 16, 11, PAL.steelMid, MASK.metal);
    rect(x + 5, y + 11, 14, 3, PAL.steelHi, MASK.metal);
    rect(x + 5, y + 20, 14, 2, PAL.steelDark, MASK.metal);
    // 货箱阵营条与后勤十字标识
    rect(x + 6, y + 14, 12, 2, PAL.factionMid, MASK.factionFull);
    rect(x + 10, y + 16, 4, 2, PAL.emerald, MASK.glow);
    rect(x + 11, y + 15, 2, 4, PAL.emerald, MASK.glow);

    // 驾驶室
    rect(x + 20, y + 12, 8, 10, PAL.steelHi, MASK.metal);
    rect(x + 20, y + 19, 8, 3, PAL.steelDark, MASK.metal);
    rect(x + 23, y + 13, 4, 4, PAL.visor, MASK.glow);
    rect(x + 26, y + 18, 2, 2, PAL.amber, MASK.glow);

    if (action.key === 'attack' && frame >= 2) {
        drawMuzzleFlash(x + 28, y + 15, 1, 0);
    }
}

function drawDrone(x, y, action, frame) {
    const spin = frame % 2;
    const hover = action.key === 'idle' || action.key === 'walk' ? (frame % 2 === 0 ? 0 : -1) : 0;
    const cy = y + 15 + hover;

    // 四个碳纤维机臂
    line(x + 7, cy - 7, x + 25, cy + 7, 2.2, PAL.steelDark, MASK.metal);
    line(x + 7, cy + 7, x + 25, cy - 7, 2.2, PAL.steelDark, MASK.metal);

    // 四个旋翼环与旋转桨叶
    const rotors = [
        [x + 7, cy - 7],
        [x + 25, cy - 7],
        [x + 7, cy + 7],
        [x + 25, cy + 7],
    ];
    for (const [rx, ry] of rotors) {
        ellipse(rx, ry, 4.2, 4.2, PAL.steelMid, MASK.metal);
        ellipse(rx, ry, 2.6, 2.6, PAL.steelDeep, MASK.none);
        if (spin === 0) {
            line(rx - 3.5, ry, rx + 3.5, ry, 1.3, PAL.visor, MASK.glowSoft);
        } else {
            line(rx, ry - 3.5, rx, ry + 3.5, 1.3, PAL.visor, MASK.glowSoft);
        }
    }

    // 中央隐身机身
    ellipse(x + 16, cy, 5.5, 4.5, PAL.steelHi, MASK.metal);
    rect(x + 13, cy - 3, 6, 4, PAL.factionHi, MASK.factionFull);
    // 光学侦察传感器球
    ellipse(x + 16, cy + 1.5, 2.2, 1.8, PAL.visor, MASK.glow);

    if (action.key === 'attack' && frame >= 2) {
        drawMuzzleFlash(x + 16, cy + 8, 0, 1);
    }
}

function drawMissile(x, y, horizontal, vertical, action, frame) {
    const raised = action.key === 'attack' && frame >= 1 ? 3 : 0;

    // 重型发射车底盘 + 四轴车轮
    rect(x + 4, y + 17, 24, 6, PAL.steelDark, MASK.metal);
    rect(x + 5, y + 17, 22, 2, PAL.steelMid, MASK.metal);
    for (const wx of [6, 12, 18, 24]) {
        rect(x + wx, y + 22, 3, 4, PAL.tire, MASK.none);
        rect(x + wx + 1, y + 23, 1, 2, PAL.steelMid, MASK.metal);
    }
    // 装甲车头
    rect(x + 21, y + 13, 7, 8, PAL.steelMid, MASK.metal);
    rect(x + 23, y + 14, 4, 3, PAL.visor, MASK.glow);
    rect(x + 10, y + 18, 9, 2, PAL.factionMid, MASK.factionFull);

    // 发射筒/导弹架
    const railX = x + 8;
    const railY = y + 7 - raised;
    rect(railX, railY, 11, 8, PAL.steelMid, MASK.metal);
    rect(railX + 1, railY + 1, 9, 2, PAL.steelHi, MASK.metal);
    rect(railX + 2, railY + 4, 7, 3, PAL.factionHi, MASK.factionFull);
    // 导弹弹头 & 就绪灯
    rect(railX + 9, railY + 2, 4, 4, PAL.fireRed, MASK.factionSoft);
    rect(railX + 11, railY + 3, 2, 2, PAL.amber, MASK.glow);

    if (action.key === 'attack' && frame >= 1) {
        rect(railX - 4, railY + 3, 4, 4, PAL.fireMid, MASK.glow);
        rect(railX - 6, railY + 4, 3, 2, PAL.fireHot, MASK.glow);
        if (frame >= 2) {
            ellipse(railX - 5, railY + 6, 3.5, 2.5, PAL.smokeLight, MASK.none);
        }
    }
}

function drawBuilding(x, y, action, frame) {
    const working = action.key === 'work' || (action.key === 'idle' && frame === 1);

    // 工业基座平台
    rect(x + 4, y + 22, 24, 4, PAL.steelDeep, MASK.metal);
    rect(x + 5, y + 10, 22, 13, PAL.steelMid, MASK.metal);
    rect(x + 5, y + 10, 22, 3, PAL.steelHi, MASK.metal);
    // 屋顶设备 & 阵营涂装带
    rect(x + 8, y + 6, 10, 4, PAL.steelDark, MASK.metal);
    rect(x + 9, y + 6, 8, 2, PAL.factionHi, MASK.factionFull);
    rect(x + 20, y + 5, 4, 5, PAL.steelDark, MASK.metal); // 排烟塔
    // 厂房窗格（工作时暖亮）
    const winColor = working ? PAL.amber : PAL.visor;
    rect(x + 8, y + 15, 4, 4, winColor, MASK.glow);
    rect(x + 14, y + 15, 4, 4, winColor, MASK.glow);
    rect(x + 20, y + 15, 4, 4, winColor, MASK.glow);
    // 门
    rect(x + 13, y + 20, 6, 5, PAL.steelDeep, MASK.none);
    rect(x + 13, y + 20, 6, 1, PAL.factionMid, MASK.factionFull);

    if (working) {
        ellipse(x + 22, y + 3, 2.2, 1.5, PAL.smokeLight, MASK.none);
    }
}

function drawDefense(x, y, horizontal, vertical, action, frame) {
    const sweep = frame % 4;
    // 防空雷达与发射基座
    rect(x + 5, y + 21, 22, 5, PAL.steelDeep, MASK.metal);
    rect(x + 6, y + 20, 20, 2, PAL.steelMid, MASK.metal);
    rect(x + 11, y + 12, 10, 9, PAL.steelMid, MASK.metal);
    rect(x + 13, y + 14, 6, 5, PAL.factionHi, MASK.factionFull);

    // 相控阵雷达天线
    rect(x + 9, y + 7, 14, 6, PAL.steelHi, MASK.metal);
    rect(x + 11, y + 8, 10, 4, PAL.steelDeep, MASK.none);
    const sweepOffsets = [11, 14, 17, 13];
    rect(x + sweepOffsets[sweep], y + 8, 3, 4, PAL.visor, MASK.glow);
    // 天线顶部扫描指示灯
    const beaconPts = [[10, 4], [15, 3], [21, 4], [15, 5]];
    const [bx, by] = beaconPts[sweep];
    rect(x + bx, y + by, 2, 2, PAL.emerald, MASK.glow);

    if (action.key === 'attack' && frame >= 2) {
        drawMuzzleFlash(x + 23, y + 11, 1, -0.5);
    }
}

function drawWreck(x, y, glyphKey) {
    const isBuilding = glyphKey === 'building' || glyphKey === 'defense';
    const w = isBuilding ? 20 : 16;
    const h = isBuilding ? 10 : 8;
    const lx = x + Math.floor((32 - w) / 2);
    const ty = y + (isBuilding ? 14 : 16);

    // 焦黑残骸轮廓 + 暗红余烬 + 淡烟（替代旧版灰砖块）
    rect(lx, ty, w, h, PAL.wreckChar, MASK.none);
    rect(lx + 2, ty + 1, w - 5, 3, PAL.wreckRust, MASK.none);
    rect(lx + 4, ty + 3, 3, 2, PAL.fireRed, MASK.glowSoft);
    rect(lx + w - 6, ty + 4, 2, 2, PAL.amber, MASK.glow);
    ellipse(x + 15, ty - 3, 3.2, 2.2, PAL.smokeMid, MASK.none);
    ellipse(x + 18, ty - 6, 2.2, 1.6, PAL.smokeLight, MASK.none);
}

function drawMuzzleFlash(cx, cy, dx, dy) {
    ellipse(cx + dx * 1.5, cy + dy * 1.5, 3.2, 3.2, PAL.fireMid, MASK.glow);
    ellipse(cx + dx * 0.8, cy + dy * 0.8, 1.8, 1.8, PAL.fireHot, MASK.glow);
}

function drawWorkSpark(cx, cy) {
    ellipse(cx, cy, 2.5, 2.5, PAL.amber, MASK.glow);
    rect(cx - 1, cy - 3, 2, 6, PAL.fireHot, MASK.glow);
    rect(cx - 3, cy - 1, 6, 2, PAL.fireHot, MASK.glow);
}

function createMetadata() {
    return {
        actionCount: ACTIONS.length,
        actionFrameStyle: 'octant-action-frame-shader-v1',
        actions: ACTIONS.map((action, index) => ({
            ...action,
            maxFrames: MAX_FRAMES,
            rowStart: index * DIRECTIONS.length,
        })),
        columns: COLUMNS,
        directionCount: DIRECTIONS.length,
        directionStyle: 'mission-target-octant-v1',
        directions: DIRECTIONS.map((direction, index) => ({
            ...direction,
            rowOffset: index,
        })),
        frameHeight: TILE_SIZE,
        frameWidth: TILE_SIZE,
        framesComputedInShader: true,
        generation: {
            generator: 'scripts/generate-map-v3-entity-spritesheet.mjs',
            method: 'layered tactical RGBA + companion faction/emissive mask',
            palette: PAL,
        },
        glyphFeatureSchema: 'modern-unit-signature-features-v1',
        glyphCount: GLYPHS.length,
        glyphs: GLYPHS.map((glyph, index) => ({
            ...glyph,
            featureRects: createGlyphFeatureRects(glyph.key),
            frameTags: createGlyphFrameTags(glyph.key),
            columnStart: index * MAX_FRAMES,
            index,
        })),
        height: HEIGHT,
        id: 'map-v3-entity-spritesheet',
        image: IMAGE_PATH,
        imagePath: IMAGE_PATH,
        layout: 'glyph-frame-columns/action-direction-rows-v1',
        maskImagePath: MASK_IMAGE_PATH,
        maxFrames: MAX_FRAMES,
        metadataPath: METADATA_PATH,
        powerOfTwo: true,
        rows: ROWS,
        source: 'asset',
        tileSize: TILE_SIZE,
        textureLoaded: true,
        usedRows: USED_ROWS,
        version: 2,
        width: WIDTH,
    };
}

function createGlyphFrameTags(glyphKey) {
    const common = {
        idle: ['breathing-frame-0', 'breathing-frame-1'],
        walk: ['contact-a', 'pass-a', 'contact-b', 'pass-b'],
        work: ['wind-up', 'spark', 'recover'],
        disabled: ['wrecked-hold'],
        death: ['collapse-hold'],
    };
    const attackTags = {
        armor: ['aim', 'recoil-start', 'cannon-flash', 'recoil-recover'],
        defense: ['radar-lock', 'interceptor-arm', 'interceptor-flash', 'cooldown'],
        drone: ['track', 'rotor-strike', 'belly-flash', 'recover'],
        building: ['monitor', 'lockdown', 'alarm-pulse', 'recover'],
        missile: ['raise-rail', 'ignite', 'rocket-exhaust', 'rail-recover'],
        specialist: ['aim-tool', 'charge', 'tool-flash', 'recover'],
        supply: ['brace', 'repair-arm', 'repair-pulse', 'recover'],
        unit: ['aim', 'trigger', 'rifle-muzzle-flash', 'recover'],
    };
    return {
        ...common,
        attack: attackTags[glyphKey] || attackTags.unit,
    };
}

function createGlyphFeatureRects(glyphKey) {
    const common = {
        bodySilhouette: { action: 'idle', direction: 'E', frame: 0, rect: [8, 8, 16, 18] },
    };
    const featureRects = {
        armor: {
            cannonMuzzleFlash: { action: 'attack', direction: 'E', frame: 2, rect: [24, 8, 8, 8] },
            trackTreadCycle: { action: 'walk', direction: 'E', frame: 1, rect: [4, 21, 21, 5] },
            turretRecoil: { action: 'attack', direction: 'E', frame: 2, rect: [16, 10, 12, 4] },
        },
        building: {
            factoryWorkSpark: { action: 'work', direction: 'E', frame: 1, rect: [19, 6, 8, 8] },
            staticFootprint: { action: 'idle', direction: 'E', frame: 0, rect: [4, 6, 24, 20] },
            windowPulse: { action: 'idle', direction: 'E', frame: 0, rect: [8, 14, 16, 5] },
        },
        defense: {
            interceptorFlash: { action: 'attack', direction: 'E', frame: 2, rect: [19, 7, 9, 9] },
            radarSweep: { action: 'idle', direction: 'E', frame: 1, rect: [10, 3, 14, 9] },
            sensorNodes: { action: 'idle', direction: 'E', frame: 0, rect: [9, 7, 14, 6] },
        },
        drone: {
            bellyStrikeFlash: { action: 'attack', direction: 'E', frame: 2, rect: [12, 19, 8, 8] },
            reconCross: { action: 'idle', direction: 'E', frame: 0, rect: [6, 7, 20, 16] },
            rotorSpinCycle: { action: 'walk', direction: 'E', frame: 1, rect: [3, 4, 26, 22] },
        },
        missile: {
            launcherRail: { action: 'idle', direction: 'E', frame: 0, rect: [8, 7, 13, 8] },
            missileReadyLight: { action: 'idle', direction: 'E', frame: 0, rect: [17, 8, 5, 5] },
            rocketExhaust: { action: 'attack', direction: 'E', frame: 2, rect: [1, 5, 8, 8] },
        },
        specialist: {
            sensorPack: { action: 'idle', direction: 'E', frame: 0, rect: [5, 3, 6, 16] },
            toolSpark: { action: 'work', direction: 'E', frame: 1, rect: [19, 6, 8, 8] },
        },
        supply: {
            cargoPanel: { action: 'idle', direction: 'E', frame: 0, rect: [4, 11, 16, 11] },
            repairCrate: { action: 'work', direction: 'E', frame: 1, rect: [19, 6, 8, 8] },
            wheelRollCycle: { action: 'walk', direction: 'E', frame: 1, rect: [6, 22, 19, 4] },
        },
        unit: {
            factionChestMask: { action: 'idle', direction: 'E', frame: 0, rect: [13, 12, 6, 5] },
            rifleMuzzleFlash: { action: 'attack', direction: 'E', frame: 2, rect: [23, 11, 9, 8] },
            walkLegCycle: { action: 'walk', direction: 'E', frame: 1, rect: [9, 20, 14, 7] },
        },
    };
    return {
        ...common,
        ...(featureRects[glyphKey] || featureRects.unit),
    };
}
