import test from 'node:test';
import assert from 'node:assert/strict';
import { civicSiteNavigation, civicTownDirectory } from '../../src/components/hud/civicSiteNavigation.js';
import { bindEvents } from '../../src/map-webgl3d/webglSandtableInput.js';

test('civic site drilldown follows current ownership and omits ruined and out-of-region facilities', () => {
    const site = (id, kind, regionId = 'town', ownerFactionId = 'own', status = 'operational') =>
        ({ id, kind, regionId, ownerFactionId, status, hp: 10 });
    const city = site('city-main', 'city');
    city.level = 2;
    const warehouse = site('warehouse', 'material_warehouse');
    const plant = site('plant', 'power_plant');
    const hospital = site('hospital-old', 'hospital', 'town', 'own', 'ruined');
    const foreign = site('foreign', 'hospital', 'town', 'other');
    const distant = site('distant', 'hospital', 'elsewhere');
    const secondary = site('city-2', 'city');
    const sites = Object.fromEntries([city, warehouse, plant, hospital, foreign, distant, secondary].map(row => [row.id, row]));
    assert.equal(civicSiteNavigation(sites, plant, 'own', 'own').town.id, city.id);
    assert.deepEqual(civicSiteNavigation(sites, city, 'own', 'own').facilities.map(row => row.id), ['warehouse', 'plant']);
    assert.deepEqual(civicSiteNavigation(sites, city, 'own', 'other'), { town: null, facilities: [] });
    assert.deepEqual(civicSiteNavigation(sites, foreign, 'own', 'own'), { town: null, facilities: [] });
});

test('right click cancels an active civilian map tool without placing, but orbit, outside release, new tools and pointer cancellation do not', t => {
    const priorWindow = globalThis.window;
    globalThis.window = { addEventListener() {} };
    t.after(() => { if (priorWindow === undefined) delete globalThis.window; else globalThis.window = priorWindow; });
    const cancelled = [], orbits = [], clicks = [];
    const canvas = { style: {}, addEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 90 }) };
    const placement = { toolKey: 'civil-worker-test', placementMode: 'challenge' };
    const runtime = { renderer: { domElement: canvas }, isPixelSandboxMesh: true, state: {
        sandboxEditTool: placement, hoveredPlanePos: [.2, .2],
    }, emitDebug() {}, callbacks: { onCancelSandboxEdit: tool => cancelled.push(tool) },
    handleCanvasClick: (...args) => clicks.push(args), cameraCtrl: { orbitDelta: (dx, dy) => orbits.push([dx,dy]) } };
    bindEvents(runtime);
    const press = (x = 20, y = 25, target = canvas, pointerId = 1) => ({ target, button: 2, clientX: x, clientY: y, pointerId });
    runtime.handlePointerDown(press());
    runtime.handlePointerMove(press(29, 34));
    runtime.handlePointerUp(press(29, 34));
    assert.deepEqual(orbits, [[9,9]]);
    assert.equal(runtime.state.sandboxEditTool, placement);
    runtime.handlePointerDown(press());
    runtime.handlePointerUp(press(20, 25, {}));
    assert.equal(runtime.state.sandboxEditTool, placement);
    runtime.handlePointerDown(press());
    runtime.handlePointerUp(press(20, 25, canvas, 2));
    assert.ok(runtime.dragState);
    runtime.handlePointerCancel(press());
    assert.equal(runtime.dragState, null);
    assert.deepEqual(cancelled, []);
    runtime.handlePointerDown(press());
    const successor = { toolKey:'civil-technician' };
    runtime.state.sandboxEditTool = successor;
    runtime.handlePointerUp(press());
    assert.equal(runtime.state.sandboxEditTool, successor);
    runtime.handlePointerDown(press());
    runtime.handlePointerUp(press());
    assert.equal(runtime.state.sandboxEditTool, null);
    assert.equal(runtime.state.hoveredPlanePos, null);
    assert.deepEqual(cancelled, [successor]);
    assert.deepEqual(clicks, []);
});


test('overview town directory filters to live own cities, puts the capital first, and uses the visible locale', () => {
    const city = (id, regionId, options={}) => ({ id, kind:'city', ownerFactionId:'a', regionId, ...options });
    const sites = [
        city('other','foreign'),
        city('second','own',{ name:'乙城', enName:'After' }),
        city('cap','own',{ isCapital:true, name:'都城', enName:'Capital' }),
        city('ruined','own',{ status:'ruined' }),
        city('withdrawn','own',{ decommission:true }),
        city('nohp','own',{ hp:0 }),
        city('enemy','own',{ ownerFactionId:'b' }),
        { ...city('facility','own'), kind:'hospital' },
    ];
    const model = { worldSites:{byId:Object.fromEntries(sites.map(site=>[site.id,site]))},
        territories:{ own:{owner:'a'}, foreign:{owner:'b'} } };
    assert.deepEqual(civicTownDirectory(model,'a','en').map(c=>[c.id,c.name]), [['cap','Capital'],['second','After']]);
    assert.deepEqual(civicTownDirectory(model,'a','zh').map(c=>c.name), ['都城','乙城']);
    assert.deepEqual(civicTownDirectory(model,null,'zh'), []);
});
