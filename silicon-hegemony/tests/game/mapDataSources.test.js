import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    ADMIN_REGIONS_REMOTE_URL,
    getAdminRegionDataUrls,
} from '../../src/game/mapDataSources.js';

describe('mapDataSources', () => {
    it('builds basePath-aware local map data url before remote fallback', () => {
        const urls = getAdminRegionDataUrls('/silicon-hegemony/');

        assert.equal(urls[0], '/silicon-hegemony/data/ne_10m_admin_1_states_provinces.geojson');
        assert.equal(urls[1], ADMIN_REGIONS_REMOTE_URL);
    });

    it('supports root deployments without double slashes', () => {
        const urls = getAdminRegionDataUrls('/');

        assert.equal(urls[0], '/data/ne_10m_admin_1_states_provinces.geojson');
    });
});
