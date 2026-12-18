import * as THREE from 'three';
import { resolveMapViewColor } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { hashTerritoryRenderState } from '@silicon-hegemony/core/game/renderSignatureHash.js';
import { selectMapV3BoundaryLod } from '@silicon-hegemony/core/game/mapV3GeometryCache.js';

/**
 * V3 真实多边形图层：填充 + 边界线。
 *
 * 背景：V3 原先用 `drawPixelAtlas` 把每个地块只画成**中心点方块**（atlas 512×256，
 * 1 像素 = 0.703°），方块比中位地块大 529 倍，整张地图呈粗糙马赛克，
 * 完全没有真实边界。本模块改为消费预计算的平面多边形几何
 * （`public/data/geometry-v3/`，等距圆柱 xy）。
 *
 * **边界是多档 LOD**：默认缩放下 1 像素 ≈ 0.42° 经度，而精细档容差 0.02°
 * （比一个像素细 20 倍），于是低缩放时绝大多数线段是亚像素的——画不出形状，
 * 只堆成"密密麻麻"的噪点。因此低缩放用粗档（0.4° ≈ 1 像素），放大后切精细档。
 *
 * 坐标系：与 `strategicMapPositionFromLonLat` 一致 —— x = lon/180 * (planeWidth/2)，
 * y = lat/90 * (planeHeight/2)。几何缓存已按此投影预计算，运行时无需再投影。
 */

const FILL_Z = 0.008;
const BOUNDARY_Z = 0.012;
const FILL_OPACITY = 0.88;
const BOUNDARY_COLOR = '#09111c';

/**
 * 各档边界的不透明度。
 *
 * 取值依据（浏览器实测）：`outline` 档只画海岸+国界，本应是最"宏观"的轮廓，
 * 但 0.30 会让它在深色地图上几乎看不见（实测几乎只剩填充色块）。
 * 海岸线是全局视图下最有价值的地理锚点，必须看得清；
 * admin/detail 放大后承载更多信息，可以更重一些。
 */
const BOUNDARY_OPACITY_BY_LOD = {
    outline: 0.64,
    admin: 0.56,
    detail: 0.70,
};

export function createMapV3TerritoryPolygonLayer() {
    const state = {
        /** 每档一个 LineSegments，按缩放显隐（只保留当前档可见） */
        boundaryLods: [],
        boundaryVisible: false,
        fillColorArray: null,
        fillGeometry: new THREE.BufferGeometry(),
        fillMesh: null,
        fillMaterial: null,
        fillPositionArray: null,
        fillTerritoryIndexArray: null,
        fillVisible: false,
        geometryCache: null,
        /** 当前选中的边界档 key */
        activeBoundaryLodKey: null,
        territoryIndexById: new Map(),
        territoryRevision: null,
    };
    return state;
}

/**
 * 把加载好的几何缓存装配成 GPU 图层。几何（顶点位置）只装配一次并常驻，
 * 因为地块形状在整局中不变；只有**颜色**会随归属/模式变化，按修订号增量重写。
 */
export function attachMapV3TerritoryGeometry(layer, geometryCache, parentObject) {
    if (!layer || !geometryCache) {
        return false;
    }
    if (layer.geometryCache === geometryCache) {
        return false;
    }

    detachMapV3TerritoryGeometry(layer, parentObject);

    const { fillPositions, fillTerritoryIndexes, boundaryLods, territoryIds } = geometryCache;

    // 填充：几何缓存给的是三角形展开的 xy，转成 xyz（z 固定为图层高度）
    const fillVertexCount = fillPositions.length / 2;
    const fillPositionArray = new Float32Array(fillVertexCount * 3);
    for (let index = 0; index < fillVertexCount; index += 1) {
        fillPositionArray[index * 3] = fillPositions[index * 2];
        fillPositionArray[index * 3 + 1] = fillPositions[index * 2 + 1];
        fillPositionArray[index * 3 + 2] = FILL_Z;
    }

    const fillColorArray = new Float32Array(fillVertexCount * 3);
    const fillGeometry = new THREE.BufferGeometry();
    fillGeometry.setAttribute('position', new THREE.BufferAttribute(fillPositionArray, 3));
    fillGeometry.setAttribute('color', new THREE.BufferAttribute(fillColorArray, 3));
    fillGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 8);

    const fillMaterial = new THREE.MeshBasicMaterial({
        depthWrite: false,
        opacity: FILL_OPACITY,
        toneMapped: false,
        transparent: true,
        vertexColors: true,
    });
    const fillMesh = new THREE.Mesh(fillGeometry, fillMaterial);
    fillMesh.renderOrder = 1.4;
    parentObject.add(fillMesh);

    // 边界：**每档一个 LineSegments**。全部预建好常驻显存，按缩放切显隐，
    // 这样切档只是改 visible 标志，不会在缩放过程中触发几何重建或卡顿。
    const boundaryColor = new THREE.Color(BOUNDARY_COLOR);
    const lodObjects = [];
    for (const [lodIndex, lod] of (boundaryLods || []).entries()) {
        if (!lod?.positions?.length || !lod?.indexes?.length) {
            continue;
        }
        const segmentCount = lod.indexes.length;
        const positionArray = new Float32Array(segmentCount * 2 * 3);
        for (let index = 0; index < segmentCount; index += 1) {
            const offset = index * 4;
            positionArray[index * 6] = lod.positions[offset];
            positionArray[index * 6 + 1] = lod.positions[offset + 1];
            positionArray[index * 6 + 2] = BOUNDARY_Z;
            positionArray[index * 6 + 3] = lod.positions[offset + 2];
            positionArray[index * 6 + 4] = lod.positions[offset + 3];
            positionArray[index * 6 + 5] = BOUNDARY_Z;
        }

        const colorArray = new Float32Array(segmentCount * 2 * 3);
        for (let index = 0; index < segmentCount * 2; index += 1) {
            colorArray[index * 3] = boundaryColor.r;
            colorArray[index * 3 + 1] = boundaryColor.g;
            colorArray[index * 3 + 2] = boundaryColor.b;
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positionArray, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 8);
        geometry.setDrawRange(0, segmentCount * 2);

        const material = new THREE.LineBasicMaterial({
            depthWrite: false,
            opacity: BOUNDARY_OPACITY_BY_LOD[lod.key] ?? 0.5,
            transparent: true,
            vertexColors: true,
        });
        const line = new THREE.LineSegments(geometry, material);
        // 越精细的档压在上层，避免切档瞬间闪烁
        line.renderOrder = 1.6 + lodIndex * 0.01;
        line.visible = false;
        parentObject.add(line);

        lodObjects.push({
            key: lod.key,
            minZoomPercent: lod.minZoomPercent,
            tiers: lod.tiers,
            toleranceDegrees: lod.toleranceDegrees,
            segmentCount,
            geometry,
            line,
            material,
        });
    }
    layer.boundaryLods = lodObjects;

    layer.fillColorArray = fillColorArray;
    layer.fillGeometry = fillGeometry;
    layer.fillMaterial = fillMaterial;
    layer.fillMesh = fillMesh;
    layer.fillPositionArray = fillPositionArray;
    layer.fillTerritoryIndexArray = fillTerritoryIndexes;
    layer.geometryCache = geometryCache;
    layer.territoryIndexById = new Map(territoryIds.map((territoryId, index) => [territoryId, index]));
    layer.territoryRevision = null;

    fillGeometry.setDrawRange(0, fillVertexCount);

    return true;
}

/**
 * 按当前缩放切换边界档位。返回是否发生了变化。
 * 只改 `visible` 标志，不重建几何 —— 缩放过程中的每次调用都是 O(档数)。
 */
export function updateMapV3BoundaryLod(layer, zoomPercent = 0, { visible = true } = {}) {
    const lods = layer?.boundaryLods;
    if (!Array.isArray(lods) || lods.length === 0) {
        return null;
    }

    const selected = selectMapV3BoundaryLod(lods, zoomPercent);
    if (selected?.key === layer.activeBoundaryLodKey && layer.boundaryVisible === visible) {
        return null;
    }

    layer.activeBoundaryLodKey = selected?.key ?? null;
    layer.boundaryVisible = visible;
    for (const lod of lods) {
        lod.line.visible = visible && lod.key === selected?.key;
    }
    return selected;
}


export function detachMapV3TerritoryGeometry(layer, parentObject) {
    if (!layer) {
        return;
    }

    const objects = [layer.fillMesh, ...(layer.boundaryLods || []).map((lod) => lod.line)];
    for (const object of objects) {
        if (object && parentObject) {
            parentObject.remove(object);
        }
        object?.geometry?.dispose?.();
        object?.material?.dispose?.();
    }

    layer.boundaryLods = [];
    layer.activeBoundaryLodKey = null;
    layer.fillMesh = null;
    layer.fillColorArray = null;
    layer.fillPositionArray = null;
    layer.fillTerritoryIndexArray = null;
    layer.geometryCache = null;
    layer.territoryRevision = null;
}

/**
 * 按归属/模式重写填充色。仅在渲染修订号变化时执行（O(顶点数) 一次写入，
 * 不涉及几何重建），避免每帧重算 65 万顶点颜色。
 */
export function updateMapV3TerritoryFillColors(layer, data, mapMode, selectedTerritoryId) {
    if (!layer?.fillColorArray || !layer?.fillTerritoryIndexArray) {
        return false;
    }

    const revision = Number(data?.totalWarSandbox?.render?.territoryRevision);
    const signature = Number.isFinite(revision)
        ? `${revision}|${mapMode}|${selectedTerritoryId || ''}|${hashTerritoryRenderState(data?.territories, mapMode, selectedTerritoryId)}`
        : `${mapMode}|${selectedTerritoryId || ''}|${hashTerritoryRenderState(data?.territories, mapMode, selectedTerritoryId)}`;
    if (signature === layer.territoryRevision) {
        return false;
    }
    layer.territoryRevision = signature;

    const territories = data?.territories || {};
    const factions = data?.factions || {};
    const colorArray = layer.fillColorArray;
    const triangles = layer.fillTerritoryIndexArray;
    const territoryIds = layer.geometryCache?.territoryIds || [];

    // 按地块预解析颜色，避免逐顶点重复解析（652k 顶点 / 3 = 217k 三角形）
    const rgbByTerritoryIndex = new Map();
    const color = new THREE.Color();
    const resolveRgb = (territoryId) => {
        const index = layer.territoryIndexById.get(territoryId);
        if (!Number.isInteger(index)) {
            return null;
        }
        let rgb = rgbByTerritoryIndex.get(index);
        if (!rgb) {
            const territory = territories[territoryId];
            color.set(resolveMapViewColor(
                territory,
                factions,
                mapMode,
                territoryId === selectedTerritoryId,
            ));
            rgb = [color.r, color.g, color.b];
            rgbByTerritoryIndex.set(index, rgb);
        }
        return rgb;
    };

    // 先解析当前实际存在的地块颜色（约 4500 次解析，而非 21.7 万次）
    const rgbByIndex = new Array(territoryIds.length).fill(null);
    for (const territoryId of Object.keys(territories)) {
        const rgb = resolveRgb(territoryId);
        if (rgb) {
            const index = layer.territoryIndexById.get(territoryId);
            rgbByIndex[index] = rgb;
        }
    }

    // 几何缓存里存在、但当局 game state 里没有的地块（理论上不应出现）：
    // 用中性底色而非黑色，避免在地图上留下突兀的黑洞。
    const neutral = new THREE.Color('#dffbff');
    const neutralRgb = [neutral.r, neutral.g, neutral.b];
    for (let triangle = 0; triangle < triangles.length; triangle += 1) {
        const rgb = rgbByIndex[triangles[triangle]] || neutralRgb;
        const offset = triangle * 9;
        for (let corner = 0; corner < 3; corner += 1) {
            colorArray[offset + corner * 3] = rgb[0];
            colorArray[offset + corner * 3 + 1] = rgb[1];
            colorArray[offset + corner * 3 + 2] = rgb[2];
        }
    }

    const attribute = layer.fillGeometry?.getAttribute?.('color');
    if (attribute) {
        attribute.needsUpdate = true;
    }
    layer.fillGeometry.setDrawRange(0, layer.fillPositionArray.length / 3);

    return true;
}

/**
 * 图层总开关。边界的显隐由 `updateMapV3BoundaryLod` 负责（它还要按缩放选档），
 * 这里只处理填充，并对边界做一次"全部隐藏"的兜底。
 */
export function setMapV3TerritoryLayerVisible(layer, { fill, boundary }) {
    let changed = false;
    if (layer?.fillMesh && layer.fillVisible !== fill) {
        layer.fillMesh.visible = fill;
        layer.fillVisible = fill;
        changed = true;
    }
    if (!boundary) {
        for (const lod of layer?.boundaryLods || []) {
            if (lod.line.visible) {
                lod.line.visible = false;
                changed = true;
            }
        }
        layer.boundaryVisible = false;
    }
    return changed;
}

export function disposeMapV3TerritoryLayer(layer, parentObject) {
    detachMapV3TerritoryGeometry(layer, parentObject);
}
