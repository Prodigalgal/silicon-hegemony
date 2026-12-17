import { mergeBoxSpecs } from '../voxelPrimitiveBuilder.js';
import { createFigureSkeleton } from './figureSkeleton.js';
import { ACTION_EQUIPMENT } from './actionEquipment.js';

const half = (n) => n / 2;
const point = (p) => p.map((v, i) => i === 3 ? v : half(v));
const segments = {
    body: ['hip', 'neck'], leftArm: ['elbow', 'shoulder'], rightArm: ['elbow', 'shoulder'],
    leftForearm: ['grip', 'elbow'], rightForearm: ['grip', 'elbow'],
    leftThigh: ['knee', 'hip'], rightThigh: ['knee', 'hip'], leftShin: ['ankle', 'knee'], rightShin: ['ankle', 'knee'],
};

export function socketTransform(socket, rest, rig) {
    const source = rest.bones[socket], bone = rig.bones[socket];
    if (!source || !bone) throw new RangeError(`Unknown figure socket "${socket}"`);
    const span = segments[socket];
    let scale = 1, dy = bone.anchor[1] - source.anchor[1];
    if (span) {
        const [a, b] = span;
        scale = (rig.sizes[b] - rig.sizes[a]) / (rest.sizes[b] - rest.sizes[a]);
        dy = rig.sizes[a] - rest.sizes[a] * scale;
    } else if (socket.endsWith('Foot')) {
        scale = rig.sizes.ankle / rest.sizes.ankle;
        dy = 0;
    }
    return { scale, dx: bone.anchor[0] - source.anchor[0], dy, dz: bone.anchor[2] - source.anchor[2] };
}

function rigPart(part, rest, rig) {
    const { scale, dx, dy, dz } = socketTransform(part.socket, rest, rig);
    const bone = rig.bones[part.socket];
    if (part.prop && !Object.hasOwn(ACTION_EQUIPMENT, part.prop)) throw new RangeError(`Unknown figure prop "${part.prop}"`);
    const h = part.decorative && !part.socket.endsWith('Foot') ? part.h : part.h * scale;
    const bound = { ...part, x: half(part.x + dx),
        y: half(part.y * scale + dy), z: half(part.z + dz),
        w: half(part.w), h: half(h), d: half(part.d), limb: bone.limb, amp: bone.amp ?? 1,
        pivot: point(bone.pivot ?? bone.anchor), joint: bone.joint && point(bone.joint),
        kneeDrop: half(bone.kneeDrop ?? 0), equipment: part.prop ? ACTION_EQUIPMENT[part.prop] : undefined,
        handAnchor: part.grip ? point(bone.anchor) : undefined };
    if (part.r != null) bound.r = half(part.r);
    return bound;
}

export function bindFigure(model, patch = {}) {
    const rig = createFigureSkeleton(model, patch);
    const rest = rig.rest ?? rig;
    const bundle = {};
    try {
        for (const slot of ['hull', 'accent', 'dark']) {
            const specs = model.layers[slot].map((part) => rigPart(part, rest, rig));
            specs.sort((a, b) => (a.detail ?? 0) - (b.detail ?? 0));
            const geometry = mergeBoxSpecs(specs, slot !== 'hull');
            geometry.userData.authoredColors = slot !== 'hull';
            geometry.userData.humanFigure = { role: model.role, era: model.era, hat: model.hat };
            bundle[slot] = geometry;
        }
        bundle.hull.userData.figureSkeleton = rig;
        if (model.heldProp) {
            const prop = model.heldProp;
            bundle.hull.userData.heldProp = { ...prop, tag: ACTION_EQUIPMENT[prop.tag], support: half(prop.support ?? 0) };
        }
        const items = Object.values(model.layers).flat().filter(part => part.prop === 'PERSONAL');
        const personal = new Set(items.map(part => part.socket));
        bundle.hull.userData.leftGearWidth = items.reduce((max, part) =>
            part.socket === 'leftHand' ? Math.max(max, part.w) : max, 0);
        bundle.hull.userData.stowHands = [personal.has('leftHand') || personal.has('shieldField'),
            personal.has('rightHand') || personal.has('rotor')];
        return bundle;
    } catch (error) {
        for (const geo of Object.values(bundle)) geo.dispose();
        throw error;
    }
}
