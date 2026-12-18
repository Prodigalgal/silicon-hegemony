/**
 * @file webglAircraftMotion.js
 * @description 统一 3D 飞机精致三段式起降飞行姿态引擎（零 GC、纯数学可测试）：
 * - 严格配合 Three.js Euler `'YXZ'` 旋转顺序（本地 +Z = 机头前向，+Y = 上方，+X = 右翼）：
 *   - 负俯仰角 (`pitchX < 0`) -> 机头昂扬朝上（起飞爬升！）
 *   - 正俯仰角 (`pitchX > 0`) -> 机头俯冲朝下（进近降落！）
 * - 阶段一「起飞爬升」：机头抬起并沿地表加速离地。
 * - 阶段二「高空巡航」(progress ∈ [0.28, 0.72])：平飞舒展全尺寸巡航，伴随柔和气动压坡横滚与轻微气流起伏，拉出双翼凝结尾迹；
 * - 阶段三「进近降落」：沿进近线下降，触地前拉平。
 * - 地面卸货/驻停阶段：保持机身水平。
 */

function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
}

export function easeOutCubic(t) {
    const x = clamp01(t);
    const inv = 1 - x;
    return 1 - inv * inv * inv;
}

export function easeInOutSine(t) {
    const x = clamp01(t);
    return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

export function easeInOutQuad(t) {
    const x = clamp01(t);
    return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) * 0.5;
}

export function easeOutBack(t, overshoot = 1.45) {
    const x = clamp01(t);
    const c1 = overshoot;
    const c3 = c1 + 1;
    const xm = x - 1;
    return 1 + c3 * xm * xm * xm + c1 * xm * xm;
}

export const AIRCRAFT_TAKEOFF_END = 0.28;
export const AIRCRAFT_LANDING_START = 0.72;

/**
 * 计算任意时刻飞机的精细 3D 飞行姿态（高度、俯仰角、横滚角、动态体型缩放、地面影子参数与尾迹强度）。
 * 渲染侧务必设置 `object.rotation.order = 'YXZ'` 后再写入 `rotation.set(pitchX, yaw, rollZ)`！
 */
export function computeAircraftFlightPose({
    progress = 0.5,
    isUnloading = false,
    elapsedSec = 0,
    seed = 0,
    groundY = 0.4,
    cruiseAlt = 2.35,
    baseScale = 1.0,
    turnBank = 0,
    maxTakeoffPitchRad = 0.54,
    maxLandingPitchRad = 0.48,
} = {}) {
    const u = clamp01(progress);
    const padY = groundY + 0.14;

    if (isUnloading) {
        const idleHum = Math.sin(elapsedSec * 9.5 + seed) * 0.008;
        const scale = baseScale;
        return {
            phase: 'landed',
            altitudeY: padY + idleHum,
            altitudeFrac: 0,
            pitchX: 0,
            rollZ: 0,
            scale: Math.max(0.02, scale),
            scaleFactor: 1,
            shadowScale: Math.max(0.02, scale * 1.12),
            shadowOffsetX: 0.04,
            shadowOffsetZ: 0.04,
            contrailStrength: 0,
        };
    }

    let phase = 'cruise';
    let altFrac = 1.0;
    const scaleFactor = 1;
    let pitchX = 0;
    let rollZ = 0;
    let contrailStrength = 1.0;

    if (u < AIRCRAFT_TAKEOFF_END) {
        // 阶段一：起飞拉升 —— 机头昂扬朝上 (pitchX < 0)，高度攀升！
        phase = 'takeoff';
        const t = clamp01(u / AIRCRAFT_TAKEOFF_END);
        const climbCurve = easeInOutSine(t);
        altFrac = climbCurve;
        // 离地拉起后迅速抬头至 ~-25°，临近巡航顶弧时柔和改平，绝无生硬折角
        const pitchBell = Math.sin(Math.pow(t, 0.72) * Math.PI);
        pitchX = -maxTakeoffPitchRad * pitchBell;
        rollZ = Math.sin(elapsedSec * 2.1 + seed) * 0.035 * t + turnBank * t;
        contrailStrength = clamp01((t - 0.35) / 0.65);
    } else if (u > AIRCRAFT_LANDING_START) {
        // 阶段三：进近降落 —— 机头俯冲朝下 (pitchX > 0)，高度下降，触地前微拉平！
        phase = 'landing';
        const t = clamp01((u - AIRCRAFT_LANDING_START) / (1 - AIRCRAFT_LANDING_START));
        const descCurve = easeInOutSine(t);
        altFrac = 1 - descCurve;
        // 下滑段清晰低头朝下（约 +23°），最后触地刹那平滑拉平
        const diveBell = Math.sin(Math.pow(t, 0.85) * Math.PI);
        pitchX = +maxLandingPitchRad * diveBell;
        rollZ = Math.sin(elapsedSec * 1.9 + seed) * 0.035 * (1 - t) + turnBank * (1 - t);
        contrailStrength = clamp01((0.68 - t) / 0.68);
    } else {
        // 阶段二：高空巡航 —— 舒展全尺寸平飞，柔和气动摇曳与转向压坡
        phase = 'cruise';
        const cruiseWave = Math.sin(elapsedSec * 1.55 + seed * 1.37);
        const swayWave = Math.sin(elapsedSec * 1.85 + seed * 2.11);
        altFrac = 1.0 + cruiseWave * 0.024;
        pitchX = Math.cos(elapsedSec * 1.55 + seed * 1.37) * 0.022;
        rollZ = swayWave * 0.095 + turnBank;
        contrailStrength = 1.0;
    }

    const altitudeY = padY + cruiseAlt * Math.max(0, altFrac);
    const scale = baseScale * scaleFactor;
    // 随爬升高度增加，地面投影随斜射日光轻微偏移且略收紧；降落贴地时影子与机身收敛重合！
    const shadowScale = baseScale * (0.48 + 0.44 * scaleFactor) * (1.05 - Math.min(0.28, altFrac * 0.24));
    const shadowOffset = 0.05 + altFrac * 0.34;

    return {
        phase,
        altitudeY,
        altitudeFrac: Math.max(0, altFrac),
        pitchX,
        rollZ,
        scale,
        scaleFactor,
        shadowScale,
        shadowOffsetX: shadowOffset,
        shadowOffsetZ: shadowOffset * 0.68,
        contrailStrength,
    };
}

/**
 * 依据起终点与当前插值坐标计算归一化航程进度 [0, 1]。
 */
export function computeAirLegProgress(originX, originY, targetX, targetY, curX, curY) {
    if (
        !Number.isFinite(originX) || !Number.isFinite(originY)
        || !Number.isFinite(targetX) || !Number.isFinite(targetY)
        || !Number.isFinite(curX) || !Number.isFinite(curY)
    ) {
        return 0.5;
    }
    const dx = targetX - originX;
    const dy = targetY - originY;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-8) return 1.0;
    const proj = ((curX - originX) * dx + (curY - originY) * dy) / lenSq;
    return clamp01(proj);
}
