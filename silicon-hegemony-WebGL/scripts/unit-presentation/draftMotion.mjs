// Two isolated lanes run the real road integrator over the same elapsed time.
export async function setupDraftMotion(name) {
    const turning = name === 'curve';
    const T = await import('three');
    const { WebglSandboxConvoysLayer } = await import('/web/map-webgl3d/webglSandboxConvoysLayer.js');
    const { BATTLEFIELD_STEP_DT: dt } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { WORLD_UNITS_PER_METRE: metre } = await import('/core/game/physicalScale.js');
    const { updateRoadVehicleMotion } = await import('/core/game/battlefield/simulation/physicalMotion.js');
    const { SANDTABLE_DEPTH: depth, SANDTABLE_WIDTH: width } = await import('/web/map-webgl3d/webglSandtableLayout.js');
    const { getRoadDriveProfile, groundSpeedToPlane, integrateGroundDrive } = await import('/core/game/battlefield/simulation/groundVehicleMotion.js');
    const drive = getRoadDriveProfile(0);
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    const w = 1280, h = 428, half = (turning ? 1.82 : 1.41) * metre;
    renderer.setSize(w, h);
    const camera = new T.OrthographicCamera(-half * w / h, half * w / h, half, -half, 0.001, 30);
    const scene = new T.Scene();
    scene.background = new T.Color(0x2d424f);
    const light = new T.DirectionalLight(0xffeed6, 2.2);
    const rim = new T.DirectionalLight(0xe3efff, 1.4);
    light.position.set(2, 3, 2);
    rim.position.set(-1, 2, -2);
    const traffic = new WebglSandboxConvoysLayer();
    scene.add(traffic.group, light, rim, new T.HemisphereLight(0xfff7ef, 0xc9d3dc, 1.7));
    const road = new T.Group();
    const floor = new T.Mesh(new T.PlaneGeometry(22, 22), new T.MeshStandardMaterial({ color: 0x495d65, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.0004;
    road.add(floor, new T.GridHelper(128 * metre, 128, 0x60818d, 0x526c78));
    const stripe = new T.MeshStandardMaterial({ color: 0x9db1b7 });
    for (let i = -6; i < 32; i++) {
        const mark = new T.Mesh(new T.BoxGeometry(0.12 * metre, 0.01 * metre, 0.44 * metre), stripe);
        mark.position.set(1.06 * metre, 0, i * metre);
        road.add(mark);
    }
    scene.add(road);
    const film = document.createElement('canvas');
    film.width = w;
    film.height = h * 2;
    const ctx = film.getContext('2d');
    const tracks = (turning ? [0.09, -0.09] : [0, 0.12]).map((grade, k) => ({
        grade, cross: turning ? 0.14 : 0, k, speed: (turning ? [1.8, -0.8] : [1, 2.8])[k], simTime: 0,
        c: { id: 1 + k, factionId: 'blue', mode: 'road', purpose: 'transfer', cargoKind: 'grain', eraIndex: 0,
            x: 0.5, prevX: 0.5, y: 0.5, yaw: 0, status: 'enroute', moveSpeedRatio: k ? 0.92 : 0.32 },
    }));
    let frame = 0;
    window.renderPose = () => {
        const time = frame / 30;
        for (const lane of tracks) {
            const { grade, cross, k, speed, c } = lane;
            while (lane.simTime < time + 1e-7) {
                c.prevX = c.x;
                c.prevY = c.y;
                c.prevYaw = c.yaw;
                if (turning) {
                    const [vx, vy] = groundSpeedToPlane(speed, c.yaw);
                    Object.assign(c, integrateGroundDrive({ drive, x: c.x, y: c.y, yaw: c.yaw,
                        speed, dt, vx, vy, steeringHint: k ? -0.21 : 0.21 }));
                    c.moveSpeedRatio = k ? 0.32 : 0.92;
                } else c.y += dt * speed * metre / depth;
                updateRoadVehicleMotion(c, dt);
                lane.simTime += dt;
            }
            const accumulatorSec = Math.max(0, Math.min(dt, time - lane.simTime + dt));
            traffic.sync({ battlefieldSim: { convoys: [c], accumulatorSec }, enabled: true, elapsedSec: time,
                renderDt: 1 / 30, isPaused: false,
                sampleSurfaceElev: (x, y) => (x - 0.5) * width * cross + (y - 0.5) * depth * grade });
            // The camera tracks the convoy while road markings stay fixed in world space.
            const alpha = accumulatorSec / dt;
            const heading = c.prevYaw + (c.yaw - c.prevYaw) * alpha;
            const x = (c.prevX + (c.x - c.prevX) * alpha - 0.5) * width + Math.sin(heading) * 0.55 * metre;
            const z = (c.prevY + (c.y - c.prevY) * alpha - 0.5) * depth + Math.cos(heading) * 0.55 * metre;
            const eye = x * cross + z * grade + 0.86 * metre;
            const angle = turning ? 0.64 * heading - 0.16 : 0;
            road.rotation.set(-Math.atan(grade), 0, Math.atan(cross / Math.hypot(1, grade)), 'YXZ');
            camera.position.set(x + Math.cos(angle), eye + (turning ? 0.59 : 0.205), z - Math.sin(angle) - 0.23);
            camera.lookAt(x, eye, z);
            renderer.render(scene, camera);
            const top = k * h;
            ctx.drawImage(renderer.domElement, 0, top);
            ctx.fillStyle = '#142431';
            ctx.fillRect(0, top, 268, 48);
            ctx.font = 'bold 21px Microsoft YaHei, sans-serif';
            ctx.fillStyle = '#f3eee7';
            const label = turning ? (k ? '倒车   /   坡地转弯' : '前行   /   坡地转弯') : (k ? '小跑   /   上坡 12%' : '慢步   /   平地');
            ctx.fillText(label, 24, top + 32);
            ctx.fillStyle = '#142431';
            ctx.fillRect(w - 184, top, 184, 48);
            ctx.font = '22px Consolas, monospace';
            ctx.fillStyle = '#f1c672';
            ctx.fillText(speed.toFixed(1) + ' m/s', w - 132, top + 32);
        }
        ctx.fillStyle = '#142431';
        ctx.fillRect(0, h - 2, w, 4);
        frame++;
        return { photo: film.toDataURL('image/jpeg', 0.95).split(',')[1], done: frame >= 180, frame,
            results: tracks.map(({ speed, grade, cross }) => ({ speed, grade, cross })) };
    };
}
