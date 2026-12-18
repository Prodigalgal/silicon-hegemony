import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SOURCE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson';
const OUTPUT_DIR = path.join(process.cwd(), 'public', 'data');
const OUTPUT_FILE = path.join(OUTPUT_DIR, 'ne_10m_admin_1_states_provinces.geojson');
const MANIFEST_FILE = path.join(OUTPUT_DIR, 'admin-regions-manifest.json');

async function main() {
    await mkdir(OUTPUT_DIR, { recursive: true });

    const response = await fetch(SOURCE_URL, {
        signal: AbortSignal.timeout(120000),
    });

    if (!response.ok) {
        throw new Error(`Failed to download admin regions: ${response.status} ${response.statusText}`);
    }

    const jsonText = await response.text();
    const featureCollection = JSON.parse(jsonText);

    if (featureCollection?.type !== 'FeatureCollection' || !Array.isArray(featureCollection.features)) {
        throw new Error('Downloaded admin regions payload is not a GeoJSON FeatureCollection');
    }

    await writeFile(OUTPUT_FILE, `${jsonText.trim()}\n`, 'utf8');

    const manifest = {
        sourceUrl: SOURCE_URL,
        generatedAt: new Date().toISOString(),
        file: 'ne_10m_admin_1_states_provinces.geojson',
        byteLength: Buffer.byteLength(jsonText, 'utf8'),
        featureCount: featureCollection.features.length,
    };

    await writeFile(MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    console.log(`Cached ${manifest.featureCount} admin regions to ${OUTPUT_FILE}`);
    console.log(`Wrote manifest to ${MANIFEST_FILE}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
