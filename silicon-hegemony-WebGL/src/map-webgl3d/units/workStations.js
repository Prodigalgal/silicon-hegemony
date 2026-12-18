import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3 } from 'three';
import { MAX_BATTLEFIELD_UNITS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { buildWorkFixture, footing } from '../../assets/people/workFixtures.js';
import { commitInstancedRange, SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as H } from '../webglSandtableLayout.js';

const matrix = new Matrix4(), point = new Vector3();
const sides = [-1, 1];

// Workpieces are scenery. They don't extend a unit's picking volume or its collision radius.
export function writeStation(layer, type, transform, perWorker = 1, build = buildWorkFixture, color = 0xffffff) {
    const { stations } = layer._hands;
    let batch = stations.get(type);
    if (!batch) {
        const mesh = new InstancedMesh(build(type),
            new MeshStandardMaterial({ color, vertexColors: true, roughness: 0.92 }), MAX_BATTLEFIELD_UNITS * perWorker);
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.name = 'worksite-' + type;
        layer.group.add(mesh);
        batch = { mesh, count: 0 };
        stations.set(type, batch);
    }
    if (batch.count < batch.mesh.instanceMatrix.count) batch.mesh.setMatrixAt(batch.count++, transform);
}

function height(basis, x, z, surface) {
    if (!surface) return 0;
    point.set(x, 0, z).applyMatrix4(basis);
    const y = surface(0.5 + point.x / W, 0.5 + point.z / H);
    return Number.isFinite(y) ? (y - point.y) * METRES_PER_WORLD_UNIT : 0;
}

function soil(layer, basis, progress, duration, surface) {
    // Release the clods as the blade leaves the ground. Flight time is independent of fatigue.
    const t = ((progress + 0.19) % 1) * duration;
    if (t > 0.47) return;
    const start = height(basis, -0.274, 0.74, surface);
    for (let k = 0; k < 4; k++) {
        const x = -0.274 + (k - 1.5) * (0.039 + 0.51 * t);
        const z = 0.74 - t * (0.54 + k * 0.095);
        const y = start + 0.03 + (1.37 + (k * 3 % 4) * 0.19) * t - 4.905 * t * t;
        if (y < height(basis, x, z, surface)) continue;
        const r = 0.024 + k * 0.004;
        matrix.makeScale(r, r, r).setPosition(x, y, z).premultiply(basis);
        writeStation(layer, 'earth', matrix, 4);
    }
}

export function placeWorkStation(layer, type, work, surface) {
    const spec = footing[type];
    if (!spec) return;
    const { basis, tool } = layer._hands;
    writeStation(layer, type, basis);
    for (const s of sides) {
        const x = spec.side * s;
        const base = height(basis, x, spec.depth, surface);
        if (base < spec.top) {
            matrix.makeScale(spec.width, spec.top - base, spec.width).setPosition(x, base, spec.depth).premultiply(basis);
            writeStation(layer, 'post', matrix, 2);
        }
        if (type === 'beam') {
            const top = tool.y + 0.069;
            matrix.makeScale(1, 1.894 - top, 1).setPosition(s * 0.683, top, tool.z).premultiply(basis);
            writeStation(layer, 'cord', matrix, 2);
        }
    }
    if (type === 'spade' && !work.setup) soil(layer, basis, work.progress, work.duration, surface);
}

export function commitWorkStations(stations) {
    for (const batch of stations.values()) {
        commitInstancedRange(batch.mesh, batch.count);
        batch.count = 0;
    }
}
