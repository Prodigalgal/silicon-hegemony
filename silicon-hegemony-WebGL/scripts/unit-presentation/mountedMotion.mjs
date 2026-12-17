// Direct the unit with a scripted speed and heading. The integrator,
// stride clock, rig, terrain sampling and meshes are the game's own.
export async function setupMountedMotion(name) {
    const T = await import('three');
    const { WebglVoxelUnitsLayer } = await import('/web/map-webgl3d/webglVoxelUnitsLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H } = await import('/core/game/physicalScale.js');
    const { updateUnitStridePhases } = await import('/core/game/battlefield/simulation/physicalMotion.js');
    const { getGroundDriveProfile, groundSpeedToPlane, integrateGroundDrive } = await import('/core/game/battlefield/simulation/groundVehicleMotion.js');
    const { getEraRoleSpec } = await import('/core/game/eraCatalog.js');
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1280, 720);
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const stills = window.mountStills = document.createElement('canvas');
    stills.width = 1536;
    stills.height = 864;
    const sheet = stills.getContext('2d');
    const scene = new T.Scene();
    const layer = new WebglVoxelUnitsLayer();
    const k = new T.DirectionalLight(0xffe9c8, 2.3);
    const sky = new T.DirectionalLight(0xc5eaff, 1.65);
    k.position.set(-4, 4, 2);
    sky.position.set(2, 1, -3);
    scene.add(layer.group, k, sky, new T.HemisphereLight(0xf6ffff, 0xc1bda9, 1.73));
    scene.background = new T.Color(0xabc2c0);
    const boarding = name === 'deck0' || name === 'deck1';
    const shift = name.startsWith('park') || name.startsWith('relief');
    const cart = shift || boarding || name === 'chariot0' || name === 'chariot1';
    const role = cart ? R.CHARIOT : R.TANK;
    const era = name.endsWith('0') ? 0 : 1;
    const title = cart ? (era ? '古典战车' : '原始战车') : '古典骑乘';
    const half = (cart ? 2.26 : 2.05) * m;
    const camera = new T.OrthographicCamera(-half * 16 / 9, half * 16 / 9, half, -half, 0.0001, 40);
    const ground = (x, z) => z * 0.042 + m * 0.09 * Math.sin(z / m * 1.2) * Math.cos(x / m * 0.7);
    const height = (x, y) => ground((x - 0.5) * W, (y - 0.5) * H);
    const normal = (x, y, out) => {
        out[0] = (height(x - m * 0.05 / W, y) - height(x + m * 0.05 / W, y)) / (m * 0.1);
        out[1] = 1;
        out[2] = (height(x, y - m * 0.05 / H) - height(x, y + m * 0.05 / H)) / (m * 0.1);
    };
    const land = new T.PlaneGeometry(m * 44, m * 80, 220, 400).rotateX(-Math.PI / 2).translate(0, 0, m * 25);
    const vertices = land.attributes.position;
    const colors = [];
    for (let i = 0; i < vertices.count; i++) {
        const x = vertices.getX(i), z = vertices.getZ(i);
        vertices.setY(i, ground(x, z));
        const c = new T.Color(0x777e60).lerp(new T.Color(0x99906e), 0.5 + 0.36 * Math.sin(z * 7) + 0.13 * Math.cos(x * 36));
        colors.push(c.r, c.g, c.b);
    }
    land.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    land.computeVertexNormals();
    scene.add(new T.Mesh(land, new T.MeshStandardMaterial({ vertexColors: true })));
    const stones = new T.InstancedMesh(new T.DodecahedronGeometry(0.044 * m), new T.MeshStandardMaterial(), 3100);
    for (let n = 0; n < stones.count; n++) {
        const x = m * (((n * 7.3183) % 27) - 10), z = m * ((n * 4.4279) % 54 - 4);
        stones.setMatrixAt(n, new T.Matrix4().makeScale(0.5 + n % 3, 0.52, 1.5).setPosition(x, ground(x, z), z));
        stones.setColorAt(n, new T.Color([0x827858, 0x655e47, 0x9b906f, 0x8c815e][n % 4]));
    }
    scene.add(stones);
    const sim = new BattlefieldSimulation({ capacity: 16, seed: 499 });
    const i = sim.spawnUnit({ role, eraIndex: era, x: 0.5, y: 0.5, factionId: 'blue', exactPosition: true });
    sim.yaw[i] = sim.prevYaw[i] = sim.prevTurretYaw[i] = sim.turretYaw[i] = 0;
    const { attachGroundEquipmentCrew, staffStartingEquipment, stepEquipmentCrews, equipmentLacksCrew }
        = await import('/core/game/battlefield/simulation/equipmentCrew.js');
    const home = { id: 'home', planeX: 0.5, planeY: 0.5, polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] };
    const state = { campaignMap: { regionsById: { home }, adjacencyById: {} }, worldSites: { byId: {} },
        factions: { blue: { id: 'blue', era: { index: era } } } };
    let crew;
    if (boarding) {
        for (const side of [-1, 1]) {
            const id = sim.spawnUnit({ role: side < 0 ? R.RIFLEMAN : R.ARCHER, eraIndex: era, factionId: 'blue',
                x: 0.5 + side * 0.42 * m / W, y: 0.5 - (side < 0 ? 4.6 : 6.25) * m / H, exactPosition: true });
            sim.yaw[id] = sim.prevYaw[id] = 0;
        }
        crew = attachGroundEquipmentCrew(sim, i, null);
        sim._syncSiteSpatialCache(state);
    } else if (cart) {
        if (staffStartingEquipment(sim, {}, i) !== 2) throw new Error('Missing chariot crew');
    }
    const sceneShift = shift && await (await import('/preview/chariotShift.mjs')).createShift({ name, sim, state, i, era, R, m, W, H });
    if (shift) crew = sceneShift.crew;
    sim._rebuildSpatialHash();
    const drive = getGroundDriveProfile(role, era, getEraRoleSpec(role, era));
    const bucket = layer.ensureUnitEraBucket(role, era);
    const factions = { blue: { id: 'blue', color: '#33608c' } };
    let speed = name.startsWith('park') ? 3.6 : 0, frame = 0;
    const marks = shift ? sceneShift.marks : boarding ? [36, 124, 166, 219] : [40, 103, 172, 272];
    const heights = [-1, -1, -1, -1];
    const max = { speed: 0, high: 0, captures: 0 };
    function advance(t) {
        sim.prevX.set(sim.x);
        sim.prevY.set(sim.y);
        sim.prevYaw.set(sim.yaw);
        sim.prevTurretYaw[i] = sim.turretYaw[i];
        sim.prevStridePhase.set(sim.stridePhase);
        sim.prevGroundTravel[i] = sim.groundTravel[i];
        sim.prevGroundTurn[i] = sim.groundTurn[i];
        if (shift) sceneShift.before(t);
        if (cart) stepEquipmentCrews(sim, state, dt);
        if (boarding || shift) sim._resolveSolidCollisions(state);
        if (shift) {
            speed = sceneShift.after(dt);
            updateUnitStridePhases(sim);
            sim.stepCount++;
            sim.simTimeSec += dt;
            return;
        }
        const waiting = boarding && (t < 5.4 || equipmentLacksCrew(sim, i));
        const desired = waiting || t < 0.25 ? 0 : t < 2.4 ? 1.65 : t < 4.3 ? 3.8 : t < 7.1 ? 8.8 : t < 8.4 ? 2.2 : t < 9.35 ? 1.7 : 0;
        const heading = t < 6.7 ? 0 : t < 8.45 ? 0.68 : 1.58;
        const [vx, vy] = groundSpeedToPlane(desired, heading);
        const next = integrateGroundDrive({ x: sim.x[i], y: sim.y[i], yaw: sim.yaw[i], speed, vx, vy, dt, drive, reverseAllowed: false });
        speed = next.speed;
        sim.x[i] = next.x;
        sim.y[i] = next.y;
        sim.yaw[i] = next.yaw;
        sim.turretYaw[i] = heading;
        [sim.vx[i], sim.vy[i]] = groundSpeedToPlane(speed, next.yaw);
        updateUnitStridePhases(sim);
        sim.stepCount++;
        sim.simTimeSec += dt;
    }
    window.renderPose = () => {
        const time = frame / 30;
        while (sim.simTimeSec + dt <= time + 1e-7) advance(sim.simTimeSec + dt);
        sim.accumulatorSec = Math.max(0, time - sim.simTimeSec);
        layer.sync({ battlefieldSim: sim, factions, sampleSurfaceElev: height, sampleSurfaceNormal: normal,
            renderDt: 1 / 30, elapsedSec: time, detailScale: 3 });
        const track = bucket.mount.tracks.get(i);
        if (!track || bucket.mount.count.value !== 1) throw new Error('missing mount rig');
        const { x, z, feet } = track;
        max.speed = Math.max(max.speed, speed);
        max.high = Math.max(max.high, ...feet.map(foot => foot.lift / m));
        const focus = new T.Vector3(x, ground(x, z) + m * 1.31, z);
        const follow = boarding ? Math.min(1, Math.max(0, (time - 4.25) / 1.75)) : 1;
        focus.z -= (1 - follow) * m * (1.52 + Math.max(0, 1.53 - time));
        focus.y -= (1 - follow) * m * 0.19;
        if (boarding) {
            camera.zoom = 0.86 + 0.14 * follow - 0.17 * Math.max(0, 1 - time / 1.55);
            camera.updateProjectionMatrix();
        }
        if (shift) {
            const angle = -0.88 + 1.35 * Math.max(0, Math.min(1, (time - 8.6) / 3.1));
            focus.z -= m * (1.93 + 0.42 * Math.max(0, 1 - time));
            focus.y -= m * 0.24;
            camera.zoom = 0.83 - (name.startsWith('relief') ? 0.18 * Math.max(0, 1 - time / 2) : 0);
            camera.updateProjectionMatrix();
            camera.position.copy(focus).add(new T.Vector3(-1, 0.51, angle));
        } else camera.position.copy(focus).add(new T.Vector3(-0.93, boarding ? 0.54 - 0.13 * follow : 0.20,
            boarding ? -1.35 + 2.18 * follow : 0.35));
        camera.lookAt(focus);
        renderer.render(scene, camera);
        ctx.drawImage(renderer.domElement, 0, 0);
        ctx.fillStyle = '#122330ed';
        ctx.fillRect(0, 0, 1280, 65);
        ctx.fillRect(0, 658, 1280, 62);
        ctx.fillStyle = '#f1e7d4';
        ctx.font = 'bold 29px Microsoft YaHei';
        ctx.textAlign = 'left';
        const occupied = crew?.members.filter(p => p?.phase === 'seated').length;
        const stage = boarding && occupied < 2 ? '等待乘员' : speed < 0.1 ? '停步' : time > 6.7 ? '减速转向' : speed < 2.2 ? '慢步' : speed < 5 ? '小跑' : '快跑';
        ctx.fillText(title + '  /  ' + (shift ? sceneShift.label() : stage), 32, 44);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffcf87';
        ctx.fillText(speed.toFixed(2) + '  m/s', 1246, 44);
        ctx.font = 'bold 24px Microsoft YaHei';
        ctx.textAlign = 'left';
        if (boarding || shift) {
            const rows = shift && sceneShift.rows();
            for (const [j, member] of crew.members.entries()) {
                ctx.fillStyle = member?.phase === 'seated' ? '#96e8cc' : '#ffce88';
                const label = member?.phase === 'seated' ? '已就位' : member?.phase !== 'mounting' ? '走向车尾'
                    : member.stowProgress < 1 ? '收好装备' : '登车  ' + Math.round(member.progress * 100) + '%';
                ctx.fillText((j ? '右侧乘员' : '左侧驭手') + '   ' + (shift ? rows[j] : label), 32 + j * 470, 698);
            }
            ctx.fillStyle = '#f1e7d4';
            ctx.fillText('到位    ' + occupied + ' / 2', 1060, 698);
        } else for (let j = 0; j < 4; j++) {
            const foot = feet[j];
            ctx.fillStyle = foot.planted ? '#96e8cc' : '#ffce88';
            const cm = Math.round(foot.lift / m * 100);
            const moving = cm ? '抬蹄 ' + cm + ' cm' : '换步';
            ctx.fillText(['左前', '右前', '左后', '右后'][j] + '   ' + (foot.planted ? '支撑' : moving), 38 + j * 320, 698);
        }
        const pic = marks.findIndex(mark => Math.abs(frame - mark) <= (boarding || shift ? 0 : 8));
        const lift = Math.max(...feet.map(foot => foot.lift));
        if (pic >= 0 && heights[pic] < lift) {
            if (heights[pic] < 0) max.captures++;
            heights[pic] = lift;
            sheet.drawImage(film, pic % 2 * 768, Math.floor(pic / 2) * 432, 768, 432);
        }
        const done = ++frame === (shift ? 420 : 330);
        if (done && shift) max.phases = sceneShift.verify();
        if (done && (max.captures !== 4 || (!shift && (max.speed < (boarding ? 4 : 8) || max.high < 0.16 || !feet.every(f => f.planted))))) {
            throw new Error('Incomplete mounted motion ' + JSON.stringify(max));
        }
        return { frame, photo: film.toDataURL('image/jpeg', 0.95).split(',')[1], done, results: max };
    };
}
