/**
 * @file webglFootpathLayer.js
 * @description WorldBox 级全图人流/车流自然踩踏乡间土路 GPU 纹理同步器：
 * - 将 battlefieldSim.footpathWear (240x150 Uint8) 做 1 轮柔和 3x3 滤波并上传至 DataTexture；
 * - 按 1.2s 节流仅在 footpathRevision 变更时刷新，零额外几何体、零额外 DrawCall。
 */

import * as THREE from 'three';
import {
    SOVEREIGNTY_H,
    SOVEREIGNTY_W,
} from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';

export class WebglFootpathLayer {
    constructor(width = SOVEREIGNTY_W, height = SOVEREIGNTY_H) {
        this.width = width;
        this.height = height;
        this.texData = new Uint8Array(width * height * 4);
        this.texture = new THREE.DataTexture(
            this.texData,
            width,
            height,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        this.texture.minFilter = THREE.LinearFilter;
        this.texture.magFilter = THREE.LinearFilter;
        this.texture.wrapS = THREE.ClampToEdgeWrapping;
        this.texture.wrapT = THREE.ClampToEdgeWrapping;
        this.texture.generateMipmaps = false;
        this.texture.needsUpdate = true;

        this._lastRevision = -1;
        this._lastUploadSec = -Infinity;
    }

    sync(battlefieldSim, elapsedSec = 0) {
        const wear = battlefieldSim?.footpathWear;
        if (!wear || wear.length !== this.width * this.height) {
            return false;
        }
        const rev = Number(battlefieldSim.footpathRevision) || 0;
        if (rev === this._lastRevision) {
            return false;
        }
        if (this._lastRevision >= 0 && Number.isFinite(elapsedSec) && (elapsedSec - this._lastUploadSec) < 1.2) {
            return false;
        }
        this._lastRevision = rev;
        this._lastUploadSec = Number.isFinite(elapsedSec) ? elapsedSec : 0;

        const W = this.width;
        const H = this.height;
        const td = this.texData;

        // 柔和 3x3 邻域均值滤波，使高频人流/车流走廊自然连成平滑蜿蜒的夯土乡间小路
        for (let y = 0; y < H; y += 1) {
            const yU = y > 0 ? y - 1 : 0;
            const yD = y + 1 < H ? y + 1 : H - 1;
            const rowC = y * W;
            const rowU = yU * W;
            const rowD = yD * W;
            for (let x = 0; x < W; x += 1) {
                const xL = x > 0 ? x - 1 : 0;
                const xR = x + 1 < W ? x + 1 : W - 1;
                const c = wear[rowC + x];
                const ortho = wear[rowC + xL] + wear[rowC + xR] + wear[rowU + x] + wear[rowD + x];
                const diag = wear[rowU + xL] + wear[rowU + xR] + wear[rowD + xL] + wear[rowD + xR];
                const avg = Math.min(255, Math.round((c * 4 + ortho * 1.5 + diag * 0.5) / 12));
                const off = (rowC + x) * 4;
                td[off] = avg;
                td[off + 1] = avg;
                td[off + 2] = avg;
                td[off + 3] = 255;
            }
        }
        this.texture.needsUpdate = true;
        return true;
    }

    dispose() {
        this.texture?.dispose();
    }
}
