/**
 * @file continuousPathfinding.js
 * @description 连续战场避山/避海 A* 导航器（零分配世代复用 + 连通分量 O(1) 早拒 + 走廊 LRU 缓存）：
 * - 基于 240x150 底层地理栅格构建并 WeakMap 缓存 120x75 快速导航网格与连通分量编号；
 * - 严格把海洋与连续构造山脉脊线视为不可通行墙体，并叠加近山软排斥缓冲；
 * - 使用静态定型数组二叉堆 A* + 快筛视线拉直（String Pulling）输出连续路径 [[planeX, planeY], ...]。
 */

export { getContinuousNavGrid, getContinuousSeaNavGrid } from './navigation/continuousNavigationGrid.js';
export { isPassablePlanePoint, clampToPassablePlanePoint, isRasterPointPassable, hasClearLineOnRaster, hasClearLandLine, lineCrossesMountain, computeTerrainContourTarget, isSeaPlanePoint, findNearestSeaPoint, computeWaterfrontFacingYaw } from './navigation/terrainPassability.js';
export { findContinuousLandPath, findContinuousSeaPath } from './navigation/continuousAStar.js';
export { findNearestLandingShorePoint } from './navigation/landingShoreSearch.js';
