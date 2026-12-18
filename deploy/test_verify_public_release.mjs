import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyRenderedArtifacts } from './verify-public-release.mjs';

const app = new URL('https://release-fixture.invalid/silicon-hegemony/');
const appBundle = '_next/static/chunks/pages/_app-start.js';
const bootstrap = '_next/static/chunks/runtime-start.js';
const worker = '_next/static/chunks/sim-worker.js';
function fixture() {
    const values = new Map([
        [appBundle, Buffer.from('exported app')], [bootstrap, Buffer.from('exported loader')], [worker, Buffer.from('exported worker')],
    ]);
    const html = Buffer.from('<script src="/silicon-hegemony/' + appBundle + '"></script>');
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    const info = (path, data = values.get(path)) => ({ path, sha256: sha(data), bytes: data.length });
    const metadata = {version:'4.2.7',imageTag:'fixture-rc.1',appBundle,appSha256:sha(values.get(appBundle))};
    const manifest = {...metadata,schemaVersion:1,artifactSha256:'2'.repeat(64),backend:{jar:{sha256:'3'.repeat(64)}},
        web:{index:info('index.html',html),appBundle:info(appBundle),bootstrap:[info(appBundle),info(bootstrap)],workerChunks:[info(worker)]}};
    const seen = [];
    // No browser, no HTTP, no listening server: the verifier receives provided bytes.
    const fetchBytes = async url => {
        seen.push(url.href);
        assert.equal(url.origin,app.origin);
        return values.get(url.pathname.slice(app.pathname.length));
    };
    return {html,metadata,manifest,values,seen,fetchBytes};
}

test('legacy three-argument probe still verifies true public app bytes',async()=>{
    const f=fixture();
    assert.equal(await verifyRenderedArtifacts(app,f.html,f.metadata,null,f.fetchBytes),1);
    assert.deepEqual(f.seen,[new URL(appBundle,app).href]);
    f.values.set(appBundle,Buffer.from('tampered'));
    await assert.rejects(verifyRenderedArtifacts(app,f.html,f.metadata,null,f.fetchBytes),/differs from/);
});

test('trusted manifest checks exact index, Web bootstrap and Worker bytes offline',async()=>{
    const f=fixture();
    assert.equal(await verifyRenderedArtifacts(app,f.html,f.metadata,f.manifest,f.fetchBytes),3);
    assert.deepEqual(new Set(f.seen),new Set([appBundle,bootstrap,worker].map(path=>new URL(path,app).href)));
    await assert.rejects(verifyRenderedArtifacts(app,Buffer.concat([f.html,Buffer.from('!')]),f.metadata,f.manifest,f.fetchBytes),/index[.]html/);
    f.values.set(worker,Buffer.from('tampered'));
    await assert.rejects(verifyRenderedArtifacts(app,f.html,f.metadata,f.manifest,f.fetchBytes),/sim-worker/);
});

test('incomplete manifest or wrong tag rejects before fetching any asset',async()=>{
    const f=fixture();
    await assert.rejects(verifyRenderedArtifacts(app,f.html,{...f.metadata,imageTag:'wrong'},f.manifest,f.fetchBytes),/incomplete|tag/);
    f.manifest.web.workerChunks=[];
    await assert.rejects(verifyRenderedArtifacts(app,f.html,f.metadata,f.manifest,f.fetchBytes),/incomplete/);
    assert.equal(f.seen.length,0);
});

test('an invalid asset path fails offline without widening the requested origin or prefix',async()=>{
    const f=fixture();
    f.manifest.web.workerChunks[0].path='_next/static/../../elsewhere.js';
    await assert.rejects(verifyRenderedArtifacts(app,f.html,f.metadata,f.manifest,f.fetchBytes),/asset path/);
    assert.equal(f.seen.length,0);
});
