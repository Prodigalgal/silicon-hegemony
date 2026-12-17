// Sample both views from the same WebGL instances. Only the trail dots and labels
// are drawn in screen space. Both cameras keep their zoom through contact.
export async function setupShaftMotion() {
    const T = await import('three');
    const { WebglProjectilesLayer } = await import('/web/map-webgl3d/webglProjectilesLayer.js');
    const { BattlefieldSimulation } = await import('/core/game/battlefield/battlefieldSim.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt } = await import('/core/game/battlefield/battlefieldCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W } = await import('/core/game/physicalScale.js');
    const film = document.createElement('canvas');
    film.width = 1280;
    film.height = 720;
    const ctx = film.getContext('2d');
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    const wide = 860, close = 366, h = 200, ground = 0.68;
    renderer.setSize(wide, h);
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.005, 8);
    const rows = [
        [R.ROCKET_TROOPER, 0, 'javelinMesh', 'javelin', '标枪'],
        [R.ARCHER, 0, 'arrowMesh', 'arrow', '弓箭'],
        [R.MG_TROOPER, 1, 'crossbowBoltMesh', 'crossbow_bolt', '弩矢'],
    ].map(([role, unitEra, mesh, name, label]) => {
        const sim = new BattlefieldSimulation({ capacity: 8 });
        const scene = new T.Scene(), layer = new WebglProjectilesLayer();
        const key = new T.DirectionalLight(0xfff6e8, 2.6);
        key.position.set(1, 4, 3);
        scene.add(layer.group, key, new T.HemisphereLight(0xfffaff, 0xe2dcca, 1.9));
        sim.projectiles.fireForUnit({ role, unitEra, factionIdx: 0, startX: 0.5, startY: 0.5,
            targetX: 0.5 + 20 * m / W, targetY: 0.5, jitterSeed: 11, hitRate: 1 });
        return { sim, layer, scene, mesh, name, label, dots: [], contact: null };
    });
    function view(row, left, top, width, pixels, x, y, tracking) {
        const halfX = width * m / (pixels * 2), halfY = h * m / (pixels * 2);
        Object.assign(camera, { left: -halfX, right: halfX, top: halfY, bottom: -halfY });
        camera.position.set(x, ground + y, 2);
        camera.updateProjectionMatrix();
        const floor = h * 0.5 + y * pixels / m;
        ctx.save();
        ctx.translate(left, top);
        ctx.beginPath();
        ctx.rect(0, 0, width, h);
        ctx.clip();
        const sky = ctx.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, '#90b5c1');
        sky.addColorStop(1, '#efdfbd');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, width, h);
        ctx.fillStyle = '#847157';
        ctx.fillRect(0, floor, width, h);
        ctx.fillStyle = '#51644c';
        ctx.fillRect(0, floor, width, 3);
        if (!tracking) {
            ctx.fillStyle = '#18395090';
            for (const dot of row.dots) {
                ctx.beginPath();
                ctx.arc(width / 2 + (dot.x - x) * pixels / m, floor - (dot.y - ground) * pixels / m, 1.65, 0, 2 * Math.PI);
                ctx.fill();
            }
        }
        renderer.setViewport(0, 0, width, h);
        renderer.render(row.scene, camera);
        ctx.drawImage(renderer.domElement, 0, 0, width, h, 0, 0, width, h);
        ctx.restore();
    }
    const mat = new T.Matrix4();
    let frame = 0;
    window.renderPose = () => {
        const time = Math.max(0, frame - 8) / 90;
        ctx.fillStyle = '#0f2031';
        ctx.fillRect(0, 0, film.width, film.height);
        ctx.fillStyle = '#f7e3af';
        ctx.font = 'bold 24px "Microsoft YaHei"';
        ctx.fillText('空中轨迹与落地姿态', 20, 40);
        ctx.font = '18px "Microsoft YaHei"';
        ctx.fillStyle = '#c1d6dc';
        ctx.fillText('1/3 倍速     ·     圆点标出经过的位置', 310, 39);
        ctx.fillText('跟随近景     ·     固定倍率', 904, 39);
        rows.forEach((row, index) => {
            const { sim, layer, name, mesh, label } = row;
            while (sim.simTimeSec + dt <= time + 1e-8) {
                sim.projectiles.step(dt, sim, {});
                sim.simTimeSec += dt;
            }
            sim.accumulatorSec = time - sim.simTimeSec;
            layer.sync({ battlefieldSim: sim, sampleSurfaceElev: () => ground, renderDt: 1 / 90 });
            const airborne = layer[mesh].count > 0;
            const current = airborne ? layer[mesh] : layer.impactModels.buckets[name].mesh;
            if (current.count !== 1) throw new Error('Missing instance ' + name);
            current.getMatrixAt(0, mat);
            const tip = new T.Vector3(0, 0, current.geometry.boundingBox.max.z).applyMatrix4(mat);
            const center = new T.Vector3().setFromMatrixPosition(mat);
            if (airborne && frame % 4 === 0) row.dots.push(tip);
            if (!airborne && row.contact === null) row.contact = sim.simTimeSec;
            const top = 65 + index * 214;
            view(row, 18, top, wide, 27, 12.65 * m, 3 * m, false);
            view(row, 894, top, close, 122, center.x, Math.max(0.59 * m, center.y - ground), true);
            ctx.fillStyle = '#172e40';
            ctx.font = 'bold 22px "Microsoft YaHei"';
            ctx.fillText(label, 37, top + 33);
            ctx.font = '16px "Microsoft YaHei"';
            ctx.fillText(airborne ? '飞行中' : '已着地', 37, top + 57);
        });
        frame++;
        return { photo: film.toDataURL('image/jpeg', 0.96).split(',')[1], frame, done: frame === 151,
            results: rows.map(row => [row.name, row.contact]) };
    };
}
