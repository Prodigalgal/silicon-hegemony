// Real fixed-step simulation and gameplay layers on a small, isolated test map.
export async function setupWorldActionsMotion(which) {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { WebglWorldSitesLayer } = await import('/web/map-webgl3d/webglWorldSitesLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { buildProceduralCampaignGameState } = await import('/core/game/campaignMap/campaignGameInitializer.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: DT } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H, WORLD_UNITS_PER_METRE: M } = await import('/core/game/physicalScale.js');
    const { getBaseMapRaster } = await import('/core/game/sovereignty/sovereigntyRaster.js');
    const { getResidentialEntrance } = await import('/core/game/sovereignty/residentialEntrances.js');
    const { WORLD_SITE_KINDS } = await import('/core/game/sovereignty/worldSiteCatalog.js');
    const { startResidentialVisit } = await import('/core/game/battlefield/society/residentialVisits.js');
    const { orderGroundRepair } = await import('/core/game/battlefield/simulation/repairService.js');
    const { getGroundRepairJob } = await import('/core/game/battlefield/simulation/repairDamage.js');
    const { findChassisServiceSurface } = await import('/web/map-webgl3d/units/fieldRepairPose.js');
    const { sampleHandPositions } = await import('/web/map-webgl3d/units/unitCarriedCargo.js');
    const isHome = which === 'home';
    const state = buildProceduralCampaignGameState([{ name: '研习营地', isHuman: true }, { name: '伙伴聚落', isHuman: false }],
        { mapSeed: 'SANDBOX-DAILY-ACTIONS', regionCount: 44, pixelSandbox: true, startingEra: 'modern' }, {}, {});
    const fid = Object.keys(state.factions)[0];
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    state.factions[fid].era = { index: 3, id: 'modern' };
    state.factions[fid].color = '#259182';
    const raster = getBaseMapRaster(state.campaignMap);
    const i = raster.regionGrid.findIndex((id, at) => id >= 0 && raster.mountainDist[at] > 12 && raster.seaDist[at] > 12
        && Math.abs(at % raster.width / raster.width - 0.5) < 0.25
        && Math.abs(Math.floor(at / raster.width) / raster.height - 0.5) < 0.25);
    if (i < 0) throw new Error('No isolated land for world-actions preview');
    const origin = [(i % raster.width + 0.5) / raster.width, (Math.floor(i / raster.width) + 0.5) / raster.height];
    const center = [(origin[0] - 0.5) * W, (origin[1] - 0.5) * H];
    const site = { id: 'demo-home', kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, ownerFactionId: fid,
        planeX: origin[0], planeY: origin[1], modelYaw: 0, status: 'operational', level: 1, hp: 250, maxHp: 250 };
    state.worldSites = { revision: 1, byId: isHome ? { [site.id]: site } : {} };
    const entrance = isHome && getResidentialEntrance(site, state.campaignMap, 3);
    const sim = new BattlefieldSimulation({ capacity: 24, seed: 1912 });
    const spawn = (role, [x, y]) => {
        const index = sim.spawnUnit({ factionId: fid, role, eraIndex: 3, x, y, exactPosition: true, ignoreFactionLimit: true });
        if (index < 0) throw new Error('Cannot spawn actor ' + role);
        return index;
    };
    const vehicle = isHome ? -1 : spawn(R.CHARIOT, origin);
    const mechanicStart = [origin[0] + 4.5 * M / W, origin[1] - 2.85 * M / H];
    const actor = spawn(isHome ? R.CIVILIAN : R.REPAIR_TECHNICIAN, isHome ? entrance.exterior : mechanicStart);
    if (isHome) {
        sim.fatigue[actor] = 0.68;
        if (!startResidentialVisit(sim, state, actor, site, 1.3)) throw new Error('Resident did not reserve a door');
    } else {
        sim.yaw[vehicle] = sim.prevYaw[vehicle] = 0.21;
        sim.hp[vehicle] = 0.19 * sim.maxHp[vehicle]; // disable drive; keeps the repair replay short
        if (!orderGroundRepair(sim, fid, sim.unitUid[vehicle]).ok) throw new Error('Cannot queue vehicle chassis service');
    }

    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    const film = document.createElement('canvas');
    film.width = 1120;
    film.height = 630;
    renderer.setSize(film.width, film.height);
    const pen = film.getContext('2d');
    const sheet = window.worldActionStills = document.createElement('canvas');
    sheet.width = 1400;
    sheet.height = 1182;
    const spread = sheet.getContext('2d');
    const scene = new T.Scene();
    scene.background = new T.Color(0x33484c);
    const layer = new WebglVoxelUnitsLayer(), sites = new WebglWorldSitesLayer();
    const light = new T.DirectionalLight(0xffead5, 2.20);
    light.position.set(3, 4, 2);
    scene.add(layer.group, sites.group, light, new T.HemisphereLight(0xe4fbff, 0x9a8478, 2.25));
    const slope = isHome ? -0.027 : 0.045;
    const ground = new T.PlaneGeometry(M * 48, M * 44, 32, 32).rotateX(-Math.PI / 2);
    ground.translate(center[0], 0, center[1]);
    const height = (x, y) => 0.65 + ((x - origin[0]) * W) * slope - ((y - origin[1]) * H) * 0.019;
    const gp = ground.getAttribute('position');
    for (let k = 0; k < gp.count; k++) gp.setY(k, height(gp.getX(k) / W + 0.5, gp.getZ(k) / H + 0.5));
    ground.computeVertexNormals();
    scene.add(new T.Mesh(ground, new T.MeshStandardMaterial({ color: isHome ? 0x87908f : 0x748a78, roughness: 0.98 })));
    sites.sync({ campaignMap: state.campaignMap, worldSites: state.worldSites, factions: state.factions, sampleSurfaceElev: height });

    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.001, 32);
    const focus = new T.Vector3(), transform = new T.Matrix4(), lHand = new T.Vector3(), rHand = new T.Vector3();
    const phases = new Set(), captured = new Set();
    const plan = isHome ? ['walkToDoor', 'open', 'enter', 'exit', 'close', 'walkAway']
        : ['approach', 'evaluate', 'takeout', 'field', 'adjust', 'clear'];
    const captions = { approach: '绕到车身侧面', evaluate: '停稳 · 扶车查看', takeout: '取出工具', field: '工具接触车身',
        adjust: '调整姿势 · 再落手', clear: '维修结算 · 后退让路', complete: '维修结算', walkToDoor: '踩踏上阶', alignToEnter: '站稳对齐门把',
        open: '从外侧推门', enter: '跨过门槛', stepAside: '让开门道', inside: '进屋休息', faceExit: '屋内转向',
        walkToInnerLatch: '走向内侧把手', settleInside: '用手握住内侧把手', openToExit: '从内侧拉门',
        walkToExitLine: '退让门扇再转向出口', exit: '迈出门槛', faceLatch: '出门后回身', close: '扶住门把合门',
        releaseLatch: '松手', faceAway: '换脚转身', walkAway: '沿台阶下行', awaiting: '等待维修派工' };
    let frame = 0, phase = 'approach', phaseAt = 0, finishedAt = null, hpChanges = 0, toolFrames = 0, maxGripError = 0;
    let oldHp = !isHome && sim.hp[vehicle];
    function pickFrame(time, job) {
        if (isHome) {
            if (phase === 'walkToDoor' && time - phaseAt < 1.45) return null;
            if ((phase === 'open' || phase === 'openToExit') && job.doorOpen < 0.16) return null;
            if (phase === 'close' && job.doorOpen > 0.14) return null;
            if (phase === 'enter' && time - phaseAt < 0.44) return null;
            if (phase === 'exit' && time - phaseAt < 1.42) return null;
            if (phase === 'walkAway' && time - phaseAt < 2.72) return null;
            return phase;
        }
        if (phase === 'field') {
            if (job.fieldElapsed >= 0.27 && job.fieldElapsed < 0.42) return 'takeout';
            if (job.fieldElapsed >= 0.83 && job.fieldElapsed < 1.55) return 'field';
            if (job.fieldElapsed >= 2.21) return 'adjust';
            return null;
        }
        if (phase === 'approach' && time - phaseAt < 0.4) return null;
        if (phase === 'evaluate' && time - phaseAt < 0.41) return null;
        if (phase === 'clear' && time - phaseAt < 0.68) return null;
        return phase;
    }

    window.renderPose = () => {
        const time = frame / 30;
        while (finishedAt == null && sim.simTimeSec + DT <= time + 1e-7) {
            sim._fixedStep(DT, state);
            const active = isHome ? sim.residentialVisits.get(actor) : getGroundRepairJob(sim, vehicle);
            const stage = active?.phase ?? 'complete';
            if (stage !== phase) { phaseAt = sim.simTimeSec; phase = stage; }
            phases.add(stage);
            if (!isHome && sim.hp[vehicle] !== oldHp) {
                if (sim.hp[vehicle] < oldHp) throw new Error('Repair preview took unrelated damage');
                hpChanges++;
                oldHp = sim.hp[vehicle];
            }
            if (stage === 'complete' && finishedAt == null) finishedAt = sim.simTimeSec;
        }
        const active = isHome ? sim.residentialVisits.get(actor) : getGroundRepairJob(sim, vehicle);
        sim.accumulatorSec = finishedAt == null ? Math.max(0, time - sim.simTimeSec) : 0;
        sites.animate({ battlefieldSim: sim, totalElapsed: time });
        layer.sync({ battlefieldSim: sim, factions: state.factions, residentialDoors: sites.residentialDoors,
            sampleSurfaceElev: height, detailScale: 3, elapsedSec: time, renderDt: 1 / 30 });
        if (!isHome && phase === 'field') {
            const target = layer.getUnitBucket(R.CHARIOT, 3);
            const tool = layer._hands.props.get('spanner-3')?.mesh;
            if (!findChassisServiceSurface(target, active.workPort)) throw new Error('No fixed chassis work area');
            if (tool?.count) {
                const worker = layer.getUnitBucket(R.REPAIR_TECHNICIAN, 3);
                tool.getMatrixAt(0, transform);
                if (!sampleHandPositions(worker, 0, layer._limbTimeUniform.value, lHand, rHand)) throw new Error('Cannot sample wrench grip');
                const err = rHand.distanceTo(lHand.setFromMatrixPosition(transform)) / M;
                maxGripError = Math.max(maxGripError, err);
                if (err > 0.003) throw new Error('Wrench left the hand by ' + err + 'm');
                toolFrames++;
            }
        }

        const entry = sites.residentialDoors?.get(site.id);
        const x = (sim.x[actor] - 0.5) * W;
        const z = (sim.y[actor] - 0.5) * H;
        const span = (isHome && phase !== 'walkToDoor' && phase !== 'walkAway') ? 2.1 : isHome ? 2.26 : 2.20;
        const half = span * M;
        Object.assign(camera, { top: half, bottom: -half, left: -half * 16 / 9, right: half * 16 / 9 });
        camera.updateProjectionMatrix();
        const average = (a, b, t) => a + (b - a) * t;
        const approach = isHome && ['walkToDoor', 'walkAway'].includes(phase);
        if (isHome) {
            focus.set(average(entry.centerX, x, 0.4), average(entry.wy, height(sim.x[actor], sim.y[actor]), 0.55) + 0.90 * M,
                average(entry.centerZ + 0.38 * M, z, approach ? 0.88 : 0.26));
            camera.position.copy(focus).add(new T.Vector3(6.8, approach ? 2.5 : 1.10, 8.6).multiplyScalar(M));
        } else {
            focus.set(average(center[0], x, 0.53), height(sim.x[actor], sim.y[actor]) + 1.06 * M,
                average(center[1], z, 0.45));
            camera.position.copy(focus).add(new T.Vector3(6.45, 3.75, -7.8).multiplyScalar(M));
        }
        camera.lookAt(focus);
        renderer.render(scene, camera);
        pen.drawImage(renderer.domElement, 0, 0);
        pen.fillStyle = '#14232d';
        pen.fillRect(0, 0, 1120, 54);
        pen.fillRect(0, 578, 1120, 52);
        pen.font = 'bold 25px "Microsoft YaHei", sans-serif';
        pen.fillStyle = '#f9eee0';
        pen.fillText(isHome ? '沙盘生活  /  民居台阶与进出' : '沙盘作业  /  载具底盘维修', 21, 36);
        pen.textAlign = 'right';
        pen.fillStyle = '#b4edda';
        pen.fillText(captions[pickFrame(time, active)] || captions[phase] || '离开民居', 1098, 36);
        pen.textAlign = 'left';
        pen.font = '20px "Microsoft YaHei", sans-serif';
        pen.fillStyle = '#cbdadf';
        pen.fillText('仿真 ' + time.toFixed(2) + ' 秒', 21, 611);
        pen.fillText(isHome ? '门扇开度 ' + Math.round((active?.doorOpen ?? 0) * 100) + '%'
            : '车况 ' + Math.round(100 * sim.hp[vehicle] / sim.maxHp[vehicle]) + '%', 299, 611);
        pen.fillText(isHome ? '依据实际门槛和台阶定位' : '到位、停稳后才开始维修', 735, 611);
        const stage = pickFrame(time, active);
        const snap = plan.indexOf(stage);
        if (snap >= 0 && !captured.has(stage)) {
            captured.add(stage);
            spread.drawImage(film, snap % 2 * 700, Math.floor(snap / 2) * 394, 700, 394);
        }
        frame++;
        const done = finishedAt != null && time - finishedAt >= 0.70;
        if (done && (captured.size !== 6 || (isHome ? sites.residentialDoors.get(site.id).progress !== 0
            : hpChanges !== 1 || toolFrames < 30))) throw new Error('Incomplete world action: ' + JSON.stringify({
            captured: [...captured], phases: [...phases], hpChanges, toolFrames, maxGripError,
        }));
        return { photo: film.toDataURL('image/jpeg', 0.93).split(',')[1], done, frame,
            results: { phases: [...phases], keyframes: [...captured], finishedAt, hpChanges, toolFrames, maxGripError } };
    };
}
