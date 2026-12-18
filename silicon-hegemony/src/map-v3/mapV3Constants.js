import * as THREE from 'three';
import {
    STRATEGIC_MAP_PLANE_HEIGHT,
    STRATEGIC_MAP_PLANE_WIDTH,
    strategicMapPositionFromLonLat,
} from '@silicon-hegemony/core/game/strategicCoverage.js';

export const WORLD_WIDTH = STRATEGIC_MAP_PLANE_WIDTH;
export const WORLD_HEIGHT = STRATEGIC_MAP_PLANE_HEIGHT;
export const CAMERA_ZOOM_MIN = 1;
export const CAMERA_ZOOM_MAX = 8;
export const CAMERA_ZOOM_DEFAULT = 1.12;

export const ENTITY_POINT_WORLD_SIZE = 0.021;
export const ENTITY_POINT_SIZE_MIN_PX = 4;
export const ENTITY_POINT_SIZE_MAX_PX = 40;
export const DEFAULT_ENTITY_POINT_SIZE_PX = 13;

export const DEFAULT_ATLAS_WIDTH = 1024;
export const DEFAULT_ATLAS_HEIGHT = 512;
export const ENTITY_GLYPH_TILE_SIZE = 32;
export const ENTITY_GLYPH_ATLAS_COLUMNS = 8;
export const ENTITY_GLYPH_ATLAS_WIDTH = ENTITY_GLYPH_TILE_SIZE * ENTITY_GLYPH_ATLAS_COLUMNS;
export const ENTITY_GLYPH_ATLAS_HEIGHT = ENTITY_GLYPH_TILE_SIZE;

export const ENTITY_SPRITESHEET_ID = 'map-v3-entity-spritesheet';
export const ENTITY_SPRITESHEET_IMAGE_PATH = '/assets/map-v3/entities/map-v3-entity-spritesheet.png';
export const ENTITY_SPRITESHEET_MASK_PATH = '/assets/map-v3/entities/map-v3-entity-spritesheet-mask.png';
export const ENTITY_SPRITESHEET_METADATA_PATH = '/assets/map-v3/entities/map-v3-entity-spritesheet.json';

export const ENTITY_ANIMATION_STYLE = 'worldbox-pixel-sprite-shader-v1';
export const ENTITY_ACTION_FRAME_STYLE = 'octant-action-frame-shader-v1';
export const ENTITY_DIRECTION_STYLE = 'mission-target-octant-v1';
export const ENTITY_SQUAD_MOTION_STYLE = 'worldbox-squad-micro-formation-shader-v1';
export const ENTITY_ANIMATION_FRAME_INTERVAL_MS = 83;
export const HOVER_INTERVAL_MS = 90;
export const PICK_RADIUS_WORLD_BASE = 0.06;

export const MAP_V3_DYNAMIC_BUFFER_MIN_VERTICES = 32;
export const MAP_V3_DYNAMIC_BOUNDS_RADIUS = Math.hypot(WORLD_WIDTH, WORLD_HEIGHT);
export const MAP_V3_CLEAR_COLOR = 0x050b14;
export const MAP_V3_BACKGROUND = '#050b14';
export const MAP_V3_GRID_COLOR = '#162b42';
export const MAP_V3_NEUTRAL_COLOR = '#334155';
export const MAP_V3_SELECTED_COLOR = '#ffd700';

export const ENTITY_POINT_LIMIT = 60000;
export const ENTITY_MOVEMENT_SAMPLE_LIMIT = 32;
export const VISUAL_ENTITY_SAMPLE_CANDIDATE_LIMIT = 96;
export const VISUAL_ENTITY_SAMPLE_LIMIT = 8;
export const COMBAT_EFFECT_LIMIT = 96;
export const COVERAGE_RING_SEGMENTS = 40;
export const COVERAGE_RING_RENDER_LIMIT = 40;

export const LOCAL_DETAIL_ZOOM_PERCENT_THRESHOLD = 72;
export const LOCAL_DETAIL_BOUNDARY_LINE_LIMIT = 260;
export const LOCAL_DETAIL_CORRIDOR_LINE_LIMIT = 360;
export const LOCAL_DETAIL_DISTRICT_TILE_LIMIT = 180;
export const LOCAL_DETAIL_POINT_LIMIT = 900;
export const LOCAL_DETAIL_PICK_RADIUS_SCREEN_PX = 14;
export const LOCAL_DETAIL_PICK_TARGET_LIMIT = 20;
export const LOCAL_DETAIL_CHUNK_SIZE = 0.22;
export const LOCAL_DETAIL_SELECTED_NEIGHBOR_RADIUS = 0.18;
export const LOCAL_DETAIL_VIEW_MARGIN = 0.06;

export const LOCAL_DETAIL_BOUNDARY_STYLE = 'pixel-local-footprint-line-v1';
export const LOCAL_DETAIL_CORRIDOR_STYLE = 'pixel-local-infrastructure-corridor-v1';
export const LOCAL_DETAIL_DISTRICT_STYLE = 'pixel-local-district-tile-fill-v1';
export const LOCAL_DETAIL_STYLE = 'pixel-local-facility-points-v1';
export const LOCAL_DETAIL_INDEX_MODE = 'chunked-candidate-index-v1';

export const ACTIVE_MISSION_STATUSES = new Set(['queued', 'preparing', 'running', 'paused']);
export const MISSILE_EFFECT_KINDS = new Set(['missile_launched', 'missile_intercepted', 'strategic_impact']);
export const STRATEGIC_MISSION_TYPES = new Set(['STRATEGIC_STRIKE']);

export const COVERAGE_RING_COLORS = Object.freeze({
    airDefense: '#38bdf8',
    radar: '#2dd4bf',
    strike: '#f59e0b',
});

export const MISSION_ROUTE_COLORS = Object.freeze({
    ASSAULT_TERRITORY: '#fb7185',
    CONSTRUCT_BUILDING: '#fbbf24',
    MOVE_TO_TERRITORY: '#38bdf8',
    RECON: '#94a3b8',
    STRATEGIC_STRIKE: '#f59e0b',
    SUPPLY_CONVOY: '#34d399',
});

export const COMBAT_EFFECT_COLORS = Object.freeze({
    building_damaged: '#fbbf24',
    destroyed: '#f97316',
    entity_destroyed: '#f97316',
    hit: '#fb7185',
    missile_intercepted: '#38bdf8',
    missile_launched: '#f59e0b',
    miss: '#94a3b8',
    occupation_changed: '#34d399',
    out_of_range: '#60a5fa',
    retreat: '#a78bfa',
    shot_fired: '#fcd34d',
    strategic_impact: '#f43f5e',
});

export const LOCAL_DETAIL_COLORS = Object.freeze({
    air_defense_site: '#38bdf8',
    barracks: '#f43f5e',
    civilian_factory: '#10b981',
    command_center: '#f59e0b',
    fortification: '#64748b',
    military_factory: '#f97316',
    missile_silo: '#eab308',
    server_node: '#8b5cf6',
    settlement: '#e2e8f0',
    supply_depot: '#06b6d4',
});

export const LOCAL_DETAIL_BUILDING_TYPES = new Set([
    'air_defense_site',
    'barracks',
    'civilian_factory',
    'command_center',
    'fortification',
    'military_factory',
    'missile_silo',
    'server_node',
    'supply_depot',
]);

export const ENTITY_GLYPH_DEFINITIONS = Object.freeze([
    { key: 'unit', label: 'Infantry / militia' },
    { key: 'specialist', label: 'Engineer / recon' },
    { key: 'armor', label: 'Tank / armored car' },
    { key: 'supply', label: 'Supply truck' },
    { key: 'drone', label: 'Drone' },
    { key: 'missile', label: 'Missile launcher / silo' },
    { key: 'building', label: 'Building / factory' },
    { key: 'defense', label: 'Air defense / server' },
]);

export const ENTITY_ACTION_DEFINITIONS = Object.freeze([
    { key: 'idle', label: 'Idle / breathing', code: 0, frames: 2, fps: 5 },
    { key: 'walk', label: 'Move / walk', code: 1, frames: 4, fps: 10 },
    { key: 'attack', label: 'Fire / attack', code: 2, frames: 4, fps: 12 },
    { key: 'work', label: 'Build / work', code: 3, frames: 3, fps: 7 },
    { key: 'disabled', label: 'Disabled / wrecked', code: 4, frames: 1, fps: 0 },
    { key: 'death', label: 'Death / fall future contract', code: 5, frames: 1, fps: 0 },
]);

export const ENTITY_FACING_OCTANTS = Object.freeze([
    { key: 'E', label: 'East', octant: 0 },
    { key: 'NE', label: 'Northeast', octant: 1 },
    { key: 'N', label: 'North', octant: 2 },
    { key: 'NW', label: 'Northwest', octant: 3 },
    { key: 'W', label: 'West', octant: 4 },
    { key: 'SW', label: 'Southwest', octant: 5 },
    { key: 'S', label: 'South', octant: 6 },
    { key: 'SE', label: 'Southeast', octant: 7 },
]);

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function roundDebugNumber(value, precision = 6) {
    if (!Number.isFinite(value)) {
        return null;
    }
    const factor = 10 ** precision;
    return Math.round(value * factor) / factor;
}

export function numberToCssColor(value) {
    const numericValue = Number.isFinite(value) ? value : Number.parseInt(MAP_V3_NEUTRAL_COLOR.slice(1), 16);
    return `#${numericValue.toString(16).padStart(6, '0').slice(-6)}`;
}

export function blendColor(left, right, rightWeight = 0.5) {
    const leftColor = new THREE.Color(left);
    const rightColor = new THREE.Color(right);
    leftColor.lerp(rightColor, clamp(rightWeight, 0, 1));
    return `#${leftColor.getHexString()}`;
}

export function mapPositionFromLonLat(longitude, latitude) {
    return strategicMapPositionFromLonLat(longitude, latitude);
}

/**
 * 兵人屏幕像素尺寸：世界尺寸恒定，屏幕上随相机缩放成正比。
 */
export function resolveEntityPointScreenSize(cameraZoom, planeUnitsPerPixel) {
    if (!Number.isFinite(cameraZoom) || cameraZoom <= 0) {
        return ENTITY_POINT_SIZE_MIN_PX;
    }
    if (!Number.isFinite(planeUnitsPerPixel) || planeUnitsPerPixel <= 0) {
        return DEFAULT_ENTITY_POINT_SIZE_PX;
    }

    const rawPixels = ENTITY_POINT_WORLD_SIZE / planeUnitsPerPixel;
    return clamp(rawPixels, ENTITY_POINT_SIZE_MIN_PX, ENTITY_POINT_SIZE_MAX_PX);
}
