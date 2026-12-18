export const FIELD_ROW_OFFSETS = Object.freeze([-0.25, 0, 0.25]);
export const FIELD_ROW_YIELD = 14;

export function sowRow(row, now, season, openField) {
    const seasonFactor = season === 3 ? 1.6 : season === 2 ? 0.86 : 1;
    row.sownAt = now;
    row.readyAt = now + (openField ? 48 : 35) * seasonFactor;
}

export function cropMaturity(row, now) {
    if (!row || row.sownAt == null || now >= row.readyAt) return 1;
    return Math.max(0, (now - row.sownAt) / (row.readyAt - row.sownAt));
}

// Use the simulation clock for both initial growth and subsequent harvests.
// The first claim will fill in contact points using the local field orientation.
export function sowNewField(sim, site, season) {
    const rows = FIELD_ROW_OFFSETS.map(() => {
        const row = { worker: -1 };
        sowRow(row, sim.simTimeSec, season, true);
        return row;
    });
    sim.cropRows.set(site.id, { fid: site.ownerFactionId, kind: site.kind, rows });
}
