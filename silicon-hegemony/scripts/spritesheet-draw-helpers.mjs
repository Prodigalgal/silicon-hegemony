import { deflateSync } from 'node:zlib';

/**
 * 32x32 战术精灵绘制与双通道（RGBA 实体 + Mask 遮罩）PNG 编码工具。
 */
export function createSpriteCanvas(width, height) {
    const colorPixels = Buffer.alloc(width * height * 4, 0);
    const maskPixels = Buffer.alloc(width * height * 4, 0);

    const setPixel = (px, py, rgba, mask = null) => {
        if (px < 0 || py < 0 || px >= width || py >= height) {
            return;
        }
        const x = Math.floor(px);
        const y = Math.floor(py);
        const offset = (y * width + x) * 4;
        const alpha = rgba[3] ?? 255;
        if (alpha <= 0) {
            return;
        }
        if (alpha >= 255 || colorPixels[offset + 3] === 0) {
            colorPixels[offset] = rgba[0];
            colorPixels[offset + 1] = rgba[1];
            colorPixels[offset + 2] = rgba[2];
            colorPixels[offset + 3] = alpha;
        } else {
            const srcA = alpha / 255;
            const dstA = colorPixels[offset + 3] / 255;
            const outA = srcA + dstA * (1 - srcA);
            if (outA > 0) {
                colorPixels[offset] = Math.round((rgba[0] * srcA + colorPixels[offset] * dstA * (1 - srcA)) / outA);
                colorPixels[offset + 1] = Math.round((rgba[1] * srcA + colorPixels[offset + 1] * dstA * (1 - srcA)) / outA);
                colorPixels[offset + 2] = Math.round((rgba[2] * srcA + colorPixels[offset + 2] * dstA * (1 - srcA)) / outA);
                colorPixels[offset + 3] = Math.round(outA * 255);
            }
        }

        if (mask) {
            maskPixels[offset] = mask[0] ?? 0;
            maskPixels[offset + 1] = mask[1] ?? 0;
            maskPixels[offset + 2] = mask[2] ?? 0;
            maskPixels[offset + 3] = Math.max(maskPixels[offset + 3], alpha);
        } else if (alpha >= 200) {
            // 覆盖写中性非阵营材质时清掉底层 mask 的阵营权重，保留 alpha
            maskPixels[offset] = 0;
            maskPixels[offset + 1] = 0;
            maskPixels[offset + 2] = 0;
            maskPixels[offset + 3] = Math.max(maskPixels[offset + 3], alpha);
        }
    };

    const rect = (x, y, w, h, rgba, mask = null) => {
        const left = Math.floor(x);
        const top = Math.floor(y);
        const right = Math.floor(x + w);
        const bottom = Math.floor(y + h);
        for (let py = top; py < bottom; py += 1) {
            for (let px = left; px < right; px += 1) {
                setPixel(px, py, rgba, mask);
            }
        }
    };

    const ellipse = (cx, cy, rx, ry, rgba, mask = null) => {
        const left = Math.floor(cx - rx - 1);
        const right = Math.ceil(cx + rx + 1);
        const top = Math.floor(cy - ry - 1);
        const bottom = Math.ceil(cy + ry + 1);
        for (let py = top; py <= bottom; py += 1) {
            for (let px = left; px <= right; px += 1) {
                const dx = (px + 0.5 - cx) / Math.max(0.5, rx);
                const dy = (py + 0.5 - cy) / Math.max(0.5, ry);
                if (dx * dx + dy * dy <= 1.0) {
                    setPixel(px, py, rgba, mask);
                }
            }
        }
    };

    const line = (x0, y0, x1, y1, thickness, rgba, mask = null) => {
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
        const half = Math.max(0.4, thickness * 0.5);
        for (let i = 0; i <= steps; i += 1) {
            const t = i / steps;
            const cx = x0 + (x1 - x0) * t;
            const cy = y0 + (y1 - y0) * t;
            if (thickness <= 1.1) {
                setPixel(Math.round(cx), Math.round(cy), rgba, mask);
            } else {
                ellipse(cx, cy, half, half, rgba, mask);
            }
        }
    };

    /**
     * 为指定 tile (tileX..tileX+tileSize) 自动加 1px 深色轮廓描边（只包非半透明主轮廓），
     * 让 32x32 精灵在各种地形背景上都有锋利的剪影可读性。
     */
    const applyTileOutline = (originX, originY, tileSize, outlineRgba) => {
        const snapshot = Buffer.alloc(tileSize * tileSize * 4);
        for (let ty = 0; ty < tileSize; ty += 1) {
            const srcStart = ((originY + ty) * width + originX) * 4;
            colorPixels.copy(snapshot, ty * tileSize * 4, srcStart, srcStart + tileSize * 4);
        }
        const readAlpha = (lx, ly) => {
            if (lx < 0 || ly < 0 || lx >= tileSize || ly >= tileSize) {
                return 0;
            }
            return snapshot[(ly * tileSize + lx) * 4 + 3];
        };
        for (let ty = 1; ty < tileSize - 1; ty += 1) {
            for (let tx = 1; tx < tileSize - 1; tx += 1) {
                if (readAlpha(tx, ty) > 0) {
                    continue;
                }
                const hasSolidNeighbor =
                    readAlpha(tx - 1, ty) >= 180
                    || readAlpha(tx + 1, ty) >= 180
                    || readAlpha(tx, ty - 1) >= 180
                    || readAlpha(tx, ty + 1) >= 180;
                if (hasSolidNeighbor) {
                    setPixel(originX + tx, originY + ty, outlineRgba, [0, 0, 0, outlineRgba[3]]);
                }
            }
        }
    };

    return {
        colorPixels,
        maskPixels,
        setPixel,
        rect,
        ellipse,
        line,
        applyTileOutline,
    };
}

export function encodePng(width, height, rgbaBuffer) {
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const raw = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y += 1) {
        const rowStart = y * (width * 4 + 1);
        raw[rowStart] = 0;
        rgbaBuffer.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
    }
    return Buffer.concat([
        signature,
        pngChunk('IHDR', createIhdr(width, height)),
        pngChunk('IDAT', deflateSync(raw, { level: 9 })),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function createIhdr(width, height) {
    const data = Buffer.alloc(13);
    data.writeUInt32BE(width, 0);
    data.writeUInt32BE(height, 4);
    data[8] = 8;
    data[9] = 6;
    data[10] = 0;
    data[11] = 0;
    data[12] = 0;
    return data;
}

function pngChunk(type, data) {
    const typeBuffer = Buffer.from(type, 'ascii');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
    return Buffer.concat([length, typeBuffer, data, crc]);
}

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) {
            crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}
