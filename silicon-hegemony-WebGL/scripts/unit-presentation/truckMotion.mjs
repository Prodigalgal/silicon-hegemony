// The camera follows one real driver, one vehicle and their fixed-step simulation.
// Terrain geometry and the six tyre probes sample the same world-space bump.
export async function setupTruckMotion() {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { WebglSandboxConvoysLayer } = await import('/web/map-webgl3d/webglSandboxConvoysLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { stepEquipmentCrews } = await import('/core/game/battlefield/simulation/equipmentCrew.js');
    const { assignTransportCrew, waitForTransportCrew } = await import('/core/game/battlefield/logistics/transportCrew.js');
    const { updateRoadVehicleMotion, updateUnitStridePhases } = await import('/core/game/battlefield/simulation/physicalMotion.js');
    const { getConvoyDriveProfile, getRoadConvoyWheelbase, groundSpeedToPlane, integrateGroundDrive }
        = await import('/core/game/battlefield/simulation/groundVehicleMotion.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H } = await import('/core/game/physicalScale.js');
    const sim = new BattlefieldSimulation({ seed: 121, capacity: 32 });
    const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
    const campaignMap = { regionsById: { home }, adjacencyById: {} };
    const state = { campaignMap, worldSites: { byId: {} }, factions: { blue: { id: 'blue', color: '#5887ac', era: { index: 3 } } } };
    const u = sim.spawnUnit({ role: R.CIVILIAN, factionId: 'blue', eraIndex: 3,
        x: 0.5 - 3.4 * m / W, y: 0.5 - 0.2 * m / H, exactPosition: true, campaignMap });
    sim._rebuildSpatialHash();
    sim._syncSiteSpatialCache(state);
    const c = { id: 7, mode: 'road', factionId: 'blue', factionIdx: sim.factionIdx[u], phase: 0, status: 'enroute',
        eraIndex: 3, x: 0.5, y: 0.5, yaw: 0, speed: 0, cargoKind: 'grain', cargoScale: 1 };
    sim.convoys.push(c);
    assignTransportCrew(sim, c, true, null);
    const driver = sim.equipmentCrews.get(c.crewKey);
    const traffic = new WebglSandboxConvoysLayer(), people = new WebglVoxelUnitsLayer();
    const scene = new T.Scene();
    const light = new T.DirectionalLight(0xffefd3, 2.14);
    const rim = new T.DirectionalLight(0xd9ebff, 1.18);
    light.position.set(-2, 4, 1);
    rim.position.set(4, 2, -3);
    scene.add(traffic.group, people.group, light, rim, new T.HemisphereLight(0xfff7ef, 0xc4cfdc, 1.85));
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1280, 720);
    const camera = new T.OrthographicCamera(-16 / 9, 16 / 9, 1, -1, 0.001, 24);
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const bump = (x, z) => 0.135 * m * Math.exp(-(((x / m + 1.136) / 0.44) ** 2 + ((z / m - 4.35) / 0.51) ** 2));
    const ground = (x, y) => bump((x - 0.5) * W, (y - 0.5) * H);
    const deck = new T.PlaneGeometry(80 * m, 80 * m).rotateX(-Math.PI / 2);
    scene.add(new T.Mesh(deck, new T.MeshStandardMaterial({ color: 0x485b62 })));
    const patch = new T.PlaneGeometry(2.4 * m, 2.6 * m, 48, 52).rotateX(-Math.PI / 2).translate(-1.136 * m, 0, 4.35 * m);
    const pts = patch.attributes.position;
    for (let i = 0; i < pts.count; i++) pts.setY(i, bump(pts.getX(i), pts.getZ(i)) + 0.00001);
    patch.computeVertexNormals();
    scene.add(new T.Mesh(patch, new T.MeshStandardMaterial({ color: 0x857760, flatShading: true })));
    const grid = new T.GridHelper(64 * m, 64, 0x71828a, 0x536a75);
    grid.position.y = 0.00003;
    scene.add(grid);
    const line = new T.MeshStandardMaterial({ color: 0xeee3ce });
    for (let i = -6; i <= 30; i++) {
        const mark = new T.Mesh(new T.BoxGeometry(m * 0.11, m * 0.01, m * 0.58), line);
        mark.position.set(-2.7 * m, 0, i * m);
        scene.add(mark);
    }
    const shadeMap = document.createElement('canvas');
    shadeMap.width = shadeMap.height = 128;
    const brush = shadeMap.getContext('2d');
    brush.filter = 'blur(9px)';
    brush.fillStyle = '#182434';
    brush.fillRect(18, 16, 92, 96);
    const shade = new T.Mesh(new T.PlaneGeometry(3.45 * m, 7.4 * m).rotateX(-Math.PI / 2),
        new T.MeshBasicMaterial({ map: new T.CanvasTexture(shadeMap), transparent: true, opacity: 0.56 }));
    scene.add(shade);
    const marks = [], rig = traffic._truckMotionAttr;
    const clip = t => Math.min(1, Math.max(0, t));
    let frame = 0, start = Infinity, speed = 0, peak = 0;
    window.renderPose = () => {
        const time = frame / 30;
        while (sim.simTimeSec <= time + 1e-7) {
            sim.stepCount++;
            sim.prevStridePhase[u] = sim.stridePhase[u];
            sim.prevX[u] = sim.x[u];
            sim.prevY[u] = sim.y[u];
            sim.prevYaw[u] = sim.yaw[u];
            c.prevX = c.x;
            c.prevY = c.y;
            c.prevYaw = c.yaw;
            stepEquipmentCrews(sim, state, dt);
            if (!waitForTransportCrew(sim, state, c)) {
                if (!Number.isFinite(start)) start = sim.simTimeSec;
                const elapsed = sim.simTimeSec - start;
                const desired = elapsed < 4.28 ? 4.35 : elapsed > 5.95 ? -1.4 : 0;
                const [vx, vy] = groundSpeedToPlane(desired, c.yaw);
                const drive = getConvoyDriveProfile(c);
                const motion = integrateGroundDrive({ ...c, speed, dt, vx, vy, drive, wheelbase: getRoadConvoyWheelbase(c),
                    steeringHint: elapsed > 2.81 && elapsed < 4.23 ? 0.13 : 0 });
                speed = motion.speed;
                c.x = motion.x;
                c.y = motion.y;
                c.yaw = motion.yaw;
                [c.vx, c.vy] = groundSpeedToPlane(speed, c.yaw);
            }
            c.moveSpeedRatio = Math.abs(speed) / 10;
            updateRoadVehicleMotion(c, dt);
            updateUnitStridePhases(sim);
            sim.simTimeSec += dt;
        }
        const alpha = clip(1 + (time - sim.simTimeSec) / dt);
        sim.accumulatorSec = alpha * dt;
        const settings = { battlefieldSim: sim, detailScale: 3, factions: state.factions, enabled: true,
            elapsedSec: time, renderDt: 1 / 30, sampleSurfaceElev: ground };
        people.sync(settings);
        traffic.sync(settings);
        const x = (c.prevX - 0.5 + (c.x - c.prevX) * alpha) * W;
        const z = (c.prevY - 0.5 + (c.y - c.prevY) * alpha) * H;
        const yaw = c.prevYaw + (c.yaw - c.prevYaw) * alpha;
        shade.position.set(x, 0.00006, z);
        shade.rotation.y = yaw;
        const elapsed = time - start;
        const k = clip((time - 3) / 1.32);
        const pull = k * k * (3 - 2 * k);
        const aim = new T.Vector3(x - m * 1.38 * (1 - pull), 1.04 * m, z + m * (1.01 - pull * 0.72));
        const az = yaw - 0.68 * (1 - pull) + pull * (0.34 + 0.21 * Math.sin(time * 1.5));
        camera.zoom = 1 / ((2.15 + 0.63 * pull) * m);
        camera.updateProjectionMatrix();
        camera.position.set(aim.x - Math.cos(az), aim.y + 0.24 + pull * 0.13, aim.z + Math.sin(az));
        camera.lookAt(aim);
        renderer.render(scene, camera);
        ctx.drawImage(renderer.domElement, 0, 0);
        const travel = [rig.frontMiddle.getX(0), rig.frontMiddle.getZ(0), rig.rear.getX(0)].map(v => v * driver.cabScale * 1000 / m);
        peak = Math.max(peak, ...travel);
        const phase = driver.members[0]?.phase;
        const label = phase === 'seated' ? (elapsed < 0 ? '关门确认' : elapsed < 1.27 ? '满载起步'
            : elapsed < 2.82 ? '左轮越障' : elapsed < 4.28 ? '弯道侧倾' : elapsed < 5.48 ? '制动点头'
                : elapsed < 5.95 ? '停车回稳' : '低速倒车')
            : ({ approach: '接近驾驶室', opening: '拉开侧门', mounting: '踏板登车' })[phase] ?? '等候驾驶员';
        if (marks.at(-1)?.label !== label) marks.push({ label, time });
        ctx.fillStyle = '#12212f';
        ctx.fillRect(0, 0, 1280, 64);
        ctx.fillRect(0, 648, 1280, 72);
        ctx.font = 'bold 26px Microsoft YaHei, sans-serif';
        ctx.fillStyle = '#f4f3ed';
        ctx.fillText('公路货车    /    ' + label, 34, 42);
        ctx.font = 'bold 25px Consolas, monospace';
        ctx.fillStyle = '#efc37b';
        ctx.fillText(speed.toFixed(2) + ' m/s', 1095, 42);
        ctx.font = '21px Microsoft YaHei, sans-serif';
        ctx.fillStyle = '#ecf1f4';
        const deg = a => (a * 180 / Math.PI).toFixed(2) + '°';
        ctx.fillText('左侧悬挂行程   mm', 34, 692);
        ctx.fillText('俯仰   ' + deg(c.suspension.pitch) + '         侧倾   ' + deg(c.suspension.roll), 883, 692);
        for (let i = 0; i < 3; i++) {
            const left = 258 + i * 195;
            ctx.fillText(['前', '中', '后'][i], left, 692);
            ctx.fillStyle = '#425965';
            ctx.fillRect(left + 41, 673, 2, 24);
            ctx.fillStyle = '#efc37b';
            ctx.fillRect(left + 42, 681, travel[i] * 0.45, 8);
            ctx.fillStyle = '#ecf1f4';
            ctx.fillText(Math.round(travel[i]).toString(), left + 106, 692);
        }
        frame++;
        if (frame === 340 && (marks.length < 9 || peak < 35)) throw new Error(JSON.stringify({ marks, peak }));
        return { photo: film.toDataURL('image/jpeg', 0.95).split(',')[1], done: frame >= 342, frame, results: { marks, peak } };
    };
}
