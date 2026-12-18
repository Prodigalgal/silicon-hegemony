export const CAMERA_DISTANCE_LEGACY_MIN = 1.22;

export const CAMERA_DISTANCE_MIN = 1.12;

export const CAMERA_DISTANCE_MAX = 5.2;

export const CAMERA_DISTANCE_DEFAULT = 2.85;

export const COUNTRY_START_CAMERA_DISTANCE = 1.48;

export const CAMERA_FOV_DEFAULT = 42;

export const CAMERA_FOV_MAX_ZOOM = 30;

export const BUTTON_ZOOM_PERCENT_STEP = 10;

export const WHEEL_ZOOM_PERCENT_STEP = 0.025;

export const PINCH_ZOOM_PERCENT_STEP = 0.08;

export const DEG_TO_RAD = Math.PI / 180;

export const COUNTRY_PAN_LIMIT_MIN_X = 720;

export const COUNTRY_PAN_LIMIT_MIN_Y = 520;

export const COUNTRY_PAN_DEPTH_MIN = 0.42;

export const COUNTRY_SCREEN_ICON_SURFACE_RADIUS = 1.018;

export const CENTER_POINT_PIXEL_SIZE = 3.25;

export const CENTER_POINT_INTERACTING_PIXEL_SIZE = 1.9;

export const TOTAL_WAR_ENTITY_PIXEL_SIZE = 8.4;

export const TOTAL_WAR_CONSTRUCTION_PIXEL_SIZE = 25;

export const TOTAL_WAR_MARCH_RIBBON_WIDTH = 0.009;

export const INTERACTION_BOUNDARY_LOD_DISTANCE_BOOST = 1.45;

export const INTERACTION_BOUNDARY_SEGMENT_STRIDE = 5;

export const WORLD_BOUNDARY_LOD_CAMERA_DISTANCE_FLOOR = 3.6;

export const WORLD_OVERVIEW_TEXTURE_WIDTH = 512;

export const WORLD_OVERVIEW_TEXTURE_HEIGHT = 256;

export const MAP_MODE_TRANSITION_LOD_MS = 260;

export const PERFORMANCE_SAMPLE_INTERVAL_MS = 500;

export const SCREEN_ICON_EDGE_PADDING = 18;

export const CANVAS_DPR = [1, 1.5];

export const CANVAS_GL_OPTIONS = { antialias: true, alpha: false, powerPreference: 'high-performance' };

export const CANVAS_CAMERA_CONFIG = { position: [0, 0, CAMERA_DISTANCE_DEFAULT], fov: CAMERA_FOV_DEFAULT, near: 0.025, far: 20 };

export const SPHERE_GEOMETRY_ARGS = [1, 96, 64];

export const EMPTY_FLOAT32_ARRAY = new Float32Array();

export const EMPTY_GEOMETRY_CACHE = {
    boundaryLods: [],
    boundaryPositions: EMPTY_FLOAT32_ARRAY,
    centerPositions: EMPTY_FLOAT32_ARRAY,
    centerTerritoryIds: [],
    loadStage: 'pending',
    meta: {},
};

export const ACTIVE_TOTAL_WAR_MISSION_STATUSES = new Set(['queued', 'preparing', 'running', 'paused']);

const EMPTY_DESCRIPTOR_ARRAY = Object.freeze([]);

export const EMPTY_TOTAL_WAR_ENTITY_GLYPH_SUMMARY = Object.freeze({
    attacking: 0,
    buildings: 0,
    constructing: 0,
    damaged: 0,
    disabled: 0,
    lowHp: 0,
    moving: 0,
    total: 0,
    units: 0,
    unknown: 0,
    vehicles: 0,
    withMission: 0,
});

export const EMPTY_TOTAL_WAR_CONSTRUCTION_SITE_SUMMARY = Object.freeze({
    byType: Object.freeze({}),
    maxProgress: 0,
    preparing: 0,
    running: 0,
    total: 0,
});

export const EMPTY_TOTAL_WAR_SANDBOX_DESCRIPTORS = Object.freeze({
    combatEffectDescriptors: EMPTY_DESCRIPTOR_ARRAY,
    constructionSiteDescriptors: EMPTY_DESCRIPTOR_ARRAY,
    descriptorVersion: 2,
    entityActionDescriptors: EMPTY_DESCRIPTOR_ARRAY,
    entityDescriptors: EMPTY_DESCRIPTOR_ARRAY,
    marchTrailDescriptors: EMPTY_DESCRIPTOR_ARRAY,
    missionDescriptors: EMPTY_DESCRIPTOR_ARRAY,
});
