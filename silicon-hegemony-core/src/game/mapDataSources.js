export const APP_BASE_PATH = '/silicon-hegemony';
export const ADMIN_REGIONS_DATA_FILE = 'ne_10m_admin_1_states_provinces.geojson';
export const ADMIN_REGIONS_LOCAL_PATH = `/data/${ADMIN_REGIONS_DATA_FILE}`;
export const ADMIN_REGIONS_REMOTE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson';
export const EARTH_HEX_ATLAS_DIR = '/data/earth-hex';

export function getAdminRegionDataUrls(basePath = APP_BASE_PATH) {
    const normalizedBasePath = normalizeBasePath(basePath);
    const localUrl = `${normalizedBasePath}${ADMIN_REGIONS_LOCAL_PATH}`;

    return [localUrl, ADMIN_REGIONS_REMOTE_URL];
}

export function getEarthHexAtlasUrls(basePath = APP_BASE_PATH) {
    const normalizedBasePath = normalizeBasePath(basePath);
    const root = `${normalizedBasePath}${EARTH_HEX_ATLAS_DIR}`;
    return {
        manifestUrl: `${root}/manifest.json`,
        catalogUrl: `${root}/world-catalog.json`,
        worldMapUrl: `${root}/world-hex-map.json`,
        countriesAtlasUrl: `${root}/countries-hex-atlas.json`,
    };
}

function normalizeBasePath(basePath) {
    if (!basePath || basePath === '/') {
        return '';
    }

    return basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
}
