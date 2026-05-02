export function createFeature(geometry) {
    return {
        type: 'Feature',
        properties: { name: 'fixture' },
        geometry,
    };
}

export function createPickingCatalog(featuresById) {
    return {
        allTerritoryIds: Object.keys(featuresById),
        connectedTerritoryIds: Object.keys(featuresById),
        adjacencyById: {},
        definitionsById: {},
        featuresById,
    };
}

export function polygonFeature(rings) {
    return createFeature({
        type: 'Polygon',
        coordinates: rings,
    });
}

export function multiPolygonFeature(polygons) {
    return createFeature({
        type: 'MultiPolygon',
        coordinates: polygons,
    });
}
