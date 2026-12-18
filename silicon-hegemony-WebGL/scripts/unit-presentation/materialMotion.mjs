import { harvestPreviewState } from './harvestMotion.mjs';

// Record one actual reservation, an interrupted trip and the return to stock.
export async function materialTrace() {
    const { sim, state, site, stock } = await harvestPreviewState('bf_material_preview');
    const { BATTLEFIELD_ROLES: R, SOCIETY_TASK_STATES: TASK, BATTLEFIELD_STEP_DT: dt, CARRY_KINDS }
        = await import('@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js');
    const { getEraRoleSpec } = await import('@silicon-hegemony/core/game/eraCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_H: H } = await import('@silicon-hegemony/core/game/physicalScale.js');
    const { getSiteFootprint, siteFootprintDistance } = await import('@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js');
    const { getReceivingBays } = await import('@silicon-hegemony/core/game/sovereignty/receivingBays.js');
    const { updateUnitStridePhases } = await import('@silicon-hegemony/core/game/battlefield/simulation/physicalMotion.js');
    const { stepReceivingBays } = await import('@silicon-hegemony/core/game/battlefield/society/warehouseBays.js');
    const { stepWorkerMaterialPickup, stepInterruptedWorkerMaterials }
        = await import('@silicon-hegemony/core/game/battlefield/society/workerMaterialMovement.js');
    const { steerUnitToward } = await import('@silicon-hegemony/core/game/battlefield/society/societyLocalMovement.js');
    const { MATERIALS } = await import('@silicon-hegemony/core/game/battlefield/society/workMaterialLedger.js');
    site.kind = 'material_warehouse';
    const footprint = getSiteFootprint(site);
    const bay = getReceivingBays(site, state.campaignMap)[0];
    const [x, y] = bay.stand;
    const fid = site.ownerFactionId;
    const i = sim.spawnUnit({ role: R.WORKER, factionId: fid, x, y: y + 1.65 * m / H, exactPosition: true, eraIndex: 3 });
    sim.yaw[i] = Math.PI;
    const spec = getEraRoleSpec(R.WORKER, 3);
    const target = { id: 'work', kind: 'barracks', planeX: x, planeY: y + 14 * m / H, regionId: site.regionId,
        ownerFactionId: fid, status: 'constructing', constructionRecipe: { [MATERIALS]: 3 } };
    const frame = { sim, state, dt, RW: 1, RH: 1, terrainCost: [1], sitesById: state.worldSites.byId,
        computeWorkPointForTarget: () => [target.planeX, target.planeY],
        isCellPassable: (px, py) => siteFootprintDistance(footprint, px, py) >= spec.worldRadius };
    sim.taskState[i] = TASK.WORKER_FETCH_MAT;
    sim.taskTargetSiteId[i] = target.id;
    sim.aliveListLen = 1;
    sim.aliveIndices[0] = i;
    stock()[MATERIALS] = 60;
    const stages = {}, ticks = [];
    for (let k = 0; k < 20 / dt; k++) {
        sim.simTimeSec = k * dt;
        sim.stepCount = k;
        for (const key of ['X', 'Y', 'Yaw', 'StridePhase']) sim['prev' + key][i] = sim[key[0].toLowerCase() + key.slice(1)][i];
        stepReceivingBays(sim, state, dt);
        const unit = { i, fid, spec, ux: sim.x[i], uy: sim.y[i], operationalSites: [site] };
        if (stages.loaded == null) stepWorkerMaterialPickup(frame, unit, target, spec.worldRadius);
        else if (stages.cancelled == null && siteFootprintDistance(footprint, sim.x[i], sim.y[i]) < 2.36 * m) {
            steerUnitToward(sim, i, target.planeX, target.planeY, spec.speed, dt, frame.isCellPassable, frame.terrainCost, 1, 1);
        } else if (sim.workMaterialOrdersByUnit.has(i)) {
            stages.cancelled ??= k;
            stepInterruptedWorkerMaterials(frame, unit, null, spec.worldRadius);
        }
        updateUnitStridePhases(sim);
        const order = sim.workMaterialOrdersByUnit.get(i);
        const record = sim.receivingBays.get(bay.key);
        if (order?.stage === 'loaded') stages.loaded ??= k;
        if (record) stages[record.direction + '_' + record.phase] ??= k;
        if (!order && stages.cancelled != null) stages.returned ??= k;
        if (stages.returned != null && !record) stages.closed ??= k;
        const pose = {};
        for (const key of ['unitUid', 'x', 'y', 'prevX', 'prevY', 'yaw', 'prevYaw', 'vx', 'vy', 'taskState',
            'taskTargetSiteId', 'goalX', 'goalY', 'carryKind', 'stridePhase', 'prevStridePhase']) pose[key] = sim[key][i];
        const carried = sim.carryKind[i] === CARRY_KINDS.MATERIALS;
        const gap = siteFootprintDistance(footprint, pose.x, pose.y) / m;
        if (stock()[MATERIALS] + (order?.amount ?? 0) !== 60 || (carried !== (stages.loaded != null && stages.returned == null))
            || (record && (gap < 0.72 || gap > 0.92))) throw new Error('Invalid material transfer at step ' + k);
        const turn = sim.walkingTurns.get(i);
        ticks.push({ pose, gap, stock: stock()[MATERIALS], order: structuredClone(order), record: record && { ...record },
            turn: turn?.step === k ? { ...turn } : null });
        if (stages.closed != null && k > stages.closed + 0.6 / dt) break;
    }
    for (const phase of ['pickup_dispatch', 'pickup_lifting', 'loaded', 'cancelled', 'return_placing', 'return_intake', 'returned', 'closed']) {
        if (stages[phase] == null) throw new Error('Missing ' + phase + ' ' + JSON.stringify(stages));
    }
    return { site, ticks, stages, dt };
}

export async function setupMaterialMotion(trace) {
    const { makeSheet, setupWarehouseScene } = await import('/preview/receivingMotion.mjs');
    const { BATTLEFIELD_ROLES: R } = await import('@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H }
        = await import('@silicon-hegemony/core/game/physicalScale.js');
    const { getReceivingPose } = await import('@silicon-hegemony/core/game/sovereignty/receivingBays.js');
    const T = await import('three');
    const { ticks, stages, dt } = trace;
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const sheet = makeSheet(['dispatch', 'lift', 'walk', 'return', 'intake', 'done']);
    window.receivingSheet = sheet.canvas;
    const { renderer, camera, scene, layer, sites, sim, state, ground, i } = setupWarehouseScene(trace, R.WORKER, film);
    const half = 1.42 * m;
    Object.assign(camera, { left: -half * 16 / 9, right: half * 16 / 9, top: half, bottom: -half });
    camera.updateProjectionMatrix();
    const stagesZh = { opening: '仓门开启', dispatch: '托板送出', lifting: '双手取箱', retracting: '托板收回',
        placing: '放回建材', intake: '退料入仓', closing: '退料完成' };
    let frame = 0;
    const pivots = [{ samples: 0, planted: 0, shifted: [0, 0] }, { samples: 0, planted: 0, shifted: [0, 0] }];
    let prevFeet;
    window.renderPose = () => {
        const time = frame / (30 * dt);
        const tick = Math.min(ticks.length - 1, Math.floor(time + 1e-7));
        const { pose, gap, stock, order, record } = ticks[tick];
        for (const [key, value] of Object.entries(pose)) sim[key][i] = value;
        sim.walkingTurns.clear();
        if (ticks[tick].turn) sim.walkingTurns.set(i, ticks[tick].turn);
        sim.workMaterialOrdersByUnit.clear();
        if (order) sim.workMaterialOrdersByUnit.set(i, order);
        sim.receivingBays.clear();
        if (record) sim.receivingBays.set(record.bay.key, record);
        const alpha = Math.max(0, time - tick);
        sim.accumulatorSec = alpha * dt;
        sim.simTimeSec = tick * dt;
        sim.stepCount = tick;
        sites.animate({ battlefieldSim: sim, elapsedSec: frame / 30, dt: 1 / 30 });
        layer.sync({ battlefieldSim: sim, factions: state.factions, elapsedSec: frame / 30,
            sampleSurfaceElev: ground, renderDt: 1 / 30, detailScale: 3 });
        const expected = tick >= stages.pickup_opening && tick < stages.returned ? 1 : 0;
        if (layer.carryCrateMesh.count !== expected) throw new Error('Missing or duplicate box at step ' + tick);
        if (ticks[tick].turn && tick >= stages.loaded && tick < stages.returned) {
            const { footX, footZ } = layer._bipedPose;
            const feet = [0, 1].map(s => [footX[i * 2 + s], footZ[i * 2 + s]]);
            if (prevFeet) {
                const audit = pivots[Number(tick >= stages.cancelled)];
                const shifts = feet.map(([x, z], s) => Math.hypot(x - prevFeet[s][0], z - prevFeet[s][1]) / m);
                audit.samples++;
                if (Math.min(...shifts) < 0.002) audit.planted++;
                shifts.forEach((v, s) => { if (v > 0.004) audit.shifted[s]++; });
            }
            prevFeet = feet;
        } else prevFeet = null;
        const x = (T.MathUtils.lerp(pose.prevX, pose.x, alpha) - 0.5) * W;
        const z = (T.MathUtils.lerp(pose.prevY, pose.y, alpha) - 0.5) * H;
        const focus = new T.Vector3(x, 1.04 * m, z - 0.45 * m);
        camera.position.set(16 * m, 5 * m, 9 * m).add(focus);
        camera.lookAt(focus);
        renderer.render(scene, camera);
        ctx.drawImage(renderer.domElement, 0, 0);
        ctx.fillStyle = '#132532';
        ctx.fillRect(0, 0, 1280, 64);
        ctx.fillRect(0, 656, 1280, 64);
        ctx.font = 'bold 27px "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#fff4d6';
        ctx.fillText('建设工人    /    物资仓库领料与退料', 28, 42);
        ctx.fillStyle = '#a1f3db';
        ctx.textAlign = 'right';
        ctx.fillText(stagesZh[record?.phase] ?? (tick < stages.loaded ? '前往领料' : tick < stages.cancelled
            ? '运往工地' : order ? '工单取消 · 返回仓库' : '退料完成'), 1250, 42);
        ctx.fillStyle = '#dae6f4';
        ctx.textAlign = 'left';
        ctx.fillText('距仓库外缘   ' + gap.toFixed(2) + ' m', 28, 698);
        ctx.fillText('仓库可用   ' + stock, 420, 698);
        ctx.fillText('已预留   ' + (order?.stage === 'reserved' ? order.amount : 0), 730, 698);
        ctx.fillText('搬运中   ' + (order && order.stage !== 'reserved' ? order.amount : 0), 1002, 698);
        const p = record && getReceivingPose(record.bay, record);
        if (record?.phase === 'dispatch' && p.extension > 0.77) sheet.capture(film, 'dispatch');
        if (record?.phase === 'lifting' && p.place < 0.49) sheet.capture(film, 'lift');
        if (tick < stages.cancelled && gap > 1.65 && tick > stages.loaded) sheet.capture(film, 'walk');
        if (record?.phase === 'placing' && p.place > 0.60) sheet.capture(film, 'return');
        if (record?.phase === 'intake' && p.intake > 0.29) sheet.capture(film, 'intake');
        if (tick >= stages.closed) sheet.capture(film, 'done');
        const done = ++frame >= Math.ceil(ticks.length * dt * 30);
        if (done && sheet.remaining.size) throw new Error('Incomplete material footage');
        if (done && pivots.some(p => p.samples < 25 || p.planted < p.samples * 0.75 || Math.min(...p.shifted) < 5)) {
            throw new Error('Invalid foot support ' + JSON.stringify(pivots));
        }
        return { photo: film.toDataURL('image/jpeg', 0.94).split(',')[1], frame, done, results: { stock, stages, pivots } };
    };
}
