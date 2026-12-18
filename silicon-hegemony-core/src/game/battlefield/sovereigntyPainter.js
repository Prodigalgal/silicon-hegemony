/**
 * @file sovereigntyPainter.js
 * @description 建筑驱动的唯一连续主权投影入口：
 * - 严格遵守核心规则：单纯行军的战斗单位不再涂色扩土，
 *   领土仅由已完工的永久建筑（主城、居民楼、仓库、工厂、军营、要塞等）向外投影扩大，
 *   或通过摧毁敌方建筑化为废墟 -> 派工人搬料修复占领后扩大己方领土！
 */

import { syncSovereigntyFromWorldSites } from '../sovereignty/worldSites.js';

const LAST_SYNCED_REV_BY_FIELD = new WeakMap();

/**
 * 依据全图已完工永久建筑（state.worldSites）同步更新上层连续主权场（state.sovereigntyField）。
 * 极致性能优化：仅当 worldSites.revision 发生实际变化时才重新投影 36,000 栅格，平时 O(1) 零开销跳过！
 */
export function paintSovereigntyFromBattlefield(_sim, state) {
    const field = state?.sovereigntyField;
    const sites = state?.worldSites;
    if (!field?.chunks || !sites?.byId) {
        return { flippedCount: 0, activeFrontCount: 0 };
    }
    const sitesRev = Number(sites.revision) || 0;
    const prevKey = LAST_SYNCED_REV_BY_FIELD.get(field.chunks);
    const nextKey = `${sitesRev}|${field.revision ?? 0}`;
    if (prevKey === nextKey) {
        return { flippedCount: 0, activeFrontCount: 0 };
    }
    const res = syncSovereigntyFromWorldSites(state);
    const updatedField = state.sovereigntyField;
    if (updatedField?.chunks) {
        LAST_SYNCED_REV_BY_FIELD.set(updatedField.chunks, `${sitesRev}|${updatedField.revision ?? 0}`);
    }
    return res;
}

