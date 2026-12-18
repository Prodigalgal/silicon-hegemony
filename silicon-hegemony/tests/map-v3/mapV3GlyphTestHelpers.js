import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { Buffer } from 'node:buffer';

export function roundNumber(value, precision = 3) {
    return Number(value.toFixed(precision));
}

export function roundArray(values) {
    return Array.from(values).map((value) => Number(value.toFixed(3)));
}

export function assertGlyphFeature(atlas, glyphKey, featureName, featureRectName) {
    const glyph = findAtlasGlyph(atlas, glyphKey);
    assert.ok(
        glyph.signatureFeatures?.includes(featureName),
        `${glyphKey} 应声明 signature feature ${featureName}`,
    );
    assert.ok(
        glyph.featureRects?.[featureRectName],
        `${glyphKey} 应声明 feature rect ${featureRectName}`,
    );
}

export function findAtlasGlyph(atlas, glyphKey) {
    const glyph = atlas.glyphs.find((candidate) => candidate.key === glyphKey);
    assert.ok(glyph, `缺少 glyph: ${glyphKey}`);
    return glyph;
}

export function readFeatureRectAlphaCoverage(png, metadata, glyphKey, featureKey) {
    const glyph = findAtlasGlyph(metadata, glyphKey);
    const feature = glyph.featureRects?.[featureKey];
    assert.ok(feature, `${glyphKey} 缺少 feature rect: ${featureKey}`);
    const action = metadata.actions.find((candidate) => candidate.key === feature.action);
    const direction = metadata.directions.find((candidate) => candidate.key === feature.direction);
    assert.ok(action, `缺少 action: ${feature.action}`);
    assert.ok(direction, `缺少 direction: ${feature.direction}`);
    const [left, top, width, height] = feature.rect;
    const originX = (glyph.columnStart + feature.frame) * metadata.frameWidth;
    const originY = (action.rowStart + direction.rowOffset) * metadata.frameHeight;
    let opaquePixels = 0;
    let sampledPixels = 0;
    for (let y = originY + top; y < originY + top + height; y += 1) {
        for (let x = originX + left; x < originX + left + width; x += 1) {
            const offset = (y * png.width + x) * 4;
            sampledPixels += 1;
            if (png.data[offset + 3] > 24) {
                opaquePixels += 1;
            }
        }
    }
    return sampledPixels > 0 ? opaquePixels / sampledPixels : 0;
}

export function decodePng(buffer) {
    const signature = buffer.subarray(0, 8);
    assert.deepEqual(Array.from(signature), [137, 80, 78, 71, 13, 10, 26, 10]);
    let offset = 8;
    let width = 0;
    let height = 0;
    const idatChunks = [];
    while (offset < buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
        const data = buffer.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            assert.equal(data[8], 8);
            assert.equal(data[9], 6);
        } else if (type === 'IDAT') {
            idatChunks.push(data);
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    const inflated = inflateSync(Buffer.concat(idatChunks));
    const stride = width * 4;
    const rgba = Buffer.alloc(width * height * 4);
    for (let row = 0; row < height; row += 1) {
        const sourceOffset = row * (stride + 1);
        assert.equal(inflated[sourceOffset], 0);
        inflated.copy(rgba, row * stride, sourceOffset + 1, sourceOffset + 1 + stride);
    }
    return {
        data: rgba,
        height,
        width,
    };
}
