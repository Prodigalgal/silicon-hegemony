import test from 'node:test';
import assert from 'node:assert/strict';
import { METRES_PER_WORLD_UNIT as M, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../src/game/physicalScale.js';
import { BATTLEFIELD_STEP_DT as dt } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getRoadConvoySweptBody } from '../../src/game/battlefield/battlefieldVehicleBounds.js';
import { getSiteNavigation, firstSiteAlongRoute } from '../../src/game/battlefield/navigation/siteNavigation.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getConvoyDriveProfile } from '../../src/game/battlefield/simulation/groundVehicleMotion.js';
import { stepRoadConvoyRoute } from '../../src/game/battlefield/logistics/convoyRoadMotion.js';
import { roadTransportSpeed } from '../../src/game/battlefield/logistics/roadTroopProfiles.js';

const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
const state = { campaignMap: { regionsById: { home }, adjacencyById: {} }, worldSites: { byId: {} } };

function runCart(eraIndex, options, east = false, speedFactor = 1) {
    const goal = east ? [0.5 + 60 / (W * M), 0.5] : [0.5, 0.5 + 60 / (H * M)];
    const c = { mode: 'road', eraIndex, status: 'enroute', x: 0.5, y: 0.5, yaw: east ? Math.PI / 2 : 0,
        waypoints: [[0.5, 0.5], goal], waypointIdx: 1, speed: roadTransportSpeed(eraIndex), ...options };
    let peak = 0, first = 0;
    for (let step = 0; step < 2000; step++) {
        const { x, y } = c;
        const result = stepRoadConvoyRoute(state, c, dt, { speedFactor });
        const velocity = Math.hypot((c.x - x) * W, (c.y - y) * H) * M / dt;
        peak = Math.max(peak, velocity);
        if (step === 19) first = velocity;
        if (result === 'arrived') {
            assert.equal(Math.hypot(c.vx, c.vy), 0);
            assert.ok(Math.hypot((goal[0] - c.x) * W, (goal[1] - c.y) * H) * M <= 1.21);
            return { peak, first, seconds: step * dt };
        }
        assert.equal(result, 'moving');
    }
    assert.fail('cart did not arrive');
}

test('60 m cart journeys respect era, payload, normalized map axes and old save limits', t => {
    for (const [era, pace, legacy] of [[0, 3.1, 0.0054], [1, 4.3, 0.0062]]) {
        const empty = runCart(era, { status: 'returning', cargoScale: 1 });
        const full = runCart(era, { cargoScale: 1 }, true);
        const passengers = runCart(era, { purpose: 'road_troops', carriedUnitIndices: [3, 7] });
        const old = runCart(era, { speed: legacy, cargoScale: 1 });
        assert.ok(Math.abs(empty.peak - pace) < 1e-6 && Math.abs(full.peak - pace / 1.2) < 1e-6);
        assert.ok(full.peak < passengers.peak && passengers.peak < empty.peak);
        assert.ok(full.first < empty.first && full.seconds > empty.seconds);
        assert.ok(Math.abs(old.peak - full.peak) < 1e-6);
        assert.ok(Math.abs(runCart(era, { speed: legacy }, true, 0.35).peak - pace * 0.35) < 1e-6);
        assert.ok(Math.abs(runCart(era, { speed: roadTransportSpeed(era) / 2 }).peak - pace / 2) < 1e-6);
        t.diagnostic('era ' + era + ' empty / loaded seconds: ' + empty.seconds.toFixed(2) + ' / ' + full.seconds.toFixed(2));
    }
});

test('the cart recovers braking, cornering and reverse limits as soon as freight is off the bed', () => {
    const convoy = { eraIndex: 1, status: 'unloading', cargoScale: 1 };
    const loaded = getConvoyDriveProfile(convoy);
    convoy.cargoHandling = { phase: 'lift', transfer: {} };
    const empty = getConvoyDriveProfile(convoy);
    for (const key of ['brake', 'grip', 'reverse', 'acceleration', 'speedLimit']) assert.ok(empty[key] > loaded[key]);
    assert.equal(getConvoyDriveProfile({ eraIndex: 2 }).speedLimit, undefined);
});

test('a loaded cart backs toward a nearby detour only when the departure bay is tight', () => {
    const east = metres => 0.5 + metres / (W * M);
    for (const tight of [true, false]) {
        const granary = { id: 'granary', kind: WORLD_SITE_KINDS.GRANARY, modelYaw: 0,
            planeX: east(18), planeY: 0.5 + 5 / (H * M) };
        const byId = { granary };
        if (tight) byId.barn = { ...granary, id: 'barn', planeX: east(-14), planeY: 0.5 };
        const yard = { ...state, worldSites: { byId } };
        const sites = getSiteNavigation(yard, true);
        const c = { mode: 'road', eraIndex: 1, status: 'enroute', cargoScale: 1, speed: roadTransportSpeed(1),
            x: 0.5, y: 0.5, yaw: -Math.PI / 2, waypointIdx: 1,
            waypoints: [[0.5, 0.5], [east(30), 0.5], [east(60), 0.5]] };
        const body = getRoadConvoySweptBody(c);
        let result = 'moving';
        for (let step = 0; step < 60 / dt && result === 'moving'; step++) {
            result = stepRoadConvoyRoute(yard, c, dt);
            if (step === 0) assert.ok(tight ? c.vx > 0 : c.vx < 0);
            for (const offset of body.centers) {
                const x = c.x + Math.sin(c.yaw) * offset / W;
                const y = c.y + Math.cos(c.yaw) * offset / H;
                assert.equal(firstSiteAlongRoute(sites, x, y, x, y, body.radius), null);
            }
        }
        assert.equal(result, 'arrived');
    }
});
