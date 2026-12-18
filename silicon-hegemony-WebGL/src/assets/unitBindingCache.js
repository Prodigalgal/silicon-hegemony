import { getProceduralAssetEntry } from './proceduralAssetPack.js';
import { validateGeometryBundle } from './artAssetContracts.js';
import { createHumanFigure } from './figureAsset.js';
import { changedUnitBindings } from './unitPresentation.js';
import { normalizeUnitRigBundle } from './rigAssetCatalog.js';
import { retargetImportedUnit } from './rig/retargetImportedFigure.js';
import { checkFormationSockets } from './rig/formationRig.js';

function dispose(bundle) {
    for (const geometry of Object.values(bundle ?? {})) geometry.dispose?.();
}

export function assertUnitBinding(assetId, bundle) {
    const errors = validateGeometryBundle(assetId, bundle, 'unit_voxel').errors;
    if (errors.length) throw new Error(`Unit binding rejected for "${assetId}": ${errors.join(', ')}`);
}

export function buildProceduralBinding(id, manifest) {
    const entry = getProceduralAssetEntry(id);
    if (!entry) throw new RangeError(`Unknown unit binding "${id}"`);
    const options = manifest.unitPresentation?.[id];
    const template = entry.factory(entry.schema === 'unit_voxel' && (options?.finish || options?.mounts) ? options : undefined);
    if (entry.schema !== 'unit_voxel') return template;
    if ((options?.finish || options?.mounts) && !template.hull?.userData.vehicleDesign) {
        dispose(template);
        throw new Error(`Vehicle mounts and finish require a vehicle: ${id}`);
    }
    if (!options?.skeleton && !options?.costume) return normalizeUnitRigBundle(template);
    const figure = template.hull?.userData.humanFigure;
    dispose(template);
    if (!figure) throw new RangeError(`Costume and skeleton require a biped figure: ${id}`);
    return normalizeUnitRigBundle(createHumanFigure(figure.role, figure.era, options));
}

// Only an explicit source request restores geometry. A runtime caller's
// descriptive source label is not proof that its bundle came from the factory.
function wantsProceduralRestore(entry, request) {
    return Boolean(request?.source === 'procedural' && entry
        && (entry.runtimeOverride === true || (entry.source && entry.source !== 'procedural')));
}

// Build the entire batch before mutating live resources. Failed geometry never reaches a renderer.
export function stageUnitBindings(cache, previous, next, assets = {}) {
    const staged = new Map();
    const ids = new Set(changedUnitBindings(previous, next));
    for (const [id, cfg] of Object.entries(assets ?? {})) {
        if (wantsProceduralRestore(cache.get(id), cfg)
            && ['unit_voxel', 'vehicle_tri'].includes(getProceduralAssetEntry(id)?.schema)) ids.add(id);
    }
    try {
        for (const id of ids) {
            const existing = cache.get(id);
            const entry = getProceduralAssetEntry(id);
            if (entry?.schema === 'vehicle_tri') {
                const restore = wantsProceduralRestore(existing, assets?.[id]);
                const bundle = restore || !existing ? entry.factory() : existing.bundle;
                if (restore || !existing) staged.set(id, { source: 'procedural', schema: entry.schema, bundle, url: null, updatedAt: Date.now() });
                checkFormationSockets(bundle, next.unitPresentation?.[id]);
                continue;
            }
            if (entry?.schema !== 'unit_voxel') throw new RangeError(`Unknown unit binding "${id}"`);
            const external = existing && existing.source !== 'procedural' && assets?.[id]?.source !== 'procedural';
            if (external && previous.unitPresentation?.[id]?.finish !== next.unitPresentation?.[id]?.finish) {
                throw new Error(`Cannot apply procedural finish to external model: ${id}`);
            }
            if (external && previous.unitPresentation?.[id]?.costume !== next.unitPresentation?.[id]?.costume) {
                throw new Error(`Cannot apply procedural costume to external model: ${id}`);
            }
            let bundle = buildProceduralBinding(id, next);
            if (external) {
                const template = bundle;
                try { bundle = retargetImportedUnit(existing.bundle, template); }
                finally { dispose(template); }
            }
            staged.set(id, { source: external ? existing.source : 'procedural', bundle,
                schema: 'unit_voxel', url: external ? existing.url : null, updatedAt: Date.now() });
            assertUnitBinding(id, bundle);
        }
        return staged;
    } catch (error) {
        for (const { bundle } of staged.values()) dispose(bundle);
        throw error;
    }
}
