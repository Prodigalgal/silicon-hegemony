import * as THREE from 'three';
import { resolveMapViewColor } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import {
    MAP_V3_BACKGROUND,
    MAP_V3_SELECTED_COLOR,
    WORLD_HEIGHT,
    WORLD_WIDTH,
    mapPositionFromLonLat,
    numberToCssColor,
} from './mapV3Constants.js';

/**
 * 现代战略室海图背景：深邃海洋水深梯度 + 克制经纬网格，去除老式 8x8 棋盘格噪点。
 */
export function drawPixelAtlas(context, data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null, options = {}) {
    const width = context.canvas.width;
    const height = context.canvas.height;
    context.imageSmoothingEnabled = true;
    context.clearRect(0, 0, width, height);

    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#030811');
    gradient.addColorStop(0.28, '#061120');
    gradient.addColorStop(0.5, '#08182b');
    gradient.addColorStop(0.72, '#061120');
    gradient.addColorStop(1, '#030811');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);

    // 微妙经纬测绘网格：15° 次网格 + 30° 主网格 + 赤道/本初子午线高亮
    context.lineWidth = 1;
    for (let longitude = -180; longitude <= 180; longitude += 15) {
        const isMajor = longitude % 30 === 0;
        const isPrime = longitude === 0;
        const x = Math.round(((longitude + 180) / 360) * width) + 0.5;
        context.globalAlpha = isPrime ? 0.34 : (isMajor ? 0.22 : 0.08);
        context.strokeStyle = isPrime ? '#285680' : '#193956';
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, height);
        context.stroke();
    }
    for (let latitude = -75; latitude <= 75; latitude += 15) {
        const isMajor = latitude % 30 === 0;
        const isEquator = latitude === 0;
        const y = Math.round(((90 - latitude) / 180) * height) + 0.5;
        context.globalAlpha = isEquator ? 0.34 : (isMajor ? 0.22 : 0.08);
        context.strokeStyle = isEquator ? '#285680' : '#193956';
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
    }

    if (options.skipTerritoryBlocks === true) {
        context.globalAlpha = 1;
        return;
    }

    context.globalAlpha = 0.92;
    Object.entries(data?.territories || {}).forEach(([territoryId, territory]) => {
        const position = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
        if (!position) {
            return;
        }

        const color = numberToCssColor(
            resolveMapViewColor(territory, data?.factions, mapMode, territoryId === selectedTerritoryId),
        );
        const x = Math.round(((position.x / (WORLD_WIDTH / 2)) + 1) * 0.5 * width);
        const y = Math.round((1 - ((position.y / (WORLD_HEIGHT / 2)) + 1) * 0.5) * height);
        const radius = territoryId === selectedTerritoryId ? 5 : 3;
        context.fillStyle = color;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
        if (territoryId === selectedTerritoryId) {
            context.strokeStyle = MAP_V3_SELECTED_COLOR;
            context.lineWidth = 1.5;
            context.beginPath();
            context.arc(x, y, 7, 0, Math.PI * 2);
            context.stroke();
        }
    });

    context.globalAlpha = 1;
}

export function buildMapV3GridBuffers() {
    const positions = [];
    const colors = [];
    const majorColor = new THREE.Color('#193854');
    const minorColor = new THREE.Color('#0f2438');

    for (let longitude = -150; longitude <= 150; longitude += 30) {
        const x = (longitude / 180) * (WORLD_WIDTH / 2);
        const c = longitude === 0 ? majorColor : minorColor;
        positions.push(x, -WORLD_HEIGHT / 2, 0.008, x, WORLD_HEIGHT / 2, 0.008);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }

    for (let latitude = -60; latitude <= 60; latitude += 30) {
        const y = (latitude / 90) * (WORLD_HEIGHT / 2);
        const c = latitude === 0 ? majorColor : minorColor;
        positions.push(-WORLD_WIDTH / 2, y, 0.008, WORLD_WIDTH / 2, y, 0.008);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }

    return {
        colors: new Float32Array(colors),
        positions: new Float32Array(positions),
    };
}

export { MAP_V3_BACKGROUND };
