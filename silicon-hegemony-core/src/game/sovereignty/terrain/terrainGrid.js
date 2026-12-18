/**
 * @file sovereigntyRaster.js
 * @description 双层领土架构底层地理栅格缓存与连续构造山脉障碍场：
 * - 为静态 campaignMap 一次性构建并 WeakMap 缓存 240x150 底层地理栅格；
 * - 生成物理真实的连续构造挤压山脉脊线（占总陆地约 7.5%~9.2%，狭长带状、防团块、留山口、连通性保护、雨影生态）；
 * - 山脉槽位固定为 SOVEREIGNTY_MOUNTAIN_SLOT = 254，不可占领、不可建造、陆军与车辆强制绕行；
 * - 提供连续平面坐标 [0..1] 与网格坐标 / 分块索引的 O(1) 映射。
 */

export const SOVEREIGNTY_W = 240;

export const SOVEREIGNTY_H = 150;

export const SOVEREIGNTY_CHUNK_W = 16;

export const SOVEREIGNTY_CHUNK_H = 15;

export const SOVEREIGNTY_CHUNKS_X = SOVEREIGNTY_W / SOVEREIGNTY_CHUNK_W; // 15

export const SOVEREIGNTY_CHUNKS_Y = SOVEREIGNTY_H / SOVEREIGNTY_CHUNK_H; // 10

export const SOVEREIGNTY_TOTAL_CHUNKS = SOVEREIGNTY_CHUNKS_X * SOVEREIGNTY_CHUNKS_Y; // 150

export const SOVEREIGNTY_SEA_SLOT = 255;

export const SOVEREIGNTY_MOUNTAIN_SLOT = 254;

export const SOVEREIGNTY_NEUTRAL_SLOT = 0;

export const CONTINUOUS_BIOME = Object.freeze({
    PLAINS: 0,
    FOREST: 1,
    MOUNTAINS: 2,
    DESERT: 3,
    SWAMP: 4,
    URBAN: 5,
});
