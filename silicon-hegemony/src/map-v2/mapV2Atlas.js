import { clamp, numberToCssColor } from './mapV2Math.js';
import { resolveMapViewColor } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { normalizeLongitude } from '../three/globeMath.js';

export const BOUNDARY_RADIUS = 1.006;

export const HOVER_INTERVAL_MS = 80;

export const PICK_MAX_DEGREES = 4.5;

const MAP_V2_CLEAR_COLOR = 0x010409;

const MAP_V2_ATLAS_BACKGROUND = '#010409';

const MAP_V2_ATLAS_GRID_COLOR = '#275268';

export function drawAtlas(context, data = {}, mapMode, selectedTerritoryId) {
    const width = context.canvas.width;
    const height = context.canvas.height;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#02070d';
    context.fillRect(0, 0, width, height);

    context.globalAlpha = 0.32;
    context.strokeStyle = '#163040';
    context.lineWidth = 1;
    for (let longitude = -180; longitude <= 180; longitude += 30) {
        const x = ((longitude + 180) / 360) * width;
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, height);
        context.stroke();
    }
    for (let latitude = -60; latitude <= 60; latitude += 30) {
        const y = ((90 - latitude) / 180) * height;
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
    }

    context.globalAlpha = 0.86;
    Object.entries(data?.territories || {}).forEach(([territoryId, territory]) => {
        if (!Number.isFinite(territory?.longitude) || !Number.isFinite(territory?.latitude)) {
            return;
        }

        const color = numberToCssColor(resolveMapViewColor(territory, data?.factions, mapMode, territoryId === selectedTerritoryId));
        const x = ((normalizeLongitude(territory.longitude) + 180) / 360) * width;
        const y = ((90 - clamp(territory.latitude, -90, 90)) / 180) * height;
        context.fillStyle = color;
        context.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 3);
        if (territoryId === selectedTerritoryId) {
            context.strokeStyle = '#ffd700';
            context.lineWidth = 1;
            context.strokeRect(Math.round(x) - 3, Math.round(y) - 3, 6, 6);
        }
    });

    context.globalAlpha = 1;
}

export function buildVisualSignature(data = {}, mapMode, selectedTerritoryId) {
    const territorySignature = Object.keys(data?.territories || {}).sort().map((territoryId) => {
        const territory = data.territories[territoryId] || {};
        return [
            territoryId,
            territory.owner || '',
            territory.satisfaction ?? '',
            territory.money_yield ?? '',
            territory.army?.regulars ?? '',
            territory.army?.militia ?? '',
            territory.factories ?? '',
            territory.civilian_factories ?? '',
            territory.supply ?? '',
            territory.has_supply_shortage ? 1 : 0,
            territory.server_node_level ?? '',
            territory.is_blackout ? 1 : 0,
        ].join(':');
    }).join('|');
    const factionSignature = Object.keys(data?.factions || {}).sort().map((factionId) => {
        const faction = data.factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    }).join('|');
    return `${mapMode}:${selectedTerritoryId || ''}:${factionSignature}:${territorySignature}`;
}
