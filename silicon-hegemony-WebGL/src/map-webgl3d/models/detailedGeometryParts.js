import * as THREE from 'three';

/**
 * 零外部依赖合批多个 BufferGeometry，自动展开索引、补齐法线与 UV 并销毁临时部件几何体。
 */
export function mergeBufferGeometries(rawGeos = []) {
    const geos = [];
    for (let i = 0; i < rawGeos.length; i += 1) {
        const g = rawGeos[i];
        if (!g) continue;
        const nonIdx = g.index ? g.toNonIndexed() : g;
        if (!nonIdx.getAttribute('normal')) {
            nonIdx.computeVertexNormals();
        }
        const pos = nonIdx.getAttribute('position');
        if (pos && pos.count > 0) {
            geos.push(nonIdx);
        }
        if (nonIdx !== g) g.dispose();
    }

    if (geos.length === 0) {
        return new THREE.BufferGeometry();
    }

    let totalVerts = 0;
    let hasColor = false;
    for (let i = 0; i < geos.length; i += 1) {
        totalVerts += geos[i].getAttribute('position').count;
        if (geos[i].getAttribute('color')) hasColor = true;
    }

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

    let vOff = 0;
    for (let i = 0; i < geos.length; i += 1) {
        const g = geos[i];
        const pos = g.getAttribute('position');
        const norm = g.getAttribute('normal');
        const uv = g.getAttribute('uv');
        const col = hasColor ? g.getAttribute('color') : null;
        const cnt = pos.count;
        positions.set(pos.array, vOff * 3);
        if (norm) {
            normals.set(norm.array, vOff * 3);
        } else {
            for (let k = 0; k < cnt; k += 1) {
                normals[(vOff + k) * 3 + 1] = 1;
            }
        }
        if (uv && uv.array.length >= cnt * 2) {
            uvs.set(uv.array.subarray(0, cnt * 2), vOff * 2);
        }
        if (colors) {
            if (col && col.array.length >= cnt * 3) {
                colors.set(col.array.subarray(0, cnt * 3), vOff * 3);
            } else {
                colors.fill(1, vOff * 3, (vOff + cnt) * 3);
            }
        }
        vOff += cnt;
        g.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (colors) {
        merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    merged.computeBoundingSphere();
    return merged;
}

const _tmpMat = new THREE.Matrix4();

const _tmpPos = new THREE.Vector3();

const _tmpQuat = new THREE.Quaternion();

const _tmpEuler = new THREE.Euler();

const _tmpScale = new THREE.Vector3();

function placed(geo, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
    _tmpPos.set(x, y, z);
    _tmpEuler.set(rx, ry, rz, 'YXZ');
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.set(sx, sy, sz);
    _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
    geo.applyMatrix4(_tmpMat);
    return geo;
}

export function box(w, h, d, tr) {
    return placed(new THREE.BoxGeometry(w, h, d), tr);
}

export function cyl(rt, rb, h, seg = 10, tr) {
    return placed(new THREE.CylinderGeometry(rt, rb, h, seg), tr);
}

export function cone(r, h, seg = 8, tr) {
    return placed(new THREE.ConeGeometry(r, h, seg), tr);
}

export function sphere(r, wSeg = 10, hSeg = 8, tr) {
    return placed(new THREE.SphereGeometry(r, wSeg, hSeg), tr);
}

/**
 * 构造三棱柱（用于人字屋顶、锯齿厂房采光天窗、机翼翼型等）。
 */
export function prism(w, h, d, tr) {
    const shape = new THREE.Shape();
    shape.moveTo(-w * 0.5, 0);
    shape.lineTo(w * 0.5, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    g.translate(0, 0, -d * 0.5);
    return placed(g, tr);
}

/**
 * 构造后掠梯形机翼或船首棱台。
 */
export function extrudePoly2D(pts, depth, tr) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) {
        shape.lineTo(pts[i][0], pts[i][1]);
    }
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    g.translate(0, 0, -depth * 0.5);
    return placed(g, tr);
}

export function makeBundle(primaryParts, secondaryParts, accentParts) {
    return {
        primary: mergeBufferGeometries(primaryParts),
        secondary: mergeBufferGeometries(secondaryParts),
        accent: mergeBufferGeometries(accentParts),
    };
}

// Record a +Z facing part's front centre before batching removes its identity.
export function frontSocket(part) {
    part.computeBoundingBox();
    const { min, max } = part.boundingBox;
    return { point: [(min.x + max.x) / 2, (min.y + max.y) / 2, max.z] };
}

export function paintVertexColor(geo, hexColor) {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    if (nonIdx !== geo) geo.dispose();
    const pos = nonIdx.getAttribute('position');
    const count = pos ? pos.count : 0;
    const colors = new Float32Array(count * 3);
    const col = new THREE.Color(hexColor);
    for (let i = 0; i < count; i += 1) {
        colors[i * 3] = col.r;
        colors[i * 3 + 1] = col.g;
        colors[i * 3 + 2] = col.b;
    }
    nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return nonIdx;
}

export function mergeColoredBufferGeometries(rawGeos = []) {
    const geos = [];
    for (let i = 0; i < rawGeos.length; i += 1) {
        const g = rawGeos[i];
        if (!g) continue;
        const nonIdx = g.index ? g.toNonIndexed() : g;
        if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
        const pos = nonIdx.getAttribute('position');
        if (pos && pos.count > 0) geos.push(nonIdx);
        if (nonIdx !== g) g.dispose();
    }
    if (geos.length === 0) return new THREE.BufferGeometry();
    let totalVerts = 0;
    for (let i = 0; i < geos.length; i += 1) totalVerts += geos[i].getAttribute('position').count;
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    let vOff = 0;
    for (let i = 0; i < geos.length; i += 1) {
        const g = geos[i];
        const pos = g.getAttribute('position');
        const norm = g.getAttribute('normal');
        const col = g.getAttribute('color');
        const cnt = pos.count;
        positions.set(pos.array, vOff * 3);
        if (norm) normals.set(norm.array, vOff * 3);
        if (col) colors.set(col.array, vOff * 3);
        else colors.fill(1, vOff * 3, (vOff + cnt) * 3);
        vOff += cnt;
        g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    merged.computeBoundingSphere();
    return merged;
}
