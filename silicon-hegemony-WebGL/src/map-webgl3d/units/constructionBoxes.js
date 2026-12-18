import { Matrix4 } from 'three';
import { remainingBatch } from '@silicon-hegemony/core/game/battlefield/society/constructionDelivery.js';
import { buildCargoCrate } from '../../assets/people/cargoCrate.js';
import { buildMaterialLayer, materialLayers } from '../../assets/people/boxedMaterials.js';
import { groundedBoxMatrix, hingeTransform } from './cargoTransferPose.js';
import { writeStation } from './workStations.js';

const body = new Matrix4(), part = new Matrix4();
const shell = () => buildCargoCrate('body');
const lid = () => buildCargoCrate('lid');

function place(layer, open, cargo, fraction) {
    writeStation(layer, 'material-case', body, 1, shell, layer._matCrateColor);
    hingeTransform(part, open).premultiply(body);
    writeStation(layer, 'material-lid', part, 1, lid, layer._matCrateColor);
    const contents = materialLayers(cargo);
    const count = Math.ceil(contents.length * fraction - 1e-6);
    for (let n = 0; n < count; n++) {
        part.makeTranslation(0, -0.068 + n * 0.06, 0).premultiply(body);
        writeStation(layer, contents[n], part, 3, buildMaterialLayer);
    }
}

export function writeConstructionBox(layer, matrices, offset, open, cargo, fraction) {
    body.fromArray(matrices, offset);
    place(layer, open, cargo, fraction);
}

export function renderConstructionBoxes(layer, sim, surface) {
    if (!sim.constructionBoxes?.size) return;
    const sites = sim._lastStateRef?.worldSites?.byId;
    for (const box of sim.constructionBoxes.values()) {
        const remaining = remainingBatch(sites?.[box.siteId], box);
        if (remaining <= 0) continue;
        groundedBoxMatrix(box, surface, body);
        place(layer, 1, box.cargo, remaining);
    }
}
