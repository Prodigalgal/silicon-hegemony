import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createViewportMetrics,
    percentToZoom,
    pickCampaignRegionAtPlane,
    planeToScreen,
    pointInPolygon,
    screenToPlane,
    zoomToPercent,
} from '../../src/strategic/strategicMapProjection.js';
import { STRATEGIC_MAP_THEMES, getStrategicTheme } from '../../src/strategic/strategicMapThemes.js';
import { generateCampaignMap } from '../../src/game/campaignMap/campaignMapGenerator.js';

test('strategicMapProjection 支持屏幕与战役平面的精确可逆映射', () => {
    const vp = createViewportMetrics(1440, 900, { zoom: 1.5, panX: 42, panY: -18 });
    const [sx, sy] = planeToScreen(0.32, 0.67, vp);
    const [px, py] = screenToPlane(sx, sy, vp);

    assert.ok(Math.abs(px - 0.32) < 1e-6);
    assert.ok(Math.abs(py - 0.67) < 1e-6);
    assert.ok(Math.abs(zoomToPercent(percentToZoom(45)) - 45) <= 1);
});

test('pointInPolygon 与 pickCampaignRegionAtPlane 可准确命中生成的战区多边形', () => {
    assert.equal(pointInPolygon(0.5, 0.5, [[0, 0], [1, 0], [1, 1], [0, 1]]), true);
    assert.equal(pointInPolygon(1.5, 0.5, [[0, 0], [1, 0], [1, 1], [0, 1]]), false);

    const map = generateCampaignMap({ seed: 'PICK-TEST-1', regionCount: 48 });
    const firstRegion = Object.values(map.regionsById)[0];
    const hitId = pickCampaignRegionAtPlane(map, firstRegion.planeX, firstRegion.planeY);
    assert.equal(hitId, firstRegion.id);
});

test('strategicMapThemes 提供纸面参谋军图与暗色沙盘双主题完整配置', () => {
    const paper = getStrategicTheme(STRATEGIC_MAP_THEMES.PAPER_STAFF);
    const dark = getStrategicTheme(STRATEGIC_MAP_THEMES.DARK_OPS);

    assert.equal(paper.key, 'paper_staff');
    assert.equal(dark.key, 'dark_ops');
    assert.notEqual(paper.seaFill, dark.seaFill);
    assert.ok(paper.assaultArrow && dark.assaultArrow);
});
