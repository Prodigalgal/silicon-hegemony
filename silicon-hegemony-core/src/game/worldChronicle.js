/**
 * @file worldChronicle.js
 * @description L3 宏观世界历史编年史与阵营宿怨记忆账本（可序列化存入 state.worldChronicle）：
 * - 记录重大历史节点：首发时代跃迁、惨烈会战（按时空聚类自动命名）、三星英雄诞生、反霸权防卫同盟、跨国商路开通、战区难民迁徙与战场逆向缴获；
 * - 维护两两势力宿怨值 grudges（0..100），供外交与 LLM 统帅引用历史记忆；
 * - 消费 BattlefieldSimulation.recentHeroPromotions 与 recentBattleCasualties 零延迟回流历史事件。
 */

import { getEraDefinition } from './eraCatalog.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from './broadcastBubbles.js';
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';

export const CHRONICLE_EVENT_KINDS = Object.freeze({
    ERA_MILESTONE: 'ERA_MILESTONE',
    BLOODY_BATTLE: 'BLOODY_BATTLE',
    HERO_EMERGED: 'HERO_EMERGED',
    COALITION_FORMED: 'COALITION_FORMED',
    TRADE_ROUTE: 'TRADE_ROUTE',
    REFUGEE_WAVE: 'REFUGEE_WAVE',
    TECH_SALVAGE: 'TECH_SALVAGE',
});

export function createEmptyWorldChronicle() {
    return {
        entries: [],
        grudges: {},
        battleClusters: [],
        firstEraClaimedByEra: {},
        lastDirectorTickMs: -1,
        nextSeq: 1,
    };
}

export function ensureWorldChronicle(state) {
    if (!state || Object.isFrozen(state)) {
        return state?.worldChronicle || createEmptyWorldChronicle();
    }
    if (!state.worldChronicle || Object.isFrozen(state.worldChronicle)) {
        const src = state.worldChronicle || createEmptyWorldChronicle();
        state.worldChronicle = {
            entries: Array.isArray(src.entries) ? src.entries.map((e) => ({ ...e })) : [],
            grudges: { ...(src.grudges || {}) },
            battleClusters: Array.isArray(src.battleClusters) ? src.battleClusters.map((c) => ({ ...c })) : [],
            firstEraClaimedByEra: { ...(src.firstEraClaimedByEra || {}) },
            lastDirectorTickMs: Number.isFinite(src.lastDirectorTickMs) ? src.lastDirectorTickMs : -1,
            nextSeq: Number.isFinite(src.nextSeq) ? src.nextSeq : 1,
        };
    }
    return state.worldChronicle;
}

function buildGrudgeKey(fidA, fidB) {
    if (!fidA || !fidB || fidA === fidB) return null;
    return [fidA, fidB].sort().join('::');
}

export function addFactionGrudge(state, fidA, fidB, delta = 4) {
    const key = buildGrudgeKey(fidA, fidB);
    if (!key) return 0;
    const chronicle = ensureWorldChronicle(state);
    if (Object.isFrozen(chronicle.grudges)) return chronicle.grudges[key] || 0;
    const prev = Number(chronicle.grudges[key]) || 0;
    const next = Math.max(0, Math.min(100, Number((prev + delta).toFixed(1))));
    chronicle.grudges[key] = next;
    return next;
}

export function getFactionGrudge(state, fidA, fidB) {
    const key = buildGrudgeKey(fidA, fidB);
    if (!key) return 0;
    return Number(state?.worldChronicle?.grudges?.[key]) || 0;
}

export function recordWorldChronicleEntry(state, {
    kind = CHRONICLE_EVENT_KINDS.BLOODY_BATTLE,
    title = '世界大事',
    summary = '',
    factionIds = [],
    planeX = null,
    planeY = null,
    severity = 'info',
    emitWorldEvent = false,
} = {}) {
    if (!state || Object.isFrozen(state)) return null;
    const chronicle = ensureWorldChronicle(state);
    if (Object.isFrozen(chronicle.entries)) return null;

    const entry = {
        id: `chr_${chronicle.nextSeq}`,
        seq: chronicle.nextSeq,
        kind,
        title,
        summary,
        factionIds: Array.isArray(factionIds) ? factionIds.filter(Boolean) : [],
        planeX: Number.isFinite(planeX) ? Number(planeX.toFixed(4)) : null,
        planeY: Number.isFinite(planeY) ? Number(planeY.toFixed(4)) : null,
        timeMs: Number(state.simulationTimeMs) || 0,
        severity,
    };
    chronicle.nextSeq += 1;
    chronicle.entries.push(entry);
    if (chronicle.entries.length > 60) {
        chronicle.entries.shift();
    }
    if (emitWorldEvent) {
        queueWorldEvent(state, {
            category: 'chronicle',
            severity,
            watchPriority: severity === 'critical' ? 84 : 62,
            dedupeKey: `chronicle:${kind}:${entry.seq}`,
            title,
            summary,
        });
    }
    return entry;
}

function resolveRegionLabelNear(state, px, py) {
    const sites = Object.values(state?.worldSites?.byId || {});
    let bestName = null;
    let bestD = 0.14;
    for (let i = 0; i < sites.length; i += 1) {
        const s = sites[i];
        if (!s || !s.name) continue;
        const d = Math.hypot(s.planeX - px, s.planeY - py);
        if (d < bestD) {
            bestD = d;
            bestName = s.name;
        }
    }
    if (bestName) return bestName;
    const ew = px < 0.36 ? '西境' : (px > 0.64 ? '东境' : '中土');
    const ns = py < 0.38 ? '北原' : (py > 0.62 ? '南麓' : '腹地');
    return `${ew}${ns}`;
}

/**
 * 消费战场底层涌现的三星英雄晋升与密集伤亡聚类，写入世界编年史并计算战场逆向缴获技术加速！
 */
export function ingestBattlefieldChronicleEvents(state, sim) {
    if (!state || !sim || Object.isFrozen(state)) return { heroesRecorded: 0, battlesRecorded: 0, salvageGrants: 0 };
    const chronicle = ensureWorldChronicle(state);
    let heroesRecorded = 0;
    let battlesRecorded = 0;
    let salvageGrants = 0;

    // 1. 消费三星老兵英雄晋升
    if (Array.isArray(sim.recentHeroPromotions) && sim.recentHeroPromotions.length > 0) {
        while (sim.recentHeroPromotions.length > 0) {
            const hero = sim.recentHeroPromotions.shift();
            if (!hero?.factionId) continue;
            const fName = state.factions?.[hero.factionId]?.name || hero.factionId;
            const place = resolveRegionLabelNear(state, hero.x, hero.y);
            const eraZh = getEraDefinition(hero.eraIndex ?? 3).zh;
            recordWorldChronicleEntry(state, {
                kind: CHRONICLE_EVENT_KINDS.HERO_EMERGED,
                title: `${fName}三星战神诞生`,
                summary: `${fName}一名${eraZh}精锐老兵在${place}激战斩获 ${hero.kills} 杀，晋升三星传奇英雄！`,
                factionIds: [hero.factionId],
                planeX: hero.x,
                planeY: hero.y,
                severity: 'major',
                emitWorldEvent: true,
            });
            recordBroadcastBubble(state, {
                factionId: hero.factionId,
                category: BROADCAST_CATEGORIES.COMBAT,
                priority: 82,
                modelBadge: 'CHRONICLE',
                title: '三星英雄',
                text: `【历史时刻】${place}血战锻造出三星英雄，周边友军士气大振！`,
            });
            heroesRecorded += 1;
        }
    }

    // 2. 消费伤亡流：更新两两宿怨、聚合成大型命名会战、并触发跨时代战场逆向技术缴获！
    if (Array.isArray(sim.recentBattleCasualties) && sim.recentBattleCasualties.length > 0) {
        const nowSec = Number(sim.simTimeSec) || 0;
        const salvageAppliedByFaction = new Set();

        while (sim.recentBattleCasualties.length > 0) {
            const cas = sim.recentBattleCasualties.shift();
            if (!cas?.victimFactionId) continue;
            if (cas.killerFactionId && cas.killerFactionId !== cas.victimFactionId) {
                addFactionGrudge(state, cas.victimFactionId, cas.killerFactionId, 1.5);
            }

            // 跨时代战场逆向工程与缴获：低时代阵营在高时代强敌火力下交战/反杀时，缴获残骸加速自身文明演进！
            const victimEra = Number(cas.victimEra) || 0;
            const killerEra = Number(cas.killerEra) || 0;
            if (cas.killerFactionId && victimEra !== killerEra) {
                const lagFid = victimEra < killerEra ? cas.victimFactionId : cas.killerFactionId;
                const leadEra = Math.max(victimEra, killerEra);
                const lagEra = Math.min(victimEra, killerEra);
                const eraGap = leadEra - lagEra;
                if (eraGap >= 1 && lagFid && !salvageAppliedByFaction.has(lagFid)) {
                    salvageAppliedByFaction.add(lagFid);
                    const lagFaction = state.factions?.[lagFid];
                    if (lagFaction && !Object.isFrozen(lagFaction)) {
                        if (!sim.societyStats[lagFid]) {
                            sim.societyStats[lagFid] = { gdpGenerated: 0 };
                        }
                        const salvageGdp = 28 * eraGap;
                        sim.societyStats[lagFid].gdpGenerated = (Number(sim.societyStats[lagFid].gdpGenerated) || 0) + salvageGdp;
                        if (lagFaction.era && Number.isFinite(lagFaction.era.enteredAtMs)) {
                            lagFaction.era.enteredAtMs = Math.max(0, lagFaction.era.enteredAtMs - 1500 * eraGap);
                        }
                        salvageGrants += 1;
                    }
                }
            }

            // 时空聚类判定大型命名会战（25 秒内半径 0.068 内伤亡 >= 8 人）
            let cluster = null;
            for (let ci = 0; ci < chronicle.battleClusters.length; ci += 1) {
                const c = chronicle.battleClusters[ci];
                if (nowSec - c.lastSec <= 25.0 && Math.hypot(c.x - cas.x, c.y - cas.y) <= 0.068) {
                    cluster = c;
                    break;
                }
            }
            if (!cluster) {
                cluster = {
                    x: cas.x,
                    y: cas.y,
                    count: 0,
                    lastSec: nowSec,
                    factions: [],
                    logged: false,
                };
                chronicle.battleClusters.push(cluster);
                if (chronicle.battleClusters.length > 16) chronicle.battleClusters.shift();
            }
            cluster.count += 1;
            cluster.lastSec = nowSec;
            if (!cluster.factions.includes(cas.victimFactionId)) cluster.factions.push(cas.victimFactionId);
            if (cas.killerFactionId && !cluster.factions.includes(cas.killerFactionId)) cluster.factions.push(cas.killerFactionId);

            if (!cluster.logged && cluster.count >= 8) {
                cluster.logged = true;
                const place = resolveRegionLabelNear(state, cluster.x, cluster.y);
                const fNames = cluster.factions
                    .slice(0, 3)
                    .map((fid) => state.factions?.[fid]?.name || fid)
                    .join(' vs ');
                recordWorldChronicleEntry(state, {
                    kind: CHRONICLE_EVENT_KINDS.BLOODY_BATTLE,
                    title: `${place}血战`,
                    summary: `${fNames} 在${place}爆发惨烈会战，战火短时吞噬 ${cluster.count}+ 兵力。`,
                    factionIds: cluster.factions,
                    planeX: cluster.x,
                    planeY: cluster.y,
                    severity: 'major',
                    emitWorldEvent: true,
                });
                battlesRecorded += 1;
            }
        }
        // 清理超时旧聚类
        chronicle.battleClusters = chronicle.battleClusters.filter((c) => nowSec - c.lastSec <= 35.0);
    }

    return { heroesRecorded, battlesRecorded, salvageGrants };
}
