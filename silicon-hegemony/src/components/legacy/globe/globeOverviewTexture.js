import { normalizeMetricNumber } from './globePerformance.js';
import { WORLD_OVERVIEW_TEXTURE_HEIGHT, WORLD_OVERVIEW_TEXTURE_WIDTH } from './globeSettings.js';
import {
    CanvasTexture,
    Color,
    LinearFilter,
    Vector3,
} from 'three';
import { resolveTerritoryColor } from '../../../three/globeGeometry';
import { vector3ToLonLat } from '../../../three/globeMath.js';

export function createInitialWorldOverviewTextureInfo() {
    return {
        centroidTerritoryCount: 0,
        height: 0,
        strategy: 'none',
        polygonTerritoryCount: 0,
        territoryCount: 0,
        visible: false,
        width: 0,
    };
}

export function toWorldOverviewTextureDebugInfo(textureInfo = {}) {
    return {
        centroidTerritoryCount: normalizeMetricNumber(textureInfo.centroidTerritoryCount),
        height: normalizeMetricNumber(textureInfo.height),
        polygonTerritoryCount: normalizeMetricNumber(textureInfo.polygonTerritoryCount),
        strategy: textureInfo.strategy || 'none',
        territoryCount: normalizeMetricNumber(textureInfo.territoryCount),
        visible: Boolean(textureInfo.texture),
        width: normalizeMetricNumber(textureInfo.width),
    };
}

export function buildWorldOverviewPoliticalTexture({
    centerPositions,
    centerTerritoryIds,
    factions,
    mapMode,
    selectedTerritoryId,
    territoryFeaturesById,
    territories,
} = {}) {
    if (
        typeof document === 'undefined'
        || !centerPositions
        || !Array.isArray(centerTerritoryIds)
        || centerTerritoryIds.length === 0
    ) {
        return createInitialWorldOverviewTextureInfo();
    }

    const canvas = document.createElement('canvas');
    canvas.width = WORLD_OVERVIEW_TEXTURE_WIDTH;
    canvas.height = WORLD_OVERVIEW_TEXTURE_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) {
        return createInitialWorldOverviewTextureInfo();
    }

    drawWorldOverviewTextureBackground(context, mapMode, canvas.width, canvas.height);

    const color = new Color();
    const vector = new Vector3();
    let centroidTerritoryCount = 0;
    let polygonTerritoryCount = 0;

    centerTerritoryIds.forEach((territoryId, index) => {
        const territory = territories?.[territoryId];
        const owner = territory?.owner ? factions?.[territory.owner] : null;
        color.setHex(resolveTerritoryColor(territory, owner, mapMode, selectedTerritoryId === territoryId));
        const feature = territoryFeaturesById?.[territoryId];
        const didDrawPolygon = drawTerritoryFeatureTexturePolygons(context, feature, color, canvas.width, canvas.height);
        if (didDrawPolygon) {
            polygonTerritoryCount += 1;
            if (!territory?.is_capital) {
                return;
            }
        }

        const positionOffset = index * 3;
        if (positionOffset + 2 >= centerPositions.length) {
            return;
        }

        vector.fromArray(centerPositions, positionOffset);
        const lonLat = vector3ToLonLat(vector);
        if (!lonLat) {
            return;
        }

        const point = lonLatToTexturePoint(lonLat.longitude, lonLat.latitude, canvas.width, canvas.height);
        const radius = resolveWorldOverviewTextureRadius(territory, mapMode);
        const alpha = didDrawPolygon ? 0.58 : 0.72;
        drawWrappedTexturePoint(context, point.x, point.y, radius + 1.8, color, didDrawPolygon ? 0.16 : 0.24, canvas.width);
        drawWrappedTexturePoint(context, point.x, point.y, radius, color, alpha, canvas.width);
        centroidTerritoryCount += 1;
    });

    const texture = new CanvasTexture(canvas);
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.needsUpdate = true;

    return {
        height: canvas.height,
        strategy: 'polygon-canvas-atlas',
        centroidTerritoryCount,
        polygonTerritoryCount,
        territoryCount: centerTerritoryIds.length,
        texture,
        width: canvas.width,
    };
}

function drawTerritoryFeatureTexturePolygons(context, feature, color, width, height) {
    const polygons = extractWorldOverviewTexturePolygons(feature);
    if (polygons.length === 0) {
        return false;
    }

    const fillStyle = colorToRgba(color, 0.58);
    const strokeStyle = colorToRgba(color, 0.24);
    let didDraw = false;

    polygons.forEach((polygon) => {
        if (!Array.isArray(polygon) || polygon.length === 0) {
            return;
        }

        [-width, 0, width].forEach((xOffset) => {
            context.beginPath();
            let hasRing = false;

            polygon.forEach((rawRing) => {
                const ring = normalizeTextureRing(rawRing);
                if (ring.length < 3) {
                    return;
                }

                ring.forEach(([longitude, latitude], index) => {
                    const point = lonLatToTexturePoint(longitude, latitude, width, height);
                    const x = point.x + xOffset;
                    if (index === 0) {
                        context.moveTo(x, point.y);
                    } else {
                        context.lineTo(x, point.y);
                    }
                });
                context.closePath();
                hasRing = true;
            });

            if (!hasRing) {
                return;
            }

            context.fillStyle = fillStyle;
            context.fill('evenodd');
            context.strokeStyle = strokeStyle;
            context.lineWidth = 0.45;
            context.stroke();
            didDraw = true;
        });
    });

    return didDraw;
}

function extractWorldOverviewTexturePolygons(feature) {
    const geometry = feature?.geometry || {};
    if (geometry.type === 'Polygon') {
        return Array.isArray(geometry.coordinates) ? [geometry.coordinates] : [];
    }

    if (geometry.type === 'MultiPolygon') {
        return Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    }

    return [];
}

function normalizeTextureRing(rawRing = []) {
    const points = rawRing
        .filter((coordinate) => Array.isArray(coordinate)
            && Number.isFinite(coordinate[0])
            && Number.isFinite(coordinate[1]))
        .map(([longitude, latitude]) => [normalizeTextureLongitude(longitude), clampTextureLatitude(latitude)]);

    if (points.length === 0) {
        return [];
    }

    const unwrapped = [];
    let previousLongitude = points[0][0];
    points.forEach(([longitude, latitude], index) => {
        const unwrappedLongitude = index === 0
            ? longitude
            : unwrapTextureLongitude(previousLongitude, longitude);
        previousLongitude = unwrappedLongitude;
        unwrapped.push([unwrappedLongitude, latitude]);
    });

    const first = unwrapped[0];
    const last = unwrapped[unwrapped.length - 1];
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
        unwrapped.push([first[0], first[1]]);
    }

    return unwrapped;
}

function drawWorldOverviewTextureBackground(context, mapMode, width, height) {
    context.fillStyle = mapMode === 'CYBER' ? '#03131f' : '#07111f';
    context.fillRect(0, 0, width, height);

    const bandColor = mapMode === 'CYBER' ? 'rgba(46, 241, 255, 0.08)' : 'rgba(128, 172, 255, 0.07)';
    context.fillStyle = bandColor;
    for (let index = 0; index < 7; index += 1) {
        const y = Math.round((height * (index + 1)) / 8);
        context.fillRect(0, y, width, 1);
    }

    const vignette = context.createLinearGradient(0, 0, 0, height);
    vignette.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    vignette.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
    context.fillStyle = vignette;
    context.fillRect(0, 0, width, height);
}

function lonLatToTexturePoint(longitude, latitude, width, height) {
    return {
        x: ((longitude + 180) / 360) * width,
        y: ((90 - latitude) / 180) * height,
    };
}

function normalizeTextureLongitude(value) {
    let normalized = value % 360;

    if (normalized > 180) {
        normalized -= 360;
    }

    if (normalized <= -180) {
        normalized += 360;
    }

    return normalized;
}

function unwrapTextureLongitude(previousLongitude, longitude) {
    let unwrapped = longitude;

    while (unwrapped - previousLongitude > 180) {
        unwrapped -= 360;
    }

    while (unwrapped - previousLongitude < -180) {
        unwrapped += 360;
    }

    return unwrapped;
}

function clampTextureLatitude(value) {
    return Math.max(-90, Math.min(90, value));
}

function resolveWorldOverviewTextureRadius(territory = {}, mapMode = 'POLITICAL') {
    const totalArmy = Number.isFinite(territory?.army) ? territory.army : 0;
    const population = Number.isFinite(territory?.population) ? territory.population : 0;
    const baseRadius = mapMode === 'MILITARY'
        ? 2.2 + Math.min(2.6, Math.sqrt(Math.max(0, totalArmy)) / 55)
        : 2.25 + Math.min(1.3, Math.sqrt(Math.max(0, population)) / 420);
    return territory?.is_capital ? baseRadius + 1.1 : baseRadius;
}

function drawWrappedTexturePoint(context, x, y, radius, color, alpha, width) {
    const fillStyle = colorToRgba(color, alpha);
    [x, x - width, x + width].forEach((wrappedX) => {
        context.beginPath();
        context.arc(wrappedX, y, radius, 0, Math.PI * 2);
        context.fillStyle = fillStyle;
        context.fill();
    });
}

function colorToRgba(color, alpha) {
    return `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${alpha})`;
}
