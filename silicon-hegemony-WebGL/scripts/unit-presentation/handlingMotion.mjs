// Playwright serializes this function. Use a fixed simulation step and an
// independent camera clock so a slow software renderer never drops a pose.
export async function setupHandlingMotion() {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { WebglSandboxConvoysLayer } = await import('/web/map-webgl3d/webglSandboxConvoysLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { getSurfaceConvoyBodyScale } = await import('/core/game/battlefield/battlefieldVehicleBounds.js');
    const { stepConvoyCargoHandling } = await import('/core/game/battlefield/logistics/convoyCargoHandling.js');
    const { ROAD_LOADING, GATE_STANDOFF } = await import('/core/game/battlefield/logistics/roadLoadingLayout.js');
    const { updateUnitStridePhases, updateCargoDoorMotion } = await import('/core/game/battlefield/simulation/physicalMotion.js');
    const { WORLD_UNITS_PER_METRE: metre } = await import('/core/game/physicalScale.js');
    const { SANDTABLE_WIDTH: W, SANDTABLE_DEPTH: H } = await import('/web/map-webgl3d/webglSandtableLayout.js');

    const sim = new BattlefieldSimulation({ capacity: 32, seed: 271 });
    const people = new WebglVoxelUnitsLayer(), traffic = new WebglSandboxConvoysLayer();
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(640, 720);
    const span = 3.12 * metre;
    const camera = new T.OrthographicCamera(-span * 4 / 9, span * 4 / 9, span / 2, -span / 2, 0.001, 30);
    const scene = new T.Scene();
    scene.background = new T.Color(0x243545);
    const light = new T.DirectionalLight(0xffe9c7, 2.1);
    const rim = new T.DirectionalLight(0xc2dcff, 1.31);
    light.position.set(2, 3, 1);
    rim.position.set(-2, 2, -1.6);
    scene.add(people.group, traffic.group, light, rim, new T.HemisphereLight(0xfff7ef, 0xc9d3dc, 1.72));
    const floor = new T.Mesh(new T.PlaneGeometry(28, 28), new T.MeshStandardMaterial({ color: 0x34485a, roughness: 0.97 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.0005;
    const grid = new T.GridHelper(5, 80, 0x4a6377, 0x41586d);
    grid.position.y = -0.0003;
    scene.add(floor, grid);

    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const state = { worldSites: { byId: {} }, campaignMap: {}, factions: { blue: { color: '#578ab1' } } };
    const actors = [0, 3].map((eraIndex, k) => {
        const siteId = 's' + k, x = 0.49 + k * 0.02, y = 0.5;
        const deck = [x, y], dock = [x, y - 3.18 * metre / H];
        const support = k ? 'tailgate' : 'cart', layout = ROAD_LOADING[support];
        const cv = { id: k + 1, eraIndex, mode: 'road', purpose: 'transfer', factionId: 'blue',
            status: 'loading', cargoKind: 'grain', yaw: 0, hp: 100, maxHp: 100, gateProgress: 0 };
        const scale = getSurfaceConvoyBodyScale(cv);
        cv.x = x - layout.lateral * metre / W;
        cv.y = y + (layout.rear * scale + GATE_STANDOFF * metre) / H;
        const u = sim.spawnUnit({ role: R.WORKER, eraIndex, x: dock[0], y: dock[1], factionId: 'blue', exactPosition: true });
        sim.yaw[u] = sim.prevYaw[u] = Math.PI;
        const uid = sim.unitUid[u];
        sim.cargoHandlersBySite.set(siteId, { uid, index: u, factionId: 'blue', convoyId: cv.id, operation: 'loading' });
        const points = { dock, deck, accessYaw: 0, scale, support, vehicle: [cv.x, cv.y] };
        cv.cargoHandling = { points, operation: 'loading', mode: 'road', phase: 'walkToCargo',
            age: 0, unitUid: uid, siteId, moved: 0 };
        sim.convoys.push(cv);
        state.worldSites.byId[siteId] = { id: siteId, status: 'operational', ownerFactionId: 'blue' };
        return { cv, u, siteId, k };
    });

    const stages = { walkToCargo: '接近', lift: '屈膝取箱', carryCargo: '负重行走', place: '放稳松手', complete: '装载完成' };
    const clip = t => Math.max(0, Math.min(1, t));
    const smooth = t => clip(t) ** 2 * (3 - 2 * clip(t));
    const results = [];
    let frame = 0, settled = 0;
    window.renderPose = () => {
        const time = frame / 30;
        while (sim.simTimeSec < time + 1e-7) {
            sim.stepCount++;
            for (const { u, cv, siteId } of actors) {
                sim.prevX[u] = sim.x[u];
                sim.prevY[u] = sim.y[u];
                sim.prevYaw[u] = sim.yaw[u];
                sim.prevStridePhase[u] = sim.stridePhase[u];
                stepConvoyCargoHandling(sim, state, cv, siteId, dt);
                updateCargoDoorMotion(cv, dt);
            }
            updateUnitStridePhases(sim);
            sim.simTimeSec += dt;
        }
        const alpha = clip((time - sim.simTimeSec + dt) / dt);
        sim.accumulatorSec = alpha * dt;
        const settings = { battlefieldSim: sim, enabled: true, detailScale: 3, elapsedSec: time,
            renderDt: 1 / 30, factions: state.factions, sampleSurfaceElev: () => 0 };
        people.sync(settings);
        traffic.sync(settings);
        for (const { u, cv, k } of actors) {
            const h = cv.cargoHandling;
            const label = h.pivot ? '负重转身' : stages[h.phase];
            if (results[k]?.at(-1)?.label !== label) (results[k] ??= []).push({ label, time });
            const x = (sim.prevX[u] + (sim.x[u] - sim.prevX[u]) * alpha - 0.5) * W;
            const z = (sim.prevY[u] + (sim.y[u] - sim.prevY[u]) * alpha - 0.5) * H;
            const cz = z + metre * (-0.19 + 0.51 * smooth((time - 1.45) / 1.36));
            const target = 0.85 * metre, angle = 1.32 + 0.56 * smooth((time - 1.45) / 3.3);
            camera.position.set(x + Math.sin(angle), target + 0.27, cz + Math.cos(angle));
            camera.lookAt(x, target, cz);
            renderer.render(scene, camera);
            const left = k * 640;
            ctx.drawImage(renderer.domElement, left, 0);
            ctx.fillStyle = '#142431';
            ctx.fillRect(left, 0, 640, 70);
            ctx.fillRect(left, 644, 640, 76);
            ctx.font = 'bold 25px Microsoft YaHei, sans-serif';
            ctx.fillStyle = '#f3eee7';
            ctx.fillText(k ? '现代  /  公路货车' : '原始时代  /  木轮马车', 32 + left, 45);
            ctx.font = '21px Microsoft YaHei, sans-serif';
            ctx.fillStyle = '#f1c672';
            ctx.fillText(label, 32 + left, 691);
            ctx.font = '21px Consolas, monospace';
            ctx.fillStyle = '#c6dce9';
            ctx.fillText(time.toFixed(2) + ' s', 506 + left, 691);
            ctx.fillStyle = '#5f8d9c';
            ctx.fillRect(left, 644, 640 * (h.phase === 'complete' ? 1 : clip(time / 7.3)), 3);
        }
        ctx.fillStyle = '#7893a3';
        ctx.fillRect(639, 0, 2, 720);
        frame++;
        if (actors.every(a => a.cv.cargoHandling.phase === 'complete' && a.cv.cargoHandling.moved === 1)) settled++;
        return { photo: film.toDataURL('image/jpeg', 0.94).split(',')[1], done: settled > 20, results, frame };
    };
}
