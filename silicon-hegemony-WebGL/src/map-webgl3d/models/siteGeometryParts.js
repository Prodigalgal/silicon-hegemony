import * as THREE from 'three';

const _tmpColor = new THREE.Color();

const _tmpEuler = new THREE.Euler();

const _tmpMat4 = new THREE.Matrix4();

/**
 * 将多部件几何描述合批为单一 BufferGeometry：
 * - withVertexColor=true 时按每部件 color 写入精确线性顶点色（用于 natural 写实材质层 & glow 自发光层）；
 * - withVertexColor=false 时输出纯白几何体（用于 accent 势力特征缀色层，交由 InstancedMesh instanceColor 染色）。
 */
function mergePartSpecs(parts = [], { withVertexColor = true } = {}) {
    if (!parts || parts.length === 0) return null;
    const positions = [];
    const normals = [];
    const colors = withVertexColor ? [] : null;

    for (let p = 0; p < parts.length; p += 1) {
        const sp = parts[p];
        let geo;
        if (sp.type === 'cyl') {
            geo = new THREE.CylinderGeometry(sp.rt ?? sp.r ?? 0.2, sp.rb ?? sp.r ?? 0.2, sp.h ?? 0.3, sp.seg ?? 8);
        } else if (sp.type === 'cone') {
            geo = new THREE.ConeGeometry(sp.r ?? 0.3, sp.h ?? 0.3, sp.seg ?? 6);
        } else if (sp.type === 'sphere') {
            geo = new THREE.SphereGeometry(
                sp.r ?? 0.3,
                sp.ws ?? 8,
                sp.hs ?? 6,
                sp.phiStart ?? 0,
                sp.phiLen ?? Math.PI * 2,
                sp.thetaStart ?? 0,
                sp.thetaLen ?? Math.PI,
            );
        } else if (sp.type === 'oct') {
            geo = new THREE.OctahedronGeometry(sp.r ?? 0.2, 0);
        } else {
            geo = new THREE.BoxGeometry(sp.w ?? 0.2, sp.h ?? 0.2, sp.d ?? 0.2);
        }

        if (sp.sx !== undefined || sp.sy !== undefined || sp.sz !== undefined) {
            geo.scale(sp.sx ?? 1, sp.sy ?? 1, sp.sz ?? 1);
        }
        if (sp.rx || sp.ry || sp.rz) {
            _tmpEuler.set(sp.rx || 0, sp.ry || 0, sp.rz || 0);
            _tmpMat4.makeRotationFromEuler(_tmpEuler);
            geo.applyMatrix4(_tmpMat4);
        }
        if (sp.x || sp.y || sp.z) {
            geo.translate(sp.x || 0, sp.y || 0, sp.z || 0);
        }

        const nonIdx = geo.index ? geo.toNonIndexed() : geo;
        const pos = nonIdx.getAttribute('position');
        const norm = nonIdx.getAttribute('normal');
        if (withVertexColor) {
            _tmpColor.setHex(sp.color ?? 0xd6d3d1);
        }
        for (let i = 0; i < pos.count; i += 1) {
            positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
            normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
            if (withVertexColor) {
                colors.push(_tmpColor.r, _tmpColor.g, _tmpColor.b);
            }
        }
        geo.dispose();
        if (nonIdx !== geo) nonIdx.dispose();
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    if (withVertexColor) {
        out.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    }
    out.computeBoundingSphere();
    return out;
}

export function buildBundle({ natural = [], accent = [], glow = [] }) {
    return {
        natural: mergePartSpecs(natural, { withVertexColor: true }),
        accent: mergePartSpecs(accent, { withVertexColor: false }),
        glow: mergePartSpecs(glow, { withVertexColor: true }),
    };
}

// 通用精致旗杆+小旗部件辅助（木/金属杆进 natural，仅飘动旗面进 accent！）
export function flagPoleNatural(x, yBase, z, height = 0.72, color = 0x785536) {
    return [
        { type: 'cyl', x, y: yBase + height * 0.5, z, rt: 0.018, rb: 0.024, h: height, seg: 6, color },
        { type: 'oct', x, y: yBase + height + 0.02, z, r: 0.032, color: 0xf6c959 },
    ];
}

export function flagBannerAccent(x, yTop, z, w = 0.24, h = 0.13) {
    return [
        { type: 'box', x: x + w * 0.52, y: yTop - h * 0.55, z, w, h, d: 0.022 },
    ];
}
