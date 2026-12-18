import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { exportCart } from './cart.mjs';

const { glb, trace } = await exportCart();
console.log('GLB', { bytes: glb.length, meshes: trace.meshes, triangles: trace.triangles,
    taggedVertices: trace.taggedVertices, poses: trace.frames.length });
const temp = await realpath(tmpdir());
const path = await mkdtemp(join(temp, 'silicon-godot-check-'));
try {
    await writeFile(join(path, 'cart.glb'), glb);
    await writeFile(join(path, 'road.json'), JSON.stringify(trace));
    await copyFile(new URL('./check.gd', import.meta.url), join(path, 'check.gd'));
    const project = `config_version=5
[application]
config/name="Silicon local probe"
config/use_custom_user_dir=false
[physics]
3d/physics_engine="Jolt Physics"
physics_ticks_per_second=60
[rendering]
renderer/rendering_method="gl_compatibility"
`;
    const args = ['--headless', '--path', path, '--log-file', join(path, 'probe.log'),
        '--fixed-fps', '60', '--quit-after', '300', '--script', 'res://check.gd'];
    // The first run measures the engine defaults. Only the second is tuned
    // for a small prop. Do not hide the measured penetration in either run.
    for (const tuned of [false, true]) {
        const settings = tuned ? project.replace('[physics]', '[physics]\njolt_physics_3d/simulation/penetration_slop=0.002') : project;
        await writeFile(join(path, 'project.godot'), settings);
        const { stdout, stderr } = await promisify(execFile)(process.env.GODOT_BIN || 'godot', args,
            { windowsHide: true, timeout: 45000, env: { ...process.env, APPDATA: path, XDG_DATA_HOME: path } });
        if (stderr) console.error(stderr);
        const report = stdout.split(/\r?\n/).find(line => line.startsWith('PROBE '));
        if (!report) throw new Error('Godot did not return a result: ' + stdout.slice(-512));
        const result = JSON.parse(report.slice(6));
        console.log(tuned ? 'small prop' : 'baseline', result);
        if (result.physics !== 'Jolt Physics' || result.frames !== trace.frames.length ||
            !Number.isFinite(result.crate_bottom_y_m) || Math.abs(result.crate_bottom_y_m) > result.tolerance_m + 0.001 ||
            (tuned && (result.tolerance_m !== 0.002 || Math.abs(result.crate_bottom_y_m) > 0.01))) {
            throw new Error('Unexpected motion or box contact');
        }
    }
} finally {
    if (dirname(path) === temp && basename(path).startsWith('silicon-godot-check-') && await realpath(path) === path) {
        await rm(path, { recursive: true, force: true });
    }
}
