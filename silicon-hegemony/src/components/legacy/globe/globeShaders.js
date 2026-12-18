export const ROUND_POINT_VERTEX_SHADER = `
varying vec3 vColor;
varying float vFacing;
uniform float uPointSize;

void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.18, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = uPointSize;
}
`;

export const ROUND_POINT_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vFacing;
uniform float uOpacity;

void main() {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    float alpha = 1.0 - smoothstep(0.36, 0.5, distanceFromCenter);

    if (alpha <= 0.01) {
        discard;
    }

    gl_FragColor = vec4(vColor, alpha * uOpacity * vFacing);
}
`;

export const CAPITAL_BADGE_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vFacing;
uniform float uOpacity;

void main() {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    float outerAlpha = 1.0 - smoothstep(0.46, 0.5, distanceFromCenter);
    float ringAlpha = smoothstep(0.29, 0.38, distanceFromCenter) * outerAlpha;
    float coreAlpha = 1.0 - smoothstep(0.09, 0.18, distanceFromCenter);
    float alpha = max(ringAlpha * 0.95, coreAlpha);

    if (alpha <= 0.01) {
        discard;
    }

    vec3 finalColor = mix(vColor, vec3(1.0), coreAlpha);
    gl_FragColor = vec4(finalColor, alpha * uOpacity * vFacing);
}
`;

export const CAPITAL_BADGE_VERTEX_SHADER = `
attribute float markerSize;
varying vec3 vColor;
varying float vFacing;

void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.2, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = markerSize;
}
`;

export const TOTAL_WAR_ENTITY_VERTEX_SHADER = `
attribute float markerSize;
attribute float entityKindCode;
attribute float entityStateCode;
attribute float entityHpRatio;
varying vec3 vColor;
varying float vEntityKind;
varying float vEntityState;
varying float vFacing;
varying float vHpRatio;

void main() {
    vColor = color;
    vEntityKind = entityKindCode;
    vEntityState = entityStateCode;
    vHpRatio = clamp(entityHpRatio, 0.0, 1.0);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.2, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = markerSize;
}
`;

export const TOTAL_WAR_ENTITY_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vEntityKind;
varying float vEntityState;
varying float vFacing;
varying float vHpRatio;
uniform float uOpacity;

float circleShape(vec2 p, float radius) {
    return 1.0 - smoothstep(radius, radius + 0.07, length(p));
}

float boxShape(vec2 p, vec2 size) {
    vec2 edge = abs(p) - size;
    return 1.0 - smoothstep(0.0, 0.075, max(edge.x, edge.y));
}

float diamondShape(vec2 p, float size) {
    return 1.0 - smoothstep(size, size + 0.08, abs(p.x) + abs(p.y));
}

void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float radius = length(p);
    float backplate = circleShape(p, 0.94) * 0.34;
    float ring = smoothstep(0.58, 0.7, radius) * (1.0 - smoothstep(0.82, 0.96, radius));

    float unitHead = circleShape(p + vec2(0.0, -0.28), 0.2);
    float unitBody = boxShape(p + vec2(0.0, 0.16), vec2(0.2, 0.32));
    float unitShape = max(unitHead, unitBody);

    float vehicleBody = boxShape(p, vec2(0.52, 0.26));
    float vehicleTurret = boxShape(p + vec2(-0.12, -0.02), vec2(0.24, 0.14));
    float vehicleBarrel = boxShape(p + vec2(0.36, -0.02), vec2(0.22, 0.055));
    float vehicleShape = max(vehicleBody, max(vehicleTurret, vehicleBarrel));

    float buildingBase = boxShape(p + vec2(0.0, 0.08), vec2(0.38, 0.46));
    float buildingRoof = diamondShape(p + vec2(0.0, -0.46), 0.38);
    float buildingSlot = boxShape(p + vec2(0.0, 0.04), vec2(0.11, 0.52));
    float buildingShape = max(buildingBase, buildingRoof) * (1.0 - buildingSlot * 0.32);

    float vehicleSelector = step(0.5, vEntityKind) * (1.0 - step(1.5, vEntityKind));
    float buildingSelector = step(1.5, vEntityKind);
    float shape = mix(unitShape, vehicleShape, vehicleSelector);
    shape = mix(shape, buildingShape, buildingSelector);

    float moving = step(1.5, vEntityState) * (1.0 - step(2.5, vEntityState));
    float attacking = step(2.5, vEntityState) * (1.0 - step(3.5, vEntityState));
    float constructing = step(3.5, vEntityState) * (1.0 - step(4.5, vEntityState));
    float disabled = step(4.5, vEntityState);
    float unitOutline = 1.0 - smoothstep(0.02, 0.18, abs(unitShape - 0.5));
    float vehicleOutline = 1.0 - smoothstep(0.02, 0.18, abs(vehicleShape - 0.5));
    float buildingOutline = 1.0 - smoothstep(0.02, 0.18, abs(buildingShape - 0.5));
    float outline = mix(unitOutline, vehicleOutline, vehicleSelector);
    outline = mix(outline, buildingOutline, buildingSelector);
    float stateAccent = boxShape(p - vec2(0.0, 0.72), vec2(0.38, 0.065)) * (moving + attacking + constructing);

    float damage = 1.0 - vHpRatio;
    float damageStripe = (1.0 - smoothstep(0.045, 0.12, abs(p.x + p.y))) * circleShape(p, 0.8) * damage;
    vec3 hpColor = mix(vec3(1.0, 0.2, 0.12), vec3(0.24, 1.0, 0.68), vHpRatio);
    vec3 finalColor = mix(vColor, hpColor, clamp(ring * 0.46 + damage * 0.58, 0.0, 0.82));
    finalColor = mix(finalColor, vec3(0.38, 0.9, 1.0), moving * 0.28);
    finalColor = mix(finalColor, vec3(1.0, 0.34, 0.18), attacking * 0.38);
    finalColor = mix(finalColor, vec3(0.3, 1.0, 0.64), constructing * 0.28);
    finalColor = mix(finalColor, vec3(0.42, 0.48, 0.58), disabled * 0.48);

    float alpha = max(max(backplate, ring * 0.92), max(shape, outline * 0.5));
    alpha = max(alpha, stateAccent);
    alpha = max(alpha, damageStripe * 0.72);

    if (alpha <= 0.01) {
        discard;
    }

    float brightness = 1.08 + moving * 0.1 + attacking * 0.22 + constructing * 0.12 - disabled * 0.2;
    gl_FragColor = vec4(finalColor * brightness, alpha * uOpacity * vFacing);
}
`;

export const TOTAL_WAR_CONSTRUCTION_VERTEX_SHADER = `
attribute float markerSize;
attribute float constructionProgress;
attribute float buildingTypeCode;
varying vec3 vColor;
varying float vFacing;
varying float vProgress;
varying float vBuildingType;

void main() {
    vColor = color;
    vProgress = clamp(constructionProgress, 0.0, 1.0);
    vBuildingType = buildingTypeCode;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.2, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = markerSize;
}
`;

export const TOTAL_WAR_CONSTRUCTION_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vFacing;
varying float vProgress;
varying float vBuildingType;
uniform float uOpacity;

float circleShape(vec2 p, float radius) {
    return 1.0 - smoothstep(radius, radius + 0.06, length(p));
}

float boxShape(vec2 p, vec2 size) {
    vec2 edge = abs(p) - size;
    return 1.0 - smoothstep(0.0, 0.055, max(edge.x, edge.y));
}

void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float outer = circleShape(p, 0.96);
    float pad = boxShape(p + vec2(0.0, 0.06), vec2(0.6, 0.46));
    float frameA = 1.0 - smoothstep(0.04, 0.1, abs(p.x + p.y));
    float frameB = 1.0 - smoothstep(0.04, 0.1, abs(p.x - p.y));
    float scaffolding = (frameA + frameB) * boxShape(p + vec2(0.0, 0.02), vec2(0.58, 0.44));
    float craneMast = boxShape(p - vec2(-0.34, 0.02), vec2(0.055, 0.58));
    float craneArm = boxShape(p - vec2(-0.02, -0.5), vec2(0.46, 0.05));
    float progressTrack = boxShape(p - vec2(0.0, 0.68), vec2(0.62, 0.08));
    float progressFill = boxShape(
        p - vec2(-0.62 + clamp(vProgress, 0.0, 1.0) * 0.62, 0.68),
        vec2(0.62 * clamp(vProgress, 0.0, 1.0), 0.08)
    );

    float factoryAccent = step(2.5, vBuildingType) * (1.0 - step(5.5, vBuildingType));
    float fortAccent = step(5.5, vBuildingType) * (1.0 - step(6.5, vBuildingType));
    vec3 siteColor = mix(vColor, vec3(1.0, 0.82, 0.36), 0.36 + factoryAccent * 0.22);
    siteColor = mix(siteColor, vec3(0.56, 0.9, 1.0), fortAccent * 0.46);
    vec3 finalColor = mix(siteColor * 0.42, siteColor, max(scaffolding, max(craneMast, craneArm)));
    finalColor = mix(finalColor, vec3(0.3, 1.0, 0.64), progressFill);

    float alpha = max(outer * 0.18, pad * 0.2);
    alpha = max(alpha, scaffolding * 0.72);
    alpha = max(alpha, max(craneMast, craneArm) * 0.88);
    alpha = max(alpha, progressTrack * 0.32);
    alpha = max(alpha, progressFill * 0.96);

    if (alpha <= 0.01) {
        discard;
    }

    gl_FragColor = vec4(finalColor, alpha * uOpacity * vFacing);
}
`;

export const GAMEPLAY_ICON_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vIconKind;
varying float vFacing;
uniform float uOpacity;

float boxShape(vec2 p, vec2 size) {
    vec2 distanceToEdge = abs(p) - size;
    return 1.0 - smoothstep(0.0, 0.075, max(distanceToEdge.x, distanceToEdge.y));
}

float diamondShape(vec2 p, float size) {
    return 1.0 - smoothstep(size, size + 0.08, abs(p.x) + abs(p.y));
}

float circleShape(vec2 p, float radius) {
    return 1.0 - smoothstep(radius, radius + 0.065, length(p));
}

void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float backplate = circleShape(p, 0.82) * 0.24;
    float shape = 0.0;
    float highlight = 0.0;

    if (vIconKind < 0.5) {
        float body = step(abs(p.x), 0.54 - p.y * 0.28) * step(-0.48, p.y) * step(p.y, 0.56);
        float base = boxShape(p - vec2(0.0, -0.38), vec2(0.36, 0.1));
        shape = max(body, base);
        highlight = circleShape(p - vec2(0.0, 0.1), 0.16);
    } else if (vIconKind < 1.5) {
        shape = boxShape(p, vec2(0.48, 0.48));
        float cut = boxShape(p, vec2(0.24, 0.24));
        highlight = max(boxShape(p - vec2(-0.19, -0.19), vec2(0.09, 0.09)), cut * 0.48);
    } else if (vIconKind < 2.5) {
        shape = diamondShape(p, 0.62);
        highlight = diamondShape(p, 0.32) * 0.78;
    } else if (vIconKind < 3.5) {
        shape = max(boxShape(p, vec2(0.15, 0.58)), boxShape(p, vec2(0.58, 0.15)));
        highlight = circleShape(p, 0.18);
    } else {
        float ringOuter = circleShape(p, 0.58);
        float ringInner = circleShape(p, 0.34);
        shape = max(ringOuter * (1.0 - ringInner * 0.82), boxShape(p, vec2(0.1, 0.1)));
        highlight = circleShape(p, 0.15);
    }

    float alpha = max(backplate, shape);
    if (alpha <= 0.01) {
        discard;
    }

    vec3 finalColor = mix(vec3(0.02, 0.05, 0.08), vColor, shape);
    finalColor = mix(finalColor, vec3(1.0), highlight * 0.5);
    gl_FragColor = vec4(finalColor, alpha * uOpacity * vFacing);
}
`;

export const GAMEPLAY_ICON_VERTEX_SHADER = `
attribute float iconSize;
attribute float iconKindCode;
varying vec3 vColor;
varying float vIconKind;
varying float vFacing;

void main() {
    vColor = color;
    vIconKind = iconKindCode;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normalize(position));
    vec3 viewDirection = normalize(-mvPosition.xyz);
    vFacing = smoothstep(-0.04, 0.2, dot(viewNormal, viewDirection));
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = iconSize;
}
`;

export const ACTION_PULSE_VERTEX_SHADER = `
varying vec3 vColor;
uniform float uPointSize;

void main() {
    vColor = color;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = uPointSize;
}
`;

export const ACTION_PULSE_FRAGMENT_SHADER = `
varying vec3 vColor;
uniform float uOpacity;
uniform float uProgress;
uniform float uEffectCode;

void main() {
    vec2 point = gl_PointCoord - vec2(0.5);
    float distanceFromCenter = length(point);
    float angle = atan(point.y, point.x);
    float ringRadius = mix(0.12, 0.46, uProgress);
    float ringWidth = uEffectCode < 0.5 ? 0.085 : 0.055;
    float ring = 1.0 - smoothstep(0.025, ringWidth, abs(distanceFromCenter - ringRadius));
    float core = (1.0 - smoothstep(0.04, 0.16, distanceFromCenter)) * (1.0 - uProgress * 0.55);
    float sweep = 1.0 - smoothstep(0.0, 0.34, abs(sin(angle - uProgress * 6.2831853)));
    float stealth = (1.0 - smoothstep(0.018, 0.05, abs(distanceFromCenter - mix(0.22, 0.44, uProgress)))) * 0.58;
    float construct = max(
        1.0 - smoothstep(0.04, 0.09, abs(abs(point.x) - ringRadius)),
        1.0 - smoothstep(0.04, 0.09, abs(abs(point.y) - ringRadius))
    ) * (1.0 - smoothstep(0.46, 0.5, distanceFromCenter));
    float cyber = ring * (0.68 + 0.32 * sin(angle * 9.0 + uProgress * 18.0));
    float outerFade = 1.0 - smoothstep(0.47, 0.5, distanceFromCenter);
    float effect = ring;

    if (uEffectCode > 0.5 && uEffectCode < 1.5) {
        effect = max(ring * 0.62, sweep * smoothstep(0.04, 0.42, distanceFromCenter));
    } else if (uEffectCode > 1.5 && uEffectCode < 2.5) {
        effect = stealth;
        core *= 0.36;
    } else if (uEffectCode > 3.5 && uEffectCode < 4.5) {
        effect = construct;
    } else if (uEffectCode > 4.5 && uEffectCode < 5.5) {
        effect = max(ring * 0.76, core * 0.48);
    } else if (uEffectCode > 5.5 && uEffectCode < 6.5) {
        effect = max(ring * 0.52, construct * 0.74);
    } else if (uEffectCode > 6.5) {
        effect = cyber;
    }

    float alpha = max(effect * outerFade * (1.0 - uProgress * 0.28), core);

    if (alpha <= 0.01) {
        discard;
    }

    vec3 finalColor = mix(vColor, vec3(1.0), core * 0.82);
    gl_FragColor = vec4(finalColor, alpha * uOpacity);
}
`;
