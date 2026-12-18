import { VEHICLE_HAZARD_STAGES } from '@silicon-hegemony/core/game/battlefield/simulation/vehicleDamageSeverity.js';
import { LAND_SEAM_BASE_Y, SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../webglSandtableLayout.js';
import { writeYXZMatrix } from './voxelUnitMatrices.js';

export function renderGroundVehicleHazards(layer, sim, sampleSurfaceElev, groundBounds, gpuParticles, isPaused) {
    if (!sim.vehicleEvacuations?.length) return null;
    const hazards = new Map();
    for (const wreck of sim.vehicleEvacuations) {
        const { equipment, vehicleUid, role, era, x, y, yaw, hazardStage } = wreck;
        if (!Number.isInteger(equipment) || !vehicleUid || !Number.isInteger(role)) continue;
        hazards.set(vehicleUid, wreck);
        if (wreck.resolved || (groundBounds && (x < groundBounds.minPx || x > groundBounds.maxPx
            || y < groundBounds.minPy || y > groundBounds.maxPy))) continue;

        const bucket = layer.ensureUnitEraBucket(role, era);
        if (!bucket || bucket.cursor >= bucket.cfg.maxCount) continue;
        const slot = bucket.cursor++;
        const wx = (x - 0.5) * SANDTABLE_WIDTH;
        const wz = (y - 0.5) * SANDTABLE_DEPTH;
        const wy = sampleSurfaceElev?.(x, y) ?? LAND_SEAM_BASE_Y;
        const burning = hazardStage === VEHICLE_HAZARD_STAGES.BURNING;
        const faction = (wreck.factionIdx ?? 0) < layer._paletteFCount ? wreck.factionIdx ?? 0 : 0;
        const color = layer._facRgb;
        const char = layer._charColor;
        const shade = burning ? 0.65 : 0.37;
        for (const mesh of [bucket.hullMesh, bucket.accentMesh, bucket.darkMesh]) {
            writeYXZMatrix(mesh.instanceMatrix.array, slot * 16, wx, wy, wz, yaw ?? 0, 0, 0,
                bucket.widthScale, bucket.heightScale, bucket.lengthScale);
        }
        bucket.hullMesh.instanceColor.setXYZ(slot, color[faction * 3] * (1 - shade) + char.r * shade,
            color[faction * 3 + 1] * (1 - shade) + char.g * shade,
            color[faction * 3 + 2] * (1 - shade) + char.b * shade);
        bucket.animStateAttr?.setXYZW(slot, 0, 0, 0, 0);
        bucket.rigStateAttr.setXYZW(slot, 0, 0, 0, wreck.accessOpen ?? 0);
        bucket.rigControlsAttr.setXYZW(slot, 0, 0, 0, 0);
        if (!isPaused && (layer._dustFrameCounter + vehicleUid) % (burning ? 7 : 19) === 0) {
            gpuParticles?.emitChimneySmoke(wx, wy + 0.10, wz, { isDarkFire: burning, scale: burning ? 0.9 : 0.48 });
        }
    }
    return hazards;
}
