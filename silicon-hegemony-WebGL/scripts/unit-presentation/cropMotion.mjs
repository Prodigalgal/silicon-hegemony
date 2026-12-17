import { harvestPreviewState, recordHarvestMotion } from './harvestMotion.mjs';

export { setupHarvestMotion as setupCropMotion } from './harvestMotion.mjs';

// Record a single row and follow the actual load through the settlement ledger.
export async function cropTrace() {
    const { sim, state, site, stock } = await harvestPreviewState('bf_crop_preview');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt } = await import('@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js');
    const { getEraRoleSpec } = await import('@silicon-hegemony/core/game/eraCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H } = await import('@silicon-hegemony/core/game/physicalScale.js');
    const { getSiteFootprint, siteFootprintDistance, siteFootprintsOverlap }
        = await import('@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js');
    const { claimCropRow } = await import('@silicon-hegemony/core/game/battlefield/society/cropWork.js');
    const farm = { ...site, id: 'sample-field', kind: 'farmland', level: 1, modelYaw: Math.PI - 0.31,
        planeX: site.planeX + 9.1 * m / W, planeY: site.planeY + 14 * m / H };
    state.worldSites.byId[farm.id] = farm;
    const store = getSiteFootprint(site);
    if (siteFootprintsOverlap(store, getSiteFootprint(farm), m)) throw new Error('Insufficient space between field and granary');
    const fid = site.ownerFactionId;
    const i = sim.spawnUnit({ role: R.CIVILIAN, factionId: fid, eraIndex: 3, exactPosition: true,
        x: farm.planeX - 1.45 * m / W, y: farm.planeY + 0.12 * m / H });
    sim.yaw[i] = sim.prevYaw[i] = farm.modelYaw - Math.PI / 2;
    const unit = { i, fid, faction: state.factions[fid], spec: getEraRoleSpec(R.CIVILIAN, sim.unitEra[i]),
        fMeta: { farms: [farm] }, operationalSites: [farm, site] };
    const frame = { sim, state, dt, sitesById: state.worldSites.byId, RW: 1, RH: 1, terrainCost: [1],
        isCellPassable: (x, y) => siteFootprintDistance(store, x, y) >= unit.spec.worldRadius };
    if (!claimCropRow(frame, unit)) throw new Error('No available crop row');
    const { rows } = sim.cropRows.get(farm.id);
    const rowIndex = rows.findIndex(r => r.worker === i && r.uid === sim.unitUid[i]);
    const row = rows[rowIndex];
    const trace = await recordHarvestMotion(frame, unit, site, stock, row);
    const { work, lift, carry } = trace.stages;
    if (!(work < lift && lift < carry) || trace.load.siteId !== farm.id
        || trace.load.amount !== Math.round(row.yield * unit.spec.harvestMult)
        || row.worker !== -1 || row.readyAt <= sim.simTimeSec) {
        throw new Error('Incomplete harvest: ' + JSON.stringify({ stages: trace.stages, load: trace.load }));
    }
    return { ...trace, farm, rows, rowIndex };
}
