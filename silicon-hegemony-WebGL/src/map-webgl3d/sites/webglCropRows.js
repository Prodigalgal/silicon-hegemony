import { Color, DoubleSide, Matrix4, MeshStandardMaterial } from 'three';
import { SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ROW_WORK_SEC } from '@silicon-hegemony/core/game/battlefield/society/cropWork.js';
import { cropMaturity, FIELD_ROW_OFFSETS } from '@silicon-hegemony/core/game/battlefield/society/cropCycle.js';
import { createCropGeometry } from '../models/cropStalks.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const sprout = new Color(0x70963f);
const ripe = new Color(0xffce50);
const tint = new Color();
const transform = new Matrix4();

function cutProgress(sim, row) {
    const i = row?.worker;
    if (!(i >= 0) || !sim.alive[i] || sim.unitUid[i] !== row.uid) return 0;
    if (sim.taskState[i] === TASK.CIV_LIFT_HARVEST) return 1;
    if (sim.taskState[i] !== TASK.CIV_FARMING) return 0;
    const stroke = Math.max(0, 1 - sim.taskTimer[i] / ROW_WORK_SEC) * 4;
    const complete = Math.floor(stroke);
    const swing = Math.max(0, Math.min(1, (stroke - complete - 0.62) * 4));
    return Math.min(1, (complete + swing) * 0.25);
}

export function syncCropRows(layer, bucket) {
    const count = bucket?.sites?.length ?? 0;
    layer.cropBeds = [];
    if (!count || !bucket.naturalMesh) {
        if (layer._cropMesh) commitInstancedRange(layer._cropMesh, 0, false);
        return;
    }
    const geometry = layer._cropMesh?.geometry ?? createCropGeometry();
    const material = layer._cropMesh?.material ?? new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide });
    layer._ensureSharedPooledMesh('_cropMesh', geometry, material, count * FIELD_ROW_OFFSETS.length);
    for (let i = 0; i < count; i++) {
        const site = bucket.sites[i];
        if (site.status !== 'operational') continue;
        const base = new Matrix4();
        bucket.naturalMesh.getMatrixAt(i, base);
        FIELD_ROW_OFFSETS.forEach((x, row) => {
            const matrix = base.clone().multiply(transform.makeTranslation(x, 0.002, 0));
            layer.cropBeds.push({ id: site.id, row, matrix, last: -1 });
        });
    }
    animateCropRows(layer, null, true);
}

export function animateCropRows(layer, sim, force = false) {
    const mesh = layer._cropMesh;
    if (!mesh) return;
    let changed = force;
    const beds = layer.cropBeds;
    for (let k = 0; k < beds.length; k++) {
        const bed = beds[k];
        const row = sim?.cropRows?.get(bed.id)?.rows[bed.row];
        const growth = cropMaturity(row, sim?.simTimeSec ?? 0);
        const cut = cutProgress(sim, row);
        if (growth === bed.last && cut === bed.cut) continue;
        bed.last = growth;
        bed.cut = cut;
        changed = true;
        transform.copy(bed.matrix);
        transform.elements[5] *= 0.035 + 0.965 * growth * (1 - cut);
        mesh.setMatrixAt(k, transform);
        mesh.setColorAt(k, tint.copy(sprout).lerp(ripe, growth * growth));
    }
    if (changed) commitInstancedRange(mesh, beds.length, true);
}
