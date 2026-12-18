// Film the same movement functions and instanced meshes used in the game.
// The camera follows each subject, with metre marks fixed to the ground.
export async function setupPaceMotion(name) {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { WebglSandboxConvoysLayer } = await import('/web/map-webgl3d/webglSandboxConvoysLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt, SOCIETY_TASK_STATES: Task }
        = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { updateUnitStridePhases, updateRoadVehicleMotion } = await import('/core/game/battlefield/simulation/physicalMotion.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H } = await import('/core/game/physicalScale.js');
    const { movementSpeedMetres } = await import('/core/game/battlefield/unitLocomotion.js');
    const { steerUnitToward } = await import('/core/game/battlefield/society/societyLocalMovement.js');
    const { stepUnitBlackboardDecay } = await import('/core/game/battlefield/simulation/battlefieldTargeting.js');
    const { stepRoadConvoyRoute } = await import('/core/game/battlefield/logistics/convoyRoadMotion.js');
    const { roadTransportSpeed } = await import('/core/game/battlefield/logistics/roadTroopProfiles.js');
    const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
    const state = { campaignMap: { regionsById: { home }, adjacencyById: {} }, worldSites: { byId: {} },
        factions: { blue: { id: 'blue', color: '#5691b7', era: { index: 0 } } } };
    const cart = name === 'rough';
    const scene = new T.Scene();
    scene.background = new T.Color(0x374d52);
    const layer = cart ? new WebglSandboxConvoysLayer() : new WebglVoxelUnitsLayer();
    const light = new T.DirectionalLight(0xffefd3, 2.25);
    const rim = new T.DirectionalLight(0xd9ebff, 1.15);
    light.position.set(-1.3, 3, 1.8);
    rim.position.set(2, 2, -3);
    scene.add(layer.group, light, rim, new T.HemisphereLight(0xfff7ef, 0xc4cfdc, 1.8));
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    const width = cart ? 1280 : 640, height = cart ? 720 : 360;
    renderer.setSize(width, height);
    const half = m * (cart ? 1.94 : 1.55);
    const camera = new T.OrthographicCamera(-half * 16 / 9, half * 16 / 9, half, -half, 0.001, 24);
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const mound = (x, z) => cart ? 0.04 * z
        + 0.19 * Math.exp(-(((x + 0.78) / 0.5) ** 2 + ((z - 2.35) / 0.63) ** 2))
        - 0.10 * Math.exp(-(((z - 4.9 - x * 0.72) / 0.48) ** 2))
        + 0.12 * Math.exp(-(((x - 0.25) / 0.52) ** 2 + ((z - 7.95) / 0.56) ** 2)) : 0;
    const ground = (x, y) => m * mound((x - 0.5) * W / m, (y - 0.5) * H / m);
    const road = new T.PlaneGeometry(16 * m, 42 * m, cart ? 160 : 2, cart ? 420 : 2)
        .rotateX(-Math.PI / 2).translate(0, 0, 13 * m);
    const vertices = road.attributes.position;
    const colors = [];
    for (let i = 0; i < vertices.count; i++) {
        const x = vertices.getX(i) / m, z = vertices.getZ(i) / m;
        const y = mound(x, z);
        vertices.setY(i, m * y);
        const col = new T.Color(cart ? 0x776e59 : 0x415961);
        if (cart) col.lerp(new T.Color(0xb49362), Math.min(1, Math.abs(y - 0.04 * z) * 8));
        colors.push(col.r, col.g, col.b);
    }
    road.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    road.computeVertexNormals();
    const bed = new T.Mesh(road, new T.MeshStandardMaterial({ vertexColors: true, flatShading: true }));
    scene.add(bed);
    // A soft contact shadow follows the same surface as the wheels and feet.
    const shade = document.createElement('canvas');
    shade.width = shade.height = 128;
    const brush = shade.getContext('2d');
    const falloff = brush.createRadialGradient(64, 64, 0, 64, 64, 64);
    falloff.addColorStop(0, 'rgba(15, 21, 30, .62)');
    falloff.addColorStop(1, 'rgba(15, 21, 30, 0)');
    brush.fillStyle = falloff;
    brush.fillRect(0, 0, 128, 128);
    const shadowMaterial = new T.MeshBasicMaterial({ map: new T.CanvasTexture(shade), transparent: true, depthWrite: false });
    const shadows = (cart ? [[0, -0.38, 2.8, 2.9], [0, 1.65, 1.52, 2.7], [-0.79, -0.47, 0.53, 0.91],
        [0.79, -0.47, 0.53, 0.91]] : [[0, 0, 1.05, 1.95]]).map(([x, offset, w, d]) => {
        const patch = new T.PlaneGeometry(w * m, d * m, 22, 28).rotateX(-Math.PI / 2);
        const mesh = new T.Mesh(patch, shadowMaterial);
        scene.add(mesh);
        const pos = patch.attributes.position;
        return z => {
            mesh.position.set(x * m, 0, z + offset * m);
            for (let i = 0; i < pos.count; i++) pos.setY(i, m * (0.005 + mound(
                (pos.getX(i) + mesh.position.x) / m, (pos.getZ(i) + mesh.position.z) / m)));
            pos.needsUpdate = true;
        };
    });
    const tick = new T.MeshStandardMaterial({ color: 0xd4d0b5 });
    for (let i = -5; i < 31; i++) for (const side of [-1, 1]) {
        const x = side * (cart ? 1.68 : 0.75);
        const mark = new T.Mesh(new T.BoxGeometry((i % 5 ? 0.16 : 0.42) * m, m * 0.012, m * 0.07), tick);
        mark.position.set(x * m, mound(x, i) * m, i * m);
        scene.add(mark);
    }
    const tracks = (cart ? [['木轮马车', 0, 0, 12]] : [
        ['闲逛', Task.IDLE, 0, 50], ['去取料', Task.WORKER_FETCH_MAT, 0, 50],
        ['疲劳后取料', Task.WORKER_FETCH_MAT, 1, 50], ['紧急避险', Task.CIV_FLEE_REFUGE, 0, 14],
    ]).map(([label, task, fatigue, distance]) => {
        const sim = new BattlefieldSimulation({ seed: 88, capacity: 32 });
        const goal = 0.5 + distance * m / H;
        const u = cart ? null : sim.spawnUnit({ factionId: 'blue', role: R.WORKER, eraIndex: 0,
            x: 0.5, y: 0.5, exactPosition: true, campaignMap: state.campaignMap });
        const c = { id: 7, mode: 'road', factionId: 'blue', cargoKind: 'grain', cargoScale: 1,
            eraIndex: 0, x: 0.5, y: 0.5, yaw: 0, status: 'enroute', speed: roadTransportSpeed(0),
            waypoints: [[0.5, 0.5], [0.5, goal]], waypointIdx: 1 };
        if (cart) sim.convoys.push(c);
        else {
            sim.fatigue[u] = fatigue;
            sim.taskState[u] = task;
            sim.yaw[u] = 0;
        }
        sim._rebuildSpatialHash(true);
        sim._syncSiteSpatialCache(state);
        return { label, sim, u, c, goal, peak: 0 };
    });
    let frame = 0;
    window.renderPose = () => {
        const time = frame / 30;
        tracks.forEach(track => {
            const { sim, u, c, goal } = track;
            while (sim.simTimeSec <= time + 1e-7) {
                sim.stepCount++;
                if (cart) {
                    Object.assign(c, { prevX: c.x, prevY: c.y, prevYaw: c.yaw });
                    if (stepRoadConvoyRoute(state, c, dt) === 'arrived') c.status = 'unloading';
                    updateRoadVehicleMotion(c, dt);
                } else {
                    sim.prevX[u] = sim.x[u];
                    sim.prevY[u] = sim.y[u];
                    sim.prevYaw[u] = sim.yaw[u];
                    sim.prevStridePhase[u] = sim.stridePhase[u];
                    stepUnitBlackboardDecay(sim, dt);
                    steerUnitToward(sim, u, 0.5, goal, 0.006, dt, () => true, [1], 1, 1, null, 0.0001);
                    updateUnitStridePhases(sim);
                }
                sim.simTimeSec += dt;
            }
            sim.accumulatorSec = Math.max(0, dt + time - sim.simTimeSec);
            const alpha = sim.accumulatorSec / dt;
            const prev = cart ? c.prevY : sim.prevY[u], now = cart ? c.y : sim.y[u];
            const z = (prev + (now - prev) * alpha - 0.5) * H;
            for (const setShadow of shadows) setShadow(z);
            const speed = cart ? movementSpeedMetres(c.vx, c.vy) : movementSpeedMetres(sim.vx[u], sim.vy[u]);
            track.peak = Math.max(track.peak, speed);
            track.position = z / m;
            layer.sync({ battlefieldSim: sim, factions: state.factions, enabled: true, detailScale: 3,
                elapsedSec: time, renderDt: 1 / 30, sampleSurfaceElev: ground });
            const aim = new T.Vector3(0, (0.84 + mound(0, z / m)) * m, z + m * (cart ? 0.57 : 0.34));
            const az = cart ? 0.43 * Math.sin(0.94 * time - 0.8) : 0.20;
            camera.position.set(-Math.cos(az), aim.y + (cart ? 0.31 : 0.17), aim.z + Math.sin(az));
            camera.lookAt(aim);
            renderer.render(scene, camera);
            const index = tracks.indexOf(track);
            ctx.save();
            ctx.translate((index % 2) * width, Math.floor(index / 2) * height);
            ctx.drawImage(renderer.domElement, 0, 0);
            ctx.fillStyle = '#11202e';
            ctx.fillRect(0, 0, width, cart ? 62 : 45);
            ctx.font = 'bold ' + (cart ? 26 : 19) + 'px Microsoft YaHei, sans-serif';
            ctx.fillStyle = '#f0efe3';
            const stage = speed === 0 ? '坡上停车' : z / m < 1.6 ? '满载起步' : z / m < 3.6 ? '单轮越坎' :
                z / m < 6.2 ? '斜穿车辙' : z / m < 8.4 ? '马蹄过坡' : '靠站减速';
            ctx.fillText(cart ? '木轮马车    /    ' + stage : track.label + '    /    疲劳 ' + Math.round(100 * sim.fatigue[u]) + '%',
                19, cart ? 41 : 30);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#f8cf7c';
            ctx.font = (cart ? 26 : 19) + 'px Consolas, monospace';
            ctx.fillText((z / m).toFixed(2) + ' m     ' + speed.toFixed(2) + ' m/s', width - 20, cart ? 41 : 30);
            ctx.restore();
        });
        if (!cart) { ctx.fillStyle = '#11202e'; ctx.fillRect(638, 0, 4, 720); }
        frame++;
        return { photo: film.toDataURL('image/jpeg', 0.95).split(',')[1], done: frame >= (cart ? 270 : 165), frame,
            results: tracks.map(({ label, peak, position }) => ({ label, peak, position })) };
    };
}
