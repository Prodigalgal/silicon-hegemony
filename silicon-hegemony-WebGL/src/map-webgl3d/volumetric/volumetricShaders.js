// ---------------- GLSL 公共 3D 梯度/值噪声 ----------------
const GLSL_NOISE_3D = /* glsl */ `
float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
        mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
        mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
        f.z
    );
}
float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
        v += a * vnoise3(p);
        p = p * 2.07 + vec3(13.1, 7.7, 5.3);
        a *= 0.48;
    }
    return v;
}
`;

// 1. 3D fBM 顶点置换体积火球 & 蘑菇烟云着色器
export const VOLUMETRIC_CLOUD_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress(0..1), y=heat(0..1, >0.5火球, <=0.5烟云), z=seed, w=style(0=fire,1=cyanEnergy)
varying float vProgress;
varying float vHeat;
varying float vNoise;
varying float vStyle;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

uniform float uTime;
${GLSL_NOISE_3D}

void main() {
    vProgress = aParams.x;
    vHeat = aParams.y;
    vStyle = aParams.w;
    float seed = aParams.z;

    vec3 nDir = normalize(position);
    // 蘑菇云对流翻转扭曲：底部收窄、冠部外翻滚涌
    float roll = uTime * 2.2 + vProgress * 3.4;
    vec3 sampleP = nDir * 2.35 + vec3(seed * 7.3, -roll, seed * 3.9);
    float n = fbm3(sampleP);
    vNoise = n;

    float dispAmt = (0.28 + vProgress * 0.42) * (n - 0.35);
    vec3 displaced = position + nDir * dispAmt;
    // 顶部蘑菇冠轻微压扁外扩，下部收茎
    if (displaced.y > 0.05) {
        displaced.xz *= 1.0 + vProgress * 0.32 * smoothstep(0.05, 0.45, displaced.y);
    } else {
        displaced.xz *= 1.0 - vProgress * 0.18 * smoothstep(0.05, -0.42, displaced.y);
    }

    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(displaced, 1.0);
    vWorldNormal = normalize(mat3(instanceMatrix) * normalize(nDir + vec3((n - 0.5) * 0.8)));
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
}
`;

export const VOLUMETRIC_CLOUD_FRAG = /* glsl */ `
precision highp float;

varying float vProgress;
varying float vHeat;
varying float vNoise;
varying float vStyle;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
    if (vProgress >= 0.995) discard;
    float erode = smoothstep(vProgress * 0.92, vProgress * 0.92 + 0.32, vNoise + 0.14);
    float fadeOut = 1.0 - smoothstep(0.58, 1.0, vProgress);
    float alpha = erode * fadeOut;
    if (alpha <= 0.015) discard;

    // 3A 日光立体受光（顶面暖亮、底面冷暗 + 内部火焰自发光穿透裂隙）
    vec3 sunDir = normalize(vec3(0.55, 0.82, 0.38));
    float ndl = dot(normalize(vWorldNormal), sunDir) * 0.5 + 0.5;
    float rim = 1.0 - abs(dot(normalize(vWorldNormal), normalize(vViewDir)));

    vec3 outCol;
    if (vStyle > 2.5 && vStyle < 3.5) {
        // Droplet spray loses opacity as the mist expands.
        outCol = mix(vec3(0.49, 0.67, 0.74), vec3(0.89, 0.97, 0.99), ndl);
        alpha *= (0.38 + rim * 0.26) * (1.0 - vProgress * 0.52);
    } else if (vStyle > 1.5) {
        vec3 dustDark = vec3(0.36, 0.31, 0.25);
        vec3 dustLit = vec3(0.76, 0.70, 0.59);
        if (vStyle > 6.5) {
            dustDark = vec3(0.39, 0.27, 0.18);
            dustLit = vec3(0.76, 0.56, 0.36);
        } else if (vStyle > 5.5) {
            dustDark = vec3(0.23, 0.18, 0.15);
            dustLit = vec3(0.43, 0.35, 0.29);
        } else if (vStyle > 4.5) {
            dustDark = vec3(0.42, 0.43, 0.42);
            dustLit = vec3(0.79, 0.79, 0.75);
        } else if (vStyle > 3.5) {
            dustDark = vec3(0.56, 0.42, 0.26);
            dustLit = vec3(0.87, 0.74, 0.53);
        }
        outCol = mix(dustDark, dustLit, clamp(ndl * 0.72 + vNoise * 0.36, 0.0, 1.0));
        alpha = clamp(alpha * 0.68, 0.0, 0.72);
    } else if (vStyle > 0.5) {
        // 硅基等离子蓝白爆裂
        vec3 deepC = vec3(0.06, 0.25, 0.48);
        vec3 midC = vec3(0.08, 0.78, 0.92);
        vec3 coreC = vec3(0.92, 0.99, 1.0);
        float hot = clamp(vHeat * (0.55 + vNoise * 0.85) * (1.0 - vProgress * 0.75), 0.0, 1.0);
        outCol = mix(deepC, midC, smoothstep(0.15, 0.55, hot));
        outCol = mix(outCol, coreC, smoothstep(0.58, 0.92, hot));
        alpha = clamp(alpha * (0.78 + hot * 0.25), 0.0, 0.95);
    } else if (vHeat > 0.48) {
        // 黑体辐射体积火球：白热裂隙 -> 烈橙火团 -> 暗红余烬 -> 翻卷黑烟外壳
        float temp = clamp((1.0 - vProgress * 0.88) * (0.35 + vNoise * 1.15) * vHeat, 0.0, 1.25);
        vec3 soot = vec3(0.11, 0.12, 0.14) * (0.65 + ndl * 0.55);
        vec3 ember = vec3(0.76, 0.16, 0.04);
        vec3 fire = vec3(0.99, 0.48, 0.08);
        vec3 whiteHot = vec3(1.0, 0.97, 0.84);
        outCol = mix(soot, ember, smoothstep(0.18, 0.42, temp));
        outCol = mix(outCol, fire, smoothstep(0.42, 0.72, temp));
        outCol = mix(outCol, whiteHot, smoothstep(0.72, 1.05, temp));
        outCol += fire * rim * 0.28 * (1.0 - vProgress);
        alpha = clamp(alpha * 0.94, 0.0, 0.96);
    } else {
        // 受光翻滚体积硝烟蘑菇云（无扁平灰圆片，带底部火光反射！）
        vec3 smokeDark = vec3(0.15, 0.17, 0.21);
        vec3 smokeLit = vec3(0.54, 0.52, 0.49);
        outCol = mix(smokeDark, smokeLit, clamp(ndl * 0.75 + vNoise * 0.35, 0.0, 1.0));
        float underGlow = clamp((1.0 - vProgress * 1.7) * max(0.0, -vWorldNormal.y) * vHeat * 2.2, 0.0, 1.0);
        outCol += vec3(0.95, 0.42, 0.08) * underGlow;
        alpha = clamp(alpha * 0.74, 0.0, 0.78);
    }

    float silhouette = 1.0 - rim;
    alpha *= smoothstep(0.03, vHeat > 0.48 ? 0.46 : 0.72, silhouette);
    gl_FragColor = vec4(outCol, alpha);
}
`;

// 2. 不规则贴地冲击尘裙（零几何圆环！由 16 瓣噪声翻滚气浪构成）
export const DUST_SKIRT_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress, y=seed, z=style(0=earth,1=cyan), w=alphaScale
varying vec2 vUv;
varying float vProgress;
varying float vSeed;
varying float vStyle;
varying float vAlphaScale;

void main() {
    vUv = uv;
    vProgress = aParams.x;
    vSeed = aParams.y;
    vStyle = aParams.z;
    vAlphaScale = aParams.w;
    vec3 p = position;
    // 气浪波纹不对称翻滚
    float ang = atan(p.z, p.x);
    float billow = 1.0 + 0.18 * sin(ang * 5.0 + vSeed * 9.0) + 0.12 * cos(ang * 9.0 - vSeed * 4.0);
    p.xz *= billow;
    p.y *= (0.78 + 0.28 * sin(ang * 7.0 + vSeed * 5.0)) * (1.0 + vProgress * 0.44);
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

export const DUST_SKIRT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vProgress;
varying float vSeed;
varying float vStyle;
varying float vAlphaScale;

float h21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
}
float n2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
        mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
        f.y
    );
}

void main() {
    if (vProgress >= 0.99) discard;
    float n = n2(vec2(vUv.x * 11.0 + vSeed * 5.0, vUv.y * 3.5 - vProgress * 2.4)) * 0.65
            + n2(vec2(vUv.x * 23.0, vUv.y * 7.0 + vSeed * 3.0)) * 0.35;
    float vertMask = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.18, 1.0, vUv.y));
    float wisps = smoothstep(vProgress * 0.72 + 0.12, vProgress * 0.72 + 0.52, n + 0.20);
    float fade = (1.0 - smoothstep(0.45, 1.0, vProgress)) * vAlphaScale;
    float a = vertMask * wisps * fade * 0.68;
    if (a <= 0.012) discard;

    vec3 col = vStyle > 0.5
        ? mix(vec3(0.08, 0.55, 0.78), vec3(0.75, 0.97, 1.0), n * (1.0 - vProgress))
        : mix(vec3(0.42, 0.36, 0.29), vec3(0.76, 0.68, 0.56), clamp(vUv.y * 0.65 + n * 0.45, 0.0, 1.0));
    gl_FragColor = vec4(col, a);
}
`;

// 3. 3D 弯曲月牙金属斩击刀光（SlashArc）
export const SLASH_ARC_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress(0..1), y=colorMode(0=steelGold,1=cavalryCrimsonGold,2=cyanEnergy), z=seed, w=unused
varying vec2 vUv;
varying float vProgress;
varying float vMode;

void main() {
    vUv = uv;
    vProgress = aParams.x;
    vMode = aParams.y;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

export const SLASH_ARC_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vProgress;
varying float vMode;

void main() {
    if (vProgress >= 0.99) discard;
    // 沿弧长 vUv.x 从 0->1 快速横扫的锋利月牙刃口，尾部渐细淡消
    float head = min(1.0, vProgress * 1.48);
    float tail = max(0.0, vProgress * 1.25 - 0.55);
    float arcMask = smoothstep(tail, tail + 0.16, vUv.x) * (1.0 - smoothstep(head - 0.08, head + 0.02, vUv.x));
    // 外刃极其锐利高亮，内侧柔和拖尾
    float bladeEdge = smoothstep(0.05, 0.88, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
    float hotRim = exp(-pow((vUv.y - 0.86) * 9.5, 2.0));
    float fade = 1.0 - smoothstep(0.60, 1.0, vProgress);
    float intensity = arcMask * (bladeEdge * 0.62 + hotRim * 0.85) * fade;
    if (intensity <= 0.015) discard;

    vec3 baseCol = vMode > 1.5
        ? vec3(0.08, 0.82, 0.96)
        : (vMode > 0.5 ? vec3(0.98, 0.62, 0.16) : vec3(0.96, 0.82, 0.36));
    vec3 col = mix(baseCol, vec3(1.0, 0.99, 0.95), clamp(hotRim * 0.72, 0.0, 1.0));
    float a = clamp(intensity, 0.0, 0.88);
    gl_FragColor = vec4(col * a * 0.88, a);
}
`;

// 3b. 直线穿刺矛芒 / 重骑冲锋枪芒 / 丧尸毒爪裂痕（SpearThrust：绝非弯月刀光！）
export const SPEAR_THRUST_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress(0..1), y=mode(0=spearSilver,1=cavalryCrimsonGold,2=cyanEnergy,3=zombieToxic), z=seed, w=unused
varying vec2 vUv;
varying float vProgress;
varying float vMode;

void main() {
    vUv = uv;
    vProgress = aParams.x;
    vMode = aParams.y;
    vec3 p = position;
    // 沿 +Z 方向瞬时向前穿透拉伸
    float shoot = 0.62 + min(1.0, vProgress * 2.2) * 0.42;
    p.z *= shoot;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

export const SPEAR_THRUST_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vProgress;
varying float vMode;

void main() {
    if (vProgress >= 0.99) discard;
    // vUv.y: 0=矛尾 -> 1=矛尖; vUv.x: 0..1 横向羽化
    float head = min(1.08, vProgress * 1.85 + 0.18);
    float tail = max(0.0, vProgress * 1.35 - 0.58);
    float lenMask = smoothstep(tail, tail + 0.18, vUv.y) * (1.0 - smoothstep(head - 0.10, head + 0.04, vUv.y));
    float center = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float coreNeedle = exp(-pow((1.0 - center) * 4.8, 2.0));
    float tipGlow = exp(-pow((vUv.y - min(0.95, head - 0.05)) * 7.0, 2.0)) * center;
    float fade = 1.0 - smoothstep(0.55, 1.0, vProgress);
    float intensity = lenMask * (center * 0.55 + coreNeedle * 0.95 + tipGlow * 0.95) * fade;
    if (intensity <= 0.015) discard;

    vec3 baseCol;
    vec3 hotCol;
    if (vMode > 2.5) {
        // 丧尸毒爪裂痕：毒翠绿 -> 亮酸绿
        baseCol = vec3(0.24, 0.86, 0.18);
        hotCol = vec3(0.86, 1.0, 0.48);
    } else if (vMode > 1.5) {
        // 硅基高能穿刺：电青 -> 冰白
        baseCol = vec3(0.08, 0.80, 0.98);
        hotCol = vec3(0.94, 1.0, 1.0);
    } else if (vMode > 0.5) {
        // 重装铁骑贯阵枪芒：炽赤橙金 -> 炽白
        baseCol = vec3(0.98, 0.44, 0.10);
        hotCol = vec3(1.0, 0.95, 0.72);
    } else {
        // 长矛武士/铁盾矛兵直线穿刺：冷钢冰蓝银 -> 锐白
        baseCol = vec3(0.58, 0.84, 0.98);
        hotCol = vec3(1.0, 1.0, 1.0);
    }
    vec3 col = mix(baseCol, hotCol, clamp(coreNeedle * 0.72 + tipGlow * 0.55, 0.0, 1.0));
    float a = clamp(intensity * 0.85, 0.0, 0.86);
    gl_FragColor = vec4(col * a * 0.86, a);
}
`;

// 3c. 定向立体盾墙冲击波 / 正面盾防格挡护盾闪光（ShieldWave：竖直弯曲盾面波纹，绝非扁平地环或弯月刀光！）
export const SHIELD_WAVE_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress(0..1), y=isBlock(0=bashAmber,1=blockAzureGold), z=seed, w=unused
varying vec2 vUv;
varying float vProgress;
varying float vIsBlock;

void main() {
    vUv = uv;
    vProgress = aParams.x;
    vIsBlock = aParams.y;
    vec3 p = position;
    // 盾击时向前猛推扩张；正面格挡时紧贴盾面瞬时弹闪
    float pushZ = vIsBlock > 0.5 ? (vProgress * 0.06) : (vProgress * 0.18);
    float widen = 1.0 + vProgress * (vIsBlock > 0.5 ? 0.16 : 0.30);
    p.x *= widen;
    p.z += pushZ;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
}
`;

export const SHIELD_WAVE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vProgress;
varying float vIsBlock;

void main() {
    if (vProgress >= 0.99) discard;
    float hx = abs(vUv.x * 2.0 - 1.0);
    float hy = abs(vUv.y * 2.0 - 1.0);
    float edgeMask = smoothstep(1.0, 0.58, hx) * smoothstep(1.0, 0.42, hy);
    // 立体盾徽中心冲击亮点 + 盾缘高亮镶边
    float radial = length(vec2(hx * 0.92, hy * 0.85));
    float waveFront = exp(-pow((radial - (0.18 + vProgress * 0.68)) * 7.5, 2.0));
    float shieldRim = smoothstep(0.62, 0.86, max(hx, hy)) * (1.0 - smoothstep(0.88, 1.0, max(hx, hy)));
    float bossFlash = exp(-radial * radial * 9.0) * (1.0 - vProgress);
    float fade = 1.0 - smoothstep(0.45, 1.0, vProgress);
    float strength = (waveFront * 0.95 + shieldRim * 0.72 + bossFlash * 0.85) * edgeMask * fade;
    if (strength <= 0.015) discard;

    vec3 baseCol = vIsBlock > 0.5
        ? vec3(0.24, 0.78, 0.98)
        : vec3(0.92, 0.66, 0.24);
    vec3 rimCol = vIsBlock > 0.5
        ? vec3(0.98, 0.96, 0.74)
        : vec3(1.0, 0.94, 0.78);
    vec3 col = mix(baseCol, rimCol, clamp(bossFlash + shieldRim * 0.7, 0.0, 1.0));
    float a = clamp(strength * 0.84, 0.0, 0.84);
    gl_FragColor = vec4(col * a * 0.84, a);
}
`;

// 4. 建筑蓝图垂直脚手架全息扫描（ERA_ASCEND 专属：4 角立面标尺立柱 + 升腾扫描丝带，绝无闭合圈/平面环！）
export const BLUEPRINT_SCAN_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress, y=isSilicon, z=seed, w=unused
varying vec2 vUv;
varying float vProgress;
varying float vSilicon;

void main() {
    vUv = uv;
    vProgress = aParams.x;
    vSilicon = aParams.y;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

export const BLUEPRINT_SCAN_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vProgress;
varying float vSilicon;

void main() {
    if (vProgress >= 0.99) discard;
    // 立面垂线边棱 + 精致建筑标尺刻度线（无粗厚底边/顶边亮圈！）
    float edgeMask = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    float pillarCore = exp(-pow((vUv.x - 0.5) * 3.8, 2.0));
    float ticks = smoothstep(0.43, 0.49, abs(fract(vUv.y * 12.0) - 0.5));
    float scanLinePos = vProgress * 1.12;
    float scanBand = exp(-pow((vUv.y - scanLinePos) * 9.5, 2.0));
    float revealed = smoothstep(scanLinePos + 0.06, scanLinePos - 0.18, vUv.y);
    float vertFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.62, vUv.y);
    float globalFade = smoothstep(0.0, 0.12, vProgress) * (1.0 - smoothstep(0.65, 1.0, vProgress));

    float strength = ((pillarCore * 0.42 + ticks * 0.36) * revealed + scanBand * 0.72) * edgeMask * vertFade * globalFade;
    if (strength <= 0.015) discard;

    vec3 mainCol = vSilicon > 0.5 ? vec3(0.08, 0.78, 0.94) : vec3(0.95, 0.72, 0.22);
    vec3 col = mix(mainCol, vec3(1.0, 0.97, 0.86), clamp(scanBand * 0.65, 0.0, 1.0));
    float a = clamp(strength * 0.82, 0.0, 0.72);
    gl_FragColor = vec4(col * a * 0.95, a);
}
`;

// 4b. 真实火焰渐变定向炮口焰锥（白热炮膛核心 -> 炽橙烈焰 -> 锯齿火舌羽化消散，绝无白纸片三角！）
export const MUZZLE_FLAME_VERT = /* glsl */ `
attribute vec4 aParams; // x=progress(0..1), y=isEnergy, z=seed, w=unused
varying vec2 vUv;
varying float vProgress;
varying float vEnergy;
varying float vSeed;

void main() {
    vUv = uv;
    vProgress = aParams.x;
    vEnergy = aParams.y;
    vSeed = aParams.z;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

export const MUZZLE_FLAME_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vProgress;
varying float vEnergy;
varying float vSeed;

void main() {
    if (vProgress >= 0.99) discard;
    // vUv.y: 0=炮口根部 -> 1=焰尖; vUv.x: 0..1 横向羽化
    float center = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float taper = pow(max(0.0, 1.0 - vUv.y), 0.75);
    float flameShape = smoothstep(0.08, 0.75, center * taper + 0.16 * sin(vUv.y * 18.0 + vSeed * 9.0));
    float tipFade = smoothstep(1.0, 0.18, vUv.y) * smoothstep(0.0, 0.08, vUv.y);
    float lifeFade = (1.0 - smoothstep(0.35, 1.0, vProgress));
    float a = flameShape * tipFade * lifeFade * 0.90;
    if (a <= 0.02) discard;

    float hotCore = exp(-pow(vUv.y * 3.8, 2.0)) * center;
    vec3 col;
    if (vEnergy > 0.5) {
        col = mix(vec3(0.06, 0.74, 0.98), vec3(0.92, 0.99, 1.0), clamp(hotCore * 1.1, 0.0, 1.0));
    } else {
        vec3 outer = vec3(0.92, 0.30, 0.04);
        vec3 mid = vec3(1.0, 0.68, 0.14);
        vec3 core = vec3(1.0, 0.96, 0.78);
        col = mix(outer, mid, clamp(center * (1.0 - vUv.y * 0.6), 0.0, 1.0));
        col = mix(col, core, clamp(hotCore * 1.15, 0.0, 1.0));
    }
    gl_FragColor = vec4(col * a * 1.15, a);
}
`;

// 5. 28° 斜射丁达尔体积圣光束（God-Rays）
export const GOD_RAY_VERT = /* glsl */ `
attribute vec4 aParams; // x=fade, y=isSilicon, z=seed, w=unused
varying vec2 vUv;
varying float vFade;
varying float vSilicon;
varying float vSeed;

void main() {
    vUv = uv;
    vFade = aParams.x;
    vSilicon = aParams.y;
    vSeed = aParams.z;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

export const GOD_RAY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying float vFade;
varying float vSilicon;
varying float vSeed;
uniform float uTime;

void main() {
    if (vFade <= 0.01) discard;
    // 左右边缘完全羽化，底部落地柔和、顶部融入天空，内含细腻流动空气尘纹
    float across = sin(vUv.x * 3.14159265);
    across = pow(max(0.0, across), 1.85);
    float along = smoothstep(0.0, 0.14, vUv.y) * pow(max(0.0, 1.0 - vUv.y), 1.35);
    float streak = 0.72 + 0.28 * sin(vUv.x * 15.0 + vSeed * 6.0) * sin(vUv.y * 8.0 - uTime * 2.6);
    float a = across * along * streak * vFade * 0.44;
    if (a <= 0.008) discard;
    vec3 col = vSilicon > 0.5
        ? mix(vec3(0.12, 0.78, 0.96), vec3(0.86, 0.98, 1.0), across)
        : mix(vec3(0.98, 0.76, 0.26), vec3(1.0, 0.97, 0.84), across);
    gl_FragColor = vec4(col * a * 1.3, a);
}
`;

// 6. 振翅盘旋 3D 白鸽 / 硅基无人机群着色器（顶点实时拍翅动画！）
export const DOVE_VERT = /* glsl */ `
attribute vec4 aParams; // x=flapFreq, y=seed, z=isDrone, w=fade
varying float vDrone;
varying float vFade;
varying vec3 vNormalView;

uniform float uTime;

void main() {
    vDrone = aParams.z;
    vFade = aParams.w;
    vec3 p = position;
    if (vDrone < 0.5) {
        // 白鸽双翼真实正弦高频拍打
        float wingDist = abs(p.x);
        float flap = sin(uTime * aParams.x + aParams.y * 6.28318);
        p.y += wingDist * flap * 0.68;
    } else {
        // 硅基无人机微妙悬浮高频抖动
        p.y += sin(uTime * 18.0 + aParams.y * 6.28318) * 0.02;
    }
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
    vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * mvPos;
}
`;

export const DOVE_FRAG = /* glsl */ `
precision highp float;
varying float vDrone;
varying float vFade;
varying vec3 vNormalView;

void main() {
    if (vFade <= 0.02) discard;
    float lit = 0.62 + 0.38 * max(0.0, dot(normalize(vNormalView), normalize(vec3(0.4, 0.85, 0.3))));
    vec3 col = vDrone > 0.5
        ? mix(vec3(0.08, 0.86, 0.98), vec3(0.92, 0.99, 1.0), lit * 0.75)
        : vec3(0.99, 0.98, 0.95) * lit;
    gl_FragColor = vec4(col, vFade);
}
`;
