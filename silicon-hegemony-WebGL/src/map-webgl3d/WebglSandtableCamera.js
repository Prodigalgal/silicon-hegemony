/**
 * @file WebglSandtableCamera.js
 * @description 3D 兵棋沙盘受限阻尼相机控制器：
 *              支持俯仰倾角限位（5° 顶视军图 <-> 55° 低角沙盘，默认 33°）、
 *              水平方位旋转、鼠标光标锚定滚轮缩放、拖拽平移与 3D 空间 <-> 屏幕双向投影。
 */

import * as THREE from 'three';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH, planeToWorld, worldToPlane } from './webglSandtableLayout.js';
import { LEGACY_SANDTABLE_WORLD_W } from '@silicon-hegemony/core/game/physicalScale.js';

export const CAMERA_PRESETS = Object.freeze({
    SANDTABLE: 'sandtable',
    TOPDOWN: 'topdown',
});

const mapScale = SANDTABLE_WIDTH / LEGACY_SANDTABLE_WORLD_W;
const DEFAULT_DISTANCE = 152 * mapScale;
const DEFAULT_TARGET_Z = -2.0;
const DEFAULT_POLAR_RAD = 0.58; // ~33.2 deg tilt from vertical
const TOPDOWN_POLAR_RAD = 0.08; // ~4.6 deg flat tactical chart view
const MIN_POLAR_RAD = 0.07;
const MAX_POLAR_RAD = 0.96; // ~55 deg
export const MIN_ZOOM_PERCENT = 65;
export const MAX_ZOOM_PERCENT = Math.round(6400 * mapScale);
const MIN_DISTANCE = DEFAULT_DISTANCE / (MAX_ZOOM_PERCENT / 100);
const MAX_DISTANCE = DEFAULT_DISTANCE / (MIN_ZOOM_PERCENT / 100);
const TARGET_Y = 0.55;

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

export class WebglSandtableCamera {
    constructor(aspect = 16 / 10) {
        this.camera = new THREE.PerspectiveCamera(42, Math.max(0.2, aspect), 0.2, 650);
        this.raycaster = new THREE.Raycaster();
        this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TARGET_Y);
        this._tmpVec3 = new THREE.Vector3();
        this._hitVec3 = new THREE.Vector3();

        this.defaultTargetX = 0;
        this.defaultTargetZ = DEFAULT_TARGET_Z;
        this.defaultDistance = DEFAULT_DISTANCE;

        this.targetX = this.defaultTargetX;
        this.targetZ = this.defaultTargetZ;
        this.distance = this.defaultDistance;
        this.polarRad = DEFAULT_POLAR_RAD;
        this.azimuthRad = 0;

        this.destTargetX = this.defaultTargetX;
        this.destTargetZ = this.defaultTargetZ;
        this.destDistance = this.defaultDistance;
        this.destPolarRad = DEFAULT_POLAR_RAD;
        this.destAzimuthRad = 0;

        this.trauma = 0;
        this.shakeClock = 0;
        this.shakeEnabled = true;

        this.preset = CAMERA_PRESETS.SANDTABLE;
        this._poseVersion = 0;
        this._cachedBoundsPoseVer = -1;
        this._cachedGroundBounds = { minPx: -0.05, maxPx: 1.05, minPy: -0.05, maxPy: 1.05 };
        this._rayNdc = { x: 0, y: 0 };
        this.applyPoseToCamera();
    }

    setShakeEnabled(enabled) {
        const next = Boolean(enabled);
        if (next === this.shakeEnabled && (next || this.trauma === 0)) {
            return;
        }
        this.shakeEnabled = next;
        if (!this.shakeEnabled) {
            this.trauma = 0;
            this.applyPoseToCamera();
        }
    }

    addTrauma(amount = 0.25) {
        if (!this.shakeEnabled) return;
        const delta = Number(amount);
        if (!Number.isFinite(delta) || delta <= 0) return;
        this.trauma = clamp(this.trauma + delta, 0, 1);
    }

    setAspect(aspect) {
        if (!Number.isFinite(aspect) || aspect <= 0) return;
        if (Math.abs(this.camera.aspect - aspect) < 1e-5) return;
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();
        this._poseVersion += 1;
    }

    setPreset(preset) {
        if (preset === CAMERA_PRESETS.TOPDOWN) {
            this.preset = CAMERA_PRESETS.TOPDOWN;
            this.destPolarRad = TOPDOWN_POLAR_RAD;
            // 收敛旋转角到最近的朝北角度，切换顶视军图时方位整齐划一
            const turns = Math.round(this.destAzimuthRad / (Math.PI * 2));
            this.destAzimuthRad = turns * Math.PI * 2;
        } else {
            this.preset = CAMERA_PRESETS.SANDTABLE;
            this.destPolarRad = DEFAULT_POLAR_RAD;
        }
    }

    fitMapBounds(minPx, maxPx, minPy, maxPy, { immediate = true } = {}) {
        if (
            !Number.isFinite(minPx)
            || !Number.isFinite(maxPx)
            || !Number.isFinite(minPy)
            || !Number.isFinite(maxPy)
            || maxPx <= minPx
            || maxPy <= minPy
        ) {
            return;
        }
        const [wx0, , wz0] = planeToWorld(clamp(minPx, 0, 1), clamp(minPy, 0, 1), 0);
        const [wx1, , wz1] = planeToWorld(clamp(maxPx, 0, 1), clamp(maxPy, 0, 1), 0);
        const centerWx = clamp((wx0 + wx1) * 0.5, -SANDTABLE_WIDTH * 0.48, SANDTABLE_WIDTH * 0.48);
        const centerWz = clamp((wz0 + wz1) * 0.5 - 1.5, -SANDTABLE_DEPTH * 0.48, SANDTABLE_DEPTH * 0.48);
        const spanW = Math.max(12, Math.abs(wx1 - wx0));
        const spanD = Math.max(10, Math.abs(wz1 - wz0));

        const halfV = Math.tan((this.camera.fov * Math.PI) / 360);
        const halfH = halfV * Math.max(0.55, this.camera.aspect || 1.6);
        const distW = (spanW * 0.58) / Math.max(0.18, halfH);
        const distD = (spanD * 0.62) / Math.max(0.15, halfV);
        const fitDist = clamp(Math.max(distW, distD), 46, 158);

        this.defaultTargetX = centerWx;
        this.defaultTargetZ = centerWz;
        this.defaultDistance = fitDist;

        this.destTargetX = centerWx;
        this.destTargetZ = centerWz;
        this.destDistance = fitDist;
        if (immediate) {
            this.targetX = centerWx;
            this.targetZ = centerWz;
            this.distance = fitDist;
            this.applyPoseToCamera();
        }
    }

    resetView() {
        this.preset = CAMERA_PRESETS.SANDTABLE;
        this.destTargetX = this.defaultTargetX ?? 0;
        this.destTargetZ = this.defaultTargetZ ?? DEFAULT_TARGET_Z;
        this.destDistance = this.defaultDistance ?? DEFAULT_DISTANCE;
        this.destPolarRad = DEFAULT_POLAR_RAD;
        const turns = Math.round(this.azimuthRad / (Math.PI * 2));
        this.destAzimuthRad = turns * Math.PI * 2;
    }

    focusWorldPoint(wx, wz) {
        if (!Number.isFinite(wx) || !Number.isFinite(wz)) return;
        this.destTargetX = clamp(wx, -SANDTABLE_WIDTH * 0.52, SANDTABLE_WIDTH * 0.52);
        this.destTargetZ = clamp(wz, -SANDTABLE_DEPTH * 0.52, SANDTABLE_DEPTH * 0.52);
        if (this.destDistance > 108) {
            this.destDistance = 102;
        }
    }

    panScreenDelta(dxPx, dyPx, viewportHeight) {
        const visibleH = 2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.distance;
        const worldPerPx = visibleH / Math.max(200, viewportHeight);
        const cosAz = Math.cos(this.azimuthRad);
        const sinAz = Math.sin(this.azimuthRad);
        const tiltComp = 1 / Math.max(0.55, Math.cos(this.polarRad));

        // 屏幕向右 = (cosAz, -sinAz); 屏幕向下对应的后移 = (sinAz, cosAz)
        const rightMove = -dxPx * worldPerPx;
        const fwdMove = -dyPx * worldPerPx * tiltComp;

        const nextX = this.destTargetX + cosAz * rightMove + sinAz * fwdMove;
        const nextZ = this.destTargetZ - sinAz * rightMove + cosAz * fwdMove;

        this.destTargetX = clamp(nextX, -SANDTABLE_WIDTH * 0.52, SANDTABLE_WIDTH * 0.52);
        this.destTargetZ = clamp(nextZ, -SANDTABLE_DEPTH * 0.52, SANDTABLE_DEPTH * 0.52);
    }

    orbitDelta(dxPx, dyPx) {
        this.destAzimuthRad -= dxPx * 0.0055;
        this.destPolarRad = clamp(this.destPolarRad - dyPx * 0.0045, MIN_POLAR_RAD, MAX_POLAR_RAD);
        this.preset = this.destPolarRad <= 0.2 ? CAMERA_PRESETS.TOPDOWN : CAMERA_PRESETS.SANDTABLE;
    }

    tiltByDeg(deltaDeg) {
        const deltaRad = (deltaDeg * Math.PI) / 180;
        this.destPolarRad = clamp(this.destPolarRad + deltaRad, MIN_POLAR_RAD, MAX_POLAR_RAD);
        this.preset = this.destPolarRad <= 0.2 ? CAMERA_PRESETS.TOPDOWN : CAMERA_PRESETS.SANDTABLE;
    }

    rotateByDeg(deltaDeg) {
        this.destAzimuthRad += (deltaDeg * Math.PI) / 180;
    }

    zoomAtNdc(factor, ndcX = 0, ndcY = 0) {
        const safeFactor = clamp(Number(factor) || 1, 0.5, 2.0);
        const oldDist = this.destDistance;
        const newDist = clamp(oldDist / safeFactor, MIN_DISTANCE, MAX_DISTANCE);
        if (Math.abs(newDist - oldDist) < 1e-4) return false;

        const hit = this.raycastGroundWorld(ndcX, ndcY);
        this.destDistance = newDist;
        if (hit) {
            const blend = 1 - newDist / oldDist;
            this.destTargetX = clamp(
                this.destTargetX + (hit.x - this.destTargetX) * blend,
                -SANDTABLE_WIDTH * 0.52,
                SANDTABLE_WIDTH * 0.52,
            );
            this.destTargetZ = clamp(
                this.destTargetZ + (hit.z - this.destTargetZ) * blend,
                -SANDTABLE_DEPTH * 0.52,
                SANDTABLE_DEPTH * 0.52,
            );
        }
        return true;
    }

    zoomByPercent(stepPct = 10) {
        const factor = stepPct >= 0 ? 1 + stepPct / 100 : 1 / (1 + Math.abs(stepPct) / 100);
        return this.zoomAtNdc(factor, 0, 0);
    }

    getZoomPercent() {
        return clamp(
            Math.round((DEFAULT_DISTANCE / Math.max(MIN_DISTANCE, this.distance)) * 100),
            MIN_ZOOM_PERCENT,
            MAX_ZOOM_PERCENT,
        );
    }

    getTargetZoomPercent() {
        return clamp(
            Math.round((DEFAULT_DISTANCE / Math.max(MIN_DISTANCE, this.destDistance)) * 100),
            MIN_ZOOM_PERCENT,
            MAX_ZOOM_PERCENT,
        );
    }

    isAtMaxZoom() {
        return this.destDistance <= MIN_DISTANCE + 1e-3;
    }

    isAtMinZoom() {
        return this.destDistance >= MAX_DISTANCE - 1e-3;
    }

    getDetailScale() {
        return clamp(DEFAULT_DISTANCE / Math.max(1, this.distance), 0.55, 3.8);
    }

    getPitchDeg() {
        return Math.round((this.polarRad * 180) / Math.PI);
    }

    getAzimuthDeg() {
        const deg = Math.round(((this.azimuthRad * 180) / Math.PI) % 360);
        return deg < 0 ? deg + 360 : deg;
    }

    step(dt = 0.016) {
        const safeDt = Math.min(0.1, Math.max(0.001, dt));
        const alpha = 1 - Math.exp(-safeDt * 10);
        const beforeSum = Math.abs(this.destTargetX - this.targetX)
            + Math.abs(this.destTargetZ - this.targetZ)
            + Math.abs(this.destDistance - this.distance)
            + Math.abs(this.destPolarRad - this.polarRad)
            + Math.abs(this.destAzimuthRad - this.azimuthRad);

        const hadTrauma = this.trauma > 0;
        if (beforeSum <= 1e-5 && !hadTrauma) {
            return false;
        }

        if (beforeSum > 1e-5) {
            this.targetX += (this.destTargetX - this.targetX) * alpha;
            this.targetZ += (this.destTargetZ - this.targetZ) * alpha;
            this.distance += (this.destDistance - this.distance) * alpha;
            this.polarRad += (this.destPolarRad - this.polarRad) * alpha;
            this.azimuthRad += (this.destAzimuthRad - this.azimuthRad) * alpha;
        }

        if (hadTrauma) {
            this.trauma = Math.max(0, this.trauma - safeDt * 1.85);
            this.shakeClock += safeDt * 34;
        }

        this.applyPoseToCamera();
        return beforeSum > 0.002 || this.trauma > 0.005;
    }

    applyPoseToCamera() {
        const sinP = Math.sin(this.polarRad);
        const cosP = Math.cos(this.polarRad);
        const sinA = Math.sin(this.azimuthRad);
        const cosA = Math.cos(this.azimuthRad);

        const shakeStrength = this.shakeEnabled && this.trauma > 0.005
            ? this.trauma * this.trauma * 1.15
            : 0;
        const shakeX = shakeStrength > 0 ? Math.sin(this.shakeClock * 1.7) * shakeStrength : 0;
        const shakeY = shakeStrength > 0 ? Math.sin(this.shakeClock * 2.9) * shakeStrength * 0.45 : 0;
        const shakeZ = shakeStrength > 0 ? Math.sin(this.shakeClock * 2.3) * shakeStrength : 0;

        this.camera.position.set(
            this.targetX + this.distance * sinP * sinA + shakeX,
            TARGET_Y + this.distance * cosP + shakeY,
            this.targetZ + this.distance * sinP * cosA + shakeZ,
        );
        this.camera.lookAt(this.targetX + shakeX * 0.35, TARGET_Y, this.targetZ + shakeZ * 0.35);
        this.camera.updateMatrixWorld();
        this._poseVersion += 1;
    }

    computeGroundPlaneBounds(pad = 0.045) {
        const out = this._cachedGroundBounds;
        if (this._cachedBoundsPoseVer === this._poseVersion) {
            return out;
        }
        this._cachedBoundsPoseVer = this._poseVersion;
        let minPx = 1.0;
        let maxPx = 0.0;
        let minPy = 1.0;
        let maxPy = 0.0;
        let hits = 0;
        const ndc = this._rayNdc;
        const invW = 1 / SANDTABLE_WIDTH;
        const invD = 1 / SANDTABLE_DEPTH;
        for (let ci = 0; ci < 4; ci += 1) {
            ndc.x = (ci & 1) === 0 ? -1.04 : 1.04;
            ndc.y = (ci & 2) === 0 ? -1.04 : 1.04;
            this.raycaster.setFromCamera(ndc, this.camera);
            const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this._hitVec3);
            if (hit) {
                const px = hit.x * invW + 0.5;
                const py = hit.z * invD + 0.5;
                if (px < minPx) minPx = px;
                if (px > maxPx) maxPx = px;
                if (py < minPy) minPy = py;
                if (py > maxPy) maxPy = py;
                hits += 1;
            }
        }
        if (hits < 4) {
            out.minPx = -0.05;
            out.maxPx = 1.05;
            out.minPy = -0.05;
            out.maxPy = 1.05;
        } else {
            out.minPx = Math.max(-0.05, minPx - pad);
            out.maxPx = Math.min(1.05, maxPx + pad);
            out.minPy = Math.max(-0.05, minPy - pad);
            out.maxPy = Math.min(1.05, maxPy + pad);
        }
        return out;
    }

    raycastGroundWorld(ndcX, ndcY) {
        this._rayNdc.x = ndcX;
        this._rayNdc.y = ndcY;
        this.raycaster.setFromCamera(this._rayNdc, this.camera);
        const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this._hitVec3);
        return hit ? { x: hit.x, y: hit.y, z: hit.z } : null;
    }

    raycastPlane(ndcX, ndcY) {
        const hit = this.raycastGroundWorld(ndcX, ndcY);
        if (!hit) return null;
        return worldToPlane(hit.x, hit.z);
    }

    projectWorldToScreen(wx, wy, wz, viewportW, viewportH, out = null) {
        this._tmpVec3.set(wx, wy, wz).project(this.camera);
        const visible = this._tmpVec3.z >= -1 && this._tmpVec3.z <= 1;
        const x = (this._tmpVec3.x * 0.5 + 0.5) * viewportW;
        const y = (-this._tmpVec3.y * 0.5 + 0.5) * viewportH;
        const cp = this.camera.position;
        const dx = wx - cp.x;
        const dy = wy - cp.y;
        const dz = wz - cp.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const depthScale = clamp(DEFAULT_DISTANCE / Math.max(18, dist), 0.62, 1.85);
        if (out) {
            out.x = x;
            out.y = y;
            out.visible = visible;
            out.depthScale = depthScale;
            return out;
        }
        return { x, y, visible, depthScale };
    }
}
