import assert from 'node:assert/strict';
import test from 'node:test';
import { computeAirbaseRunwayPlan, measurePointOnAirbaseRunway } from '../../src/game/battlefield/aviation/airbaseRunwayGeometry.js';
import { deliverConstructionCargo, planFieldConvoyCargo, reserveFieldConvoyCargo } from '../../src/game/battlefield/logistics/fieldConvoyCargo.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { applyConstructionLabor } from '../../src/game/sovereignty/siteConstructionWork.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { getAirfieldRunwayFootprint, siteFootprintOverlapsCell } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';

function createMap() {
    return buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        mapSeed: 'LEGACY-ROTATION-AUDIT', archetype: 'coastal_rim',
    });
}

test('指定山脚坐标不能下单建造，资金和站点列表保持原样', () => {
    const state = createMap();
    const raster = getBaseMapRaster(state.campaignMap);
    const cell = raster.mountainDist.findIndex((distance, index) => (
        distance === 1 && raster.regionGrid[index] >= 0 && !raster.mountainMask[index]
    ));
    assert.ok(cell >= 0);
    const factionId = 'faction_1';
    const money = state.factions[factionId].money;
    const count = Object.keys(state.worldSites.byId).length;
    const result = constructWorldSiteAtPoint(state, {
        factionId, kind: 'motor_pool', ignoreOwnership: true,
        planeX: (cell % raster.width + 0.5) / raster.width,
        planeY: (Math.floor(cell / raster.width) + 0.5) / raster.height,
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /山脚/);
    assert.equal(state.factions[factionId].money, money);
    assert.equal(Object.keys(state.worldSites.byId).length, count);
});

test('长跑道完全落在陆地上，保留用地，起飞和着陆都使用同一个实际跑道轮廓', () => {
    const state = createMap();
    const airport = Object.values(state.worldSites.byId).find((site) => site.runway?.length >= 8);
    assert.ok(airport);
    assert.equal(airport.runway.width, 28 / 16);
    const { campaignMap } = state;
    const footprint = getAirfieldRunwayFootprint(airport);
    const raster = getBaseMapRaster(campaignMap);
    for (let y = 0; y < raster.height; y += 1) {
        for (let x = 0; x < raster.width; x += 1) {
            if (!siteFootprintOverlapsCell(footprint, (x + 0.5) / raster.width, (y + 0.5) / raster.height,
                84 / raster.width, 52.5 / raster.height)) continue;
            const cell = y * raster.width + x;
            assert.ok(raster.regionGrid[cell] >= 0 && !raster.mountainMask[cell]);
        }
    }
    assert.equal(findNonOverlappingSiteSpot(state, {
        factionId: airport.ownerFactionId, kind: 'residential_block', desiredX: footprint.x, desiredY: footprint.y,
        requireOwnership: false, maxRingWorld: 0, existingSites: [airport],
    }), null);
    for (const forTakeoff of [true, false]) {
        const plan = computeAirbaseRunwayPlan(airport, campaignMap, 0.5, 0.5, { forTakeoff });
        for (const point of [plan.startPt, plan.touchdownPt, plan.rolloutStopPt]) {
            const measurement = measurePointOnAirbaseRunway(airport, campaignMap, ...point);
            assert.ok(measurement.onRunwayTarmac && measurement.lateralWorld < 1e-8);
        }
        if (forTakeoff) assert.ok(plan.rotationProgress > 0.5);
    }
});

test('缺一种材料无法发完整施工货，混合货按配方扣库存并允许相应工时', () => {
    const state = createMap();
    const factionId = 'faction_1';
    const regionId = Object.values(state.territories).find((region) => region.owner === factionId).id;
    const settlements = () => state.totalWarSandbox.settlements;
    const stock = () => settlements().byId[settlements().byTerritoryId[regionId]].storage;
    const quarry = getSiteConstructionPlan('quarry', 3);
    const plant = getSiteConstructionPlan('tank_factory', 3);
    assert.ok(plant.constructionLaborSeconds > quarry.constructionLaborSeconds * 3);
    assert.notDeepEqual(plant.constructionRecipe, quarry.constructionRecipe);
    const site = { ...plant, id: 'mixed-cargo', kind: 'tank_factory', ownerFactionId: factionId,
        regionId, status: 'constructing', buildProgress: 0.08, materialsDelivered: 0 };
    state.worldSites.byId[site.id] = site;
    for (const [resource, amount] of Object.entries(plant.constructionRecipe)) stock()[resource] = amount;
    stock().machine_parts = 0;
    assert.equal(planFieldConvoyCargo(state, factionId, regionId, 'construction', 1, site), null);
    assert.equal(applyConstructionLabor(site, 1, 1), 0);
    stock().machine_parts = plant.constructionRecipe.machine_parts;
    const fieldCargo = planFieldConvoyCargo(state, factionId, regionId, 'construction', 1, site);
    const convoy = { factionId, fieldCargo };
    assert.deepEqual(fieldCargo.cargo, plant.constructionRecipe);
    assert.equal(reserveFieldConvoyCargo(state, convoy), true);
    assert.equal(reserveFieldConvoyCargo(state, convoy), true);
    for (const resource of Object.keys(fieldCargo.cargo)) assert.equal(stock()[resource], 0);
    deliverConstructionCargo({ railCorridors: [], summaryRevision: 0 }, state, {
        factionId, targetSiteId: site.id, amount: fieldCargo.amount, cargo: fieldCargo.cargo,
    });
    assert.equal(site.materialsDelivered, 1);
    assert.equal(site.materialsStockUsed, fieldCargo.amount);
    assert.ok(applyConstructionLabor(site, 1, 2) > 0);
    assert.equal(site.status, 'constructing');
});
