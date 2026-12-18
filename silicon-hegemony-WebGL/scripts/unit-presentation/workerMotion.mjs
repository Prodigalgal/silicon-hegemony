// Four independent construction sites. Use real material receipts and labor
// pulses, with initial progress chosen to show one distinct stage per worker.
export async function setupWorkerMotion() {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, ROLE_SPEC_BY_CODE, SOCIETY_TASK_STATES: TASK, BATTLEFIELD_STEP_DT: dt }
        = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H } = await import('/core/game/physicalScale.js');
    const { makeRectangularFootprint } = await import('/core/game/sovereignty/worldSiteGeometry.js');
    const { stepSocietyWorker } = await import('/core/game/battlefield/society/societyWorkers.js');
    const { SITE_DROP_SEC, constructionDropPose } = await import('/core/game/battlefield/society/constructionDelivery.js');
    const { flushPendingSocietyMutations } = await import('/core/game/battlefield/society/societyMutations.js');
    const { CARRY_KINDS } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const scene = new T.Scene(), layer = new WebglVoxelUnitsLayer();
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(640, 360);
    const half = 1.39 * m;
    const camera = new T.OrthographicCamera(-half * 16 / 9, half * 16 / 9, half, -half, 0.001, 24);
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const stills = window.workerStills = document.createElement('canvas');
    stills.width = 1440;
    stills.height = 1215;
    const details = stills.getContext('2d');
    const captured = new Set();
    const key = new T.DirectionalLight(0xffe5c3, 2.34);
    key.position.set(3, 4, 2);
    const rim = new T.DirectionalLight(0xc2e2ff, 1.38);
    rim.position.set(-3, 2, -2);
    scene.add(layer.group, key, rim, new T.HemisphereLight(0xf4feff, 0xbac1b8, 1.94));
    scene.background = new T.Color(0x293c43);
    const floor = new T.Mesh(new T.PlaneGeometry(80 * m, 60 * m).rotateX(-Math.PI / 2),
        new T.MeshStandardMaterial({ color: 0x5e6965 }));
    scene.add(floor);
    const shade = document.createElement('canvas');
    shade.width = shade.height = 96;
    const brush = shade.getContext('2d');
    const ramp = brush.createRadialGradient(48, 48, 0, 48, 48, 48);
    ramp.addColorStop(0, 'rgba(13,23,32,.7)');
    ramp.addColorStop(1, 'rgba(13,23,32,0)');
    brush.fillStyle = ramp;
    brush.fillRect(0, 0, 96, 96);
    const shadowMaterial = new T.MeshBasicMaterial({ transparent: true, map: new T.CanvasTexture(shade), depthWrite: false });
    const sim = new BattlefieldSimulation({ capacity: 12, seed: 1432 });
    const state = sim._lastStateRef = { worldSites: { byId: {} }, factions: { blue: { id: 'blue', color: '#cf7146' } } };
    const footprints = sim._siteIndex.footprintsById;
    const step = { sim, dt, state, isCellPassable: () => true, _footprints: footprints,
        deferStateWrites: true, resolveWorkerTarget: id => state.worldSites.byId[id] };
    const rows = [['地基', '下铲翻土', 0.10, 0.05], ['框架', '双手托梁', 0.31, 0.60],
        ['围护', '木槌敲合', 0.69, 0.24], ['收面', '压实抹平', 0.94, 0.95]];
    const workers = rows.map(([stage, activity, buildProgress, fatigue], n) => {
        const sx = (n - 1.5) * m * 10;
        const i = sim.spawnUnit({ role: R.WORKER, x: 0.5 + sx / W, y: 0.5, eraIndex: 3, factionId: 'blue', exactPosition: true });
        const x = (sim.x[i] - 0.5) * W;
        const id = 'wall-' + i;
        const constructionRecipe = [{ stone: 3 }, { wood: 3 }, { masonry: 3 }, { metal: 2, stone: 1 }][n];
        const site = state.worldSites.byId[id] = { id, ownerFactionId: 'blue', status: 'constructing', planeX: sim.x[i],
            planeY: sim.y[i] + 1.82 * m / H, buildProgress, materialsRequired: 4, constructionRecipe,
            materialsDelivered: Math.floor((buildProgress - 0.08) / 0.92 * 4 + 1e-6), constructionLaborSeconds: 190 };
        footprints.set(id, makeRectangularFootprint(site.planeX, site.planeY, 4 * m, 2 * m, 0));
        sim.taskState[i] = TASK.WORKER_BUILD_OR_REPAIR;
        sim.workMaterialOrdersByUnit.set(i, { id: i + 1, stage: 'loaded', targetSiteId: id, unitIndex: i,
            factionId: 'blue', unitUid: sim.unitUid[i], cargo: constructionRecipe, amount: 3 });
        sim.carryKind[i] = CARRY_KINDS.MATERIALS;
        sim.taskTargetSiteId[i] = id;
        sim.taskTimer[i] = SITE_DROP_SEC;
        sim.prevYaw[i] = sim.yaw[i] = 0;
        sim.fatigue[i] = fatigue;
        for (const [z, a, b] of [[0, 1.06, 1.32], [0.6, 1.8, 0.82]]) {
            const shadow = new T.Mesh(new T.PlaneGeometry(m * a, m * b).rotateX(-Math.PI / 2), shadowMaterial);
            shadow.position.set(x, 0.003 * m, z * m);
            scene.add(shadow);
        }
        return { i, x, stage, site, initial: buildProgress, activity, fatigue, strokes: 0, deliveries: 0,
            unit: { i, fid: 'blue', spec: ROLE_SPEC_BY_CODE[R.WORKER], ux: sim.x[i], uy: sim.y[i], ownJobs: [], operationalSites: [] } };
    });
    let frame = 0;
    window.renderPose = () => {
        const time = frame / 30;
        while (sim.simTimeSec + dt <= time + 1e-7) {
            sim.simTimeSec += dt;
            sim.stepCount++;
            sim.prevYaw.set(sim.yaw);
            for (const worker of workers) {
                stepSocietyWorker(step, worker.unit);
                for (const change of sim.pendingSocietyMutations) {
                    if (change.type === 'worker_site_progress') worker.deliveries++;
                    else if (change.type === 'worker_site_labor') worker.strokes++;
                }
                flushPendingSocietyMutations(sim, state);
                if (worker.deliveries && worker.site.materialsStockUsed !== 3) throw new Error('Missing receipt: ' + worker.stage);
            }
        }
        sim.accumulatorSec = Math.max(0, time - sim.simTimeSec);
        layer.sync({ battlefieldSim: sim, factions: state.factions, elapsedSec: time, sampleSurfaceElev: () => 0,
            renderDt: 1 / 30, enabled: true, detailScale: 3 });
        workers.forEach(({ i, x, stage, activity, fatigue }, index) => {
            const order = sim.workMaterialOrdersByUnit.get(i);
            const drop = order?.siteDrop;
            const pose = drop && constructionDropPose(drop, sim.accumulatorSec / dt);
            const label = order ? !drop?.elapsed ? '抱箱转身' : !pose.unpack ? '放稳材料' : pose.open < 1 ? '双手开箱' : '松手起身'
                : Math.abs(sim.yaw[i]) > 0.01 ? '转向作业面'
                    : sim.taskTimer[i] > 0.851 ? ['取铲', '握梁', '取木槌', '取抹板'][index] : activity;
            const angle = [2.15, 2.22, 2.04, 2.20][index] + 0.18 * Math.sin(time * 0.88);
            camera.position.set(x + m * Math.sin(angle) * 5, m * 2.42, m * (0.3 + 5 * Math.cos(angle)));
            camera.lookAt(x, m * (index === 1 ? 1.20 : 1.115), m * 0.29);
            renderer.render(scene, camera);
            ctx.save();
            ctx.translate((index % 2) * 640, Math.floor(index / 2) * 360);
            ctx.drawImage(renderer.domElement, 0, 0);
            ctx.fillStyle = '#162634';
            ctx.fillRect(0, 0, 640, 44);
            ctx.font = 'bold 20px Microsoft YaHei, sans-serif';
            ctx.fillStyle = '#f5f1e7';
            ctx.fillText('0' + (index + 1) + '    ' + stage + '    /    ' + label, 20, 29);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#ffd48e';
            ctx.fillText('疲劳度   ' + Math.round(fatigue * 100) + '%', 618, 29);
            ctx.restore();
            if (index === 1) {
                const pick = [0.38, 1.07, 1.84, 2.33, 3.79, 5.11].findIndex((t, n) => time >= t && !captured.has(n));
                if (pick >= 0) {
                    captured.add(pick);
                    details.drawImage(film, 640, 0, 640, 360, (pick % 2) * 720, Math.floor(pick / 2) * 405, 720, 405);
                }
            }
        });
        ctx.fillStyle = '#162634';
        ctx.fillRect(638, 0, 4, 720);
        frame++;
        const done = frame >= 330;
        if (done && (workers.some(w => w.deliveries !== 1 || w.strokes < 4 || w.site.materialsStockUsed !== 3
            || w.site.buildProgress <= w.initial) || captured.size !== 6 || sim.constructionBoxes.size !== 4)) {
            throw new Error('Incomplete construction ' + JSON.stringify(workers));
        }
        return { photo: film.toDataURL('image/jpeg', 0.96).split(',')[1], done, frame,
            results: workers.map(({ stage, strokes, site }) => ({ stage, strokes, delivered: site.materialsStockUsed,
                progress: site.buildProgress })) };
    };
}
