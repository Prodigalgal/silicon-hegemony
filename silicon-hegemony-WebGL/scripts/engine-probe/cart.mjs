// Run the very same road motion and body placement as the browser. Only
// standard geometry/materials and the measured rigid root path are exported.
import { Color, Matrix4, Mesh, MeshStandardMaterial, Scene } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { BATTLEFIELD_STEP_DT as dt } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getRoadDriveProfile, groundSpeedToPlane, integrateGroundDrive } from '@silicon-hegemony/core/game/battlefield/simulation/groundVehicleMotion.js';
import { updateRoadVehicleMotion } from '@silicon-hegemony/core/game/battlefield/simulation/physicalMotion.js';
import { METRES_PER_WORLD_UNIT as M, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';

function path(c) {
    const drive = getRoadDriveProfile(c.eraIndex);
    const frames = [];
    for (let i = 0; i <= 120; i++) {
        frames.push({ time: dt * i, x: (c.x - 0.5) * W * M, z: (c.y - 0.5) * H * M,
            yaw: c.yaw, wheel: c.wheelAngle ?? 0 });
        const [vx, vy] = groundSpeedToPlane(1.8, c.yaw);
        const { x, y, yaw } = c;
        const motion = integrateGroundDrive({ drive, x, y, yaw, vx, vy, dt, speed: 1.8,
            steeringHint: 0.18 * Math.sin(i * dt) });
        Object.assign(c, motion, { prevX: x, prevY: y, prevYaw: yaw });
        updateRoadVehicleMotion(c, dt);
    }
    return frames;
}

export async function exportCart() {
    const scene = new Scene();
    const layer = new WebglSandboxConvoysLayer();
    const c = { mode: 'road', eraIndex: 0, factionId: 'blue', id: 1, yaw: 0, status: 'enroute',
        purpose: 'transfer', moveSpeedRatio: 0, cargoKind: 'grain', x: 0.5, y: 0.5 };
    const trace = { meshes: 0, triangles: 0, taggedVertices: 0 };
    try {
        layer.sync({ battlefieldSim: { convoys: [c] }, sampleSurfaceElev: () => 0, enabled: true });
        for (const name of ['cartMesh', 'cartTrimMesh', 'cartAccentMesh',
            'cartHorseLegsAMesh', 'cartHorseLegsBMesh', 'cartCargoGrainMesh']) {
            const source = layer[name];
            if (source.count !== 1) throw new Error('Expected one ' + name);
            const color = source.material.color.clone();
            if (source.instanceColor) color.multiply(new Color().fromArray(source.instanceColor.array));
            const geo = source.geometry.clone();
            geo.userData = {};
            const meta = geo.getAttribute('aLimbMeta');
            if (meta) for (let i = 0; i < meta.count; i++) trace.taggedVertices += Number(meta.getX(i) > 0);
            for (const key of Object.keys(geo.attributes)) {
                if (geo.attributes[key].isInstancedBufferAttribute) geo.deleteAttribute(key);
            }
            const part = new Mesh(geo, new MeshStandardMaterial({ color, vertexColors: geo.hasAttribute('color') }));
            const transform = new Matrix4();
            source.getMatrixAt(0, transform);
            part.applyMatrix4(transform.premultiply(new Matrix4().makeScale(M, M, M)));
            part.name = name;
            scene.add(part);
            trace.meshes++;
            trace.triangles += (geo.index?.count ?? geo.getAttribute('position').count) / 3;
        }
        // GLTFExporter uses the browser FileReader even for binary output.
        globalThis.FileReader ??= class {
            async readAsArrayBuffer(blob) {
                this.result = await blob.arrayBuffer();
                this.onloadend();
            }
        };
        const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
        return { glb: new Uint8Array(glb), trace: { ...trace, frames: path(c) } };
    } finally {
        for (const mesh of scene.children) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
        layer.dispose();
    }
}
