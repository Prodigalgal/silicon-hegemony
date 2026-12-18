import {
    LOCAL_DETAIL_BUILDING_TYPES,
    LOCAL_DETAIL_CHUNK_SIZE,
    LOCAL_DETAIL_INDEX_MODE,
    LOCAL_DETAIL_POINT_LIMIT,
    LOCAL_DETAIL_SELECTED_NEIGHBOR_RADIUS,
    LOCAL_DETAIL_VIEW_MARGIN,
    WORLD_HEIGHT,
    WORLD_WIDTH,
    mapPositionFromLonLat,
} from './mapV3Constants.js';
import { resolveMapV3EntityPosition } from './mapV3EntityHelpers.js';

export function hashStringForDebug(value = '') {
    let hash = 2166136261;
    const text = String(value);
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

export function createEmptyMapV3LocalDetailIndexStats() {
    return {
        byKind: {},
        bySource: {},
        chunkCount: 0,
        candidateCount: 0,
        mode: LOCAL_DETAIL_INDEX_MODE,
        poolCount: 0,
        renderLimit: LOCAL_DETAIL_POINT_LIMIT,
        rendered: 0,
        selectedNeighborhoodPoolCount: 0,
        sourceSignatureHash: '',
        territoryCount: 0,
        viewportChunkCount: 0,
    };
}

export function resolveMapV3LocalDetailIndexRefs(data = {}) {
    return {
        entitiesById: data?.totalWarSandbox?.entities?.byId || null,
        settlementsById: data?.totalWarSandbox?.settlements?.byId || null,
        territoriesById: data?.territories || null,
    };
}

export function areMapV3LocalDetailIndexRefsEqual(left, right) {
    return Boolean(left && right)
        && left.entitiesById === right.entitiesById
        && left.settlementsById === right.settlementsById
        && left.territoriesById === right.territoriesById;
}

export function resolveMapV3LocalDetailViewport(options = {}) {
    const cameraPosition = {
        x: Number.isFinite(options.cameraPosition?.x) ? options.cameraPosition.x : 0,
        y: Number.isFinite(options.cameraPosition?.y) ? options.cameraPosition.y : 0,
    };
    const visibleSize = {
        height: Number.isFinite(options.visibleSize?.height) ? options.visibleSize.height : WORLD_HEIGHT,
        width: Number.isFinite(options.visibleSize?.width) ? options.visibleSize.width : WORLD_WIDTH,
    };
    return {
        cameraPosition,
        maxX: cameraPosition.x + visibleSize.width / 2 + LOCAL_DETAIL_VIEW_MARGIN,
        maxY: cameraPosition.y + visibleSize.height / 2 + LOCAL_DETAIL_VIEW_MARGIN,
        minX: cameraPosition.x - visibleSize.width / 2 - LOCAL_DETAIL_VIEW_MARGIN,
        minY: cameraPosition.y - visibleSize.height / 2 - LOCAL_DETAIL_VIEW_MARGIN,
        visibleSize,
    };
}

export function resolveMapV3LocalDetailViewportChunkIds(viewport) {
    const minChunkX = Math.floor((viewport.minX + WORLD_WIDTH / 2) / LOCAL_DETAIL_CHUNK_SIZE);
    const minChunkY = Math.floor((viewport.minY + WORLD_HEIGHT / 2) / LOCAL_DETAIL_CHUNK_SIZE);
    const maxChunkX = Math.ceil((viewport.maxX + WORLD_WIDTH / 2) / LOCAL_DETAIL_CHUNK_SIZE);
    const maxChunkY = Math.ceil((viewport.maxY + WORLD_HEIGHT / 2) / LOCAL_DETAIL_CHUNK_SIZE);
    const chunkIds = [];
    for (let chunkX = minChunkX; chunkX <= maxChunkX; chunkX += 1) {
        for (let chunkY = minChunkY; chunkY <= maxChunkY; chunkY += 1) {
            chunkIds.push(`${chunkX}:${chunkY}`);
        }
    }
    return chunkIds;
}

function resolveMapV3SelectedLocalDetailNeighborhood(data = {}, options = {}) {
    const selectedTerritoryId = typeof options.selectedTerritoryId === 'string'
        ? options.selectedTerritoryId
        : null;
    if (!selectedTerritoryId) return null;
    const territory = data?.territories?.[selectedTerritoryId];
    const center = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
    if (!center) return null;
    return {
        center,
        radius: LOCAL_DETAIL_SELECTED_NEIGHBOR_RADIUS,
        selectedTerritoryId,
    };
}

function isMapV3LocalDetailInViewport(position, viewport) {
    return Boolean(position)
        && position.x >= viewport.minX
        && position.x <= viewport.maxX
        && position.y >= viewport.minY
        && position.y <= viewport.maxY;
}

function distanceSquaredToCamera(position, cameraPosition) {
    return (position.x - cameraPosition.x) ** 2 + (position.y - cameraPosition.y) ** 2;
}

function isMapV3LocalDetailInSelectedNeighborhood(candidate, selectedNeighborhood) {
    if (!candidate || !selectedNeighborhood || candidate.territoryId !== selectedNeighborhood.selectedTerritoryId) {
        return false;
    }
    return distanceSquaredToCamera(candidate.position, selectedNeighborhood.center)
        <= selectedNeighborhood.radius ** 2;
}

function mapV3LocalDetailChunkId(position) {
    const chunkX = Math.floor((position.x + WORLD_WIDTH / 2) / LOCAL_DETAIL_CHUNK_SIZE);
    const chunkY = Math.floor((position.y + WORLD_HEIGHT / 2) / LOCAL_DETAIL_CHUNK_SIZE);
    return `${chunkX}:${chunkY}`;
}

function resolveMapV3LocalDetailPriority(candidate, mapMode = 'POLITICAL') {
    if (mapMode === 'CYBER' && candidate.type === 'server_node') return 0;
    if (mapMode === 'MILITARY' && ['air_defense_site', 'missile_silo', 'fortification', 'barracks'].includes(candidate.type)) {
        return 0;
    }
    if (candidate.kind === 'settlement') return 1;
    if (['command_center', 'military_factory', 'civilian_factory', 'supply_depot'].includes(candidate.type)) {
        return 2;
    }
    return 3;
}

function resolveMapV3LocalDetailKindCode(type = '') {
    const orderedTypes = [
        'settlement',
        'command_center',
        'barracks',
        'military_factory',
        'civilian_factory',
        'supply_depot',
        'fortification',
        'server_node',
        'missile_silo',
        'air_defense_site',
    ];
    return Math.max(0, orderedTypes.indexOf(type));
}

function addLocalDetailOffset(position, id = '', radius = 0.01) {
    let hash = 0;
    const text = String(id);
    for (let i = 0; i < text.length; i += 1) {
        hash += text.charCodeAt(i);
    }
    const angle = (hash % 360) * (Math.PI / 180);
    const distance = radius * (0.55 + ((hash % 7) / 10));
    return {
        x: position.x + Math.cos(angle) * distance,
        y: position.y + Math.sin(angle) * distance,
        z: position.z,
    };
}

function buildMapV3SettlementDetailCandidates(data = {}) {
    const settlements = Object.values(data?.totalWarSandbox?.settlements?.byId || {});
    return settlements.map((settlement) => {
        const territory = data?.territories?.[settlement.territoryId];
        const basePosition = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
        if (!basePosition) return null;
        const position = addLocalDetailOffset(basePosition, settlement.id, 0.016);
        return {
            basePosition,
            chunkId: mapV3LocalDetailChunkId(position),
            factionId: settlement.factionId || null,
            id: settlement.id,
            kind: 'settlement',
            kindCode: 1,
            position,
            source: 'settlement',
            territoryId: settlement.territoryId,
            type: 'settlement',
            z: 0.058,
        };
    }).filter(Boolean);
}

function buildMapV3BuildingDetailCandidates(data = {}, buildingIds = null) {
    const byId = data?.totalWarSandbox?.entities?.byId || {};
    const entities = buildingIds instanceof Set
        ? [...buildingIds].map((id) => byId[id]).filter(Boolean)
        : Object.values(byId);
    return entities
        .filter((entity) => (
            entity?.id
            && entity.state !== 'dead'
            && entity.category === 'building'
            && LOCAL_DETAIL_BUILDING_TYPES.has(entity.type)
        ))
        .map((entity) => {
            const territory = data?.territories?.[entity.territoryId];
            const { position, source } = resolveMapV3EntityPosition(entity, territory);
            if (!position) return null;
            return {
                basePosition: position,
                chunkId: mapV3LocalDetailChunkId(position),
                factionId: entity.factionId || null,
                id: entity.id,
                kind: entity.type || 'building',
                kindCode: resolveMapV3LocalDetailKindCode(entity.type),
                position: addLocalDetailOffset(position, entity.id, 0.011),
                source: source === 'invalid' ? 'building' : `building:${source}`,
                territoryId: entity.territoryId,
                type: entity.type || 'building',
                z: 0.062,
            };
        })
        .filter(Boolean);
}

function summarizeMapV3LocalDetailCandidateIndex(index) {
    const byKind = {};
    const bySource = {};
    (index?.all || []).forEach((candidate) => {
        byKind[candidate.kind] = (byKind[candidate.kind] || 0) + 1;
        bySource[candidate.source] = (bySource[candidate.source] || 0) + 1;
    });
    return {
        ...createEmptyMapV3LocalDetailIndexStats(),
        byKind,
        bySource,
        candidateCount: index?.all?.length || 0,
        chunkCount: index?.byChunkId?.size || 0,
        sourceSignatureHash: hashStringForDebug(index?.signature || ''),
        territoryCount: index?.byTerritoryId?.size || 0,
    };
}

function addMapV3LocalDetailCandidateToIndex(index, candidate) {
    if (!index || !candidate?.id || !candidate?.chunkId) return;
    index.all.push(candidate);
    if (!index.byChunkId.has(candidate.chunkId)) index.byChunkId.set(candidate.chunkId, []);
    index.byChunkId.get(candidate.chunkId).push(candidate);
    if (candidate.territoryId) {
        if (!index.byTerritoryId.has(candidate.territoryId)) index.byTerritoryId.set(candidate.territoryId, []);
        index.byTerritoryId.get(candidate.territoryId).push(candidate);
    }
}

export function buildMapV3LocalDetailCandidateIndex(data = {}, options = {}) {
    const index = {
        all: [],
        byChunkId: new Map(),
        byTerritoryId: new Map(),
        signature: typeof options.signature === 'string'
            ? options.signature
            : buildMapV3LocalDetailCandidateIndexSignature(data, options),
        stats: createEmptyMapV3LocalDetailIndexStats(),
    };
    const candidates = [
        ...buildMapV3SettlementDetailCandidates(data),
        ...buildMapV3BuildingDetailCandidates(data, options.buildingIds),
    ];
    candidates.forEach((candidate) => addMapV3LocalDetailCandidateToIndex(index, candidate));
    index.stats = summarizeMapV3LocalDetailCandidateIndex(index);
    return index;
}

export function buildMapV3LocalDetailCandidates(data = {}, mapMode = 'POLITICAL', options = {}) {
    const viewport = resolveMapV3LocalDetailViewport(options);
    const selectedNeighborhood = resolveMapV3SelectedLocalDetailNeighborhood(data, options);
    const territoryById = data?.territories || {};
    const candidateIndex = options.candidateIndex || buildMapV3LocalDetailCandidateIndex(data, options);
    const uniqueCandidates = new Map();
    resolveMapV3LocalDetailViewportChunkIds(viewport).forEach((chunkId) => {
        (candidateIndex?.byChunkId?.get(chunkId) || []).forEach((candidate) => {
            uniqueCandidates.set(candidate.id, candidate);
        });
    });
    if (selectedNeighborhood?.selectedTerritoryId) {
        (candidateIndex?.byTerritoryId?.get(selectedNeighborhood.selectedTerritoryId) || [])
            .forEach((candidate) => uniqueCandidates.set(candidate.id, candidate));
    }

    return [...uniqueCandidates.values()]
        .map((candidate) => ({
            ...candidate,
            inSelectedNeighborhood: isMapV3LocalDetailInSelectedNeighborhood(candidate, selectedNeighborhood),
        }))
        .filter((candidate) => (
            isMapV3LocalDetailInViewport(candidate.position, viewport)
            || candidate.inSelectedNeighborhood
        ))
        .sort((left, right) => (
            (right.inSelectedNeighborhood ? 1 : 0) - (left.inSelectedNeighborhood ? 1 : 0)
            || resolveMapV3LocalDetailPriority(left, mapMode) - resolveMapV3LocalDetailPriority(right, mapMode)
            || distanceSquaredToCamera(left.position, viewport.cameraPosition) - distanceSquaredToCamera(right.position, viewport.cameraPosition)
            || left.id.localeCompare(right.id)
        ))
        .map((candidate) => ({
            ...candidate,
            owner: territoryById[candidate.territoryId]?.owner || candidate.factionId || null,
        }));
}

export function buildMapV3LocalDetailCandidateIndexSignature(data = {}, options = {}) {
    const settlements = Object.values(data?.totalWarSandbox?.settlements?.byId || {})
        .sort((left, right) => String(left.id).localeCompare(String(right.id)))
        .map((settlement) => {
            const territory = data?.territories?.[settlement.territoryId] || {};
            return [
                settlement.id,
                settlement.factionId || '',
                settlement.territoryId || '',
                settlement.population ?? '',
                settlement.industry?.civilian ?? '',
                settlement.industry?.military ?? '',
                settlement.industry?.logistics ?? '',
                settlement.industry?.data ?? '',
                territory.longitude ?? '',
                territory.latitude ?? '',
            ].join(':');
        })
        .join('|');
    const byId = data?.totalWarSandbox?.entities?.byId || {};
    const buildingEntities = options.buildingIds instanceof Set
        ? [...options.buildingIds].map((id) => byId[id]).filter(Boolean)
        : Object.values(byId).filter((entity) => (
            entity?.id && entity.category === 'building' && LOCAL_DETAIL_BUILDING_TYPES.has(entity.type)
        ));
    const buildings = buildingEntities
        .sort((left, right) => String(left.id).localeCompare(String(right.id)))
        .map((entity) => {
            const territory = data?.territories?.[entity.territoryId] || {};
            return [
                entity.id,
                entity.type,
                entity.factionId || '',
                entity.territoryId || '',
                entity.state || '',
                entity.hp ?? '',
                entity.maxHp ?? '',
                entity.missionId || '',
                entity.position?.longitude ?? '',
                entity.position?.latitude ?? '',
                entity.position?.localX ?? '',
                entity.position?.localY ?? '',
                entity.metadata?.role || '',
                entity.metadata?.representedCount ?? '',
                territory.longitude ?? '',
                territory.latitude ?? '',
            ].join(':');
        })
        .join('|');
    return `settlements:${settlements}::buildings:${buildings}`;
}

export function buildMapV3LocalDetailSignature(data = {}, mapMode = 'POLITICAL', options = {}) {
    if (!options.visible) {
        return `hidden:${mapMode}`;
    }
    const viewport = resolveMapV3LocalDetailViewport(options);
    const viewportChunkKey = [
        Math.floor((viewport.minX + WORLD_WIDTH / 2) / LOCAL_DETAIL_CHUNK_SIZE),
        Math.floor((viewport.minY + WORLD_HEIGHT / 2) / LOCAL_DETAIL_CHUNK_SIZE),
        Math.ceil((viewport.maxX + WORLD_WIDTH / 2) / LOCAL_DETAIL_CHUNK_SIZE),
        Math.ceil((viewport.maxY + WORLD_HEIGHT / 2) / LOCAL_DETAIL_CHUNK_SIZE),
    ].join(':');
    const selectedTerritoryId = typeof options.selectedTerritoryId === 'string'
        ? options.selectedTerritoryId
        : '';
    const indexSignature = options.candidateIndex?.signature
        || buildMapV3LocalDetailCandidateIndexSignature(data, options);
    return `${mapMode}::selected:${selectedTerritoryId}::${viewportChunkKey}::index:${hashStringForDebug(indexSignature)}`;
}
