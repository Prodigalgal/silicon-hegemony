import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = '/silicon-hegemony/';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const digestFormat = /^[a-f0-9]{64}$/;
const appPathFormat = /^_next[/]static[/]chunks[/]pages[/]_app-[A-Za-z0-9_.-]+[.]js$/;

async function fetchPublic(url) {
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok) throw new Error(url.pathname + ' returned HTTP ' + response.status);
    return response;
}

function verifyWebSocket(app) {
    const socketUrl = new URL('ws', app);
    socketUrl.protocol = app.protocol === 'https:' ? 'wss:' : 'ws:';
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(socketUrl);
        const ts = Date.now();
        let settled = false;
        const finish = (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            socket.close();
            if (error) reject(error);
            else resolve();
        };
        const timeout = setTimeout(() => finish(new Error('WebSocket heartbeat timed out')), 5000);
        socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'ping', ts })));
        socket.addEventListener('message', (event) => {
            try {
                const reply = JSON.parse(event.data);
                if (reply.type === 'pong' && reply.ts === ts) finish();
            } catch (error) {
                finish(error);
            }
        });
        socket.addEventListener('error', () => finish(new Error('WebSocket upgrade failed')));
        socket.addEventListener('close', () => finish(new Error('WebSocket closed before heartbeat reply')));
    });
}

function assetUrl(app, path) {
    if (typeof path !== 'string' || !path.startsWith('_next/static/')
        || !/^[A-Za-z0-9_./-]+$/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) {
        throw new Error('Invalid Web release asset path');
    }
    return new URL(path, app);
}

// Accept a trusted local manifest independent of the response, and an explicit
// fetcher so the digest logic can be tested with bytes entirely offline.
export async function verifyRenderedArtifacts(app, pageBytes, metadata, expected, fetchBytes) {
    const page = new TextDecoder().decode(pageBytes);
    if (!appPathFormat.test(metadata?.appBundle) || !digestFormat.test(metadata?.appSha256)
        || !page.includes('src="' + BASE + metadata.appBundle + '"')) {
        throw new Error('Release HTML does not reference a valid hashed app bundle');
    }
    const assets = new Map([[metadata.appBundle, {sha256: metadata.appSha256}]]);
    if (expected) {
        if (expected.schemaVersion !== 1 || metadata.version !== expected.version || metadata.imageTag !== expected.imageTag
            || !digestFormat.test(expected.artifactSha256)
            || !digestFormat.test(expected.backend?.jar?.sha256)
            || !Array.isArray(expected.web?.bootstrap) || !expected.web.bootstrap.length
            || !Array.isArray(expected.web?.workerChunks) || !expected.web.workerChunks.length) {
            throw new Error('Trusted manifest does not match the reported version or image tag, or is incomplete');
        }
        const index = expected.web.index;
        if (index?.path !== 'index.html' || index.bytes !== pageBytes.byteLength || index.sha256 !== sha256(pageBytes)) {
            throw new Error('Public index.html differs from the trusted manifest');
        }
        if (expected.web.appBundle?.path !== metadata.appBundle || expected.web.appBundle.sha256 !== metadata.appSha256) {
            throw new Error('Public app bundle metadata differs from the trusted manifest');
        }
        for (const entry of [expected.web.appBundle, ...expected.web.bootstrap, ...expected.web.workerChunks]) {
            if (!entry || !digestFormat.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0) {
                throw new Error('Invalid expected Web asset digest or length');
            }
            const previous = assets.get(entry.path);
            if (previous && (previous.sha256 !== entry.sha256 || (previous.bytes != null && previous.bytes !== entry.bytes))) {
                throw new Error('Conflicting asset identities in the trusted manifest');
            }
            assets.set(entry.path, entry);
        }
    }
    // Resolve every path before any request. All assets are relative to this
    // already confirmed /silicon-hegemony/ entry; none can select another host.
    const checked = [...assets.entries()].map(([path, entry]) => [assetUrl(app, path), path, entry]);
    for (const [url, path, entry] of checked) {
        const value = await fetchBytes(url);
        if ((entry.bytes != null && value.byteLength !== entry.bytes) || sha256(value) !== entry.sha256) {
            throw new Error(path + ' differs from the declared release digest');
        }
    }
    return assets.size;
}

async function verifyPublicRelease(app, version, imageTag, expected) {
    const [page, metadata, status] = await Promise.all([
        fetchPublic(app).then((response) => response.arrayBuffer()),
        fetchPublic(new URL('version.json', app)).then((response) => response.json()),
        fetchPublic(new URL('api/mp/status', app)).then((response) => response.json()),
    ]);
    const pageBytes = new Uint8Array(page);
    if (!new TextDecoder().decode(pageBytes).includes('name="silicon-hegemony-version" content="' + version + '"')
        || metadata.version !== version || metadata.imageTag !== imageTag || status.version !== version) {
        throw new Error('Public frontend and backend did not report release ' + version + ' (' + imageTag + ')');
    }
    const verifiedWebAssets = await verifyRenderedArtifacts(app, pageBytes, metadata, expected,
        async url => new Uint8Array(await (await fetchPublic(url)).arrayBuffer()));
    await verifyWebSocket(app);
    return { origin: app.origin, version, imageTag, webSocket: true, verifiedWebAssets };
}

async function main(args) {
    const [origin, version, imageTag, option, manifestPath] = args;
    if (!origin || !version || !imageTag || (args.length !== 3 && (args.length !== 5 || option !== '--manifest' || !manifestPath))) {
        throw new Error('Usage: verify-public-release.mjs <origin> <version> <image-tag> [--manifest <trusted-file>]');
    }
    const app = new URL(BASE, origin);
    const expected = manifestPath ? JSON.parse(await readFile(manifestPath, 'utf8')) : null;
    if (expected && (expected.version !== version || expected.imageTag !== imageTag)) {
        throw new Error('Trusted manifest version or image tag does not match the requested release');
    }
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
            console.log(JSON.stringify(await verifyPublicRelease(app, version, imageTag, expected)));
            return;
        } catch (error) {
            if (attempt === 5) throw error;
            await delay(2000);
        }
    }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    await main(process.argv.slice(2));
}
