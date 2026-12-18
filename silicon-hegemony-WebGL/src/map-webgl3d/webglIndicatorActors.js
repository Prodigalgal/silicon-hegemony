import * as THREE from 'three';
import { sampleArrowCurveWorld } from './webglIndicatorGeometry.js';
import { TACTICAL_UNIT_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';

function buildActorMesh(shape, size, primaryMat, accentHex = '#ffffff', assetRegistry = null) {
    const reg = assetRegistry || getDefaultArtAssetRegistry();
    if (shape === 'aircraft') {
        const group = new THREE.Group();
        const bundle = reg.acquireGeometryBundle(TACTICAL_UNIT_ASSET_IDS.AIRCRAFT);
        const sc = Math.max(0.22, size * 2.25);
        const secMat = new THREE.MeshStandardMaterial({
            color: 0x334155,
            roughness: 0.45,
            metalness: 0.55,
            flatShading: true,
        });
        const accentMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(accentHex),
            transparent: true,
            opacity: 0.94,
            depthTest: false,
            depthWrite: false,
        });
        const body = new THREE.Mesh(bundle.primary, primaryMat);
        const pods = new THREE.Mesh(bundle.secondary, secMat);
        const canopy = new THREE.Mesh(bundle.accent, accentMat);
        [body, pods, canopy].forEach((m) => {
            m.scale.setScalar(sc);
            m.renderOrder = 21;
        });
        group.add(body, pods, canopy);
        return group;
    }
    if (shape === 'ship') {
        const group = new THREE.Group();
        const bundle = reg.acquireGeometryBundle(TACTICAL_UNIT_ASSET_IDS.NAVAL);
        const sc = Math.max(0.24, size * 2.45);
        const secMat = new THREE.MeshStandardMaterial({
            color: 0x3f4e5e,
            roughness: 0.52,
            metalness: 0.48,
            flatShading: true,
        });
        const accentMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(accentHex),
            transparent: true,
            opacity: 0.95,
            depthTest: false,
            depthWrite: false,
        });
        const hull = new THREE.Mesh(bundle.primary, primaryMat);
        const masts = new THREE.Mesh(bundle.secondary, secMat);
        const radar = new THREE.Mesh(bundle.accent, accentMat);
        [hull, masts, radar].forEach((m) => {
            m.scale.setScalar(sc);
            m.renderOrder = 21;
        });
        group.add(hull, masts, radar);
        return group;
    }
    let geo;
    if (shape === 'cone') {
        geo = new THREE.ConeGeometry(size * 0.52, size * 1.85, 8);
        geo.rotateX(Math.PI * 0.5); // 使圆锥尖端朝向 +Z 以便 lookAt 正向对齐轨道切线
    } else if (shape === 'icosa') {
        geo = new THREE.IcosahedronGeometry(size, 0);
    } else {
        geo = new THREE.OctahedronGeometry(size, 0);
    }
    return new THREE.Mesh(geo, primaryMat);
}

export function spawnCurveActor(runtime, { kindLabel, curve, colorHex, accentHex = '#ffffff', speed, phase, size, shape = 'octa', orientAlongCurve = false, liftBias = 0.22 }) {
    const primaryMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.96,
        depthTest: false,
        depthWrite: false,
    });

    const mesh = buildActorMesh(shape, size, primaryMat, accentHex);

    mesh.renderOrder = 21;
    const p0 = sampleArrowCurveWorld(curve, phase);
    mesh.position.set(p0.wx, p0.yArc + liftBias, p0.wz);
    runtime.group.add(mesh);
    runtime.animatedActors.push({
        kind: 'curveFollower',
        kindLabel,
        shape,
        mesh,
        curve,
        speed,
        phase,
        liftBias,
        orientAlongCurve,
    });
}

export function spawnOrbitPatrolActor(runtime, {
    kindLabel,
    wx,
    wy,
    wz,
    radius = 1.15,
    altitude = 1.45,
    colorHex = '#38bdf8',
    accentHex = '#f8fafc',
    speed = 1.15,
    phase = 0,
    size = 0.20,
    shape = 'aircraft',
}) {
    const primaryMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.94,
        depthTest: false,
        depthWrite: false,
    });
    const mesh = buildActorMesh(shape, size, primaryMat, accentHex);
    mesh.renderOrder = 21;
    const x0 = wx + Math.cos(phase) * radius;
    const z0 = wz + Math.sin(phase) * radius;
    mesh.position.set(x0, wy + altitude, z0);
    runtime.group.add(mesh);
    runtime.animatedActors.push({
        kind: 'orbitPatrol',
        kindLabel,
        shape,
        mesh,
        wx,
        wy,
        wz,
        radius,
        altitude,
        speed,
        phase,
    });
}

export function spawnTargetScanner(runtime, { wx, wy, wz, colorHex, speed = -2.2, hexRing = false }) {
    const ringGeo = hexRing ? new THREE.RingGeometry(0.62, 0.76, 6) : new THREE.RingGeometry(0.66, 0.79, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(wx, wy + 0.19, wz);
    ring.renderOrder = 18;
    runtime.group.add(ring);
    runtime.animatedActors.push({ kind: 'spinner', mesh: ring, speed: speed * 0.65, pulseScale: true });

    if (!hexRing) {
        const sweepGeo = new THREE.CircleGeometry(0.78, 16, 0, Math.PI * 0.36);
        sweepGeo.rotateX(-Math.PI / 2);
        const sweepMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0.30,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const sweep = new THREE.Mesh(sweepGeo, sweepMat);
        sweep.position.set(wx, wy + 0.21, wz);
        sweep.renderOrder = 18;
        runtime.group.add(sweep);
        runtime.animatedActors.push({ kind: 'spinner', mesh: sweep, speed, pulseScale: false });
    }
}
