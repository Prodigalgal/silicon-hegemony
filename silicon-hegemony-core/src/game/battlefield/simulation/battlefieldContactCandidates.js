import { METRES_PER_WORLD_UNIT as M, SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../physicalScale.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';

const WIDTH = SANDTABLE_WORLD_W * M;
const DEPTH = SANDTABLE_WORLD_H * M;
const BIN = 8;
const COLUMNS = Math.ceil(WIDTH / BIN) + 3;
const ROWS = Math.ceil(DEPTH / BIN) + 3;
const count = COLUMNS * ROWS;
const SAFETY_MARGIN = 0.22;

function bin(x, z) {
    return Math.floor(z / BIN + 1) * COLUMNS + Math.floor(x / BIN + 1);
}

// Broad-phase candidate selection only. Rapier still determines exact
// geometry, contact normals, impulses and positional correction.
export class BattlefieldContactCandidates {
    constructor(capacity) {
        this.head = new Int32Array(count);
        this.next = new Int32Array(capacity);
        this.x = new Float64Array(capacity);
        this.z = new Float64Array(capacity);
        this.radius = new Float32Array(capacity);
        this.siteBins = new Map();
        this.maximum = 0;
    }

    updateSites(sites) {
        this.siteBins.clear();
        for (const { footprint } of sites.values()) {
            const x = footprint.x * WIDTH;
            const z = footprint.y * DEPTH;
            const radius = footprint.radius * M;
            const first = bin(Math.max(0, x - radius), Math.max(0, z - radius));
            const last = bin(Math.min(WIDTH, x + radius), Math.min(DEPTH, z + radius));
            const site = { x, z, radius };
            for (let row = (first / COLUMNS) | 0; row <= ((last / COLUMNS) | 0); row++) {
                for (let col = first % COLUMNS; col <= last % COLUMNS; col++) {
                    const key = row * COLUMNS + col;
                    let entries = this.siteBins.get(key);
                    if (!entries) this.siteBins.set(key, entries = []);
                    entries.push(site);
                }
            }
        }
    }

    updateUnits(sim, dt) {
        this.head.fill(-1);
        this.maximum = 0;
        for (let k = 0; k < sim.aliveListLen; k++) {
            const i = sim.aliveIndices[k];
            if (!sim.alive[i] || sim.embarkedFerryId[i] >= 0) continue;
            const x = this.x[i] = sim.x[i] * WIDTH;
            const z = this.z[i] = sim.y[i] * DEPTH;
            const speed = Math.hypot(sim.vx[i] * WIDTH, sim.vy[i] * DEPTH);
            const radius = getGroundUnitDimensions(sim.role[i], sim.unitEra[i]).radius * M;
            const envelope = this.radius[i] = radius + speed * dt + SAFETY_MARGIN;
            this.maximum = Math.max(this.maximum, envelope);
            const key = bin(x, z);
            this.next[i] = this.head[key];
            this.head[key] = i;
        }
    }

    hasContactCandidate(i) {
        const x = this.x[i], z = this.z[i], radius = this.radius[i];
        const reach = radius + this.maximum;
        const first = bin(Math.max(0, x - reach), Math.max(0, z - reach));
        const last = bin(Math.min(WIDTH, x + reach), Math.min(DEPTH, z + reach));
        for (let row = (first / COLUMNS) | 0; row <= ((last / COLUMNS) | 0); row++) {
            for (let col = first % COLUMNS; col <= last % COLUMNS; col++) {
                const key = row * COLUMNS + col;
                for (let j = this.head[key]; j >= 0; j = this.next[j]) {
                    if (i === j) continue;
                    const maxGap = radius + this.radius[j];
                    const dx = x - this.x[j], dz = z - this.z[j];
                    if (dx * dx + dz * dz <= maxGap * maxGap) return true;
                }
                for (const site of this.siteBins.get(key) ?? []) {
                    const maxGap = radius + site.radius;
                    const dx = x - site.x, dz = z - site.z;
                    if (dx * dx + dz * dz <= maxGap * maxGap) return true;
                }
            }
        }
        return false;
    }
}
