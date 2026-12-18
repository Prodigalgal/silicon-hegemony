/**
 * @file worldDirectorSystem.js
 * @description L3 宏观世界导演智能系统（0.2 Hz 轻量涌现引擎，不强制锁死自由沙盘，只创造有血有肉的文明生态）：
 * 1. 动态反霸权同盟（Anti-Hegemon Coalition）：当单一霸主综合国力与城池占比压倒全图时，受威胁的弱小势力自动缔结防卫同盟共抗霸主；
 * 2. 跨国和平贸易商队（Silk Road Trade Caravans）：和平邻国间定期往返金色贸易商队，踩踏自然丝绸之路土路，双边关税创收并触发高时代→低时代技术扩散；
 * 3. 战区难民迁徙潮（Refugee Convoys）：重创/交战城池自发涌出难民车队逃往和平邻国，接收国获得真实平民人口增长；
 * 4. 历史编年史汇总（World Chronicle）：驱动 ingestBattlefieldChronicleEvents 自动留存三星英雄、命名会战与战场逆向缴获。
 */

import {
    DIPLOMACY_STATES,
    areFactionsAllied,
    getDiplomaticRelation,
    isAtWar,
} from './diplomacySystem.js';
import { WORLD_SITE_KINDS } from './sovereignty/worldSiteCatalog.js';
import { getEraDefinition, getFactionEraIndex } from './eraCatalog.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from './broadcastBubbles.js';
import {
    CHRONICLE_EVENT_KINDS,
    ensureWorldChronicle,
    getFactionGrudge,
    ingestBattlefieldChronicleEvents,
    recordWorldChronicleEntry,
} from './worldChronicle.js';
import { computeFactionForcePower } from '../ai/strategy/sandboxStrategicAi.js';
import {
    dispatchSandboxRefugeeConvoy,
    dispatchSandboxTradeConvoy,
} from './battlefield/sandboxLogistics.js';

const DIRECTOR_INTERVAL_MS = 5000;

function evaluateDynamicCoalition(state, sim, summary) {
    if (!state?.factions || Object.isFrozen(state)) return { formed: false, dissolved: false };
    const aliveIds = Object.keys(state.factions).filter(
        (fid) => state.factions[fid] && !state.factions[fid].isDefeated && !state.factions[fid].eliminated,
    );
    if (aliveIds.length < 3) {
        if (state.coalitionTarget) {
            state.coalitionTarget = null;
            return { formed: false, dissolved: true };
        }
        return { formed: false, dissolved: false };
    }

    const sites = Object.values(state.worldSites?.byId || {}).filter(Boolean);
    const scoreByFaction = new Map();
    const cityCountByFaction = new Map();
    let totalCities = 0;

    for (let i = 0; i < aliveIds.length; i += 1) {
        const fid = aliveIds[i];
        const fEra = getFactionEraIndex(state.factions[fid], 3);
        const totals = summary?.factionTotals?.[fid] || null;
        const forcePower = computeFactionForcePower(totals, fEra);
        const cities = sites.filter((s) => s.ownerFactionId === fid && s.kind === WORLD_SITE_KINDS.CITY && s.status !== 'ruined').length;
        const opSites = sites.filter((s) => s.ownerFactionId === fid && s.status !== 'ruined').length;
        cityCountByFaction.set(fid, cities);
        totalCities += cities;
        const composite = forcePower + cities * 18 + opSites * 3 + fEra * 12;
        scoreByFaction.set(fid, composite);
    }

    const sorted = aliveIds
        .map((fid) => ({
            fid,
            score: scoreByFaction.get(fid) || 0,
            cities: cityCountByFaction.get(fid) || 0,
            cityShare: totalCities > 0 ? (cityCountByFaction.get(fid) || 0) / totalCities : 0,
        }))
        .sort((a, b) => b.score - a.score);

    const leader = sorted[0];
    const others = sorted.slice(1);
    const avgOthers = others.reduce((acc, o) => acc + o.score, 0) / Math.max(1, others.length);

    // 若现有霸主被削弱至失去压倒性优势，则自然解体同盟
    if (state.coalitionTarget) {
        const curHeg = sorted.find((s) => s.fid === state.coalitionTarget);
        if (!curHeg || (curHeg.score < avgOthers * 1.25 && curHeg.cityShare < 0.32)) {
            state.coalitionTarget = null;
            return { formed: false, dissolved: true };
        }
        return { formed: false, dissolved: false };
    }

    // 霸权触发门槛：领先其他列强均值的 1.75 倍 且 占据至少 42% 城池（至少 3 城）或综合分超均值 2.2 倍
    const isHegemon = (leader.score >= Math.max(45, avgOthers * 1.75) && leader.cityShare >= 0.42 && leader.cities >= 2)
        || (leader.score >= Math.max(60, avgOthers * 2.25));
    if (!isHegemon) return { formed: false, dissolved: false };

    // 挑选至少 2 个非霸主且未与彼此开战的受威胁势力缔结反霸权防卫同盟（人类不强制强拉宣战，仅 AI 结盟）
    const coalitionMembers = others
        .filter((o) => !state.factions[o.fid]?.isHuman && !areFactionsAllied(state, o.fid, leader.fid))
        .filter((o) => o.score >= 8)
        .slice(0, 3);
    if (coalitionMembers.length < 2) return { formed: false, dissolved: false };

    state.coalitionTarget = leader.fid;
    if (!state.diplomaticTies || Object.isFrozen(state.diplomaticTies)) {
        state.diplomaticTies = { ...(state.diplomaticTies || {}) };
    }
    for (let i = 0; i < coalitionMembers.length; i += 1) {
        const mFid = coalitionMembers[i].fid;
        state.diplomaticTies[mFid] = {
            ...(state.diplomaticTies[mFid] || {}),
            [leader.fid]: { type: 'COALITION_WAR', sinceMs: state.simulationTimeMs ?? 0 },
        };
        // 同盟成员之间消除敌对、缔结防卫互助
        for (let j = i + 1; j < coalitionMembers.length; j += 1) {
            const peerFid = coalitionMembers[j].fid;
            state.diplomaticTies[mFid][peerFid] = { type: 'MILITARY_ALLIANCE', sinceMs: state.simulationTimeMs ?? 0 };
            state.diplomaticTies[peerFid] = {
                ...(state.diplomaticTies[peerFid] || {}),
                [mFid]: { type: 'MILITARY_ALLIANCE', sinceMs: state.simulationTimeMs ?? 0 },
            };
        }
    }

    const hegName = state.factions[leader.fid]?.name || leader.fid;
    const memberNames = coalitionMembers.map((m) => state.factions[m.fid]?.name || m.fid).join('、');
    recordWorldChronicleEntry(state, {
        kind: CHRONICLE_EVENT_KINDS.COALITION_FORMED,
        title: `反${hegName}防卫同盟成立`,
        summary: `面对 ${hegName} 的压倒性霸权扩张，${memberNames} 联合缔结防卫同盟共维大陆均势！`,
        factionIds: [leader.fid, ...coalitionMembers.map((m) => m.fid)],
        severity: 'critical',
        emitWorldEvent: true,
    });
    recordBroadcastBubble(state, {
        factionId: coalitionMembers[0].fid,
        category: BROADCAST_CATEGORIES.DIPLOMACY,
        priority: 88,
        modelBadge: 'WORLD DIRECTOR',
        title: '反霸权同盟',
        text: `【世界均势】${memberNames} 联合缔结防卫同盟，共同制衡霸主 ${hegName}！`,
    });
    return { formed: true, dissolved: false, hegemonId: leader.fid, members: coalitionMembers.map((m) => m.fid) };
}

function stepPeacefulTradeCaravans(state, sim, { force = false } = {}) {
    if (!sim || !state?.factions) return 0;
    // 开局前 45 秒各势力专注本土建设与边疆开拓，绝不在 Era 0 刚开局就派木车跨越半张大陆去陌生阵营！
    if (!force && (Number(sim.simTimeSec) || 0) < 45.0) return 0;
    const activeTradeCount = sim.convoys.filter((c) => c.purpose === 'trade').length;
    if (activeTradeCount >= 3) return 0;

    const aliveIds = Object.keys(state.factions).filter(
        (fid) => state.factions[fid] && !state.factions[fid].isDefeated && !state.factions[fid].eliminated,
    );
    if (aliveIds.length < 2) return 0;

    // 仅在已进入古典时代（Era 1+）或正式结盟、且相距合理的近邻和平国之间开通跨国金色商队！
    let bestPair = null;
    let bestPairScore = -Infinity;
    for (let i = 0; i < aliveIds.length; i += 1) {
        const fA = aliveIds[i];
        const anchorsA = sim._collectFactionCityAnchors(state, fA);
        if (anchorsA.length === 0) continue;
        const eraA = getFactionEraIndex(state.factions[fA], 3);
        for (let j = i + 1; j < aliveIds.length; j += 1) {
            const fB = aliveIds[j];
            if (isAtWar(state, fA, fB)) continue;
            const rel = getDiplomaticRelation(state, fA, fB);
            if (rel.state === DIPLOMACY_STATES.WAR) continue;
            const eraB = getFactionEraIndex(state.factions[fB], 3);
            const allied = areFactionsAllied(state, fA, fB);
            if (!allied && Math.min(eraA, eraB) < 1) continue;
            const grudge = getFactionGrudge(state, fA, fB);
            if (grudge >= 50) continue;
            const alreadyActive = sim.convoys.some(
                (c) => c.purpose === 'trade' && ((c.factionId === fA && c.targetFactionId === fB) || (c.factionId === fB && c.targetFactionId === fA)),
            );
            if (alreadyActive) continue;
            const anchorsB = sim._collectFactionCityAnchors(state, fB);
            if (anchorsB.length === 0) continue;
            const d = Math.hypot(anchorsA[0][0] - anchorsB[0][0], anchorsA[0][1] - anchorsB[0][1]);
            const maxTradeDist = Math.max(eraA, eraB) >= 2 ? 0.44 : 0.30;
            if (!allied && d > maxTradeDist) continue;
            const eraDiff = Math.abs(eraA - eraB);
            const alliedBonus = allied ? 0.35 : 0;
            const score = 1.0 - d * 1.4 + eraDiff * 0.14 + alliedBonus - grudge * 0.008;
            if (score > bestPairScore) {
                bestPairScore = score;
                bestPair = [fA, fB];
            }
        }
    }
    if (!bestPair) return 0;

    // 交替决定始发国，让双向丝绸之路来往不息
    const flip = (Math.floor(sim.simTimeSec / 10) & 1) === 1;
    const fromFid = flip ? bestPair[1] : bestPair[0];
    const toFid = flip ? bestPair[0] : bestPair[1];
    const res = dispatchSandboxTradeConvoy(sim, state, fromFid, toFid);
    if (!res?.ok) return 0;

    const chronicle = ensureWorldChronicle(state);
    const routeKey = [fromFid, toFid].sort().join('::');
    if (!chronicle.entries.some((e) => e.kind === CHRONICLE_EVENT_KINDS.TRADE_ROUTE && e.summary.includes(routeKey))) {
        const nameA = state.factions[fromFid]?.name || fromFid;
        const nameB = state.factions[toFid]?.name || toFid;
        recordWorldChronicleEntry(state, {
            kind: CHRONICLE_EVENT_KINDS.TRADE_ROUTE,
            title: `${nameA}—${nameB} 丝路商道开通`,
            summary: `${nameA} 与 ${nameB} 之间开通和平跨国商队 (${routeKey})，带动双向关税繁荣与文明技术交流。`,
            factionIds: [fromFid, toFid],
            planeX: res.convoy.originX,
            planeY: res.convoy.originY,
            severity: 'info',
        });
    }
    return 1;
}

function stepWarzoneRefugeeConvoys(state, sim) {
    if (!sim || !state?.factions) return 0;
    const activeRefugees = sim.convoys.filter((c) => c.purpose === 'refugee').length;
    if (activeRefugees >= 2) return 0;

    const aliveIds = Object.keys(state.factions).filter(
        (fid) => state.factions[fid] && !state.factions[fid].isDefeated && !state.factions[fid].eliminated,
    );
    if (aliveIds.length < 2) return 0;

    const sites = Object.values(state.worldSites?.byId || {}).filter(Boolean);
    for (let i = 0; i < aliveIds.length; i += 1) {
        const srcFid = aliveIds[i];
        const inWar = aliveIds.some((other) => other !== srcFid && isAtWar(state, srcFid, other));
        if (!inWar) continue;
        // 若该国存在受损城池/建筑或稳定度偏低，触发一股难民潮逃往最近和平邻国
        const hasDamagedSite = sites.some(
            (s) => s.ownerFactionId === srcFid && s.status !== 'constructing' && (s.status === 'ruined' || (Number(s.hp) || 100) < (Number(s.maxHp) || 100) * 0.72),
        );
        const lowStability = (Number(state.factions[srcFid]?.stability) || 80) < 62;
        if (!hasDamagedSite && !lowStability) continue;

        const srcAnchors = sim._collectFactionCityAnchors(state, srcFid);
        if (srcAnchors.length === 0) continue;

        let bestHost = null;
        let bestDist = Infinity;
        for (let j = 0; j < aliveIds.length; j += 1) {
            const hostFid = aliveIds[j];
            if (hostFid === srcFid || isAtWar(state, srcFid, hostFid)) continue;
            const hostAnchors = sim._collectFactionCityAnchors(state, hostFid);
            if (hostAnchors.length === 0) continue;
            const d = Math.hypot(srcAnchors[0][0] - hostAnchors[0][0], srcAnchors[0][1] - hostAnchors[0][1]);
            if (d < bestDist) {
                bestDist = d;
                bestHost = hostFid;
            }
        }
        if (!bestHost) continue;

        const res = dispatchSandboxRefugeeConvoy(sim, state, srcFid, bestHost);
        if (res?.ok) {
            const srcName = state.factions[srcFid]?.name || srcFid;
            const hostName = state.factions[bestHost]?.name || bestHost;
            recordWorldChronicleEntry(state, {
                kind: CHRONICLE_EVENT_KINDS.REFUGEE_WAVE,
                title: `${srcName}战区难民西迁`,
                summary: `战火波及 ${srcName} 城镇，一支难民车队正迁往和平邻国 ${hostName} 寻求庇护。`,
                factionIds: [srcFid, bestHost],
                planeX: res.convoy.originX,
                planeY: res.convoy.originY,
                severity: 'info',
            });
            return 1;
        }
    }
    return 0;
}

/**
 * 0.2 Hz 宏观世界导演主步进。
 */
export function stepWorldDirector(state, sim, { force = false } = {}) {
    if (!state || Object.isFrozen(state)) return null;
    const chronicle = ensureWorldChronicle(state);
    const nowMs = Number(state.simulationTimeMs) || 0;
    if (!force && chronicle.lastDirectorTickMs >= 0 && (nowMs - chronicle.lastDirectorTickMs) < DIRECTOR_INTERVAL_MS) {
        return null;
    }
    chronicle.lastDirectorTickMs = nowMs;

    const summary = state.battlefieldSummary || (sim ? sim.buildSummarySnapshot() : null);
    const chronicleIngest = sim ? ingestBattlefieldChronicleEvents(state, sim) : { heroesRecorded: 0, battlesRecorded: 0, salvageGrants: 0 };
    const coalition = evaluateDynamicCoalition(state, sim, summary);
    const tradeDispatched = sim ? stepPeacefulTradeCaravans(state, sim, { force }) : 0;
    const refugeesDispatched = sim ? stepWarzoneRefugeeConvoys(state, sim) : 0;

    // 自动记录各时代全图"首发"里程碑
    if (state.factions) {
        for (const fid in state.factions) {
            if (!Object.hasOwn(state.factions, fid)) continue;
            const f = state.factions[fid];
            if (!f || f.isDefeated) continue;
            const eIdx = getFactionEraIndex(f, 0);
            if (eIdx >= 1 && !chronicle.firstEraClaimedByEra[eIdx] && (Number(f.era?.enteredAtMs) || 0) > 0) {
                chronicle.firstEraClaimedByEra[eIdx] = fid;
                const def = getEraDefinition(eIdx);
                recordWorldChronicleEntry(state, {
                    kind: CHRONICLE_EVENT_KINDS.ERA_MILESTONE,
                    title: `大陆首个迈入${def.zh}时代`,
                    summary: `${f.name || fid} 率先跨越文明门槛，成为本局首个踏入【${def.zh}时代】的霸权文明！`,
                    factionIds: [fid],
                    severity: 'major',
                });
            }
        }
    }

    return {
        chronicleIngest,
        coalition,
        tradeDispatched,
        refugeesDispatched,
        totalEntries: chronicle.entries.length,
    };
}
