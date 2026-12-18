import { validateUnitAnimation } from './animation/unitAnimation.js';
import { validateFigureRig } from './rig/figureSkeleton.js';
import { validateWardrobe } from './people/wardrobe.js';
import { mergeClips } from './animation/humanClips.js';
import { validateFinish } from './vehicles/coachwork.js';
import { mergeVehicleMounts } from './rig/vehicleSkeleton.js';
import { isFormationModel, mergeFormationPresentation } from './rig/formationRig.js';
import { CONVOY_ASSET_IDS } from './artAssetContracts.js';

const components = { costume: validateWardrobe, skeleton: validateFigureRig, animation: validateUnitAnimation, finish: validateFinish };

function record(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`Expected an object at ${name}`);
}

export function mergeUnitPresentation(base, patch, eraMap) {
    if (patch == null) return base ?? Object.freeze({});
    record(patch, 'unitPresentation');
    const validIds = new Set(Object.values(eraMap).flat().map(({ assetId }) => assetId));
    const result = { ...base };
    for (const [id, fields] of Object.entries(patch)) {
        const convoyArt = id === CONVOY_ASSET_IDS.WOODEN_CART ? 'Wooden cart'
            : id === CONVOY_ASSET_IDS.LOCOMOTIVE ? 'Civilian locomotive' : null;
        if (!convoyArt && !validIds.has(id) && !isFormationModel(id)) throw new Error(`Unknown unit asset "${id}"`);
        if (fields === null) { delete result[id]; continue; }
        record(fields, id);
        if (isFormationModel(id)) {
            result[id] = mergeFormationPresentation(id, base?.[id], fields);
            continue;
        }
        const next = { ...base?.[id] };
        for (const [key, values] of Object.entries(fields)) {
            if (convoyArt && key !== 'animation') throw new Error(`Unknown ${convoyArt.toLowerCase()} component "${key}"`);
            if (key !== 'clips' && key !== 'mounts' && !Object.hasOwn(components, key)) throw new Error(`Unknown unit component "${id}.${key}"`);
            if (values === null) { delete next[key]; continue; }
            record(values, id + '.' + key);
            if (convoyArt && Object.keys(values).some(setting => setting !== 'gaze' && setting !== 'gesture'))
                throw new Error(`${convoyArt} animation only accepts gaze and gesture`);
            if (key === 'mounts') {
                next.mounts = mergeVehicleMounts(next.mounts, values);
                continue;
            }
            if (key === 'clips') {
                next.clips = mergeClips(next.clips, values);
                continue;
            }
            const settings = { ...next[key], ...values };
            components[key](settings);
            next[key] = Object.freeze(settings);
        }
        result[id] = Object.freeze(next);
    }
    return Object.freeze(result);
}

export function changedUnitBindings(previous, current) {
    const before = previous.unitPresentation ?? {};
    const after = current.unitPresentation ?? {};
    const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...ids].filter(id => ['costume', 'skeleton', 'finish', 'mounts'].some(key => before[id]?.[key] !== after[id]?.[key]));
}
