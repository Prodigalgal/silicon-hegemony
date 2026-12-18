import { getEraRoleSpec } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { LIMB_IDS } from '../../assets/rigAssetCatalog.js';
import { chariotFit } from '../../assets/vehicles/chariotPlatform.js';

export function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
}

export function angleDiff(a, b) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
}

/**
 * 写入精确 YXZ 欧拉旋转 + 非均匀缩放 TRS 矩阵（列主序 Float32Array，零对象分配）：
 * M = T(wx, wy, wz) * R_y(yaw) * R_x(pitchX) * R_z(rollZ) * S(sx, sy, sz)
 */
export function writeYXZMatrixSC(arr, off, wx, wy, wz, syaw, cy, pitchX, rollZ, sx, sy, sz) {
    if (pitchX === 0 && rollZ === 0) {
        arr[off] = cy * sx; arr[off + 1] = 0; arr[off + 2] = -syaw * sx; arr[off + 3] = 0;
        arr[off + 4] = 0; arr[off + 5] = sy; arr[off + 6] = 0; arr[off + 7] = 0;
        arr[off + 8] = syaw * sz; arr[off + 9] = 0; arr[off + 10] = cy * sz; arr[off + 11] = 0;
        arr[off + 12] = wx; arr[off + 13] = wy; arr[off + 14] = wz; arr[off + 15] = 1;
        return;
    }
    const cx = Math.cos(pitchX);
    const sxp = Math.sin(pitchX);
    const cz = Math.cos(rollZ);
    const szr = Math.sin(rollZ);

    arr[off] = (cy * cz + syaw * sxp * szr) * sx;
    arr[off + 1] = (cx * szr) * sx;
    arr[off + 2] = (-syaw * cz + cy * sxp * szr) * sx;
    arr[off + 3] = 0;

    arr[off + 4] = (-cy * szr + syaw * sxp * cz) * sy;
    arr[off + 5] = (cx * cz) * sy;
    arr[off + 6] = (syaw * szr + cy * sxp * cz) * sy;
    arr[off + 7] = 0;

    arr[off + 8] = (syaw * cx) * sz;
    arr[off + 9] = (-sxp) * sz;
    arr[off + 10] = (cy * cx) * sz;
    arr[off + 11] = 0;

    arr[off + 12] = wx;
    arr[off + 13] = wy;
    arr[off + 14] = wz;
    arr[off + 15] = 1;
}

export function writeYXZMatrix(arr, off, wx, wy, wz, yaw, pitchX, rollZ, sx, sy, sz) {
    writeYXZMatrixSC(arr, off, wx, wy, wz, Math.sin(yaw), Math.cos(yaw), pitchX, rollZ, sx, sy, sz);
}

function measureGeometryFootprint(geometry) {
    const authored = geometry.userData.battlefieldFootprintRadius;
    if (Number.isFinite(authored)) return authored;
    const position = geometry.getAttribute('position');
    let radiusSq = 0;
    for (let i = 0; i < position.count; i += 1) {
        const x = position.getX(i);
        const z = position.getZ(i);
        radiusSq = Math.max(radiusSq, x * x + z * z);
    }
    return Math.sqrt(radiusSq);
}

function fitVehicleBody(slots, width, length, fallback, saddle = false) {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const geometry of slots) {
        if (!geometry.getAttribute('position')?.count) continue;
        if (saddle && geometry.attributes.aLimbMeta) {
            // Size the mount from its body and head. Held items, the tail and
            // pennants can move well beyond the horse's contact envelope.
            const { position, aLimbMeta: meta } = geometry.attributes;
            for (let i = 0; i < position.count; i++) {
                const id = meta.getX(i);
                if (id !== LIMB_IDS.RIGID && id !== LIMB_IDS.HORSE_HEAD) continue;
                minX = Math.min(minX, position.getX(i));
                maxX = Math.max(maxX, position.getX(i));
                minZ = Math.min(minZ, position.getZ(i));
                maxZ = Math.max(maxZ, position.getZ(i));
            }
            continue;
        }
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        minX = Math.min(minX, geometry.boundingBox.min.x);
        minZ = Math.min(minZ, geometry.boundingBox.min.z);
        maxX = Math.max(maxX, geometry.boundingBox.max.x);
        maxZ = Math.max(maxZ, geometry.boundingBox.max.z);
    }
    return {
        widthScale: maxX > minX ? width / (maxX - minX) : fallback,
        lengthScale: maxZ > minZ ? length / (maxZ - minZ) : fallback,
        bodyCenterX: maxX > minX ? (maxX + minX) * 0.5 : 0,
        bodyCenterZ: maxZ > minZ ? (maxZ + minZ) * 0.5 : 0,
    };
}

export function centerBodyMatrix(out, offset, bucket) {
    const { bodyCenterX, bodyCenterZ } = bucket;
    if (!bodyCenterX && !bodyCenterZ) return;
    for (let axis = 0; axis < 3; axis += 1) {
        out[offset + 12 + axis] -= bodyCenterX * out[offset + axis] + bodyCenterZ * out[offset + 8 + axis];
    }
}

export function resolveUnitBodyScale(bundle, config, eraIndex) {
    const spec = getEraRoleSpec(config.role, eraIndex);
    if (bundle.hull.userData.vehicleDesign?.style === 'cart') {
        return chariotFit(eraIndex, getGroundUnitDimensions(config.role, eraIndex));
    }
    const { radius: targetRadius, height, width, length } = getGroundUnitDimensions(config.role, eraIndex);
    const bodySlots = [bundle.hull];
    // 车辆履带与轮组属于底盘；骑乘类模型可通过声明式 includeAccentFootprint 将马首纳入占地尺度校准。
    if (spec.isVehicle || config.includeDarkFootprint) {
        bodySlots.push(bundle.dark);
    }
    if (config.includeAccentFootprint) {
        bodySlots.push(bundle.accent);
    }
    const footprint = Math.max(...bodySlots.map(measureGeometryFootprint));
    let bottom = Infinity;
    let top = -Infinity;
    let headTop = -Infinity;
    let sole = Infinity;
    const biped = !spec.isMounted && !spec.isVehicle;
    const heightSlots = [bundle.hull, bundle.dark, bundle.accent];
    for (const geometry of heightSlots) {
        if (!geometry.getAttribute('position')?.count) continue;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        bottom = Math.min(bottom, geometry.boundingBox.min.y);
        top = Math.max(top, geometry.boundingBox.max.y);
        if (biped) {
            const positions = geometry.getAttribute('position');
            const rig = geometry.getAttribute('aLimbMeta');
            for (let i = 0; rig && i < positions.count; i += 1) {
                const limb = rig.getX(i);
                if (limb === LIMB_IDS.HEAD) headTop = Math.max(headTop, positions.getY(i));
                if (limb === LIMB_IDS.LEFT_LEG || limb === LIMB_IDS.RIGHT_LEG) sole = Math.min(sole, positions.getY(i));
            }
        }
    }
    if (headTop > sole) {
        top = headTop;
        bottom = sole;
    }
    const bodyScale = footprint > 0 && Number.isFinite(footprint) ? targetRadius / footprint : config.baseScale;
    const fit = width > 0 ? fitVehicleBody(bodySlots, width, length, bodyScale, config.rigProfileId === 'cavalry_mount')
        : { widthScale: bodyScale, lengthScale: bodyScale, bodyCenterX: 0, bodyCenterZ: 0 };
    const heightScale = top > bottom ? height / (top - bottom) : bodyScale;
    return { bodyScale, heightScale, ...fit,
        groundOffset: Number.isFinite(bottom) ? -bottom * heightScale : 0, shadowRadius: targetRadius };
}
