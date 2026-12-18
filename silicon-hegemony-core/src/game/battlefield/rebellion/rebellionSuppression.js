import { cloneWorldSitesForMutation, syncSovereigntyFromWorldSites, WORLD_SITE_KINDS } from '../../sovereignty/worldSites.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { isAtWar } from '../../diplomacySystem.js';
import { queueWorldEvent } from '../../../engine/realtime/realtimeWorldEvents.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../broadcastBubbles.js';
import { CHRONICLE_CATEGORIES, recordChronicleMilestone } from '../../matchChronicleAnalytics.js';

/**
 * 叛乱压制与余部自动归顺整编：
 * - 当叛军阵营失去全部有效城池与永久建筑（被摧毁成废墟或被修复占领），或其核心城池沦陷且残余战斗力量被压制至 <= 4 人时，
 *   自动判定该叛军被压制平息，其全部残余军队/民兵/工人/群众立刻转为压制方友军（换旗归顺、补满基础士气、整编回防）！
 */
export function suppressDefeatedRebels(state, sim, nowMs = state?.simulationTimeMs ?? 0) {
    if (!state?.factions) return [];
    const results = [];
    const allFactions = state.factions;
    const sitesById = state.worldSites?.byId || {};

    for (const rebelId of Object.keys(allFactions)) {
        const rebel = allFactions[rebelId];
        if (!rebel || !rebel.isRebelFaction || rebel.isDefeated) continue;

        let operationalCities = 0;
        let operationalPermanent = 0;
        let lastCaptorId = null;

        for (const sid in sitesById) {
            if (!Object.hasOwn(sitesById, sid)) continue;
            const s = sitesById[sid];
            if (!s) continue;
            if (s.ownerFactionId === rebelId && s.status !== 'ruined' && s.status !== 'constructing' && s.kind !== WORLD_SITE_KINDS.FARMLAND) {
                operationalPermanent += 1;
                if (s.kind === WORLD_SITE_KINDS.CITY) operationalCities += 1;
            } else if (s.formerOwnerFactionId === rebelId) {
                const candidate = s.status === 'operational'
                    ? s.ownerFactionId
                    : (s.capturingFactionId || s.ruinedByFactionId || null);
                if (candidate && candidate !== rebelId && allFactions[candidate] && !allFactions[candidate].isDefeated) {
                    lastCaptorId = candidate;
                }
            }
        }

        let rebelTotalUnits = 0;
        let rebelCombatUnits = 0;
        const rebelFIdx = sim?.factionIdxById?.get(rebelId);
        if (sim && rebelFIdx !== undefined) {
            for (let i = 0; i < sim.capacity; i += 1) {
                if (!sim.alive[i] || sim.factionIdx[i] !== rebelFIdx) continue;
                rebelTotalUnits += 1;
                const r = sim.role[i];
                if (r !== BATTLEFIELD_ROLES.WORKER && r !== BATTLEFIELD_ROLES.CIVILIAN) {
                    rebelCombatUnits += 1;
                }
            }
        }

        const isSuppressed = operationalPermanent === 0
            || (operationalCities === 0 && (rebelCombatUnits <= 4 || rebelTotalUnits === 0));
        if (!isSuppressed) continue;

        // 确定接受归顺的压制方友军（优先击溃/占领叛军据点的一方 -> 母国 -> 任意仍在与叛军交战的存活势力）
        let suppressorId = lastCaptorId;
        if (!suppressorId && rebel.parentFactionId && allFactions[rebel.parentFactionId] && !allFactions[rebel.parentFactionId].isDefeated) {
            suppressorId = rebel.parentFactionId;
        }
        if (!suppressorId) {
            suppressorId = Object.keys(allFactions).find(
                (fid) => fid !== rebelId && allFactions[fid] && !allFactions[fid].isDefeated && isAtWar(state, fid, rebelId),
            ) || Object.keys(allFactions).find(
                (fid) => fid !== rebelId && allFactions[fid] && !allFactions[fid].isDefeated,
            ) || null;
        }
        if (!suppressorId) continue;

        const suppressor = allFactions[suppressorId];
        if (!Object.isFrozen(rebel)) {
            rebel.isDefeated = true;
            rebel.suppressedByFactionId = suppressorId;
            rebel.suppressedAtMs = nowMs;
        } else {
            state.factions = {
                ...allFactions,
                [rebelId]: {
                    ...rebel,
                    isDefeated: true,
                    suppressedByFactionId: suppressorId,
                    suppressedAtMs: nowMs,
                },
            };
        }

        // 1. 将叛军剩余全部军队/民兵/工人/群众自动转化为压制方友军！
        let convertedUnits = 0;
        if (sim && rebelFIdx !== undefined) {
            const supFIdx = sim.registerFaction(suppressorId);
            const supAnchors = sim._collectFactionCityAnchors?.(state, suppressorId) || [];
            const rallyHome = supAnchors[0] || null;

            // 解散原叛军军团
            if (sim.corpsById) {
                for (const [cid, corps] of sim.corpsById.entries()) {
                    if (corps.factionId === rebelId) {
                        sim.corpsById.delete(cid);
                    }
                }
            }

            for (let i = 0; i < sim.capacity; i += 1) {
                if (!sim.alive[i] || sim.factionIdx[i] !== rebelFIdx) continue;
                if (typeof sim.setUnitFaction === 'function') {
                    sim.setUnitFaction(i, supFIdx);
                } else {
                    sim.factionIdx[i] = supFIdx;
                }
                sim.corpsId[i] = -1;
                sim.orderMode[i] = UNIT_ORDER_MODES.LOOSE_PATROL;
                sim.taskState[i] = 0;
                sim.taskTargetSiteId[i] = null;
                sim.morale[i] = Math.max(0.85, sim.morale[i] || 0.85);
                sim.encircled[i] = 0;
                if (rallyHome) {
                    sim.homeX[i] = rallyHome[0];
                    sim.homeY[i] = rallyHome[1];
                } else {
                    sim.homeX[i] = sim.x[i];
                    sim.homeY[i] = sim.y[i];
                }
                if (convertedUnits < 6) {
                    sim.projectiles?.spawnImpact?.({
                        kind: 4, // IMPACT_KINDS.RESUPPLY 翠绿归顺光环
                        factionIdx: supFIdx,
                        x: sim.x[i],
                        y: sim.y[i],
                        z: 0.005,
                        duration: 0.9,
                        radius: 0.012,
                    });
                }
                convertedUnits += 1;
            }
            if (convertedUnits > 0) {
                sim.summaryRevision += 1;
            }
        }

        // 2. 叛军残余耕地/未完工工地同步移交压制方，并刷新主权场
        if (state.worldSites?.byId) {
            let sitesMut = state.worldSites;
            let changed = false;
            for (const sid in sitesMut.byId) {
                if (!Object.hasOwn(sitesMut.byId, sid)) continue;
                const s = sitesMut.byId[sid];
                if (!s || s.ownerFactionId !== rebelId) continue;
                if (!changed && (Object.isFrozen(sitesMut) || Object.isFrozen(sitesMut.byId) || Object.isFrozen(s))) {
                    sitesMut = cloneWorldSitesForMutation(sitesMut);
                    state.worldSites = sitesMut;
                }
                sitesMut.byId[sid] = {
                    ...sitesMut.byId[sid],
                    ownerFactionId: suppressorId,
                    isCapital: false,
                    capturedAtMs: nowMs,
                };
                changed = true;
            }
            if (changed) {
                sitesMut.revision = (Number(sitesMut.revision) || 0) + 1;
            }
            if (state.pixelSandboxEnabled) {
                syncSovereigntyFromWorldSites(state);
            }
        }

        const title = `叛乱平息：${rebel.name || rebelId} 已被压制`;
        const summary = `${rebel.name || rebelId} 失去抵抗据点并被压制，剩余 ${convertedUnits} 名官兵与民兵自动放下武器、整编归顺为 ${suppressor?.name || suppressorId} 友军！`;
        queueWorldEvent(state, {
            category: 'combat',
            severity: 'important',
            factionIds: [suppressorId, rebelId],
            dedupeKey: `rebellion_suppressed:${rebelId}`,
            watchPriority: 84,
            title,
            summary,
        });
        recordBroadcastBubble(state, {
            category: BROADCAST_CATEGORIES.COMBAT || 'combat',
            factionId: suppressorId,
            title,
            summary,
            nowMs,
        });
        recordChronicleMilestone(state, {
            dedupeKey: `rebellion_suppressed:${rebelId}`,
            category: CHRONICLE_CATEGORIES.DIPLOMACY || 'diplomacy',
            severity: 'important',
            title,
            summary,
            factionIds: [suppressorId, rebelId],
        });

        results.push({
            rebelFactionId: rebelId,
            suppressorFactionId: suppressorId,
            convertedUnits,
        });
    }

    return results;
}
