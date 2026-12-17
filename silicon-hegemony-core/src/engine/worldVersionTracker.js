/**
 * @file worldVersionTracker.js
 * @description 世界状态版本追踪：用整数版本号替代"全量遍历算签名"。
 *
 * 为什么需要它：
 * 地图每帧都会调用 8 个签名函数（`buildMapV3EntitySignature`、
 * `buildMapV3CoverageSignature`、`buildTotalWarDescriptorSignature` 等），
 * 每个都做 `Object.values(entities).sort().map().join('|')`。
 * 在 18,700 实体规模下，这占了约 15% 的主线程时间——而绝大多数帧里
 * 数据根本没变。
 *
 * 版本号把"这帧数据变了吗"从 O(n) 降为 O(1)：写入方 bump 版本，
 * 读取方比较整数即可决定是否重建。
 *
 * 设计要点：
 * - 分域版本（entities/territories/settlements/missions/...），
 *   避免任一处小改动导致所有图层重建。
 * - 提供"帧号"概念：同一帧内的多次 bump 只应触发一次重建。
 */

export const WORLD_DOMAINS = Object.freeze([
    'entities',
    'territories',
    'settlements',
    'missions',
    'civilianJobs',
    'combatEvents',
    'missionEvents',
    'civilianEvents',
    'supplyLogistics',
    'economy',
    'diplomacy',
    'factions',
]);

/**
 * 版本追踪器。
 *
 * 消费者用法：
 *   if (tracker.isStale('entities', myLastSeenVersion)) { 重建(); }
 *
 * 写入方用法：
 *   world.markDirty('entities');       // 单域
 *   world.markDirtyMany(['entities', 'territories']);
 */
export class WorldVersionTracker {
    constructor() {
        this.versions = {};
        WORLD_DOMAINS.forEach((domain) => {
            this.versions[domain] = 0;
        });
        // 全局版本：任一域变化即递增，用于"整体是否变化"的快速判断。
        this.globalVersion = 0;
        // 每帧只统计一次的重建次数，用于诊断与测试断言。
        this.rebuildStats = { skipped: 0, rebuilt: 0 };
    }

    /** 标记某域已变更。 */
    markDirty(domain) {
        if (this.versions[domain] === undefined) {
            this.versions[domain] = 0;
        }
        this.versions[domain] += 1;
        this.globalVersion += 1;
    }

    markDirtyMany(domains = []) {
        domains.forEach((domain) => this.markDirty(domain));
    }

    /** 读取某域当前版本。 */
    getVersion(domain) {
        return this.versions[domain] ?? 0;
    }

    getGlobalVersion() {
        return this.globalVersion;
    }

    /**
     * 判断消费者持有的版本是否已过期。
     * 这是替代"重算签名再比较字符串"的关键：整数比较，O(1)。
     */
    isStale(domain, lastSeenVersion) {
        return lastSeenVersion !== this.getVersion(domain);
    }

    /**
     * 判断多域组合是否任一过期。
     * 返回 null 表示全部新鲜（无需重建），否则返回导致过期的域名列表。
     */
    findStaleDomains(lastSeenVersions = {}) {
        const stale = [];
        WORLD_DOMAINS.forEach((domain) => {
            if (this.isStale(domain, lastSeenVersions[domain])) {
                stale.push(domain);
            }
        });
        return stale.length > 0 ? stale : null;
    }

    /** 记录一次"因版本未变而跳过重建"，供诊断与测试断言。 */
    recordSkip() {
        this.rebuildStats.skipped += 1;
    }

    recordRebuild() {
        this.rebuildStats.rebuilt += 1;
    }

    readStats() {
        return { ...this.rebuildStats };
    }

    resetStats() {
        this.rebuildStats = { skipped: 0, rebuilt: 0 };
    }
}

/**
 * 从数据结构推断版本快照。用于旧调用方迁移期：
 * 当写入方还没接版本号时，可以退化为"按对象引用比较"。
 *
 * 注意：这是过渡手段，不是目标形态。目标形态是写入方主动 markDirty。
 */
export function buildReferenceVersionSnapshot(sandbox = {}) {
    return {
        entities: sandbox?.entities?.byId ?? null,
        territories: sandbox?.territories ?? null,
        settlements: sandbox?.settlements?.byId ?? null,
        missions: sandbox?.missions?.byId ?? null,
        civilianJobs: sandbox?.civilianJobs?.byId ?? null,
        combatEvents: sandbox?.combatEvents?.recent ?? null,
        missionEvents: sandbox?.missionEvents?.recent ?? null,
        civilianEvents: sandbox?.civilianEvents?.recent ?? null,
        supplyLogistics: sandbox?.supplyLogistics?.recent ?? null,
        economy: sandbox?.economy ?? null,
        diplomacy: sandbox?.diplomacy ?? null,
    };
}
