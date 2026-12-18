// Serialized by Playwright. Keep imports inside this function so it runs in the real WebGL renderer.
export async function renderUnitSheet(sheet) {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, SOCIETY_TASK_STATES: TASK } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { getEraRoleSpec, isRoleUnlockedForEra } = await import('/core/game/eraCatalog.js');
    const { ERA_ORDER } = await import('/core/game/eras/eraIndex.js');
    const { getWorkCycleSec } = await import('/core/game/battlefield/society/activityTiming.js');
    const { getGroundUnitDimensions } = await import('/core/game/battlefield/groundUnitDimensions.js');
    const { WORLD_UNITS_PER_METRE: M } = await import('/core/game/physicalScale.js');
    const { CARRY_GEOMETRY } = await import('/core/game/battlefield/simulation/medicalCarry.js');
    const { SANDTABLE_WIDTH: W, SANDTABLE_DEPTH: D } = await import('/web/map-webgl3d/webglSandtableLayout.js');
    const { HUMAN_BEARINGS } = await import('/web/map-webgl3d/units/humanPresence.js');
    const roster = ERA_ORDER.includes(sheet);
    const postures = sheet === 'postures';
    const cargo = sheet === 'handling' || sheet === 'cart';
    const era = roster ? ERA_ORDER.indexOf(sheet) : sheet === 'cart' ? 0 : 3;
    const rescue = sheet === 'rescue', changes = sheet === 'changes';
    const [w, h, cols] = cargo ? [323, 323, 4] : rescue ? [545, 302, 2] : changes ? [339, 383, 4] : roster ? [264, 290, 5] : [282, 277, 4];
    let vehicles;
    const layer = new WebglVoxelUnitsLayer();
    const sim = new BattlefieldSimulation({ capacity: 128, seed: 2026 });
    const time = sim.simTimeSec = 3.4;
    sim._lastStateRef = { worldSites: { byId: {} } };
    const cells = [];
    const spawn = (role, x, offset = 0, yaw = 0) => {
        const u = sim.spawnUnit({ factionId: 'blue', x, y: 0.5 + offset * M / D, role, eraIndex: era, exactPosition: true });
        if (u < 0 || sim.role[u] !== role || sim.unitEra[u] !== era) throw new Error('Could not spawn role ' + role);
        sim.yaw[u] = sim.prevYaw[u] = sim.turretYaw[u] = sim.prevTurretYaw[u] = yaw;
        sim.stridePhase[u] = sim.prevStridePhase[u] = time;
        return u;
    };
    const add = (u, label, extra = {}) => cells.push({ u, x: (sim.x[u] - 0.5) * W, label, ...extra });
    const nextX = () => 0.38 + cells.length * 0.011;
    function worker(stage, frame) {
        const u = spawn(R.WORKER, nextX());
        const site = { status: 'constructing', buildProgress: stage, planeX: sim.x[u], planeY: 0.51 };
        sim.taskTargetSiteId[u] = 'site' + u;
        sim._lastStateRef.worldSites.byId['site' + u] = site;
        sim.taskState[u] = TASK.WORKER_BUILD_OR_REPAIR;
        sim.taskTimer[u] = (1 - frame) * getWorkCycleSec(site, false);
        return u;
    }
    function medical(kind, phase, progress, label) {
        const x = nextX(), info = CARRY_GEOMETRY[kind];
        const patient = spawn(R.RIFLEMAN, x, 0, info ? 0 : Math.PI / 2);
        const lead = spawn(R.MEDIC, x, info?.offset ?? 0.78, info ? 0 : Math.PI);
        const wound = { uid: sim.unitUid[patient], responder: lead, fieldAidUntil: time + 1.2 };
        const job = { phase, patient, patientUid: wound.uid, createdAt: time - 5 };
        sim.medicalWoundsByUnit.set(patient, wound);
        sim.medicalResponders.set(lead, { uid: sim.unitUid[lead], job });
        if (info) {
            Object.assign(job, { method: kind, untilSec: time + info.liftSec * (1 - progress) });
            Object.assign(wound, { transport: kind, carriedBy: lead });
        }
        if (kind === 'stretcher') {
            const rear = spawn(R.MEDIC, x, -info.offset);
            Object.assign(job, { partner: rear, partnerUid: sim.unitUid[rear] });
            sim.medicalResponders.set(rear, { uid: sim.unitUid[rear], assist: lead });
        }
        add(patient, label);
    }

    if (roster) {
        for (const role of Object.values(R)) {
            if (typeof role !== 'number' || !isRoleUnlockedForEra(role, era)) continue;
            add(spawn(role, nextX()), getEraRoleSpec(role, era).zh);
        }
    } else if (postures) {
        const { UNIT_ORDER_MODES: ORDER, UNIT_INTENT_KINDS: INTENT } = await import('/core/game/battlefield/battlefieldCatalog.js');
        for (const [role, label] of [[R.RIFLEMAN, '步兵'], [R.VANGUARD, '重装'], [R.MG_TROOPER, '支援']]) {
            for (const [stance, action] of [[0, '行进'], [0, '警戒'], [1, '下蹲'], [2, '卧倒']]) {
                const u = spawn(role, nextX());
                sim.stance[u] = stance;
                if (action === '行进') {
                    sim.vy[u] = 2.2 * M / D;
                    sim.stridePhase[u] = sim.prevStridePhase[u] = 1.37;
                } else sim.intentKind[u] = INTENT.ALERT_ENEMY;
                add(u, label + ' · ' + action);
            }
        }
        for (const [index, action] of ['后退', '侧移', '构筑', '休整'].entries()) {
            const u = spawn(index === 3 ? R.CIVILIAN : R.RIFLEMAN, nextX());
            if (index === 0) sim.vy[u] = -1.3 * M / D;
            if (index === 1) sim.vx[u] = 1.3 * M / W;
            sim.stridePhase[u] = sim.prevStridePhase[u] = 2.88;
            if (index === 2) {
                sim.entrenchment[u] = 0.46;
                sim.orderMode[u] = ORDER.CORPS_HOLD;
            }
            if (index === 3) {
                sim.taskState[u] = TASK.CIV_REST_HOME;
                sim.taskTimer[u] = 0.7;
            }
            add(u, action);
        }
    } else if (cargo) {
        const { WebglSandboxConvoysLayer } = await import('/web/map-webgl3d/webglSandboxConvoysLayer.js');
        const { cargoTransferPlan } = await import('/core/game/battlefield/logistics/cargoTransferMotion.js');
        const { GATE_STANDOFF, ROAD_LOADING } = await import('/core/game/battlefield/logistics/roadLoadingLayout.js');
        const { getSurfaceConvoyBodyScale } = await import('/core/game/battlefield/battlefieldVehicleBounds.js');
        vehicles = new WebglSandboxConvoysLayer();
        const poses = [['lift', 0, '接近货箱'], ['lift', 0.2, '屈膝'], ['lift', 0.37, '握住两侧'], ['lift', 0.61, '起身'],
            ['carryCargo', 0, '抱稳'], ['place', 0.26, '调整高度'], ['place', 0.61, '放稳'], ['place', 0.89, '松手']];
        for (const [phase, progress, label] of poses) {
            const u = spawn(R.WORKER, nextX());
            const x = sim.x[u], y = sim.y[u], cart = era === 0;
            const cv = { id: u, mode: 'road', purpose: 'transfer', eraIndex: era, status: 'loading', factionId: 'blue',
                yaw: 0, gateProgress: 1, hp: 100, maxHp: 100, cargoKind: 'grain' };
            const scale = getSurfaceConvoyBodyScale(cv);
            const layout = cart ? ROAD_LOADING.cart : ROAD_LOADING.tailgate;
            cv.x = x - layout.lateral * M / W;
            cv.y = y + (layout.rear * scale + GATE_STANDOFF * M) / D;
            const points = { dock: [x, y], deck: [x, y - 3 * M / D], accessYaw: 0, support: cart ? 'cart' : 'tailgate',
                vehicle: [cv.x, cv.y], scale };
            if (phase === 'place') {
                points.deck = [x, y];
                sim.convoys.push(cv);
            }
            const transfer = cargoTransferPlan(cv, points);
            const age = progress * (phase === 'lift' ? transfer.pickup : transfer.drop).seconds;
            cv.cargoHandling = { phase, points, transfer, age, unitUid: sim.unitUid[u] };
            sim.cargoHandlingByUnit.set(u, cv.cargoHandling);
            sim.taskState[u] = TASK.WORKER_HANDLING_CARGO;
            add(u, label);
        }
    } else if (rescue) {
        medical('care', 'treat', 0, '现场救护');
        medical('stretcher', 'lift', 0.18, '双人抬升');
        medical('stretcher', 'carry', 1, '担架转运');
        medical('back', 'lift', 0.06, '屈膝托起');
        medical('back', 'lift', 0.53, '负重起身');
        medical('back', 'carry', 1, '背负转运');
    } else if (changes) {
        const u = worker(0.10, 0.41);
        add(u, '原始状态');
        add(u, '更换外观', { patch: { costume: { hat: 'cap', helmet: 0x72cfde, sleeve: 0x437782 } } });
        add(u, '调整肩宽和握点', { patch: { skeleton: { shoulders: 0.52, grip: 0.72, knee: 0.46 } } });
        add(u, '更换动作曲线', { patch: { clips: { foundation: [
            [0, 0.3, 0.22, 0.07, 0], [0.41, 1, 0.5, 0.17, 0.05], [1, 0.3, 0.22, 0.07, 0],
        ] } } });
    } else {
        for (const [stage, label] of [[0.10, '开挖'], [0.32, '立梁'], [0.66, '围护'], [0.93, '收面']]) {
            for (const frame of [0.04, 0.37, 0.57, 0.74]) add(worker(stage, frame), label, { frame });
        }
    }

    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(w, h);
    const scene = new T.Scene();
    scene.background = new T.Color(0x202d39);
    const light = new T.DirectionalLight(0xffedd4, 2.15);
    light.position.set(1.7, 3.5, 2.4);
    const rim = new T.DirectionalLight(0x9eceff, 1.9);
    rim.position.set(-2, 1, -1.7);
    scene.add(layer.group, light, rim, new T.HemisphereLight(0xfff7ee, 0xbecfe1, 1.76));
    if (cargo) {
        vehicles.sync({ battlefieldSim: sim, sampleSurfaceElev: () => 0, isPaused: true });
        scene.add(vehicles.group);
    }
    if (postures) {
        const ground = new T.Mesh(new T.PlaneGeometry(140, 60), new T.MeshStandardMaterial({ color: 0x233949, roughness: 1 }));
        ground.rotation.x = -Math.PI / 2;
        scene.add(ground);
        for (const { x } of cells) {
            const grid = new T.GridHelper(3 * M, 6, 0x557486, 0x3b5666);
            grid.position.set(x, 0.00008, 0);
            scene.add(grid);
        }
    }
    const camera = new T.OrthographicCamera(-0.1, 0.1, 0.1, -0.1, 0.001, 10);
    const grid = document.createElement('canvas');
    grid.width = cols * w;
    grid.height = h * Math.ceil(cells.length / cols);
    document.body.appendChild(grid);
    const ctx = grid.getContext('2d');
    ctx.fillStyle = '#101d29';
    ctx.fillRect(0, 0, grid.width, grid.height);
    const sync = () => layer.sync({ battlefieldSim: sim, detailScale: 3, isPaused: true, elapsedSec: time,
        factions: { blue: { color: '#478fc3' } }, sampleSurfaceElev: () => 0 });
    sync();
    const ids = [];
    for (const [i, { u, x, label, frame, patch }] of cells.entries()) {
        const role = sim.role[u], bucket = layer.getUnitBucket(role, era);
        if (patch) {
            await layer.assetRegistry.applyManifestPatch({ unitPresentation: { [bucket.assetId]: patch } });
            sync();
        }
        ids.push(bucket.assetId);
        const dim = getGroundUnitDimensions(role, era), captain = role === R.CAPTAIN;
        const longBody = role === R.ANTI_TANK_GUN || role === R.HOWITZER;
        const span = !roster ? 2.67 * M : HUMAN_BEARINGS[role] ? (captain ? 3.38 : 2.74) * M
            : Math.max(dim.height * 1.67, dim.radius * (longBody ? 3.45 : 2.63));
        const center = rescue ? 0.78 * M : dim.height * (captain ? 0.68 : 0.48);
        const centerZ = longBody ? dim.length * 0.21 : cargo || changes ? 0.23 * M : 0;
        const angle = postures ? 1.31 : roster ? 0.74 : cargo ? 1.34 : rescue ? 1.26 : 1.06;
        camera.top = span / 2;
        camera.bottom = -span / 2;
        camera.left = -span * w / h / 2;
        camera.right = -camera.left;
        camera.position.set(x + Math.sin(angle), center + (roster ? 0.29 : 0.19), centerZ + Math.cos(angle));
        camera.lookAt(x, center, centerZ);
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        const ox = i % cols * w, oy = Math.floor(i / cols) * h;
        ctx.drawImage(renderer.domElement, ox + 1, oy + 1, w - 2, h - 2);
        ctx.fillStyle = '#e8f0f7';
        ctx.font = '500 16px Microsoft YaHei, sans-serif';
        ctx.fillText(label, ox + 16, oy + h - 16);
        ctx.fillStyle = '#94bfce';
        ctx.font = '14px monospace';
        if (roster) ctx.fillText((dim.height / M).toFixed(2) + ' m', ox + w - 80, oy + h - 16);
        if (frame) ctx.fillText(Math.round(100 * frame) + '%', ox + w - 48, oy + h - 16);
    }
    const report = { live: layer.renderedCount, expected: sim.activeCount, roster: roster ? ids : null };
    layer.dispose();
    vehicles?.dispose();
    renderer.dispose();
    return report;
}
