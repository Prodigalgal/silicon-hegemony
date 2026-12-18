/**
 * @file strategicMapFrontMath.js
 * @description 跨 2D 素板与 3D WebGL 沙盘共用的战线侵蚀解析与进攻方向计算。
 */

export function resolveAllContestedOccupations(occupationState, ownerFactionId = null) {
    if (!occupationState?.progressByFactionId) return [];
    // 和平分治领土在未爆发战争前不属于交火战线，改由 resolvePartitionedOccupations 渲染纯净实色分治与和平国界
    if (occupationState.status === 'partitioned' && !occupationState.contested) return [];
    const results = [];

    Object.entries(occupationState.progressByFactionId).forEach(([factionId, prog]) => {
        if (!factionId || factionId === ownerFactionId) return;
        const val = Number(prog) || 0;
        if (val < 0.02 || val >= 0.999) return;
        const rawSectors = occupationState.frontSectorsByFactionId?.[factionId];
        const sectorRatios = Array.isArray(rawSectors) && rawSectors.length > 0
            ? rawSectors.map((v) => Math.max(0.02, Math.min(0.96, Number(v) || val)))
            : null;
        const rawTrends = occupationState.frontSectorTrendsByFactionId?.[factionId];
        const sectorTrends = Array.isArray(rawTrends) && rawTrends.length > 0 ? [...rawTrends] : null;
        const sectorAssignments = occupationState.frontSectorAssignmentsByFactionId?.[factionId] || null;
        const rawSourceList = occupationState.frontSourcesByFactionId?.[factionId];
        const primarySource = occupationState.frontSourceByFactionId?.[factionId] || null;
        const sourceTerritoryIds = Array.isArray(rawSourceList) && rawSourceList.length > 0
            ? [...new Set([...rawSourceList, ...(primarySource ? [primarySource] : [])].filter(Boolean))]
            : (primarySource ? [primarySource] : []);
        results.push({
            invaderId: factionId,
            ratio: Math.max(0.02, Math.min(0.96, val)),
            cohesion: Number.isFinite(occupationState.cohesion) ? occupationState.cohesion : 1,
            resistanceIntensity: Number(occupationState.resistanceIntensity) || 0,
            frontMomentum: Number.isFinite(occupationState.frontMomentum) ? occupationState.frontMomentum : 0,
            frontTrend: occupationState.frontTrend || null,
            sourceTerritoryId: primarySource || sourceTerritoryIds[0] || null,
            sourceTerritoryIds,
            sectorRatios,
            sectorTrends,
            sectorAssignments,
            encirclementSummary: occupationState.encirclementSummary || null,
        });
    });

    results.sort((a, b) => b.ratio - a.ratio || String(a.invaderId).localeCompare(String(b.invaderId)));
    return results;
}

export function resolvePartitionedOccupations(occupationState, territory = null) {
    if (occupationState?.contested) return [];
    const rawShares = (territory?.partitionByFactionId && typeof territory.partitionByFactionId === 'object' && Object.keys(territory.partitionByFactionId).length >= 2)
        ? territory.partitionByFactionId
        : (occupationState?.partitionSharesByFactionId && typeof occupationState.partitionSharesByFactionId === 'object'
            ? occupationState.partitionSharesByFactionId
            : null);
    if (!rawShares) return [];

    const results = [];
    Object.entries(rawShares).forEach(([factionId, rawShare]) => {
        const share = Number(rawShare);
        if (!factionId || !Number.isFinite(share) || share <= 0.01) return;
        const rawSectors = occupationState?.frontSectorsByFactionId?.[factionId];
        const sectorRatios = Array.isArray(rawSectors) && rawSectors.length > 0
            ? rawSectors.map((v) => Math.max(0.02, Math.min(0.96, Number(v) || share)))
            : null;
        const rawSourceList = occupationState?.frontSourcesByFactionId?.[factionId];
        const primarySource = occupationState?.frontSourceByFactionId?.[factionId] || null;
        const sourceTerritoryIds = Array.isArray(rawSourceList) && rawSourceList.length > 0
            ? [...new Set([...rawSourceList, ...(primarySource ? [primarySource] : [])].filter(Boolean))]
            : (primarySource ? [primarySource] : []);
        results.push({
            factionId,
            share: Math.max(0.01, Math.min(0.99, share)),
            sourceTerritoryId: primarySource || sourceTerritoryIds[0] || null,
            sourceTerritoryIds,
            sectorRatios,
        });
    });
    if (results.length < 2) return [];
    results.sort((a, b) => b.share - a.share || String(a.factionId).localeCompare(String(b.factionId)));
    return results;
}

export function resolveBestContestedOccupation(occupationState, ownerFactionId = null) {
    return resolveAllContestedOccupations(occupationState, ownerFactionId)[0] ?? null;
}

export function computeAdvanceDirection(fromRegion, toRegion) {
    if (fromRegion && toRegion) {
        const dx = toRegion.planeX - fromRegion.planeX;
        const dy = toRegion.planeY - fromRegion.planeY;
        const len = Math.hypot(dx, dy);
        if (len > 1e-5) {
            return [dx / len, dy / len];
        }
    }
    return [0.85, 0.526];
}
