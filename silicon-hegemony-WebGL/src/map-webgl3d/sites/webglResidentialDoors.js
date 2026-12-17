import * as THREE from 'three';
import { DOOR_HANDLE, DOOR_THICKNESS, doorAngle, visitProgress } from '../../assets/animation/doorContact.js';
import { getResidentialDoor, getResidentialWalkway } from '@silicon-hegemony/core/game/sovereignty/residentialEntrances.js';
import { getSiteModelMetrics, getSiteModelYaw } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { commitInstancedRange, planeToWorld, SANDTABLE_DEPTH as D, SANDTABLE_WIDTH as W } from '../webglSandtableLayout.js';
import { battlefieldPoseAlpha } from '../units/unitMechanicalPose.js';
import { mergeColoredBufferGeometries, paintVertexColor } from '../models/detailedGeometryParts.js';

const transform = new THREE.Object3D();
const color = new THREE.Color();
const openings = new Map();
const stairTints = [0x9d815d, 0x9d815d, 0xa8adaf, 0xa8adaf, 0x596971];

function writeStoop(mesh, index, anchor, z, top, depth, tint) {
    const { centerX, centerZ, yaw, walkway, stairGround } = anchor;
    const height = Math.max(DOOR_THICKNESS, top - stairGround + DOOR_THICKNESS);
    transform.rotation.set(0, yaw, 0);
    transform.position.set(centerX + Math.sin(yaw) * z, top - height * 0.5, centerZ + Math.cos(yaw) * z);
    transform.scale.set(walkway.halfWidth * 2, height, depth);
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
    mesh.setColorAt(index, color.setHex(tint));
}

function updateDoorMatrix(mesh, index, anchor, progress) {
    transform.position.set(anchor.wx, anchor.wy, anchor.wz);
    transform.rotation.set(0, doorAngle(anchor.yaw, progress), 0);
    transform.scale.set(anchor.width, anchor.height, DOOR_THICKNESS);
    transform.updateMatrix();
    mesh.setMatrixAt(index, transform.matrix);
}

export function syncResidentialDoors(layer, residential, campaignMap, siteEraOf, sampleSurfaceElev) {
    if (residential.length === 0 && !layer._doorMesh) return;
    if (!layer._doorMesh || layer._doorMesh.instanceMatrix.count < residential.length) {
        const previous = layer._doorMesh;
        if (previous) {
            layer.animGroup.remove(previous);
            previous.geometry.dispose();
            previous.material.dispose();
            previous.dispose();
        }
        const geometry = mergeColoredBufferGeometries([
            paintVertexColor(new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0), 0xffffff),
            ...[-1, 1].flatMap(side => [
                paintVertexColor(new THREE.BoxGeometry(0.083, 0.078, 0.30).translate(0.843, 0.50, side * 0.63), 0x7b7a76),
                paintVertexColor(new THREE.BoxGeometry(0.092, 0.019, 1.83)
                    .translate(DOOR_HANDLE[0], DOOR_HANDLE[1], side * DOOR_HANDLE[2]), 0xc4c0b7),
            ]),
            ...[0.22, 0.74].map((y) => paintVertexColor(new THREE.BoxGeometry(0.051, 0.044, 1.27).translate(0.025, y, 0.17), 0x706c63)),
        ]);
        const material = new THREE.MeshStandardMaterial({ roughness: 0.87, vertexColors: true });
        const count = Math.max(32, 2 ** Math.ceil(Math.log2(Math.max(1, residential.length))));
        const mesh = new THREE.InstancedMesh(geometry, material, count);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        layer._doorMesh = mesh;
        layer.animGroup.add(mesh);
    }
    const mesh = layer._doorMesh;
    const ordered = [];
    for (const site of residential) {
        if (site.status !== 'operational') continue;
        const era = siteEraOf(site);
        const { scale, scaleY } = getSiteModelMetrics(site, era);
        ordered.push({ site, era, scale, scaleY, walkway: getResidentialWalkway(getResidentialDoor(era), scale, scaleY) });
    }
    const stairCount = ordered.reduce((sum, entry) => sum + 1 + entry.walkway.steps, 0);
    if (stairCount && (!layer._residentialStoops || layer._residentialStoops.instanceMatrix.count < stairCount)) {
        disposeResidentialStoops(layer);
        const material = new THREE.MeshStandardMaterial({ roughness: 0.89 });
        const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, Math.max(32, 2 ** Math.ceil(Math.log2(stairCount))));
        mesh.name = 'residential-stoops';
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        layer.animGroup.add(mesh);
        layer._residentialStoops = mesh;
    }
    layer._doorAnchors = [];
    layer.residentialDoors = new Map();
    let cursor = 0;
    for (const { site, era, scale, scaleY, walkway } of ordered) {
        const door = getResidentialDoor(era);
        const yaw = getSiteModelYaw(site, campaignMap);
        const floor = layer._siteElevCache.get(site.id)?.placeElev ?? 0.65;
        const [wx, , wz] = planeToWorld(site.planeX, site.planeY, floor);
        const x = (door.x - door.localWidth / 2) * scale;
        const z = door.z * scale;
        const centerX = wx + Math.cos(yaw) * door.x * scale + Math.sin(yaw) * z;
        const centerZ = wz - Math.sin(yaw) * door.x * scale + Math.cos(yaw) * z;
        const stairX = centerX + Math.sin(yaw) * walkway.end;
        const stairZ = centerZ + Math.cos(yaw) * walkway.end;
        const sampled = sampleSurfaceElev?.(0.5 + stairX / W, 0.5 + stairZ / D);
        const stairGround = Number.isFinite(sampled) ? sampled : floor;
        const anchor = {
            id: site.id, yaw, progress: 0, walkway, centerX, centerZ, stairGround,
            wx: wx + Math.cos(yaw) * x + Math.sin(yaw) * z,
            wy: floor + walkway.floorY,
            wz: wz - Math.sin(yaw) * x + Math.cos(yaw) * z,
            width: door.localWidth * scale, height: door.localHeight * scaleY,
        };
        const index = layer._doorAnchors.length;
        layer._doorAnchors.push(anchor);
        layer.residentialDoors.set(site.id, anchor);
        updateDoorMatrix(mesh, index, anchor, 0);
        mesh.setColorAt(index, color.setHex(door.color));
        const stoops = layer._residentialStoops;
        const { apron, steps, tread } = walkway;
        const tint = stairTints[era] ?? stairTints[3];
        writeStoop(stoops, cursor++, anchor, apron / 2, anchor.wy, apron, tint);
        for (let i = 0; i < steps; i++) {
            const top = anchor.wy + (stairGround - anchor.wy) * (i + 1) / (steps + 1);
            writeStoop(stoops, cursor++, anchor, apron + (i + 0.5) * tread, top, tread, tint);
        }
    }
    commitInstancedRange(mesh, layer._doorAnchors.length, true);
    if (layer._residentialStoops) commitInstancedRange(layer._residentialStoops, cursor, true);
}

export function disposeResidentialStoops(layer) {
    const mesh = layer._residentialStoops;
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
    layer._residentialStoops = null;
}

export function animateResidentialDoors(layer, battlefieldSim) {
    const anchors = layer._doorAnchors;
    if (!anchors?.length) return;
    openings.clear();
    const alpha = battlefieldPoseAlpha(battlefieldSim);
    for (const visit of battlefieldSim?.residentialVisits?.values() ?? []) {
        const progress = visitProgress(visit, alpha);
        if (progress > (openings.get(visit.siteId) ?? 0)) openings.set(visit.siteId, progress);
    }
    let dirty = false;
    for (let index = 0; index < anchors.length; index += 1) {
        const anchor = anchors[index];
        const progress = openings.get(anchor.id) ?? 0;
        if (progress === anchor.progress) continue;
        anchor.progress = progress;
        updateDoorMatrix(layer._doorMesh, index, anchor, progress);
        dirty = true;
    }
    if (dirty) commitInstancedRange(layer._doorMesh, anchors.length, false);
}
