/** Run from the WebGL package. Local synthetic states, no server, saves or AI endpoints. */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { renderUnitSheet } from './unit-presentation/sheet.mjs';
import { setupHandlingMotion } from './unit-presentation/handlingMotion.mjs';
import { setupDraftMotion } from './unit-presentation/draftMotion.mjs';
import { setupTruckMotion } from './unit-presentation/truckMotion.mjs';
import { setupPaceMotion } from './unit-presentation/paceMotion.mjs';
import { setupWorkerMotion } from './unit-presentation/workerMotion.mjs';
import { setupMountedMotion } from './unit-presentation/mountedMotion.mjs';
import { setupShaftMotion } from './unit-presentation/shaftMotion.mjs';
import { setupWorldActionsMotion } from './unit-presentation/worldActionsMotion.mjs';
import { harvestTrace, setupHarvestMotion } from './unit-presentation/harvestMotion.mjs';
import { cropTrace, setupCropMotion } from './unit-presentation/cropMotion.mjs';
import { materialTrace, setupMaterialMotion } from './unit-presentation/materialMotion.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';

const out = resolve(process.argv[2] ?? '.codex/unit-preview');
const launchPaths = [process.env.CHROME_PATH, chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
const executablePath = launchPaths.find(p => p && existsSync(p));
const root = 'http://roster.test';
const imports = {
    three: '/libs/three/build/three.module.js', 'three/': '/libs/three/', 'three/addons/': '/libs/three/examples/jsm/',
    '@silicon-hegemony/core/physics/terrain': '/core/physics/rapierTerrain.js',
    '@silicon-hegemony/core/physics/rapier': '/core/physics/rapier.js',
    '@dimforge/rapier3d-deterministic-compat': '/rapier/rapier.mjs',
    '@silicon-hegemony/core/': '/core/', earcut: '/libs/earcut/src/earcut.js',
    'd3-geo': '/libs/d3-geo/dist/d3-geo.mjs', 'd3-array': '/libs/d3-array/dist/d3-array.mjs', internmap: '/libs/internmap/src/index.js',
};
const sources = { rapier: resolve('../silicon-hegemony-core/node_modules/@dimforge/rapier3d-deterministic-compat/dist'),
    web: resolve('src'), core: resolve('../silicon-hegemony-core/src'), libs: resolve('node_modules'),
    preview: resolve('scripts/unit-presentation') };
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0}canvas{display:block}</style>
    <script type="importmap">${JSON.stringify({ imports })}</script>`;

async function localRoute(route) {
    const url = new URL(route.request().url());
    if (url.origin !== root) return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    const [, source, ...parts] = url.pathname.split('/');
    if (!Object.hasOwn(sources, source)) return route.abort();
    const dest = resolve(sources[source], parts.join('/') + (url.pathname.endsWith('js') ? '' : '.js'));
    if (!dest.startsWith(sources[source] + sep)) return route.abort();
    const body = await readFile(dest).catch(() => null);
    if (!body) return route.fulfill({ status: 404 });
    return route.fulfill({ body, contentType: 'text/javascript' });
}

async function recordMotion(page, errors, name, setup, input = name, frameLimit = 360) {
    await page.goto(root);
    await page.evaluate(setup, input);
    const path = resolve(out, name + '.mp4');
    async function* frames() {
        for (let i = 0; i < frameLimit; i++) {
            const { photo, done, results, frame } = await page.evaluate(() => window.renderPose());
            if (errors.length) throw new Error(errors.join('\n'));
            yield Buffer.from(photo, 'base64');
            if (done) {
                console.log(`${frame} frames`, JSON.stringify(results));
                return;
            }
        }
        throw new Error(`Preview did not reach its end state: ${name}`);
    }
    const encoder = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '30',
        '-vcodec', 'mjpeg', '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'fast', '-crf', '16',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
    try {
        const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)]);
        if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
        console.log(path);
    } finally {
        if (encoder.exitCode === null) encoder.kill();
    }
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-webgl'] });
try {
    const page = await browser.newPage({ viewport: { width: 1450, height: 1240 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/*', localRoute);
    const seen = new Set();
    const sheets = ['primitive', 'classical', 'industrial', 'modern', 'silicon', 'construction', 'rescue', 'changes', 'handling', 'cart', 'postures'];
    if (process.argv[3] === 'movie') await recordMotion(page, errors, 'handling', setupHandlingMotion);
    else if (['mount', 'chariot0', 'chariot1', 'deck0', 'deck1', 'park0', 'park1', 'relief0', 'relief1'].includes(process.argv[3])) {
        const name = process.argv[3];
        await recordMotion(page, errors, name, setupMountedMotion, name, 425);
        const png = await page.evaluate(() => window.mountStills.toDataURL('image/png').split(',')[1]);
        await writeFile(resolve(out, name + '.png'), Buffer.from(png, 'base64'));
    }
    else if (['home', 'field-service'].includes(process.argv[3])) {
        const name = process.argv[3];
        await recordMotion(page, errors, name, setupWorldActionsMotion, name, 1020);
        const sheet = await page.evaluate(() => window.worldActionStills.toDataURL('image/png').split(',')[1]);
        await writeFile(resolve(out, name + '.png'), Buffer.from(sheet, 'base64'));
    }
    else if (process.argv[3] === 'worker') {
        await recordMotion(page, errors, 'worker', setupWorkerMotion);
        const sheet = await page.evaluate(() => window.workerStills.toDataURL('image/png').split(',')[1]);
        await writeFile(resolve(out, 'worker.png'), Buffer.from(sheet, 'base64'));
    }
    else if (process.argv[3] === 'shafts') await recordMotion(page, errors, 'shafts', setupShaftMotion);
    else if (['crop', 'harvest', 'materials'].includes(process.argv[3])) {
        const name = process.argv[3];
        const [record, setup] = { crop: [cropTrace, setupCropMotion], harvest: [harvestTrace, setupHarvestMotion],
            materials: [materialTrace, setupMaterialMotion] }[name];
        const trace = await record();
        await recordMotion(page, errors, name, setup, trace, Math.ceil(trace.ticks.length * trace.dt * 30));
        const png = await page.evaluate(() => window.receivingSheet.toDataURL('image/png').split(',')[1]);
        const path = resolve(out, name + '.png');
        await writeFile(path, Buffer.from(png, 'base64'));
        console.log(path);
        if (name === 'crop') {
            const bay = await page.evaluate(() => window.baySheet.toDataURL('image/png').split(',')[1]);
            const detail = resolve(out, 'receiving.png');
            await writeFile(detail, Buffer.from(bay, 'base64'));
            console.log(detail);
        }
    }
    else if (process.argv[3] === 'truck') await recordMotion(page, errors, 'truck', setupTruckMotion);
    else if (['pace', 'rough'].includes(process.argv[3])) await recordMotion(page, errors, process.argv[3], setupPaceMotion);
    else if (['draft', 'curve'].includes(process.argv[3])) await recordMotion(page, errors, process.argv[3], setupDraftMotion);
    else if (process.argv[3] && !sheets.includes(process.argv[3])) throw new Error('Unknown preview ' + process.argv[3]);
    for (const sheet of sheets.filter(name => !process.argv[3] || name === process.argv[3])) {
        await page.goto(root);
        const result = await page.evaluate(renderUnitSheet, sheet);
        if (errors.length) throw new Error(errors.join('\n'));
        if (result.live !== result.expected) throw new Error(`${sheet} rendered ${result.live} of ${result.expected}`);
        if (result.roster) for (const id of result.roster) {
            if (seen.has(id)) throw new Error(`Shared playable asset ${id}`);
            seen.add(id);
        }
        const path = resolve(out, sheet + '.png');
        await page.locator('canvas').screenshot({ path });
        console.log(`${result.live} actors  ${path}`);
    }
    if (seen.size) console.log(`${seen.size} distinct playable ground models`);
} finally {
    await browser.close();
}
