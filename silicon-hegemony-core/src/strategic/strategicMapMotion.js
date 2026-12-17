/**
 * @file strategicMapMotion.js
 * @description 60 FPS 战略地图视觉缓动状态追踪器（2D Canvas 与 3D WebGL Shader 共用）：
 *              平滑插值战线侵蚀突出部、突击箭头展开与战斗崩塌冲击波。
 */

import { resolveAllContestedOccupations } from './strategicMapFrontMath.js';

export function easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, Number(t) || 0));
    return 1 - Math.pow(1 - x, 3);
}

export class StrategicMotionTracker {
    constructor() {
        this.lastElapsedSec = 0;
        this.frontStates = new Map();
        this.frontStatesByKey = new Map();
        this.missionStates = new Map();
        this.breakthroughFlashes = new Map();
        this.combatSparks = new Map();
        this.knownOwners = new Map();
        this.knownCollapseMs = new Map();
        this.seenEventIds = new Set();
        this.hasInitializedOwners = false;
    }

    reset() {
        this.lastElapsedSec = 0;
        this.frontStates.clear();
        this.frontStatesByKey.clear();
        this.missionStates.clear();
        this.breakthroughFlashes.clear();
        this.combatSparks.clear();
        this.knownOwners.clear();
        this.knownCollapseMs.clear();
        this.seenEventIds.clear();
        this.hasInitializedOwners = false;
    }

    step(elapsedSec, data = {}) {
        const dt = Math.max(0.004, Math.min(0.1, elapsedSec - (this.lastElapsedSec || elapsedSec)));
        this.lastElapsedSec = elapsedSec;

        const territories = data?.territories || {};
        const factions = data?.factions || {};
        const sandbox = data?.totalWarSandbox || {};
        const occByTerritory = sandbox?.occupation?.byTerritoryId || {};

        this._stepOwnersAndBreakthroughs(elapsedSec, territories, factions, occByTerritory);
        this._stepFrontlines(elapsedSec, dt, territories, factions, occByTerritory, sandbox?.missions?.byId || {});
        this._stepMissions(elapsedSec, dt, sandbox?.missions?.byId || {});
        this._stepCombatSparks(elapsedSec, sandbox?.combatEvents?.recent || []);

        return {
            elapsedSec,
            dt,
            fronts: this.frontStates,
            frontsByKey: this.frontStatesByKey,
            missions: this.missionStates,
            breakthroughs: this.breakthroughFlashes,
            sparks: this.combatSparks,
        };
    }

    _stepOwnersAndBreakthroughs(elapsedSec, territories, factions, occByTerritory) {
        Object.entries(territories).forEach(([tid, t]) => {
            if (!t) return;
            const owner = t.owner ?? null;
            const collapseMs = occByTerritory[tid]?.collapsedAtMs ?? null;
            if (this.hasInitializedOwners) {
                const prevOwner = this.knownOwners.get(tid) ?? null;
                const prevCollapseMs = this.knownCollapseMs.get(tid) ?? null;
                const ownerChanged = prevOwner !== owner && owner !== null;
                const collapseTriggered = collapseMs && collapseMs !== prevCollapseMs;
                if (ownerChanged || collapseTriggered) {
                    this.breakthroughFlashes.set(tid, {
                        startedAtSec: elapsedSec,
                        color: factions[owner]?.color || '#f59e0b',
                        collapsed: Boolean(collapseTriggered || occByTerritory[tid]?.collapseReason),
                    });
                }
            }
            this.knownOwners.set(tid, owner);
            this.knownCollapseMs.set(tid, collapseMs);
        });
        this.hasInitializedOwners = true;

        for (const [tid, flash] of this.breakthroughFlashes.entries()) {
            if (elapsedSec - flash.startedAtSec >= 1.55) {
                this.breakthroughFlashes.delete(tid);
            }
        }
    }

    _stepFrontlines(elapsedSec, dt, territories, factions, occByTerritory, missionsById = {}) {
        // 紧贴真实推演状态的 60 FPS 丝滑跟踪，消除传统 500ms+ 动画滞后与战后鬼畜拉扯
        const lerpAlpha = 1 - Math.exp(-dt * 10.5);
        const visualAlpha = 1 - Math.exp(-dt * 14.5);
        const activeIds = new Set();
        const activeKeys = new Set();

        // 活跃突击任务映射：按目标省 + 进攻势力双重索引，完整支撑同一省内多方攻势各自追踪
        const activeAssaultsByTargetAndFaction = new Map();
        const assaultTargetIds = new Set();
        Object.values(missionsById).forEach((m) => {
            if (!m || (m.type !== 'ASSAULT_TERRITORY' && m.type !== 'AMPHIBIOUS_ASSAULT')) return;
            if (m.status !== 'running' && m.status !== 'preparing') return;
            const tid = m.targetTerritoryId;
            if (!tid || !m.factionId || territories?.[tid]?.owner === m.factionId) return;
            assaultTargetIds.add(tid);
            const prog = Number(m.progress) || 0;
            const isEngaged = m.status === 'running' && prog >= 0.06;
            const mapKey = `${tid}|${m.factionId}`;
            const prev = activeAssaultsByTargetAndFaction.get(mapKey);
            const mergedSources = new Set(prev?.sourceTerritoryIds || []);
            if (Array.isArray(m.sourceTerritoryIds)) {
                m.sourceTerritoryIds.forEach((sId) => {
                    if (sId) mergedSources.add(sId);
                });
            }
            const sourceTerritoryIds = [...mergedSources];
            if (!prev || (isEngaged && !prev.isEngaged) || prog > prev.progress) {
                activeAssaultsByTargetAndFaction.set(mapKey, {
                    factionId: m.factionId,
                    sourceTerritoryId: m.sourceTerritoryIds?.[0] || prev?.sourceTerritoryId || null,
                    sourceTerritoryIds,
                    progress: prog,
                    isEngaged,
                });
            } else {
                prev.sourceTerritoryIds = sourceTerritoryIds;
            }
        });

        const buildPrePushSectors = (tid, preRatio) => {
            const bias = ((tid.charCodeAt(0) || 1) % 3) - 1;
            const peak = 2 + bias * 0.5;
            return [0, 1, 2, 3, 4].map((s) => {
                const dist = Math.abs(s - peak);
                const weight = Math.max(0.42, 1.16 - dist * 0.28);
                return Math.max(0.02, Math.min(0.14, preRatio * weight));
            });
        };

        const updateFrontEntry = (mapStore, entryKey, tid, best, assault) => {
            const hasActiveCombat = Boolean(assault);
            const cur = mapStore.get(entryKey);
            const invaderColor = factions[best.invaderId]?.color || '#c81e28';
            const spark = hasActiveCombat ? this.combatSparks.get(tid) : null;
            const sparkBoost = spark ? Math.max(0, 1 - (elapsedSec - spark.startedAtSec) / 0.9) : 0;
            const targetIntensity = hasActiveCombat
                ? Math.max(
                    best.isPrePush ? 0.25 : 0.35,
                    Math.min(1, (best.resistanceIntensity || 0) * 0.68 + sparkBoost * 0.50),
                )
                : 0;
            const targetMomentum = hasActiveCombat
                ? (Number.isFinite(best.frontMomentum) && best.frontMomentum !== 0
                    ? best.frontMomentum
                    : (best.isPrePush ? 0.32 : 0.20))
                : 0;

            const rawTargetSectors = Array.isArray(best.sectorRatios) && best.sectorRatios.length > 0
                ? best.sectorRatios
                : null;
            const targetSectorTrends = Array.isArray(best.sectorTrends) && best.sectorTrends.length > 0
                ? best.sectorTrends
                : null;
            const sectorAssignments = best.sectorAssignments || null;

            if (!cur) {
                const startRatio = Math.min(best.ratio, 0.03);
                const startSectors = rawTargetSectors
                    ? rawTargetSectors.map((v) => Math.min(v, 0.035))
                    : null;
                const nextEntry = {
                    territoryId: tid,
                    invaderId: best.invaderId,
                    sourceTerritoryId: best.sourceTerritoryId,
                    invaderColor,
                    hasActiveCombat,
                    ratio: startRatio,
                    visualRatio: startRatio,
                    targetRatio: best.ratio,
                    sectorRatios: startSectors ? [...startSectors] : null,
                    visualSectorRatios: startSectors ? [...startSectors] : null,
                    sectorTrends: targetSectorTrends ? [...targetSectorTrends] : null,
                    sectorAssignments,
                    lastRawRatio: best.ratio,
                    rawUpdatedAtSec: elapsedSec,
                    ratioVel: hasActiveCombat ? (best.isPrePush ? 0.035 : 0.045) : 0,
                    momentum: targetMomentum,
                    trend: hasActiveCombat ? (best.frontTrend || 'advancing') : 'holding',
                    intensity: targetIntensity,
                    cohesion: best.cohesion,
                    targetCohesion: best.cohesion,
                };
                mapStore.set(entryKey, nextEntry);
                return nextEntry;
            }

            if (!hasActiveCombat) {
                cur.ratioVel = 0;
                cur.lastRawRatio = best.ratio;
                cur.rawUpdatedAtSec = elapsedSec;
                cur.momentum += (0 - (cur.momentum ?? 0)) * visualAlpha;
                cur.intensity += (0 - (cur.intensity ?? 0)) * visualAlpha;
                cur.trend = 'holding';
            } else {
                if (Math.abs(best.ratio - cur.lastRawRatio) > 0.003) {
                    const spanSec = Math.max(0.25, elapsedSec - cur.rawUpdatedAtSec);
                    const instantVel = (best.ratio - cur.lastRawRatio) / spanSec;
                    cur.ratioVel = Math.max(-0.06, Math.min(0.10, cur.ratioVel * 0.35 + instantVel * 0.65));
                    cur.lastRawRatio = best.ratio;
                    cur.rawUpdatedAtSec = elapsedSec;
                } else if (elapsedSec - cur.rawUpdatedAtSec > 0.65) {
                    cur.ratioVel *= Math.exp(-dt * 6.0);
                }
                const derivedMomentum = Number.isFinite(best.frontMomentum) && best.frontMomentum !== 0
                    ? best.frontMomentum
                    : Math.max(-1, Math.min(1, cur.ratioVel / 0.045));
                cur.momentum += (derivedMomentum - (cur.momentum ?? 0)) * lerpAlpha;
                cur.trend = best.frontTrend
                    || (cur.momentum < -0.12 ? 'pushed_back' : (Math.abs(cur.momentum) < 0.16 ? 'stalemate' : 'advancing'));
                cur.intensity += (targetIntensity - (cur.intensity ?? 0.35)) * lerpAlpha;
            }

            const sinceUpdateSec = Math.max(0, elapsedSec - cur.rawUpdatedAtSec);
            const coastLead = hasActiveCombat && Math.abs(cur.ratioVel) > 0.004
                ? Math.max(-0.022, Math.min(0.032, cur.ratioVel * Math.min(0.35, sinceUpdateSec) * 0.45))
                : 0;
            const tugBreathing = (hasActiveCombat && !best.isPrePush && cur.trend === 'stalemate')
                ? Math.sin(elapsedSec * 3.1 + tid.length * 0.7) * 0.0045
                : 0;
            const visualTarget = Math.max(0.02, Math.min(0.96, best.ratio + coastLead + tugBreathing));

            cur.hasActiveCombat = hasActiveCombat;
            cur.invaderId = best.invaderId;
            cur.sourceTerritoryId = best.sourceTerritoryId || cur.sourceTerritoryId;
            cur.invaderColor = invaderColor;
            cur.targetRatio = best.ratio;
            cur.targetCohesion = best.cohesion;
            cur.ratio += (best.ratio - cur.ratio) * lerpAlpha;
            cur.visualRatio += (visualTarget - cur.visualRatio) * visualAlpha;
            cur.cohesion += (best.cohesion - cur.cohesion) * lerpAlpha;
            if (rawTargetSectors) {
                if (!Array.isArray(cur.sectorRatios) || cur.sectorRatios.length !== rawTargetSectors.length) {
                    cur.sectorRatios = rawTargetSectors.map((v) => v);
                    cur.visualSectorRatios = rawTargetSectors.map((v) => v);
                }
                for (let s = 0; s < rawTargetSectors.length; s += 1) {
                    const secTarget = rawTargetSectors[s];
                    const secTrend = hasActiveCombat ? (targetSectorTrends?.[s] || cur.trend) : 'holding';
                    const secBreath = (hasActiveCombat && !best.isPrePush && secTrend === 'stalemate')
                        ? Math.sin(elapsedSec * 3.1 + tid.length * 0.7 + s * 1.4) * 0.004
                        : 0;
                    const secVisTarget = Math.max(0.02, Math.min(0.96, secTarget + coastLead * 0.75 + secBreath));
                    cur.sectorRatios[s] += (secTarget - cur.sectorRatios[s]) * lerpAlpha;
                    cur.visualSectorRatios[s] += (secVisTarget - cur.visualSectorRatios[s]) * visualAlpha;
                }
            }
            if (targetSectorTrends) {
                cur.sectorTrends = hasActiveCombat ? [...targetSectorTrends] : targetSectorTrends.map(() => 'holding');
            }
            if (sectorAssignments) {
                cur.sectorAssignments = sectorAssignments;
            }
            return cur;
        };

        const candidateIds = new Set([
            ...Object.keys(occByTerritory || {}),
            ...assaultTargetIds,
        ]);

        candidateIds.forEach((tid) => {
            const occ = occByTerritory[tid];
            const ownerId = territories?.[tid]?.owner ?? null;
            const occList = resolveAllContestedOccupations(occ, ownerId);
            const occByFaction = new Map(occList.map((item) => [item.invaderId, item]));
            const factionIds = new Set(occList.map((item) => item.invaderId));
            activeAssaultsByTargetAndFaction.forEach((assault, mapKey) => {
                if (mapKey.startsWith(`${tid}|`)) {
                    factionIds.add(assault.factionId);
                }
            });
            if (factionIds.size === 0) return;

            const perFactionList = [];
            factionIds.forEach((fid) => {
                const mapKey = `${tid}|${fid}`;
                const assault = activeAssaultsByTargetAndFaction.get(mapKey) || null;
                const occEntry = occByFaction.get(fid) || null;
                let best = occEntry;
                if (!best && assault) {
                    // 统一战线防重影：若出发省内已存在目标省所属势力的真实突出部，或双方正在同一条省界上互攻对撞（尚无一方真正突破过界），
                    // 不得合成虚假的 isPrePush 反向薄带，避免相邻两省同时并排出现两条平行战线！
                    const srcIds = Array.isArray(assault.sourceTerritoryIds) && assault.sourceTerritoryIds.length > 0
                        ? assault.sourceTerritoryIds
                        : (assault.sourceTerritoryId ? [assault.sourceTerritoryId] : []);
                    const hasReciprocalConflict = Boolean(ownerId && ownerId !== fid) && srcIds.some((sId) => {
                        if (territories?.[sId]?.owner !== fid) return false;
                        const srcOcc = occByTerritory[sId];
                        const oppRatio = Number(srcOcc?.progressByFactionId?.[ownerId]) || 0;
                        if (oppRatio >= 0.015) {
                            const oppFrom = srcOcc?.frontSourceByFactionId?.[ownerId] ?? null;
                            if (!oppFrom || oppFrom === tid) return true;
                        }
                        const reciprocalAssault = activeAssaultsByTargetAndFaction.get(`${sId}|${ownerId}`);
                        if (reciprocalAssault) {
                            const oppSrcIds = reciprocalAssault.sourceTerritoryIds || (reciprocalAssault.sourceTerritoryId ? [reciprocalAssault.sourceTerritoryId] : []);
                            if (oppSrcIds.length === 0 || oppSrcIds.includes(tid)) return true;
                        }
                        return false;
                    });
                    if (!hasReciprocalConflict) {
                        const preRatio = Math.min(0.09, 0.03 + assault.progress * 0.16);
                        best = {
                            invaderId: assault.factionId,
                            ratio: preRatio,
                            sectorRatios: buildPrePushSectors(tid, preRatio),
                            cohesion: 0.96,
                            resistanceIntensity: assault.isEngaged ? 0.35 : 0.18,
                            sourceTerritoryId: assault.sourceTerritoryId,
                            isPrePush: true,
                        };
                    }
                }
                if (!best) return;
                activeKeys.add(mapKey);
                const updatedByKey = updateFrontEntry(this.frontStatesByKey, mapKey, tid, best, assault);
                perFactionList.push({ best, assault, ratio: updatedByKey.ratio });
            });

            if (perFactionList.length === 0) return;
            perFactionList.sort((a, b) => (
                Number(Boolean(b.assault)) - Number(Boolean(a.assault))
                || (b.best.ratio - a.best.ratio)
            ));
            const primary = perFactionList[0];
            activeIds.add(tid);
            updateFrontEntry(this.frontStates, tid, tid, primary.best, primary.assault);
        });

        const decayMap = (mapStore, keepSet, idExtractor) => {
            for (const [k, cur] of mapStore.entries()) {
                if (keepSet.has(k)) continue;
                const tid = idExtractor(k);
                const justCaptured = this.breakthroughFlashes.has(tid);
                if (justCaptured && cur.ratio < 0.99) {
                    cur.hasActiveCombat = false;
                    cur.ratio += (1 - cur.ratio) * (1 - Math.exp(-dt * 18));
                    cur.visualRatio = cur.ratio;
                    cur.cohesion = Math.max(0, cur.cohesion - dt * 2.2);
                    if (cur.ratio >= 0.985) mapStore.delete(k);
                } else {
                    const clearLerp = 1 - Math.exp(-dt * 14);
                    cur.hasActiveCombat = false;
                    cur.ratio += (0 - cur.ratio) * clearLerp;
                    cur.visualRatio += (0 - cur.visualRatio) * clearLerp;
                    if (cur.ratio < 0.018 && cur.visualRatio < 0.018) mapStore.delete(k);
                }
            }
        };
        decayMap(this.frontStates, activeIds, (tid) => tid);
        decayMap(this.frontStatesByKey, activeKeys, (key) => key.split('|')[0]);
    }

    _stepMissions(elapsedSec, dt, missionsById) {
        const activeIds = new Set();
        const progLerp = 1 - Math.exp(-dt * 6.0);

        Object.values(missionsById).forEach((m) => {
            if (!m?.id || m.status === 'completed' || m.status === 'failed' || m.status === 'cancelled') return;
            activeIds.add(m.id);
            const targetProgress = Math.max(0.08, Math.min(1, Number(m.progress) || 0.12));
            const cur = this.missionStates.get(m.id);
            if (!cur) {
                this.missionStates.set(m.id, {
                    spawnAtSec: elapsedSec,
                    deploy: 0.10,
                    progress: targetProgress,
                });
            } else {
                const ageSec = elapsedSec - cur.spawnAtSec;
                cur.deploy = Math.max(0.10, easeOutCubic(Math.min(1, ageSec / 0.38)));
                cur.progress += (targetProgress - cur.progress) * progLerp;
            }
        });

        for (const mid of this.missionStates.keys()) {
            if (!activeIds.has(mid)) this.missionStates.delete(mid);
        }
    }

    _stepCombatSparks(elapsedSec, recentEvents) {
        const events = Array.isArray(recentEvents) ? recentEvents.slice(0, 16) : [];
        events.forEach((ev) => {
            if (!ev?.id || !ev?.territoryId) return;
            if (!this.seenEventIds.has(ev.id)) {
                this.seenEventIds.add(ev.id);
                if (this.seenEventIds.size > 400) {
                    const first = this.seenEventIds.values().next().value;
                    if (first) this.seenEventIds.delete(first);
                }
                const prev = this.combatSparks.get(ev.territoryId);
                if (!prev || ev.collapsed || elapsedSec - prev.startedAtSec > 0.25) {
                    this.combatSparks.set(ev.territoryId, {
                        startedAtSec: elapsedSec,
                        type: ev.type,
                        collapsed: Boolean(ev.collapsed),
                    });
                }
            }
        });

        for (const [tid, spark] of this.combatSparks.entries()) {
            const maxLife = spark.collapsed ? 1.85 : 1.15;
            if (elapsedSec - spark.startedAtSec >= maxLife) {
                this.combatSparks.delete(tid);
            }
        }
    }
}
