import { BufferAttribute, Vector3 } from 'three';
import { ACTION_EQUIPMENT } from './actionEquipment.js';
import { FIGURE_RIG_VERSION } from './figureSkeleton.js';
import { VEHICLE_RIG_VERSION } from './vehicleSkeleton.js';
import { LIMB_IDS as L } from './rigConstants.js';
import { fitSocketRange } from './retargetImportedFigure.js';

const channels = { aLimbPivot: 3, aLimbMeta: 4, aLimbJoint: 4 };
const legacyNames = { aLimbPivot: '_limb_pivot', aLimbMeta: '_limb_meta', aLimbJoint: '_limb_joint' };

function preserveRig(geometry, matrix) {
    const count = geometry.getAttribute('position').count;
    const transform = (v) => [...new Vector3(...v).applyMatrix4(matrix).toArray(), ...v.slice(3)];
    if (geometry.userData.handAnchors) {
        geometry.userData.handAnchors = geometry.userData.handAnchors.map((hand) => ({
            ...hand, point: transform(hand.point), pivot: transform(hand.pivot),
            joint: hand.joint?.[3] ? transform(hand.joint) : hand.joint,
        }));
    }
    for (const [key, size] of Object.entries(channels)) {
        const source = geometry.getAttribute(key) ?? geometry.getAttribute(legacyNames[key]);
        if (!source) continue;
        if (source.itemSize !== size || source.count !== count) throw new Error(`Invalid imported channel ${key}`);
        const target = new BufferAttribute(new Float32Array(count * size), size);
        const p = new Vector3();
        for (let i = 0; i < count; i += 1) {
            p.fromBufferAttribute(source, i);
            if (key === 'aLimbPivot' || (key === 'aLimbJoint' && source.getW(i) !== 0)) p.applyMatrix4(matrix);
            target.setXYZ(i, p.x, p.y, p.z);
            if (size === 4) target.setW(i, source.getW(i));
        }
        geometry.setAttribute(key, target);
    }
}

// Export rigid parts in metres and name sockets in GLTF extras or the manifest.
// Existing baked rigs are already in mesh space and need only their node transform.
export function importUnitRig(geometry, node, matrix, skeleton, socketMap) {
    const binding = socketMap && Object.hasOwn(socketMap, node.name) ? socketMap[node.name] : node.userData?.rigSocket;
    if (!binding) { preserveRig(geometry, matrix); return false; }
    const socket = typeof binding === 'string' ? binding : binding.socket;
    const prop = typeof binding === 'string' ? null : binding.prop;
    const vehicle = skeleton?.family === 'vehicle';
    if (skeleton?.version !== (vehicle ? VEHICLE_RIG_VERSION : FIGURE_RIG_VERSION) || !Object.hasOwn(skeleton.bones ?? {}, socket)) {
        throw new Error(`Unknown rig socket "${socket}" on "${node.name}"`);
    }
    if (prop && !Object.hasOwn(ACTION_EQUIPMENT, prop)) throw new Error(`Unknown prop "${prop}"`);
    if (vehicle && prop) throw new Error('Vehicle sockets do not accept handheld props');
    if (!vehicle) geometry.scale(0.5, 0.5, 0.5);
    const count = geometry.getAttribute('position').count;
    const part = { start: 0, count, socket, prop };
    geometry.userData.rigidParts = [part];
    delete geometry.userData.handAnchors;
    for (const name of Object.keys(channels)) geometry.deleteAttribute(name);
    fitSocketRange(geometry, part, vehicle ? null : skeleton.rest ?? skeleton, skeleton);
    return true;
}

export function mergeRigChannels(out, parts) {
    const count = out.getAttribute('position').count;
    if (!parts.some((g) => g.hasAttribute('aLimbMeta') || g.hasAttribute('aLimbPivot') || g.hasAttribute('aLimbJoint'))) return;
    for (const [name, size] of Object.entries(channels)) {
        const merged = new Float32Array(count * size);
        let cursor = 0;
        for (const part of parts) {
            const attr = part.getAttribute(name);
            if (attr) merged.set(attr.array, cursor);
            cursor += part.getAttribute('position').count * size;
        }
        out.setAttribute(name, new BufferAttribute(merged, size));
    }
    const hands = new Map();
    let base = 0;
    for (const part of parts) {
        if (part.userData.rigidParts) {
            const groups = out.userData.rigidParts ??= [];
            for (const range of part.userData.rigidParts) groups.push({ ...range, start: range.start + base });
        }
        base += part.getAttribute('position').count;
        if (part.userData.figureSkeleton) out.userData.figureSkeleton = part.userData.figureSkeleton;
        if (part.userData.vehicleSkeleton) out.userData.vehicleSkeleton = part.userData.vehicleSkeleton;
        for (const hand of part.userData.handAnchors ?? []) if (!hands.has(hand.meta[0])) hands.set(hand.meta[0], hand);
    }
    if (hands.size) out.userData.handAnchors = [...hands.values()];
    const meta = out.getAttribute('aLimbMeta');
    for (let i = 0; i < count; i += 1) {
        if (meta.getX(i) === L.TURRET || meta.getX(i) === L.BARREL || (meta.getX(i) === L.ROTARY_BARREL && meta.getW(i) > 0)) {
            out.userData.independentWeaponJoints = true;
            break;
        }
    }
}
