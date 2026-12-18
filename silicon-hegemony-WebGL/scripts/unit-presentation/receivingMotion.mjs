// Loaded through the preview's local import map. Replay both sites and people from the same tick.
import * as T from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { CARGO_EDGE_METRES, CARGO_HEIGHT_METRES } from '@silicon-hegemony/core/game/battlefield/logistics/cargoTransferMotion.js';
import { getSiteFootprint, siteFootprintDistance } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { getReceivingPose, RECEIVED_SEC, RECEIVING_CRATE_OFFSET, RECEIVING_CRATE_TRAVEL, RECEIVING_TRAY_TRAVEL } from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglWorldSitesLayer } from '/web/map-webgl3d/webglWorldSitesLayer.js';
import { WebglVoxelUnitsLayer } from '/web/map-webgl3d/webglVoxelUnitsLayer.js';
import { battlefieldPoseAlpha } from '/web/map-webgl3d/units/unitMechanicalPose.js';

const FPS = 30;
const tolerance = 0.002 * m;
const near = (a, b) => Math.abs(a - b) < tolerance;
const matrix = new T.Matrix4();

function bounds(mesh, slot, toBay) {
    if (!mesh.visible || slot >= mesh.count) throw new Error('Missing receiving mesh');
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    mesh.getMatrixAt(slot, matrix);
    return mesh.geometry.boundingBox.clone().applyMatrix4(matrix.premultiply(toBay));
}

// A footprint alone cannot distinguish a real opening from a hatch drawn over a wall.
function verifyPassage(sites, bay, toWorld) {
    const shell = [...sites._assetBuckets.values()].find(bucket => bucket.sites?.some(site => site.id === bay.siteId));
    const edge = CARGO_EDGE_METRES * m / 2;
    const inward = new T.Vector3(0, 0, -1).transformDirection(toWorld);
    const ray = new T.Raycaster(undefined, inward, 0, RECEIVING_CRATE_TRAVEL + edge);
    for (const x of [-edge, 0, edge]) {
        for (const y of [tolerance, CARGO_HEIGHT_METRES * m / 2, CARGO_HEIGHT_METRES * m]) {
            ray.ray.origin.set(x, y, RECEIVING_CRATE_OFFSET).applyMatrix4(toWorld);
            if (ray.intersectObjects([shell.naturalMesh, bay.frameMesh], false).length) throw new Error('Blocked receiving passage');
        }
    }
}

function verifyHandoff(trace, sites, layer) {
    const { ticks, stages, site } = trace;
    const { stored, lift = 0, carry } = stages;
    const footprint = getSiteFootprint(site);
    const bay = sites.receivingBays.get(ticks[stages.opening].record.bay.key);
    // Interpolation lags the ledger by one fixed step. Require the last visible
    // sample to be within one video frame of that boundary, fully behind the door.
    const lastIntake = getReceivingPose(bay, ticks[stored - 1].record, RECEIVED_SEC - trace.dt - 1 / FPS).intake;
    const toBay = new T.Matrix4().makeRotationY(-bay.yaw)
        .multiply(new T.Matrix4().makeTranslation(-bay.wx, -bay.wy, -bay.wz));
    verifyPassage(sites, bay, toBay.clone().invert());
    const mesh = layer.carryCrateMesh;
    mesh.geometry.computeBoundingBox();
    const size = mesh.geometry.boundingBox.getSize(new T.Vector3());
    const scale = new T.Vector3();
    const checks = { lifted: !trace.farm, placed: false, crossed: false, inside: false, closed: false };

    function verify(tick, alpha) {
        const { record, grain, food } = ticks[tick];
        const elapsed = record && T.MathUtils.lerp(record.prevElapsed, record.elapsed, alpha);
        const pose = getReceivingPose(bay, record, elapsed);
        const { intake, extension, open } = pose;
        const tray = bounds(bay.trayMesh, bay.slot, toBay);
        const door = bounds(bay.doorMesh, bay.slot, toBay);
        if (Math.abs(bay.open - open) > 1e-6 || Math.abs(bay.extension - extension) > 1e-6
            || !near(tray.max.y, 0) || !near(tray.max.z, extension * RECEIVING_TRAY_TRAVEL) || !near(door.min.y, open * bay.height)) {
            throw new Error('Door or tray out of sync at tick ' + tick);
        }
        const crate = tick >= lift && tick < stored;
        const stock = trace.farm ? grain : food;
        if (layer.renderedCount !== 1 || layer.renderedCargoCrates !== Number(crate) || (stock > 0) !== (tick >= stored)) {
            throw new Error('Unexpected worker, crate or stock at tick ' + tick);
        }
        if (tick >= stored && !checks.inside) throw new Error('Stock credited before crate cleared the door');
        if (tick >= stages.closed && !open && !extension) checks.closed = true;
        if (!crate) return pose;

        const box = bounds(mesh, 0, toBay);
        scale.setFromMatrixScale(matrix).multiply(size);
        if (!near(scale.x, CARGO_EDGE_METRES * m) || !near(scale.z, CARGO_EDGE_METRES * m)
            || !near(scale.y, CARGO_HEIGHT_METRES * m)) throw new Error('Resized grain box at tick ' + tick);
        if (!record) {
            mesh.getMatrixAt(0, matrix);
            const [x, y, z] = matrix.elements.slice(12, 15);
            const clearance = siteFootprintDistance(footprint, x / W + 0.5, z / H + 0.5);
            if (clearance < CARGO_EDGE_METRES * m / Math.SQRT2) throw new Error('Crate overlaps granary at tick ' + tick);
            if (tick < carry && y > 0.9 * m) checks.lifted = true;
            // The old-save retry deliberately starts in a suppressed, crouched walk.
            if (tick >= carry && y < (trace.farm ? 0.8 : 0.6) * m) throw new Error('Dropped crate at tick ' + tick);
            return pose;
        }

        const { min, max } = box;
        if (min.z < tray.max.z && min.y < tray.max.y - tolerance) throw new Error('Tray intersects crate at tick ' + tick);
        if (min.z < door.max.z && (min.x < -bay.width / 2 || max.x > bay.width / 2 || min.z < -bay.depth
            || max.y > door.min.y || open < 0.999 || !intake)) throw new Error('Crate hits wall or shutter at tick ' + tick);
        const supported = near(min.y, tray.max.y) && min.x >= tray.min.x && max.x <= tray.max.x
            && max.z <= tray.max.z + tolerance && min.z >= -bay.depth;
        const aligned = near((max.x + min.x) / 2, 0) && near((max.z + min.z) / 2, RECEIVING_CRATE_OFFSET - RECEIVING_CRATE_TRAVEL * intake);
        if (!intake && supported && aligned && extension === 1) checks.placed = true;
        if (intake && (!checks.placed || !aligned || !supported)) throw new Error('Unsupported grain box at tick ' + tick);
        if (min.z < 0 && max.z > 0) checks.crossed = true;
        if (intake >= lastIntake - 1e-6 && max.z < 0) checks.inside = true;
        return pose;
    }
    return { checks, verify };
}

export function makeSheet(names) {
    const canvas = document.createElement('canvas');
    canvas.width = 1536;
    canvas.height = 1296;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const remaining = new Set(names);
    function capture(film, name) {
        if (!remaining.delete(name)) return;
        const index = names.indexOf(name);
        ctx.drawImage(film, (index % 2) * 768, Math.floor(index / 2) * 432, 768, 432);
    }
    return { canvas, capture, remaining };
}

// Select frames from the actual mechanism, so a timing change cannot leave stale labels.
function stageName(tick, stages, pose, retry) {
    if (tick >= stages.closed) return '入库完成';
    if (tick >= stages.stored) return '已入库 · 关门';
    if (pose.intake > 0) return '粮箱滑入';
    if (pose.place > 0.08) return '放箱到托板';
    if (pose.extension > 0) return '托板伸出';
    if (tick >= stages.opening) return '仓门开启';
    if (retry) return '失误 · 等待重试';
    if (tick >= stages.turn) return '转向收货口';
    if (tick >= stages.carry) return '搬运';
    if (tick >= stages.lift) return '弯腰抱箱';
    if (tick >= stages.work) return '收割';
    return '走向田垄';
}

function drawOverlay(ctx, crop, name, { pose, gap, grain, food, carried, retry }) {
    ctx.fillStyle = '#122433';
    ctx.fillRect(0, 0, 1280, 64);
    ctx.fillRect(0, 656, 1280, 64);
    ctx.font = 'bold 26px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#fff0c5';
    ctx.fillText(crop ? '平民作业    /    从农田到粮仓' : '平民交粮    /    旧存档粮袋与失误重试', 28, 42);
    ctx.fillStyle = retry ? '#ffa369' : '#92e8cd';
    ctx.textAlign = 'right';
    ctx.fillText(name, 1250, 42);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#dae6f4';
    ctx.fillText('距粮仓外缘   ' + gap.toFixed(2) + ' m', 28, 698);
    ctx.fillText(crop ? '在途原粮   ' + carried : '紧张度   ' + Math.round(pose.tension * 100) + '%', 386, 698);
    ctx.fillStyle = crop && grain ? '#92e8cd' : '#dae6f4';
    ctx.fillText(crop ? '原粮库存   ' + grain : '在途粮食   ' + carried, 698, 698);
    ctx.fillStyle = !crop && food ? '#92e8cd' : '#dae6f4';
    ctx.fillText('成品粮库存   ' + food, 996, 698);
}

function positionCamera(camera, trace, seconds, x, z) {
    const { farm, stages: { carry, turn }, dt } = trace;
    const { smoothstep } = T.MathUtils;
    const start = farm ? 1 - smoothstep(seconds, 0.35, 2.7) : 0;
    const walk = farm ? smoothstep(seconds, carry * dt + 0.35, carry * dt + 3.2)
        * (1 - smoothstep(seconds, turn * dt - 4.4, turn * dt - 1.0)) : 0;
    const approach = smoothstep(seconds, turn * dt - 3.8, turn * dt - 1);
    const half = (1.4 + start * 3.85 + walk * 11.1 - approach * 0.13) * m;
    Object.assign(camera, { left: -half * 16 / 9, right: half * 16 / 9, top: half, bottom: -half });
    camera.updateProjectionMatrix();
    const focus = new T.Vector3(x - walk * 6.5 * m, (0.95 + walk * 1.8) * m, z - (0.32 + approach * 0.19 + walk * 5.65) * m);
    camera.position.set(6, 2.15 + 5.5 * start + walk * 2.7 - 0.64 * approach, 1.35 + 8.75 * walk + 3.05 * approach)
        .multiplyScalar(4 * m).add(focus);
    camera.lookAt(focus);
}

export function setupWarehouseScene(trace, role, film) {
    const { site, farm, rows, rowIndex, ticks } = trace;
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(film.width, film.height);
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.001, 32);
    const scene = new T.Scene(), layer = new WebglVoxelUnitsLayer(), sites = new WebglWorldSitesLayer();
    const light = new T.DirectionalLight(0xffecd4, 2.35);
    light.position.set(3, 5, 3);
    scene.add(layer.group, sites.group, light, new T.HemisphereLight(0xe5f6fd, 0xbac1b8, 1.78));
    scene.add(new T.Mesh(new T.PlaneGeometry(400, 300).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: 0x788269 })));
    const sim = new BattlefieldSimulation({ capacity: 8, seed: 17 });
    const fid = site.ownerFactionId, region = site.regionId;
    const state = sim._lastStateRef = { campaignMap: { regionsById: { [region]: { id: region, planeX: site.planeX, planeY: site.planeY } } },
        worldSites: { byId: { [site.id]: site } }, factions: { [fid]: { id: fid, color: '#da7041', era: { index: 3 } } } };
    if (farm) {
        state.worldSites.byId[farm.id] = farm;
        sim.cropRows.set(farm.id, { rows });
    }
    const ground = () => 0;
    sites.sync({ ...state, sampleSurfaceElev: ground });
    const bed = farm && sites.cropBeds.find(b => b.id === farm.id && b.row === rowIndex);
    const i = sim.spawnUnit({ role, factionId: fid, x: ticks[0].pose.x, y: ticks[0].pose.y, exactPosition: true, eraIndex: 3 });
    return { renderer, camera, scene, layer, sites, sim, state, ground, bed, i };
}

export function setupReceivingMotion(trace) {
    const { farm, site, ticks, stages, rows, rowIndex, dt } = trace;
    const { work, lift, carry, turn, opening, stored, closed } = stages;
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const overview = farm && makeSheet(['field', 'cut', 'lift', 'walk', 'place', 'done']);
    const closeup = makeSheet([farm ? 'turn' : 'retry', 'open', 'extend', 'place', 'intake', 'close']);
    window.receivingSheet = (overview || closeup).canvas;
    window.baySheet = closeup.canvas;

    const { renderer, camera, scene, layer, sites, sim, state, ground, bed, i } = setupWarehouseScene(trace, R.CIVILIAN, film);
    const { verify, checks } = verifyHandoff(trace, sites, layer);
    let strokes = 0, touching = false, frame = 0;

    window.renderPose = () => {
        const seconds = frame / FPS;
        const time = seconds / dt;
        const tick = Math.min(ticks.length - 1, Math.floor(time + 1e-7));
        const snapshot = ticks[tick];
        const { pose, gap, grain, food, row, load, record, retry } = snapshot;
        for (const [key, value] of Object.entries(pose)) sim[key][i] = value;
        sim.walkingTurns.clear();
        if (ticks[tick].turn) sim.walkingTurns.set(i, ticks[tick].turn);
        if (farm) rows[rowIndex] = row;
        sim.harvestLoads.clear();
        sim.receivingBays.clear();
        if (load) sim.harvestLoads.set(i, load);
        if (record) sim.receivingBays.set(record.bay.key, record);
        sim.accumulatorSec = Math.max(0, seconds - tick * dt);
        sim.simTimeSec = tick * dt;
        sim.stepCount = tick;
        sites.animate({ battlefieldSim: sim, elapsedSec: seconds, dt: 1 / FPS });
        layer.sync({ battlefieldSim: sim, factions: state.factions, elapsedSec: seconds,
            sampleSurfaceElev: ground, renderDt: 1 / FPS, detailScale: 3 });
        const alpha = battlefieldPoseAlpha(sim);
        const motion = verify(tick, alpha);
        const x = (T.MathUtils.lerp(pose.prevX, pose.x, alpha) - 0.5) * W;
        const z = (T.MathUtils.lerp(pose.prevY, pose.y, alpha) - 0.5) * H;
        positionCamera(camera, trace, seconds, x, z);
        renderer.render(scene, camera);
        ctx.drawImage(renderer.domElement, 0, 0);
        drawOverlay(ctx, farm, stageName(tick, stages, motion, retry), snapshot);

        if (farm) {
            if (!bed || (bed.last === 1) !== (tick < carry)) throw new Error('Crop growth does not match harvest at tick ' + tick);
            if (time >= work * 0.45) overview.capture(film, 'field');
            // On the first work tick the renderer still interpolates the end of the turn.
            if (tick > work && tick < lift) {
                const tool = layer._hands.props.get('hoe-3')?.mesh;
                if (tool?.count !== 1) throw new Error('Missing harvesting tool at tick ' + tick);
                tool.getMatrixAt(0, matrix);
                const contact = matrix.elements[13] < 0.03 * m;
                if (contact && !touching && ++strokes === 2) overview.capture(film, 'cut');
                touching = contact;
            }
            if (time >= lift + (carry - lift) * 0.47) overview.capture(film, 'lift');
            if (time >= carry + (turn - carry) * 0.51) overview.capture(film, 'walk');
            if (checks.placed) overview.capture(film, 'place');
            if (tick >= closed) overview.capture(film, 'done');
        }
        if (tick >= turn && tick < opening) closeup.capture(film, 'turn');
        if (retry) closeup.capture(film, 'retry');
        if (motion.open > 0.45 && motion.open < 0.7 && tick < stored) closeup.capture(film, 'open');
        if (motion.extension > 0.95) closeup.capture(film, 'extend');
        if (checks.placed) closeup.capture(film, 'place');
        if (motion.intake >= 0.27 && motion.intake < 0.45) closeup.capture(film, 'intake');
        if (tick >= stored && motion.open < 0.45 && motion.open > 0) closeup.capture(film, 'close');
        const done = ++frame >= Math.ceil(ticks.length * dt * FPS);
        if (done && (Object.values(checks).includes(false) || (farm && (strokes !== 4 || overview.remaining.size)) || closeup.remaining.size)) {
            throw new Error('Missing motion: ' + JSON.stringify({ checks, strokes, samples: [...closeup.remaining] }));
        }
        return { photo: film.toDataURL('image/jpeg', 0.95).split(',')[1], frame, done,
            results: { ...checks, strokes, grain, food, completedAt: stored * dt, closedAt: closed * dt, gap } };
    };
}
