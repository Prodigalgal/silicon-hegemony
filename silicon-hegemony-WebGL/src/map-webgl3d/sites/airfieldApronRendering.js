import { Color } from 'three';
import { apronPoint } from '@silicon-hegemony/core/game/sovereignty/sites/airfieldApronGeometry.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { planeToWorld } from '../webglSandtableLayout.js';

const TAXI_PAINT = new Color(0xd4ae55);
const BAY_PAINT = new Color(0xb8b9a7);

export function paintAirfieldApron(apron, runwayWidth, grade, paving, drawQuad) {
    const surface = new Color(0x42454a);
    const quad = (start, end, inner, outer, y, color) => {
        const a = planeToWorld(...apronPoint(apron, start, inner), y);
        const b = planeToWorld(...apronPoint(apron, start, outer), y);
        const c = planeToWorld(...apronPoint(apron, end, outer), y);
        const d = planeToWorld(...apronPoint(apron, end, inner), y);
        drawQuad(a, b, c, d, color);
    };
    const runwayEdge = runwayWidth * 0.5 * METRES_PER_WORLD_UNIT;
    quad(apron.start, paving === 1 ? (apron.start + apron.end) * 0.5 : apron.end,
        runwayEdge, apron.outside, grade + 0.002, surface);
    if (paving < 3) return;
    const marks = grade + 0.004;
    quad(0.65, apron.lastBay, apron.lane - 0.15, apron.lane + 0.15, marks, TAXI_PAINT);
    for (const offset of [-0.65, 0.25]) {
        quad(offset, offset + 0.27, apron.lane - 3.6, apron.lane + 3.6, marks, TAXI_PAINT);
    }
    for (let i = 0; i < apron.bays; i += 1) {
        const center = apron.firstBay + i * apron.baySpacing;
        const front = center - apron.length / 2;
        const back = center + apron.length / 2;
        const left = apron.stand - apron.width / 2;
        const right = apron.stand + apron.width / 2;
        quad(front, back, left, left + 0.26, marks, BAY_PAINT);
        quad(front, back, right - 0.26, right, marks, BAY_PAINT);
        quad(back - 0.26, back, left, right, marks, BAY_PAINT);
        quad(center, center + 0.24, apron.stand - 1.8, apron.stand + 1.8, marks, BAY_PAINT);
        const radius = (apron.stand - apron.lane) / 2;
        const arcPoint = (angle, offset) => planeToWorld(...apronPoint(apron,
            center + Math.sin(angle) * (radius + offset), apron.lane + radius - Math.cos(angle) * (radius + offset)), marks);
        for (let j = 0; j < 18; j += 1) {
            const from = j * Math.PI / 18, to = (j + 1) * Math.PI / 18;
            drawQuad(arcPoint(from, -0.12), arcPoint(from, 0.12), arcPoint(to, 0.12), arcPoint(to, -0.12), TAXI_PAINT);
        }
    }
}
