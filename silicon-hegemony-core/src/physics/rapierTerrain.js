import { RAPIER } from './rapier.js';

function createIndices(size) {
    const indices = new Uint32Array(size * size * 6);
    for (let row = 0; row < size; row++) {
        for (let col = 0; col < size; col++) {
            const a = row * (size + 1) + col;
            const b = a + size + 1;
            indices.set([a, b, a + 1, b, b + 1, a + 1], (row * size + col) * 6);
        }
    }
    return indices;
}

// All dimensions here are in metres. Neighbouring tiles sample identical
// vertices on their common edge, and Rapier handles their contact normals.
export class RapierTerrain {
    constructor(world, { tileMetres = 8, cellCount = 8, padding = 2, friction = 0.62,
        restitution = 0.12, collisionGroups } = {}) {
        this.world = world;
        this.tileMetres = tileMetres;
        this.cellCount = cellCount;
        this.padding = padding;
        this.friction = friction;
        this.restitution = restitution;
        this.collisionGroups = collisionGroups;
        this.indices = createIndices(cellCount);
        this.tiles = new Map();
        this.sampleHeight = null;
    }

    createTile(tx, tz) {
        const { tileMetres, cellCount } = this;
        const stride = cellCount + 1;
        const vertices = new Float32Array(stride * stride * 3);
        const originX = tx * tileMetres;
        const originZ = tz * tileMetres;
        for (let row = 0; row < stride; row++) {
            for (let col = 0; col < stride; col++) {
                const x = col * tileMetres / cellCount;
                const z = row * tileMetres / cellCount;
                const offset = (row * stride + col) * 3;
                vertices[offset] = x;
                vertices[offset + 1] = this.sampleHeight(originX + x, originZ + z);
                vertices[offset + 2] = z;
            }
        }
        const desc = RAPIER.ColliderDesc.trimesh(vertices, this.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
            .setTranslation(originX, 0, originZ).setFriction(this.friction).setRestitution(this.restitution);
        if (this.collisionGroups != null) desc.setCollisionGroups(this.collisionGroups);
        return this.world.createCollider(desc);
    }

    update(bodies, sampleHeight) {
        const rebuild = sampleHeight !== this.sampleHeight;
        if (rebuild) {
            this.clear();
            this.sampleHeight = sampleHeight;
        }
        const required = new Set();
        const { tileMetres, padding } = this;
        for (const body of bodies) {
            if (rebuild) body.wakeUp();
            const { x, z } = body.translation();
            const fromX = Math.floor((x - padding) / tileMetres);
            const fromZ = Math.floor((z - padding) / tileMetres);
            const toX = Math.floor((x + padding) / tileMetres);
            const toZ = Math.floor((z + padding) / tileMetres);
            for (let tz = fromZ; tz <= toZ; tz++) {
                for (let tx = fromX; tx <= toX; tx++) {
                    const key = `${tx},${tz}`;
                    required.add(key);
                    if (!this.tiles.has(key)) this.tiles.set(key, this.createTile(tx, tz));
                }
            }
        }
        for (const [key, tile] of this.tiles) {
            if (required.has(key)) continue;
            this.world.removeCollider(tile, false);
            this.tiles.delete(key);
        }
    }

    clear() {
        for (const tile of this.tiles.values()) this.world.removeCollider(tile, true);
        this.tiles.clear();
        this.sampleHeight = null;
    }
}
