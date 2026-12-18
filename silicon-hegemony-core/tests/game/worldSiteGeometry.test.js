import assert from 'node:assert/strict';
import test from 'node:test';
import {
    SANDTABLE_WORLD_H,
    SANDTABLE_WORLD_W,
    WORLD_SITE_KINDS,
    findHoveredWorldSite,
} from '../../src/game/sovereignty/worldSiteCatalog.js';
import {
    getSiteFootprint,
    getSiteFootprintWorkPoint,
    makeRectangularFootprint,
    resolveSiteFootprintContact,
    segmentSiteFootprintHit,
    siteFootprintDistance,
    siteFootprintsOverlap,
} from '../../src/game/sovereignty/worldSiteGeometry.js';
import { findNonOverlappingSiteSpot, isSitePlacementValidOnTerrain } from '../../src/game/sovereignty/worldSites.js';

function projectSitePoint(footprint, x, z) {
    return [
        footprint.x + (footprint.cos * x + footprint.sin * z) / SANDTABLE_WORLD_W,
        footprint.y + (-footprint.sin * x + footprint.cos * z) / SANDTABLE_WORLD_H,
    ];
}

test('旋转码头的伸出部分同时参与点击、碰撞、弹道和选址，空白墙角可通行', () => {
    const dock = {
        id: 'dock-rotation',
        kind: WORLD_SITE_KINDS.NAVAL_BASE,
        planeX: 0.5,
        planeY: 0.5,
        waterYaw: Math.PI / 2,
        level: 3,
    };
    const footprint = getSiteFootprint(dock);
    const pier = [0.5, 0.5 - 0.94 / SANDTABLE_WORLD_H];
    const beyondPier = getSiteFootprintWorkPoint(footprint, -Math.PI / 2, 0.35);
    const coast = [0.5, 0.5 + 0.25 / SANDTABLE_WORLD_H];
    assert.equal(findHoveredWorldSite({ byId: { [dock.id]: dock } }, ...pier, { extraMarginWorld: 0 }), dock);
    assert.equal(findHoveredWorldSite({ byId: { [dock.id]: dock } }, ...beyondPier, { extraMarginWorld: 0 }), null);
    assert.ok(siteFootprintDistance(footprint, ...beyondPier) > 0.3);

    const first = segmentSiteFootprintHit(footprint, ...beyondPier, ...coast);
    assert.ok(first > 0 && first < 1);
    const impact = beyondPier.map((point, index) => point + first * (coast[index] - point));
    assert.ok(siteFootprintDistance(footprint, ...impact) < 1e-7);
    const contact = {};
    assert.equal(resolveSiteFootprintContact(footprint, ...pier, 0.06, contact), true);
    assert.ok(contact.depth > 0.06);
    assert.equal(resolveSiteFootprintContact(footprint, ...beyondPier, 0.06, contact), false);

    const placement = {
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        desiredX: pier[0],
        desiredY: pier[1],
        existingSites: [dock],
        requireOwnership: false,
        maxRingWorld: 0,
    };
    assert.equal(findNonOverlappingSiteSpot({}, placement), null);
    const free = findNonOverlappingSiteSpot({}, { ...placement, desiredY: 0.55 });
    assert.deepEqual(free, [0.5, 0.55]);
    const candidate = getSiteFootprint({ kind: placement.kind, planeX: free[0], planeY: free[1] });
    assert.equal(siteFootprintsOverlap(footprint, candidate), false);

    const capital = getSiteFootprint({
        id: 'capital-octagon',
        kind: WORLD_SITE_KINDS.CITY,
        isCapital: true,
        planeX: 0.5,
        planeY: 0.5,
    });
    const emptyCorner = projectSitePoint(capital, capital.scale * 1.02, capital.scale * 1.02);
    assert.ok(siteFootprintDistance(capital, ...emptyCorner) > 0.2);
    assert.equal(resolveSiteFootprintContact(capital, ...emptyCorner, 0.05, contact), false);
});

test('围墙工作点按当前时代、密度和旋转始终落在真实轮廓外侧', () => {
    const city = {
        id: 'capital-work-boundary',
        kind: WORLD_SITE_KINDS.CITY,
        isCapital: true,
        level: 4,
        planeX: 0.55,
        planeY: 0.47,
    };
    const clearance = 0.17;
    for (const eraIndex of [0, 1, 2, 3, 4]) {
        const regular = getSiteFootprint(city, { eraIndex });
        const dense = getSiteFootprint(city, { eraIndex, campaignMap: { regionCount: 262 } });
        assert.equal(dense.radius, regular.radius);
        for (const footprint of [regular, dense]) {
            for (let angle = 0; angle < 2 * Math.PI; angle += 0.41) {
                const point = getSiteFootprintWorkPoint(footprint, angle, clearance);
                assert.ok(Math.abs(siteFootprintDistance(footprint, ...point) - clearance) < 1e-8);
            }
        }
    }
});

test('地形校验允许码头栈桥入水，也会拒绝伸进岩体的外沿', () => {
    const width = SANDTABLE_WORLD_W;
    const height = SANDTABLE_WORLD_H;
    const raster = {
        width,
        height,
        hasSea: true,
        regionGrid: new Int16Array(width * height),
        mountainMask: new Uint8Array(width * height),
        seaDist: new Uint8Array(width * height).fill(1),
    };
    const dock = { kind: WORLD_SITE_KINDS.NAVAL_BASE, planeX: 0.5, planeY: 0.5, waterYaw: 0, level: 3 };
    const footprint = getSiteFootprint(dock);
    const pierCell = Math.floor(dock.planeY * height) * width + Math.floor(dock.planeX * width) + 1;
    raster.regionGrid[pierCell] = -1;
    const options = { footprint, requireWaterfrontForNaval: true };
    assert.equal(isSitePlacementValidOnTerrain(raster, dock.planeX, dock.planeY, dock.kind, options), true);
    raster.mountainMask[pierCell] = 1;
    assert.equal(isSitePlacementValidOnTerrain(raster, dock.planeX, dock.planeY, dock.kind, options), false);
});

test('山脚禁建按完整占地和地基检查，放宽海岸或码头选址时仍然生效', () => {
    const width = SANDTABLE_WORLD_W;
    const height = SANDTABLE_WORLD_H;
    const raster = { width, height, regionGrid: new Int16Array(width * height),
        mountainDist: new Int16Array(width * height).fill(999) };
    const x = (100 + 0.5) / width;
    const y = (60 + 0.5) / height;
    const testAt = (kind, options) => isSitePlacementValidOnTerrain(raster, x, y, kind, {
        footprint: makeRectangularFootprint(x, y, 1.8, 1.5, 0), ...options,
    });
    assert.equal(testAt(WORLD_SITE_KINDS.MOTOR_POOL, {}), true);
    raster.mountainDist[60 * width + 101] = 2;
    assert.equal(raster.mountainDist[60 * width + 100], 999);
    assert.equal(testAt(WORLD_SITE_KINDS.MOTOR_POOL, { allowRelaxedCoast: true }), false);
    assert.equal(testAt(WORLD_SITE_KINDS.NAVAL_BASE, { allowRelaxedCoast: true }), false);
});
