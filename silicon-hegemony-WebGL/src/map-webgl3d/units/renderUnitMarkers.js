import { BRACKET_HALF_SIZE, MAX_RALLY_RINGS } from './voxelUnitResources.js';
import { lerpAngle, writeYXZMatrix } from './voxelUnitMatrices.js';
import { commitInstancedRange, LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';
import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';

export function writeBattlefieldUnitMarkers({
    unitLayer,
    battlefieldSim,
    alpha,
    sampleSurfaceElev,
    elapsedSec,
    lodScale,
    selectedUnitIdx,
}) {
    const { alive, aliveIndices, aliveListLen, capacity, role, captainWhistleAge, prevX, x, prevY, y, prevYaw, yaw } = battlefieldSim;
    const { _paletteFCount: fCount, _facRgb: facRgb } = unitLayer;
    const { r: grainR, g: grainG, b: grainB } = unitLayer._grainColor;
    const hasPrev = Boolean(prevX && prevY && prevYaw);
    const hasSurfaceSampler = typeof sampleSurfaceElev === "function";
    const useCompact = Boolean(aliveIndices && aliveListLen > 0 && aliveListLen === battlefieldSim.activeCount);
    const loopCount = useCompact ? aliveListLen : capacity;
    // 吹号集结 (rallying) + 军团长吹哨稳线：4 角动态 RTS 战术选框 + 朝向行军方向尖括号（零平面圆环！）
    let ringCursor = 0;
    const drawnCapRings = unitLayer._drawnCapRingsSet;
    drawnCapRings.clear();
    const ringMatArr = unitLayer.rallyRingMesh.instanceMatrix.array;
    const ringColArr = unitLayer.rallyRingMesh.instanceColor.array;
    battlefieldSim.corpsById?.forEach((corps) => {
        if (ringCursor >= MAX_RALLY_RINGS) return;
        if (corps.captainIdx < 0 || !alive[corps.captainIdx]) return;
        const cIdx = corps.captainIdx;
        const wAge = captainWhistleAge ? captainWhistleAge[cIdx] : 99;
        const isWhistling = wAge >= 0 && wAge < 1.25;
        if (corps.state !== 'rallying' && !isWhistling) return;
        drawnCapRings.add(cIdx);
        const cpx = hasPrev ? prevX[cIdx] + (x[cIdx] - prevX[cIdx]) * alpha : x[cIdx];
        const cpy = hasPrev ? prevY[cIdx] + (y[cIdx] - prevY[cIdx]) * alpha : y[cIdx];
        const cYaw = hasPrev ? lerpAngle(prevYaw[cIdx], yaw[cIdx], alpha) : yaw[cIdx];
        const elev = hasSurfaceSampler ? sampleSurfaceElev(cpx, cpy) : LAND_SEAM_BASE_Y;
        const rwx = planeXToWorldX(cpx);
        const rwz = planeYToWorldZ(cpy);
        let pulse;
        if (isWhistling) {
            const tW = Math.min(1, wAge / 1.25);
            pulse = 0.78 + Math.sin(tW * Math.PI) * 0.36;
        } else {
            const wave = 0.5 - 0.5 * Math.cos(elapsedSec * 4.4 + corps.id);
            pulse = 0.82 + 0.16 * wave;
        }
        const ps = pulse * lodScale * 0.65;
        writeYXZMatrix(ringMatArr, ringCursor * 16, rwx, elev + 0.045, rwz, cYaw, 0, 0, ps, 1, ps);
        const rc = ringCursor * 3;
        if (isWhistling) {
            ringColArr[rc] = 0.992; ringColArr[rc + 1] = 0.878; ringColArr[rc + 2] = 0.278;
        } else if (corps.factionIdx >= 0 && corps.factionIdx < fCount) {
            const fo = corps.factionIdx * 3;
            ringColArr[rc] = facRgb[fo]; ringColArr[rc + 1] = facRgb[fo + 1]; ringColArr[rc + 2] = facRgb[fo + 2];
        } else {
            ringColArr[rc] = grainR; ringColArr[rc + 1] = grainG; ringColArr[rc + 2] = grainB;
        }
        ringCursor += 1;
    });
    // 兼容未挂 corpsById 的独立军团长吹哨战术选框
    if (captainWhistleAge && ringCursor < MAX_RALLY_RINGS) {
        for (let ai = 0; ai < loopCount && ringCursor < MAX_RALLY_RINGS; ai += 1) {
            const i = useCompact ? aliveIndices[ai] : ai;
            if (!alive[i] || role[i] !== BATTLEFIELD_ROLES.CAPTAIN || drawnCapRings.has(i)) continue;
            const wAge = captainWhistleAge[i];
            if (wAge < 0 || wAge >= 1.25) continue;
            const cpx = hasPrev ? prevX[i] + (x[i] - prevX[i]) * alpha : x[i];
            const cpy = hasPrev ? prevY[i] + (y[i] - prevY[i]) * alpha : y[i];
            const cYaw = hasPrev ? lerpAngle(prevYaw[i], yaw[i], alpha) : yaw[i];
            const elev = hasSurfaceSampler ? sampleSurfaceElev(cpx, cpy) : LAND_SEAM_BASE_Y;
            const tW = Math.min(1, wAge / 1.25);
            const ps = (0.78 + Math.sin(tW * Math.PI) * 0.36) * lodScale * 0.65;
            writeYXZMatrix(ringMatArr, ringCursor * 16, planeXToWorldX(cpx), elev + 0.045, planeYToWorldZ(cpy), cYaw, 0, 0, ps, 1, ps);
            const rc = ringCursor * 3;
            ringColArr[rc] = 0.992; ringColArr[rc + 1] = 0.878; ringColArr[rc + 2] = 0.278;
            ringCursor += 1;
        }
    }
    // 选中任意单个单位时的金色 4 角 RTS 战术选框高亮（零平面圆环！）
    if (
        Number.isInteger(selectedUnitIdx)
        && selectedUnitIdx >= 0
        && selectedUnitIdx < capacity
        && alive[selectedUnitIdx]
        && !(battlefieldSim.embarkedFerryId && battlefieldSim.embarkedFerryId[selectedUnitIdx] >= 0)
        && ringCursor < MAX_RALLY_RINGS
    ) {
        const spx = hasPrev ? prevX[selectedUnitIdx] + (x[selectedUnitIdx] - prevX[selectedUnitIdx]) * alpha : x[selectedUnitIdx];
        const spy = hasPrev ? prevY[selectedUnitIdx] + (y[selectedUnitIdx] - prevY[selectedUnitIdx]) * alpha : y[selectedUnitIdx];
        const sYaw = hasPrev ? lerpAngle(prevYaw[selectedUnitIdx], yaw[selectedUnitIdx], alpha) : yaw[selectedUnitIdx];
        const sElev = hasSurfaceSampler ? sampleSurfaceElev(spx, spy) : LAND_SEAM_BASE_Y;
        const selectedSpec = ROLE_SPEC_BY_CODE[role[selectedUnitIdx]] || ROLE_SPEC_BY_CODE[0];
        const ps = (selectedSpec.worldRadius / BRACKET_HALF_SIZE) * (1.18 + Math.sin(elapsedSec * 5.2) * 0.06);
        writeYXZMatrix(ringMatArr, ringCursor * 16, planeXToWorldX(spx), sElev + 0.048, planeYToWorldZ(spy), sYaw, 0, 0, ps, 1, ps);
        const rc = ringCursor * 3;
        ringColArr[rc] = 0.992; ringColArr[rc + 1] = 0.878; ringColArr[rc + 2] = 0.278;
        ringCursor += 1;
    }
    commitInstancedRange(unitLayer.rallyRingMesh, ringCursor, true);
}
