import { BufferAttribute } from 'three';
import { socketTransform } from './bindFigure.js';
import { ACTION_EQUIPMENT } from './actionEquipment.js';
import { LIMB_IDS as L } from './rigConstants.js';

// Named rigid pieces can be re-fitted without loading or parsing the asset again.
export function fitSocketRange(g, { start, count, socket, prop }, source, target) {
    if (target.family === 'vehicle') {
        const bone = target.bones[socket];
        if (!bone) throw new RangeError(`Unknown vehicle socket "${socket}"`);
        const previous = source?.bones[socket]?.pivot ?? bone.rest ?? bone.pivot;
        if (bone.limb === L.ROAD_WHEEL || bone.limb === L.HOVER_THRUSTER) {
            const pos = g.getAttribute('position');
            const [dx, dy, dz] = bone.pivot.map((n, k) => n - previous[k]);
            for (let i = start; i < start + count; i++) pos.setXYZ(i, pos.getX(i) + dx, pos.getY(i) + dy, pos.getZ(i) + dz);
        }
        const meta = [bone.limb, bone.amp ?? 1, bone.phaseOff ?? 0, bone.kneeDrop ?? 0];
        writeChannels(g, start, count, bone.pivot, meta, bone.joint ?? [0, 0, 0, 0]);
        g.userData.vehicleSkeleton = target;
        return;
    }
    const { scale, dx, dy, dz } = socketTransform(socket, source, target);
    const pos = g.getAttribute('position'), norm = g.getAttribute('normal');
    const bone = target.bones[socket];
    const pivot = (bone.pivot ?? bone.anchor).map((v) => v / 2);
    const joint = bone.joint?.map((n, k) => k < 3 ? n / 2 : n) ?? [0, 0, 0, 0];
    const meta = [bone.limb, bone.amp ?? 1, 0, prop ? ACTION_EQUIPMENT[prop] : (bone.kneeDrop ?? 0) / 2];
    if (source !== target) {
        for (let i = start; i < start + count; i += 1) {
            pos.setXYZ(i, pos.getX(i) + dx / 2, pos.getY(i) * scale + dy / 2, pos.getZ(i) + dz / 2);
            if (norm && scale !== 1) {
                const x = norm.getX(i), y = norm.getY(i) / scale, z = norm.getZ(i);
                const length = Math.hypot(x, y, z) || 1;
                norm.setXYZ(i, x / length, y / length, z / length);
            }
        }
    }
    writeChannels(g, start, count, pivot, meta, joint);
    if (!prop && (socket === 'leftHand' || socket === 'rightHand')) {
        const hands = g.userData.handAnchors ??= [];
        if (!hands.some((h) => h.meta[0] === bone.limb)) hands.push({ point: bone.anchor.map((n) => n / 2), pivot, joint, meta });
    }
    g.userData.figureSkeleton = target;
}

function writeChannels(g, start, count, pivot, meta, joint) {
    for (const [key, values] of [['aLimbPivot', pivot], ['aLimbMeta', meta], ['aLimbJoint', joint]]) {
        const size = values.length;
        if (!g.hasAttribute(key)) g.setAttribute(key, new BufferAttribute(new Float32Array(g.getAttribute('position').count * size), size));
        const data = g.getAttribute(key).array;
        for (let v = start; v < start + count; v += 1) data.set(values, v * size);
    }
}

export function retargetImportedUnit(bundle, template) {
    const target = template.hull.userData.figureSkeleton ?? template.hull.userData.vehicleSkeleton;
    if (!target || !Object.values(bundle).some((g) => g.userData.rigidParts?.length)) {
        throw new TypeError('External figure requires named sockets to rebind its skeleton');
    }
    const result = {};
    try {
        for (const [slot, geometry] of Object.entries(bundle)) {
            if (geometry.userData.humanFigure || geometry.userData.vehicleDesign) {
                result[slot] = template[slot].clone();
                continue;
            }
            const { rigidParts, figureSkeleton, vehicleSkeleton } = geometry.userData;
            if (!rigidParts?.length || rigidParts.reduce((n, p) => n + p.count, 0) !== geometry.getAttribute('position').count) {
                throw new TypeError(`Slot "${slot}" requires sockets on all imported parts to change skeleton`);
            }
            const g = result[slot] = geometry.clone();
            g.userData = { ...geometry.userData, handAnchors: [] };
            for (const part of rigidParts) fitSocketRange(g, part, figureSkeleton ?? vehicleSkeleton, target);
            g.computeBoundingBox();
            g.computeBoundingSphere();
        }
        return result;
    } catch (error) {
        for (const g of Object.values(result)) g.dispose();
        throw error;
    }
}
