import * as THREE from 'three';
import {
    LOCAL_DETAIL_BOUNDARY_LINE_LIMIT,
    LOCAL_DETAIL_BOUNDARY_STYLE,
    LOCAL_DETAIL_COLORS,
    LOCAL_DETAIL_CORRIDOR_LINE_LIMIT,
    LOCAL_DETAIL_CORRIDOR_STYLE,
    LOCAL_DETAIL_DISTRICT_STYLE,
    LOCAL_DETAIL_DISTRICT_TILE_LIMIT,
    LOCAL_DETAIL_POINT_LIMIT,
    LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
    MAP_V3_SELECTED_COLOR,
    blendColor,
    roundDebugNumber,
} from './mapV3Constants.js';
import {
    buildMapV3LocalDetailCandidateIndex,
    buildMapV3LocalDetailCandidates,
    createEmptyMapV3LocalDetailIndexStats,
    resolveMapV3LocalDetailViewport,
    resolveMapV3LocalDetailViewportChunkIds,
} from './mapV3LocalDetailIndex.js';

function createScopedCounter(extra = {}) {
    return {
        byKind: {},
        bySource: {},
        chunkIds: new Set(),
        rendered: 0,
        selectedNeighborhood: 0,
        selectedNeighborhoodChunkIds: new Set(),
        ...extra,
    };
}

function finalizeScopedCounts(counts, rendered, style, renderLimit, extra = {}) {
    const chunkIds = counts.chunkIds instanceof Set ? [...counts.chunkIds].sort() : [];
    const selectedNeighborhoodChunkIds = counts.selectedNeighborhoodChunkIds instanceof Set
        ? [...counts.selectedNeighborhoodChunkIds].sort()
        : [];
    return {
        byKind: counts.byKind || {},
        bySource: counts.bySource || {},
        chunkCount: chunkIds.length,
        chunkIds,
        rendered,
        ...(renderLimit !== null ? { renderLimit } : {}),
        selectedNeighborhood: counts.selectedNeighborhood || 0,
        selectedNeighborhoodChunkIds,
        ...(style ? { style } : {}),
        ...extra,
    };
}

export function createEmptyMapV3LocalDetailCounts() {
    return {
        byKind: {},
        bySource: {},
        chunkCount: 0,
        chunkIds: [],
        rendered: 0,
        renderLimit: LOCAL_DETAIL_POINT_LIMIT,
        selectedNeighborhood: 0,
        selectedNeighborhoodChunkIds: [],
        selectedTerritoryId: null,
        visibleThresholdZoomPercent: LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
    };
}

export function createEmptyMapV3LocalDetailBoundaryCounts() {
    return {
        byKind: {},
        bySource: {},
        chunkCount: 0,
        chunkIds: [],
        rendered: 0,
        renderLimit: LOCAL_DETAIL_BOUNDARY_LINE_LIMIT,
        selectedNeighborhood: 0,
        selectedNeighborhoodChunkIds: [],
        style: LOCAL_DETAIL_BOUNDARY_STYLE,
    };
}

export function createEmptyMapV3LocalDetailCorridorCounts() {
    return {
        byKind: {},
        bySource: {},
        chunkCount: 0,
        chunkIds: [],
        rendered: 0,
        renderLimit: LOCAL_DETAIL_CORRIDOR_LINE_LIMIT,
        selectedNeighborhood: 0,
        selectedNeighborhoodChunkIds: [],
        style: LOCAL_DETAIL_CORRIDOR_STYLE,
    };
}

export function createEmptyMapV3LocalDetailDistrictCounts() {
    return {
        byKind: {},
        bySource: {},
        chunkCount: 0,
        chunkIds: [],
        rendered: 0,
        renderLimit: LOCAL_DETAIL_DISTRICT_TILE_LIMIT,
        selectedNeighborhood: 0,
        selectedNeighborhoodChunkIds: [],
        style: LOCAL_DETAIL_DISTRICT_STYLE,
        triangles: 0,
    };
}

export function createEmptyMapV3LocalDetailBuffers() {
    return {
        boundaryColors: new Float32Array(0),
        boundaryCounts: createEmptyMapV3LocalDetailBoundaryCounts(),
        boundaryPositions: new Float32Array(0),
        boundarySegmentCount: 0,
        colors: new Float32Array(0),
        corridorColors: new Float32Array(0),
        corridorCounts: createEmptyMapV3LocalDetailCorridorCounts(),
        corridorPositions: new Float32Array(0),
        corridorSegmentCount: 0,
        detailCounts: createEmptyMapV3LocalDetailCounts(),
        districtColors: new Float32Array(0),
        districtCounts: createEmptyMapV3LocalDetailDistrictCounts(),
        districtPositions: new Float32Array(0),
        districtTriangleCount: 0,
        indexStats: createEmptyMapV3LocalDetailIndexStats(),
        kindCodes: new Float32Array(0),
        pickTargets: [],
        pointCount: 0,
        positions: new Float32Array(0),
        samples: [],
    };
}

function resolveMapV3LocalDetailColor(candidate, mapMode = 'POLITICAL') {
    if (mapMode === 'CYBER' && candidate.type === 'server_node') return '#38bdf8';
    if (mapMode === 'MILITARY' && candidate.type === 'civilian_factory') return '#94a3b8';
    return LOCAL_DETAIL_COLORS[candidate.type] || LOCAL_DETAIL_COLORS[candidate.kind] || '#e2e8f0';
}

function resolveMapV3LocalDetailFootprintSize(candidate) {
    if (candidate.kind === 'settlement') return 0.007;
    if (['missile_silo', 'air_defense_site', 'command_center'].includes(candidate.type)) return 0.0085;
    return 0.0065;
}

function buildMapV3LocalDetailFootprint(candidate) {
    const size = resolveMapV3LocalDetailFootprintSize(candidate);
    const z = (candidate.position?.z || 0) + 0.064;
    if (candidate.kind === 'settlement') {
        return [
            { x: candidate.position.x, y: candidate.position.y + size * 1.15, z },
            { x: candidate.position.x + size * 1.15, y: candidate.position.y, z },
            { x: candidate.position.x, y: candidate.position.y - size * 1.15, z },
            { x: candidate.position.x - size * 1.15, y: candidate.position.y, z },
        ];
    }
    return [
        { x: candidate.position.x - size, y: candidate.position.y + size, z },
        { x: candidate.position.x + size, y: candidate.position.y + size, z },
        { x: candidate.position.x + size, y: candidate.position.y - size, z },
        { x: candidate.position.x - size, y: candidate.position.y - size, z },
    ];
}

function resolveMapV3LocalDetailDistrictTileSize(candidate) {
    if (candidate.kind === 'settlement') return 0.009;
    if (['command_center', 'missile_silo', 'air_defense_site'].includes(candidate.type)) return 0.008;
    if (['civilian_factory', 'military_factory', 'supply_depot'].includes(candidate.type)) return 0.007;
    return 0.006;
}

function buildMapV3LocalDetailDistrictTile(candidate) {
    const size = resolveMapV3LocalDetailDistrictTileSize(candidate);
    const z = (candidate.position?.z || 0) + 0.034;
    return [
        { x: candidate.position.x - size, y: candidate.position.y + size, z },
        { x: candidate.position.x + size, y: candidate.position.y + size, z },
        { x: candidate.position.x + size, y: candidate.position.y - size, z },
        { x: candidate.position.x - size, y: candidate.position.y - size, z },
    ];
}

function writeMapV3TriangleVertex(positions, colors, offset, vertex, color) {
    positions[offset] = vertex.x;
    positions[offset + 1] = vertex.y;
    positions[offset + 2] = vertex.z;
    color.toArray(colors, offset);
}

function shouldRenderMapV3LocalDetailBoundary(candidate) {
    return Boolean(candidate?.position)
        && (
            candidate.inSelectedNeighborhood
            || candidate.kind === 'settlement'
            || ['air_defense_site', 'command_center', 'missile_silo', 'server_node'].includes(candidate.type)
        );
}

function shouldRenderMapV3LocalDetailCorridor(candidate) {
    return Boolean(candidate?.position && candidate?.basePosition)
        && candidate.kind !== 'settlement'
        && candidate.source?.startsWith('building')
        && (
            candidate.inSelectedNeighborhood
            || [
                'air_defense_site',
                'civilian_factory',
                'command_center',
                'military_factory',
                'missile_silo',
                'server_node',
                'supply_depot',
            ].includes(candidate.type)
        );
}

function shouldRenderMapV3LocalDetailDistrict(candidate) {
    return Boolean(candidate?.position)
        && (
            candidate.inSelectedNeighborhood
            || candidate.kind === 'settlement'
            || [
                'air_defense_site',
                'barracks',
                'civilian_factory',
                'command_center',
                'military_factory',
                'missile_silo',
                'server_node',
                'supply_depot',
            ].includes(candidate.type)
        );
}

function buildMapV3LocalDetailBoundaryBuffers(candidates = [], mapMode = 'POLITICAL') {
    const segmentCount = candidates.length * 4;
    const positions = new Float32Array(segmentCount * 2 * 3);
    const colors = new Float32Array(segmentCount * 2 * 3);
    const color = new THREE.Color();
    const counts = createScopedCounter();
    candidates.forEach((candidate, candidateIndex) => {
        const footprint = buildMapV3LocalDetailFootprint(candidate);
        const baseOffset = candidateIndex * 24;
        color.set(blendColor(resolveMapV3LocalDetailColor(candidate, mapMode), '#cbd5e1', 0.25));
        counts.rendered += 4;
        counts.byKind[candidate.kind] = (counts.byKind[candidate.kind] || 0) + 4;
        counts.bySource[candidate.source] = (counts.bySource[candidate.source] || 0) + 4;
        counts.chunkIds.add(candidate.chunkId);
        if (candidate.inSelectedNeighborhood) {
            counts.selectedNeighborhood += 4;
            counts.selectedNeighborhoodChunkIds.add(candidate.chunkId);
        }
        for (let i = 0; i < 4; i += 1) {
            const from = footprint[i];
            const to = footprint[(i + 1) % 4];
            const offset = baseOffset + i * 6;
            positions[offset] = from.x;
            positions[offset + 1] = from.y;
            positions[offset + 2] = from.z;
            positions[offset + 3] = to.x;
            positions[offset + 4] = to.y;
            positions[offset + 5] = to.z;
            color.toArray(colors, (candidateIndex * 8 + i * 2) * 3);
            color.toArray(colors, (candidateIndex * 8 + i * 2 + 1) * 3);
        }
    });
    return {
        boundaryCounts: finalizeScopedCounts(counts, segmentCount, LOCAL_DETAIL_BOUNDARY_STYLE, LOCAL_DETAIL_BOUNDARY_LINE_LIMIT),
        colors,
        positions,
        segmentCount,
    };
}

function buildMapV3LocalDetailCorridorBuffers(candidates = [], mapMode = 'POLITICAL') {
    const segmentCount = candidates.length;
    const positions = new Float32Array(segmentCount * 6);
    const colors = new Float32Array(segmentCount * 6);
    const color = new THREE.Color();
    const counts = createScopedCounter();
    candidates.forEach((candidate, index) => {
        const hub = candidate?.basePosition || { x: candidate?.position?.x || 0, y: candidate?.position?.y || 0 };
        const z = (candidate.position?.z || 0) + 0.055;
        const offset = index * 6;
        color.set(blendColor(resolveMapV3LocalDetailColor(candidate, mapMode), '#38bdf8', 0.3));
        positions[offset] = hub.x;
        positions[offset + 1] = hub.y;
        positions[offset + 2] = z;
        positions[offset + 3] = candidate.position.x;
        positions[offset + 4] = candidate.position.y;
        positions[offset + 5] = z;
        color.toArray(colors, offset);
        color.toArray(colors, offset + 3);
        counts.rendered += 1;
        counts.byKind[candidate.kind] = (counts.byKind[candidate.kind] || 0) + 1;
        counts.bySource[candidate.source] = (counts.bySource[candidate.source] || 0) + 1;
        counts.chunkIds.add(candidate.chunkId);
        if (candidate.inSelectedNeighborhood) {
            counts.selectedNeighborhood += 1;
            counts.selectedNeighborhoodChunkIds.add(candidate.chunkId);
        }
    });
    return {
        colors,
        corridorCounts: finalizeScopedCounts(counts, segmentCount, LOCAL_DETAIL_CORRIDOR_STYLE, LOCAL_DETAIL_CORRIDOR_LINE_LIMIT),
        positions,
        segmentCount,
    };
}

function buildMapV3LocalDetailDistrictBuffers(candidates = [], mapMode = 'POLITICAL') {
    const triangleCount = candidates.length * 2;
    const positions = new Float32Array(triangleCount * 9);
    const colors = new Float32Array(triangleCount * 9);
    const color = new THREE.Color();
    const counts = createScopedCounter({ triangles: triangleCount });
    candidates.forEach((candidate, candidateIndex) => {
        const quad = buildMapV3LocalDetailDistrictTile(candidate);
        const baseColor = resolveMapV3LocalDetailColor(candidate, mapMode);
        const padColor = candidate.inSelectedNeighborhood
            ? blendColor(baseColor, MAP_V3_SELECTED_COLOR, 0.25)
            : blendColor(baseColor, '#08111e', 0.72);
        color.set(padColor);
        const baseOffset = candidateIndex * 18;
        writeMapV3TriangleVertex(positions, colors, baseOffset, quad[0], color);
        writeMapV3TriangleVertex(positions, colors, baseOffset + 3, quad[1], color);
        writeMapV3TriangleVertex(positions, colors, baseOffset + 6, quad[2], color);
        writeMapV3TriangleVertex(positions, colors, baseOffset + 9, quad[0], color);
        writeMapV3TriangleVertex(positions, colors, baseOffset + 12, quad[2], color);
        writeMapV3TriangleVertex(positions, colors, baseOffset + 15, quad[3], color);
        counts.rendered += 1;
        counts.byKind[candidate.kind] = (counts.byKind[candidate.kind] || 0) + 1;
        counts.bySource[candidate.source] = (counts.bySource[candidate.source] || 0) + 1;
        counts.chunkIds.add(candidate.chunkId);
        if (candidate.inSelectedNeighborhood) {
            counts.selectedNeighborhood += 1;
            counts.selectedNeighborhoodChunkIds.add(candidate.chunkId);
        }
    });
    return {
        colors,
        districtCounts: finalizeScopedCounts(counts, candidates.length, LOCAL_DETAIL_DISTRICT_STYLE, LOCAL_DETAIL_DISTRICT_TILE_LIMIT, { triangles: triangleCount }),
        positions,
        triangleCount,
    };
}

export function buildMapV3LocalDetailPointBuffers(data = {}, mapMode = 'POLITICAL', options = {}) {
    const candidateIndex = options.candidateIndex || buildMapV3LocalDetailCandidateIndex(data, options);
    const selectedCandidates = buildMapV3LocalDetailCandidates(data, mapMode, { ...options, candidateIndex });
    const candidates = selectedCandidates.slice(0, LOCAL_DETAIL_POINT_LIMIT);
    const boundaryCandidates = candidates.filter(shouldRenderMapV3LocalDetailBoundary).slice(0, Math.floor(LOCAL_DETAIL_BOUNDARY_LINE_LIMIT / 4));
    const corridorCandidates = candidates.filter(shouldRenderMapV3LocalDetailCorridor).slice(0, LOCAL_DETAIL_CORRIDOR_LINE_LIMIT);
    const districtCandidates = candidates.filter(shouldRenderMapV3LocalDetailDistrict).slice(0, LOCAL_DETAIL_DISTRICT_TILE_LIMIT);

    const positions = new Float32Array(candidates.length * 3);
    const colors = new Float32Array(candidates.length * 3);
    const kindCodes = new Float32Array(candidates.length);
    const detailCounts = createScopedCounter();
    const selectedTerritoryId = typeof options.selectedTerritoryId === 'string' ? options.selectedTerritoryId : null;
    const color = new THREE.Color();

    candidates.forEach((candidate, index) => {
        positions[index * 3] = candidate.position.x;
        positions[index * 3 + 1] = candidate.position.y;
        positions[index * 3 + 2] = candidate.z;
        color.set(resolveMapV3LocalDetailColor(candidate, mapMode));
        color.toArray(colors, index * 3);
        kindCodes[index] = candidate.kindCode;
        detailCounts.rendered += 1;
        if (candidate.inSelectedNeighborhood) {
            detailCounts.selectedNeighborhood += 1;
            detailCounts.selectedNeighborhoodChunkIds.add(candidate.chunkId);
        }
        detailCounts.byKind[candidate.kind] = (detailCounts.byKind[candidate.kind] || 0) + 1;
        detailCounts.bySource[candidate.source] = (detailCounts.bySource[candidate.source] || 0) + 1;
        detailCounts.chunkIds.add(candidate.chunkId);
    });

    const boundaryBuffers = buildMapV3LocalDetailBoundaryBuffers(boundaryCandidates, mapMode);
    const corridorBuffers = buildMapV3LocalDetailCorridorBuffers(corridorCandidates, mapMode);
    const districtBuffers = buildMapV3LocalDetailDistrictBuffers(districtCandidates, mapMode);
    const viewport = resolveMapV3LocalDetailViewport(options);
    const indexStats = candidateIndex?.stats || createEmptyMapV3LocalDetailIndexStats();

    return {
        boundaryColors: boundaryBuffers.colors,
        boundaryCounts: boundaryBuffers.boundaryCounts,
        boundaryPositions: boundaryBuffers.positions,
        boundarySegmentCount: boundaryBuffers.segmentCount,
        colors,
        corridorColors: corridorBuffers.colors,
        corridorCounts: corridorBuffers.corridorCounts,
        corridorPositions: corridorBuffers.positions,
        corridorSegmentCount: corridorBuffers.segmentCount,
        detailCounts: finalizeScopedCounts(detailCounts, candidates.length, null, LOCAL_DETAIL_POINT_LIMIT, {
            selectedTerritoryId,
            visibleThresholdZoomPercent: LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD,
        }),
        districtColors: districtBuffers.colors,
        districtCounts: districtBuffers.districtCounts,
        districtPositions: districtBuffers.positions,
        districtTriangleCount: districtBuffers.triangleCount,
        indexStats: {
            ...indexStats,
            poolCount: selectedCandidates.length,
            rendered: candidates.length,
            selectedNeighborhoodPoolCount: selectedTerritoryId
                ? (candidateIndex?.byTerritoryId?.get(selectedTerritoryId)?.length || 0)
                : 0,
            viewportChunkCount: resolveMapV3LocalDetailViewportChunkIds(viewport).length,
        },
        kindCodes,
        pickTargets: candidates.map((candidate) => ({
            chunkId: candidate.chunkId,
            detailId: candidate.id,
            factionId: candidate.factionId || null,
            id: candidate.id,
            inSelectedNeighborhood: Boolean(candidate.inSelectedNeighborhood),
            kind: candidate.kind,
            owner: candidate.owner || null,
            pickKind: 'localDetail',
            source: candidate.source,
            territoryId: candidate.territoryId,
            type: candidate.type,
            x: roundDebugNumber(candidate.position?.x),
            y: roundDebugNumber(candidate.position?.y),
        })),
        pointCount: candidates.length,
        positions,
        samples: candidates.slice(0, 8).map((candidate) => ({
            chunkId: candidate.chunkId,
            id: candidate.id,
            inSelectedNeighborhood: Boolean(candidate.inSelectedNeighborhood),
            kind: candidate.kind,
            source: candidate.source,
            territoryId: candidate.territoryId,
            type: candidate.type,
        })),
    };
}
