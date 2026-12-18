import { TACTICAL_UNIT_ASSET_IDS } from '../artAssetContracts.js';
import { validateFormationMotion, formationMotion } from '../animation/formationMotion.js';
import { VEHICLE_PART_SLOTS } from './vehiclePartSlots.js';

const ids = new Set(Object.values(TACTICAL_UNIT_ASSET_IDS));
export const isFormationModel = id => ids.has(id);

function mergeMounts(base, patch) {
    const mounts = { ...base };
    for (const [name, values] of Object.entries(patch)) {
        if (!VEHICLE_PART_SLOTS.includes(name)) throw new RangeError(`Unknown vehicle slot "${name}"`);
        if (values === null) { delete mounts[name]; continue; }
        if (typeof values !== 'object' || Array.isArray(values)) throw new TypeError('Expected a part descriptor');
        const next = { ...mounts[name] };
        for (const [key, value] of Object.entries(values)) {
            if (key === 'pivot' && Array.isArray(value) && value.length === 3 &&
                value.every(n => Number.isFinite(n) && Math.abs(n) < 1000)) next.pivot = Object.freeze([...value]);
            else if (key === 'axis' && ['x', 'y', 'z'].includes(value)) next.axis = value;
            else if (key === 'amount' && Number.isFinite(value) && Math.abs(value) <= 10) next.amount = value;
            else throw new RangeError(`Invalid vehicle slot "${name}.${key}"`);
        }
        mounts[name] = Object.freeze(next);
    }
    return Object.freeze(mounts);
}

export function mergeFormationPresentation(id, base, patch) {
    const next = { ...base };
    for (const [key, values] of Object.entries(patch)) {
        if (key !== 'mounts' && key !== 'animation') throw new Error(`Unsupported formation component "${key}"`);
        if (values === null) { delete next[key]; continue; }
        if (typeof values !== 'object' || Array.isArray(values)) throw new TypeError('Expected a formation component');
        if (key === 'mounts') next.mounts = mergeMounts(next.mounts, values);
        else {
            const settings = { ...next.animation, ...values };
            validateFormationMotion(id, settings);
            next.animation = Object.freeze(settings);
        }
    }
    return Object.freeze(next);
}

export function checkFormationSockets(bundle, settings) {
    for (const key of Object.keys(settings?.mounts ?? {})) {
        if (!bundle[key]?.userData.vehiclePart) throw new Error(`Model has no articulated slot "${key}"`);
    }
}

function sameJoint(a, b) {
    return a && b && a.channel === b.channel && a.axis === b.axis && a.amount === b.amount
        && a.pivot.every((value, i) => value === b.pivot[i]);
}

// A wing hinge is also the parent of its moving flap. Rebind children from the original
// descriptor on every revision so rollback never accumulates offsets.
export function bindFormationPresentation(bucket, settings) {
    bucket.motion = formationMotion(bucket.assetId, settings?.animation);
    if (bucket.boundMounts === settings?.mounts) return;
    bucket.boundMounts = settings?.mounts;
    const originals = new Map();
    for (const slot of VEHICLE_PART_SLOTS) {
        const part = bucket[slot]?.geometry.userData.vehiclePart;
        if (part) originals.set(slot, part);
    }
    for (const [slot, part] of originals) {
        const override = settings?.mounts?.[slot];
        let parent = part.parent;
        if (parent) {
            for (const [key, candidate] of originals) {
                if (sameJoint(parent, candidate)) {
                    parent = { ...parent, ...settings?.mounts?.[key] };
                    break;
                }
            }
        }
        bucket[slot].userData.vehiclePart = { ...part, ...override, parent };
    }
}
