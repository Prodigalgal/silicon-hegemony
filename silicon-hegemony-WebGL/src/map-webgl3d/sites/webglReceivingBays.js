import { Matrix4, MeshStandardMaterial, Vector3 } from 'three';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { getReceivingBays, getReceivingPose, RECEIVING_TRAY_TRAVEL } from '@silicon-hegemony/core/game/sovereignty/receivingBays.js';
import {
    createReceivingDoor, createReceivingFrame, createReceivingTray, TRAY_BED_FRACTION,
} from '../models/receivingBayModels.js';
import { battlefieldPoseAlpha } from '../units/unitMechanicalPose.js';
import { commitInstancedRange, planeToWorld } from '../webglSandtableLayout.js';

const parts = { frameMesh: createReceivingFrame, doorMesh: createReceivingDoor, trayMesh: createReceivingTray };
const matrix = new Matrix4();
const size = new Vector3();
const changed = new Set();

function writePart(bay, mesh, lift = 0, slide = 0, scaleY = M) {
    matrix.makeRotationY(bay.yaw).scale(size.set(M, scaleY, M));
    matrix.setPosition(bay.wx + Math.sin(bay.yaw) * slide, bay.wy + lift, bay.wz + Math.cos(bay.yaw) * slide);
    mesh.setMatrixAt(bay.slot, matrix);
}

function writeTray(bay) {
    writePart(bay, bay.trayMesh, 0, bay.extension * RECEIVING_TRAY_TRAVEL, bay.floorY * TRAY_BED_FRACTION);
}

export function syncReceivingBays(layer, sites, campaignMap, siteEraOf) {
    layer.receivingBays.clear();
    layer._movingBays.clear();
    const groups = { timber: [], steel: [] };
    for (const site of sites) {
        if (site.status !== 'operational') continue;
        const grade = layer._siteElevCache.get(site.id)?.placeElev;
        if (!Number.isFinite(grade)) continue;
        for (const bay of getReceivingBays(site, campaignMap, siteEraOf(site))) {
            const group = bay.ancient ? groups.timber : groups.steel;
            const [wx, wy, wz] = planeToWorld(...bay.threshold, grade + bay.floorY);
            const anchor = { ...bay, wx, wy, wz, open: 0, extension: 0, slot: group.length };
            group.push(anchor);
            layer.receivingBays.set(anchor.key, anchor);
        }
    }
    // A constant three draws per style, shared by all granaries and warehouses.
    for (const [style, bays] of Object.entries(groups)) {
        const ancient = style === 'timber';
        for (const [name, createGeometry] of Object.entries(parts)) {
            const field = `_receiving_${style}_${name}`;
            const old = layer[field];
            if (!bays.length) {
                if (old) commitInstancedRange(old, 0, false);
                continue;
            }
            const geometry = old?.geometry ?? createGeometry(ancient);
            const material = old?.material ?? new MeshStandardMaterial({
                vertexColors: true, roughness: ancient ? 0.87 : 0.53, metalness: ancient ? 0.03 : 0.36,
            });
            const mesh = layer._ensureSharedPooledMesh(field, geometry, material, bays.length, { withColor: false });
            mesh.name = `receiving-${style}-${name}`;
            for (const bay of bays) {
                bay[name] = mesh;
                if (name === 'trayMesh') writeTray(bay);
                else writePart(bay, mesh);
            }
            commitInstancedRange(mesh, bays.length, false);
        }
    }
}

function moveBay(bay, open, extension) {
    if (bay.open !== open) {
        bay.open = open;
        writePart(bay, bay.doorMesh, open * bay.height);
        changed.add(bay.doorMesh);
    }
    if (bay.extension !== extension) {
        bay.extension = extension;
        writeTray(bay);
        changed.add(bay.trayMesh);
    }
}

export function animateReceivingBays(layer, sim) {
    const moving = layer._movingBays;
    const records = sim?.receivingBays;
    if (!layer.receivingBays.size || (!records?.size && !moving.size)) return;
    const alpha = battlefieldPoseAlpha(sim);
    for (const bay of moving) {
        if (!records?.has(bay.key)) {
            moveBay(bay, 0, 0);
            moving.delete(bay);
        }
    }
    if (records) for (const [key, record] of records) {
        const bay = layer.receivingBays.get(key);
        if (!bay) continue;
        const { elapsed, prevElapsed = elapsed } = record;
        const pose = getReceivingPose(bay, record, prevElapsed + (elapsed - prevElapsed) * alpha);
        moveBay(bay, pose.open, pose.extension);
        moving.add(bay);
    }
    for (const mesh of changed) commitInstancedRange(mesh, mesh.count, false);
    changed.clear();
}

export function clearReceivingBays(layer) {
    layer.receivingBays.clear();
    layer._movingBays.clear();
    for (const style of ['timber', 'steel']) for (const name of Object.keys(parts)) {
        const field = `_receiving_${style}_${name}`;
        const mesh = layer[field];
        if (!mesh) continue;
        layer.staticGroup.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh.dispose();
        layer[field] = null;
    }
}
