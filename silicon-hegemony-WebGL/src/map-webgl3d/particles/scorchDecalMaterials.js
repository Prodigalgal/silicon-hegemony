export const SCORCH_VERT = /* glsl */ `
varying vec2 vUv;
varying float vLife;
varying float vEmber;

attribute float aLife;
attribute float aEmber;

void main() {
    vUv = uv;
    vLife = aLife;
    vEmber = aEmber;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
}
`;

export const SCORCH_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying float vLife;
varying float vEmber;

void main() {
    if (vLife <= 0.005) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // 真实星状放射炸裂焦痕（锯齿爆坑 + 9 道放射状炭黑烟熏射线 + 龟裂余烬裂纹，杜绝规则圆斑！）
    float ang = atan(p.y, p.x);
    float rays = pow(max(0.0, 0.5 + 0.5 * sin(ang * 9.0 + 0.7) * cos(ang * 4.0 - 1.1)), 2.2);
    float jag = sin(ang * 7.0) * 0.13 + cos(ang * 13.0) * 0.08 - rays * 0.24;
    float rr = r + jag;

    float crater = smoothstep(0.92, 0.14, rr);
    float sootStreaks = rays * smoothstep(1.0, 0.22, r) * 0.52;
    float innerChar = smoothstep(0.54, 0.06, rr);
    float cracks = pow(max(0.0, abs(sin(ang * 6.0 + r * 5.0)) * abs(cos(ang * 11.0 - r * 3.0))), 3.5);
    float emberCracks = smoothstep(0.55, 0.05, rr) * (0.35 + cracks * 1.45) * vEmber;

    vec3 charCol = mix(vec3(0.14, 0.11, 0.09), vec3(0.025, 0.025, 0.03), innerChar);
    vec3 emberCol = vec3(1.0, 0.38, 0.06) * emberCracks * 1.6;
    float alpha = clamp((max(crater * 0.72, sootStreaks) + emberCracks * 0.42) * vLife, 0.0, 0.88);
    if (alpha <= 0.006) discard;
    gl_FragColor = vec4(charCol + emberCol, alpha);
}
`;
