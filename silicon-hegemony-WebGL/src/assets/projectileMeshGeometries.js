/**
 * @file projectileMeshGeometries.js
 * @description 专属 3D 发射物实体模型库（全部朝向 +Z 飞行，由 ArtAssetRegistry 统一管理并支持外部 GLB 热替换）：
 * - 木箭 / 长弓箭（细木杆 + 三角箭头 + 尾羽）；
 * - 重弩钢矢（短粗钢锥 + 稳定尾翼）；
 * - 破甲标枪（修长矛杆 + 菱形重矛头 + 握柄绑环）；
 * - 投石机巨石（多面不规则削石块）；
 * - 反坦克火箭弹（尖锥战斗部 + 弹体 + 十字尾翼 + 尾部喷口）；
 * - 硅基磁浮轨炮弹（流线型电磁穿甲长针 + 导电导轨稳定翼）。
 */

import * as THREE from 'three';

function mergeColoredParts(parts) {
    const positions = [];
    const normals = [];
    const colors = [];
    const tmpColor = new THREE.Color();

    for (let p = 0; p < parts.length; p += 1) {
        const part = parts[p];
        const geo = part.geo;
        if (part.rx || part.ry || part.rz) {
            geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(
                new THREE.Euler(part.rx || 0, part.ry || 0, part.rz || 0),
            ));
        }
        if (part.x || part.y || part.z) {
            geo.translate(part.x || 0, part.y || 0, part.z || 0);
        }
        const nonIdx = geo.index ? geo.toNonIndexed() : geo;
        const pos = nonIdx.getAttribute('position');
        const norm = nonIdx.getAttribute('normal');
        tmpColor.setHex(part.colorHex ?? 0xffffff);
        for (let i = 0; i < pos.count; i += 1) {
            positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
            normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
            colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
        }
        geo.dispose();
        if (nonIdx !== geo) nonIdx.dispose();
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    out.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    out.computeBoundingSphere();
    return out;
}

export function createArrowProjectileBundle() {
    return {
        body: mergeColoredParts([
            // 木质箭杆（沿 Z）
            { geo: new THREE.CylinderGeometry(0.0055, 0.0055, 0.145, 5), rx: Math.PI * 0.5, z: -0.005, colorHex: 0xa16207 },
            // 锋利铁/燧石箭头
            { geo: new THREE.ConeGeometry(0.014, 0.042, 4), rx: Math.PI * 0.5, z: 0.082, colorHex: 0xe2e8f0 },
            // 十字羽翼尾羽
            { geo: new THREE.BoxGeometry(0.032, 0.005, 0.034), z: -0.068, colorHex: 0xfef3c7 },
            { geo: new THREE.BoxGeometry(0.005, 0.032, 0.034), z: -0.068, colorHex: 0xfef3c7 },
        ]),
    };
}

export function createCrossbowBoltBundle() {
    return {
        body: mergeColoredParts([
            // 短粗黑钢弩身
            { geo: new THREE.CylinderGeometry(0.0085, 0.0075, 0.11, 6), rx: Math.PI * 0.5, z: -0.004, colorHex: 0x64748b },
            // 破甲四棱重钢镞
            { geo: new THREE.ConeGeometry(0.017, 0.046, 4), rx: Math.PI * 0.5, z: 0.068, colorHex: 0xf8fafc },
            // 紧凑金属尾翼
            { geo: new THREE.BoxGeometry(0.028, 0.005, 0.026), z: -0.052, colorHex: 0xcbd5e1 },
            { geo: new THREE.BoxGeometry(0.005, 0.028, 0.026), z: -0.052, colorHex: 0xcbd5e1 },
        ]),
    };
}

export function createJavelinProjectileBundle() {
    return {
        body: mergeColoredParts([
            // 修长重标枪木杆
            { geo: new THREE.CylinderGeometry(0.0075, 0.0068, 0.21, 6), rx: Math.PI * 0.5, z: -0.015, colorHex: 0x92400e },
            // 中段皮绳防滑握环
            { geo: new THREE.CylinderGeometry(0.0105, 0.0105, 0.032, 6), rx: Math.PI * 0.5, z: -0.02, colorHex: 0xf59e0b },
            // 加长破甲青铜/精铁枪尖
            { geo: new THREE.ConeGeometry(0.017, 0.068, 4), rx: Math.PI * 0.5, z: 0.115, colorHex: 0xfde68a },
        ]),
    };
}

export function createBoulderProjectileBundle() {
    const rock = new THREE.DodecahedronGeometry(0.042, 0);
    const pos = rock.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const s = 0.84 + ((i * 29) % 13) * 0.028;
        pos.setXYZ(i, x * s * 1.1, y * s * 0.88, z * s * 1.04);
    }
    rock.computeVertexNormals();
    return {
        body: mergeColoredParts([
            { geo: rock, colorHex: 0x9ca3af },
        ]),
    };
}

export function createAtRocketProjectileBundle() {
    return {
        body: mergeColoredParts([
            // 柱形助推火箭弹体
            { geo: new THREE.CylinderGeometry(0.014, 0.013, 0.125, 8), rx: Math.PI * 0.5, z: -0.008, colorHex: 0x475569 },
            // 聚能破甲锥形弹头
            { geo: new THREE.ConeGeometry(0.020, 0.056, 8), rx: Math.PI * 0.5, z: 0.078, colorHex: 0xf97316 },
            // 十字折叠稳定尾翼
            { geo: new THREE.BoxGeometry(0.054, 0.006, 0.034), z: -0.062, colorHex: 0xe2e8f0 },
            { geo: new THREE.BoxGeometry(0.006, 0.054, 0.034), z: -0.062, colorHex: 0xe2e8f0 },
            // 炽热尾喷口核心
            { geo: new THREE.ConeGeometry(0.015, 0.042, 6), rx: -Math.PI * 0.5, z: -0.088, colorHex: 0xfef08a },
        ]),
    };
}

export function createRailgunSlugBundle() {
    return {
        body: mergeColoredParts([
            // 超长高密度钨合金/等离子轨道穿甲针
            { geo: new THREE.CylinderGeometry(0.011, 0.014, 0.16, 6), rx: Math.PI * 0.5, z: 0.0, colorHex: 0xecfeff },
            // 尖锐高超音速弹尖
            { geo: new THREE.ConeGeometry(0.013, 0.064, 6), rx: Math.PI * 0.5, z: 0.11, colorHex: 0xffffff },
            // 电磁导轨电弧稳定翼（三翼对称）
            { geo: new THREE.BoxGeometry(0.052, 0.007, 0.058), z: -0.052, colorHex: 0x22d3ee },
            { geo: new THREE.BoxGeometry(0.007, 0.052, 0.058), z: -0.052, colorHex: 0x38bdf8 },
        ]),
    };
}
