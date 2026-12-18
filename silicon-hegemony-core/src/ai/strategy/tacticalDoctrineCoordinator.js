/** 协调势力外交、守备、进攻、建设与扩张。 */

import { escalateHostilitiesToWar, normalizeDiplomacyRoot, proposeCeasefire } from '../../game/diplomacySystem.js';
import { WORLD_SITE_KINDS } from '../../game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint, findNonOverlappingSiteSpot } from '../../game/sovereignty/worldSites.js';
import { shouldPlanFactionLocally } from '../policy/aiControlSwitches.js';
import { BROADCAST_CATEGORIES } from '../../game/broadcastBubbles.js';
import {
    SANDBOX_POSTURES,
    assessFactionStrategicSituation,
    buildStrategicWorldContext,
    findBestWildernessCitySpot,
    getSiteLabelZh,
} from './sandboxStrategicAi.js';
import { CAMPAIGN_PHASES, planFactionCampaign } from './campaignPlannerAi.js';
import { emitThrottledStrategicBubble } from '../../game/battlefield/doctrine/strategicBroadcast.js';
import { recordAutonomyAttempt } from '../../game/battlefield/autonomy/autonomyGoalPolicy.js';
import {
    stepAiTransportVehicleProduction,
    stepAiMissileSiloOperations,
    stepAiParatrooperOperations,
    stepAiNavalOperations,
} from './autonomousForceOperations.js';

function tryAutonomousSandboxDiplomacy(sim, state, fid, sit) {
    if (!state?.totalWarSandbox || Object.isFrozen(state.totalWarSandbox)) return false;
    if (sim.simTimeSec < 28.0) return false;
    const nowMs = state.simulationTimeMs ?? Math.round(sim.simTimeSec * 1000);
    const prof = sit.personality.profile;

    // 1. 绝境求和：若长期交战（>=35s）且实力跌破对手 42% 且正规军不足 12 人，尝试向 AI 胜方议和停火止损
    if (sit.warEnemies.length > 0 && sit.ownPower < 22) {
        for (let i = 0; i < sit.warEnemies.length; i += 1) {
            const enemy = sit.warEnemies[i];
            if (enemy.isHuman) continue;
            const warAgeMs = nowMs - (enemy.warStartedAtMs ?? 0);
            if (warAgeMs >= 35000 && enemy.powerRatio <= 0.42 && (sit.ownCitiesCount <= 1 || sit.homelandThreats.length > 0)) {
                const res = proposeCeasefire(state, fid, enemy.factionId, {
                    nowMs,
                    reason: 'sandbox_ai_strategic_ceasefire',
                });
                if (res.ok) {
                    const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
                    root.relations[res.relationKey] = res.relation;
                    state.totalWarSandbox.diplomacy = root;
                    emitThrottledStrategicBubble(sim, state, fid, {
                        title: '外交停火',
                        text: `【${sit.personality.labelZh}】前线战损严重，与 ${enemy.name} 达成临时停火协议以重整军备。`,
                        category: BROADCAST_CATEGORIES.DIPLOMACY,
                        priority: 80,
                        minIntervalSec: 12,
                    });
                    return true;
                }
            }
        }
    }

    // 2. 乘势宣战与疆域摩擦：结合好战度、扩张欲与大陆可拓荒余地，避免和平 AI 长期呆坐不动
    if (sit.warEnemies.length >= 1) return false;
    if (sit.homelandThreats.length > 0) return false;
    const expansionTrait = Number(prof.expansion) || 1.35;
    const continentCrowdedBonus = !sit.suggestedCitySpot ? 0.22 : 0;
    const rawRatio = 1.48 / Math.max(0.85, prof.aggression * 0.52 + expansionTrait * 0.26 + prof.riskTolerance * 0.22) - continentCrowdedBonus;
    const requiredRatio = Number(Math.max(1.08, Math.min(1.52, rawRatio)).toFixed(2));
    const minOwnPower = prof.aggression >= 1.4 ? 26 : 36;
    if (sit.ownPower < minOwnPower) return false;

    const candidate = sit.rivals.find((r) => {
        if (r.atWar || r.allied || r.ceasefire) return false;
        if (r.forceIntel?.source === 'estimate') return false;
        // 保护人类玩家前 60 秒发育体验，不让 AI 在开局极早期突袭宣战人类
        if (r.isHuman && sim.simTimeSec < 60.0) return false;
        if (r.distance > 0.54) return false;
        return r.powerRatio >= requiredRatio;
    });
    if (!candidate) return false;

    // 防全图同时宣战：每势力至少间隔 32 秒再做一次主动宣战检定
    if (!sim._lastDipEvalSecByFaction) sim._lastDipEvalSecByFaction = {};
    const lastDipSec = sim._lastDipEvalSecByFaction[fid] ?? 0;
    if (sim.simTimeSec - lastDipSec < 32.0) return false;
    sim._lastDipEvalSecByFaction[fid] = sim.simTimeSec;

    const warRes = escalateHostilitiesToWar(state, fid, candidate.factionId, {
        nowMs,
        reason: 'sandbox_ai_opportunistic_war',
    });
    if (warRes.ok && warRes.escalated) {
        emitThrottledStrategicBubble(sim, state, fid, {
            title: '宣战宣言',
            text: `【${sit.personality.labelZh}】评估军力对 ${candidate.name} 形成 ${candidate.powerRatio}x 优势，果断宣战抢占战略枢纽！`,
            category: BROADCAST_CATEGORIES.DIPLOMACY,
            priority: 86,
            minIntervalSec: 6,
        });
        return true;
    }
    return false;
}

/**
 * 中层智能战术与战略协调器周期步进（每 1.5s 运行一次）。
 */
export function stepTacticalDoctrineCoordinator(sim, state) {
    if (!sim || !state?.campaignMap || !state?.factions) return;
    if (sim.simTimeSec - sim._lastDoctrineTickSec < 1.5) return;
    sim._lastDoctrineTickSec = sim.simTimeSec;

    // 1. 全势力智能三栖后勤保障（预建在途军团 Set，O(1) 判定替代 corps × convoys 嵌套扫描！）
    const inboundCorpsIds = new Set();
    if (Array.isArray(sim.convoys)) {
        for (let ci = 0; ci < sim.convoys.length; ci += 1) {
            const cv = sim.convoys[ci];
            if (cv && cv.corpsId != null) inboundCorpsIds.add(cv.corpsId);
        }
    }
    sim.corpsById.forEach((corps) => {
        if (corps.captainIdx < 0 || !sim.alive[corps.captainIdx]) return;
        const ammoRatio = corps.ammoRatio ?? 1;
        const encircledRatio = corps.encircledRatio ?? 0;
        const needsAirliftRescue = encircledRatio > 0.35 && ammoRatio < 0.68;
        const needsProactiveSupply = Boolean(corps.inCombat) && corps.unitCount >= 18 && ammoRatio < 0.58;
        const needsStandardSupply = ammoRatio < 0.48;
        if (!needsAirliftRescue && !needsProactiveSupply && !needsStandardSupply) return;

        if (inboundCorpsIds.has(corps.id)) return;

        const goal = sim.autonomyGoals?.get(corps.autonomyGoalId);
        const cargoLimit = goal ? goal.cargoBudget - goal.cargoUsed : Infinity;
        if (cargoLimit < 1) {
            recordAutonomyAttempt(sim, goal, 'resupply_line', 'cargo_budget_exhausted');
            return;
        }
        const cargoScale = Math.max(0.75, Math.min(2.1, corps.unitCount / 20));
        const mode = needsAirliftRescue || encircledRatio > 0.4 ? 'air' : 'auto';
        const dispRes = sim.dispatchSupplyConvoy(state, corps.factionId, {
            corpsId: corps.id,
            mode,
            cargoScale,
            cargoLimit,
        });
        if (dispRes?.ok) {
            inboundCorpsIds.add(corps.id);
            if (goal && dispRes.convoy?.fieldCargo) {
                goal.cargoUsed += dispRes.convoy.fieldCargo.amount;
                dispRes.convoy.autonomyGoalId = goal.id;
                recordAutonomyAttempt(sim, goal, 'resupply_line', 'dispatched', dispRes.convoy.id);
            }
        } else if (goal) recordAutonomyAttempt(sim, goal, 'resupply_line', dispRes?.reason ?? 'supply_unavailable');
    });

    // 2. 为本地 AI 势力执行多层态势感知与性格化战略调度（单遍构建共享 worldCtx，零跨势力重复过滤与废弃指令选址！）
    const summary = sim.buildSummarySnapshot();
    const worldCtx = buildStrategicWorldContext(state, summary);
    const factionIds = worldCtx.aliveFactionIds;
    for (let fi = 0; fi < factionIds.length; fi += 1) {
        const fid = factionIds[fi];
        const faction = state.factions[fid];
        if (!faction || faction.isHuman || faction.isDefeated) continue;
        if (!shouldPlanFactionLocally(state, fid)) continue;

        const fTotals = summary.factionTotals[fid];
        if (!fTotals || fTotals.total < 8) continue;

        const fCities = worldCtx.citiesByFaction.get(fid);
        const anchors = (fCities && fCities.length > 0)
            ? fCities.map((c) => [c.planeX, c.planeY])
            : sim._collectFactionCityAnchors(state, fid);
        if (anchors.length === 0) continue;

        const maybeCanExpand = (Number(faction.money) || 0) >= 340 && anchors.length < 7;
        const assessmentOptions = {
            includeDirectives: false,
            includeConstruction: sim.simTimeSec > 3,
            includeCitySpot: maybeCanExpand,
            worldCtx,
        };
        let sit = assessFactionStrategicSituation(state, fid, summary, sim, assessmentOptions);
        if (!sit) continue;

        const ownCorps = worldCtx.corpsByFaction.get(fid) || [];
        // 2a. 自主外交评估（乘势宣战 / 绝境停火）+ L2 多阶段 HTN 战役规划与跨时代非对称学说
        if (tryAutonomousSandboxDiplomacy(sim, state, fid, sit)) {
            sit = assessFactionStrategicSituation(state, fid, summary, sim, assessmentOptions);
        }
        const campaignPlan = planFactionCampaign(sim, state, fid, sit, summary, ownCorps);
        const warPowerRatio = sit.warPowerRatio ?? sit.bestWarRatio;

        const activeAssaults = [];
        const holdingAssaults = [];
        const activeGarrisons = [];
        for (let ci = 0; ci < ownCorps.length; ci += 1) {
            const c = ownCorps[ci];
            if (c.orderType === 'assault') {
                if (c.state === 'rallying' || c.state === 'advancing' || c.state === 'engaging') activeAssaults.push(c);
                else if (c.state === 'holding') holdingAssaults.push(c);
            } else if (c.orderType === 'garrison' || c.orderType === 'patrol') {
                activeGarrisons.push(c);
            }
        }

        let militaryActionDone = false;

        // 2b. 和平期清理已完成的闲置进攻团，将其分散回领地巡逻与预备兵池
        if (sit.warEnemies.length === 0 && holdingAssaults.length > 0 && typeof sim.disperseCorps === 'function') {
            for (let hi = 0; hi < holdingAssaults.length; hi += 1) {
                sim.disperseCorps(holdingAssaults[hi].id);
            }
        }

        // 2c. 最高优先级：本土威胁应急拦截（敌军逼近城池/工厂时，先调闲置军团回援，否则拉起松散预备队迎击）
        if (sit.homelandThreats.length > 0) {
            const threat = sit.homelandThreats[0];
            const alreadyIntercepting = activeAssaults.some(
                (c) => Math.hypot(c.targetX - threat.pos[0], c.targetY - threat.pos[1]) < 0.055,
            );
            if (!alreadyIntercepting) {
                const reusable = holdingAssaults.find((c) => c.unitCount >= 6)
                    || activeGarrisons.find((c) => c.unitCount >= 8 && Math.hypot(c.captainX - threat.pos[0], c.captainY - threat.pos[1]) < 0.24);
                let interceptRes = null;
                if (reusable) {
                    interceptRes = sim.issueAssaultOrder(state, fid, threat.pos[0], threat.pos[1], {
                        corpsId: reusable.id,
                    });
                } else if (fTotals.loose >= 8) {
                    interceptRes = sim.issueAssaultOrder(state, fid, threat.pos[0], threat.pos[1], {
                        forceRatio: threat.urgency === 'CRITICAL' ? 0.78 : 0.60,
                        name: `${faction.name || fid}急救截击团`,
                    });
                }
                if (interceptRes?.ok) {
                    militaryActionDone = true;
                    emitThrottledStrategicBubble(sim, state, fid, {
                        title: '本土急防',
                        text: `【${sit.personality.labelZh}】侦测敌军逼近${threat.threatenedSiteName}，急调混编主力回防截击！`,
                        category: BROADCAST_CATEGORIES.COMBAT,
                        priority: 76,
                    });
                }
            }
        }

        // 2d. 交战期劣势止损（RECOVERY）：若兵力严重落于下风，将低弹药前出军团有序回撤固守本土
        if (!militaryActionDone && sit.posture === SANDBOX_POSTURES.RECOVERY) {
            const exposedCorps = activeAssaults.find(
                (c) => (c.ammoRatio ?? 1) < 0.45 && Math.hypot(c.captainX - anchors[0][0], c.captainY - anchors[0][1]) > 0.14,
            );
            if (exposedCorps) {
                const ret = sim.issueRetreatOrder(state, fid, exposedCorps.id);
                if (ret?.ok) {
                    militaryActionDone = true;
                    emitThrottledStrategicBubble(sim, state, fid, {
                        title: '战略收缩',
                        text: `【${sit.personality.labelZh}】敌众我寡(${warPowerRatio}x)，令前锋回撤主城整补并抢修要塞！`,
                        category: BROADCAST_CATEGORIES.STRATEGY,
                        priority: 68,
                    });
                }
            }
        }

        // 2e. 交战期智能进攻与战果扩大（由 L2 HTN 多阶段战役规划器驱动：非对称游击 / 声东击西 / 主力钳击 / 扩大战果）：
        if (!militaryActionDone && sit.warEnemies.length > 0 && sit.priorityTargets.length > 0) {
            // 2e-0. 跨时代非对称作战学说（ASYMMETRIC_GUERRILLA）：
            //       低时代势力绝不正面送死撞高时代坦克，仅以小股机动部队游击偷袭敌方无防备后勤农庄/仓库！
            if (campaignPlan?.phase === CAMPAIGN_PHASES.ASYMMETRIC_GUERRILLA) {
                if (campaignPlan.guerrillaTarget && activeAssaults.length === 0 && fTotals.loose >= 10) {
                    const gTgt = campaignPlan.guerrillaTarget;
                    const raidRes = sim.issueAssaultOrder(state, fid, gTgt.pos[0], gTgt.pos[1], {
                        forceRatio: 0.34,
                        reserveLooseUnits: gTgt.reserveLooseUnits,
                        minimumAssaultUnits: gTgt.minimumAssaultUnits,
                        name: `${faction.name || fid}游击奇袭队`,
                    });
                    if (raidRes?.ok) {
                        militaryActionDone = true;
                        emitThrottledStrategicBubble(sim, state, fid, {
                            title: '非对称游击',
                            text: `【${sit.personality.labelZh}】避开敌军跨时代正面装甲，遣轻骑绕后奇袭${gTgt.name}！`,
                            category: BROADCAST_CATEGORIES.COMBAT,
                            priority: 74,
                        });
                    }
                }
            } else {
                // 2e-1. HTN 阶段：声东击西（FEINT_AND_PIN）先遣牵制敌军侧翼！
                if (
                    campaignPlan?.phase === CAMPAIGN_PHASES.FEINT_AND_PIN
                    && !campaignPlan.feintDispatched
                    && campaignPlan.feintTarget
                    && activeAssaults.length < 2
                    && fTotals.loose >= 12
                ) {
                    const fTgt = campaignPlan.feintTarget;
                    const feintRes = sim.issueAssaultOrder(state, fid, fTgt.pos[0], fTgt.pos[1], {
                        forceRatio: 0.34,
                        reserveLooseUnits: fTgt.reserveLooseUnits,
                        minimumAssaultUnits: fTgt.minimumAssaultUnits,
                        name: `${faction.name || fid}侧翼牵制队`,
                    });
                    if (feintRes?.ok) {
                        campaignPlan.feintDispatched = true;
                        militaryActionDone = true;
                        emitThrottledStrategicBubble(sim, state, fid, {
                            title: '声东击西',
                            text: `【${sit.personality.labelZh}】先遣侧翼牵制队佯攻${fTgt.name}，调动敌军防线为主力创造破口！`,
                            category: BROADCAST_CATEGORIES.COMBAT,
                            priority: 75,
                        });
                    }
                }

                // 2e-2. 单线作战时让状态良好的旧军团继续推进，守住多线态势下的已有兵力部署。
                const idleVictor = campaignPlan?.phase === CAMPAIGN_PHASES.EXPLOIT_REBUILD && sit.warEnemies.length === 1
                    ? holdingAssaults.find((c) => c.unitCount >= 8 && (c.ammoRatio ?? 1) >= 0.45)
                    : null;
                const nextTarget = idleVictor && sit.priorityTargets.find((target) => (
                    Math.hypot(idleVictor.targetX - target.pos[0], idleVictor.targetY - target.pos[1]) >= 0.052
                    && !activeAssaults.some((c) => Math.hypot(c.targetX - target.pos[0], c.targetY - target.pos[1]) < 0.052)
                ));
                if (nextTarget) {
                    const pushRes = sim.issueAssaultOrder(state, fid, nextTarget.pos[0], nextTarget.pos[1], {
                        corpsId: idleVictor.id,
                    });
                    if (pushRes?.ok) {
                        militaryActionDone = true;
                        emitThrottledStrategicBubble(sim, state, fid, {
                            title: '乘胜追击',
                            text: `【${sit.personality.labelZh}】${idleVictor.name}稳控前线后继续扩大战果，直扑${nextTarget.name}！`,
                            category: BROADCAST_CATEGORIES.COMBAT,
                            priority: 72,
                        });
                    }
                }

                // 2e-3. 主力总攻与双路钳击（优先瞄准 HTN primaryTarget）
                const maxAssaultCorps = campaignPlan?.feintDispatched || (warPowerRatio >= 1.32 && fTotals.loose >= 16) ? 2 : 1;
                if (campaignPlan?.phase === CAMPAIGN_PHASES.MAIN_STRIKE && campaignPlan.primaryTarget
                    && !campaignPlan.mainStrikeDispatched && activeAssaults.length < maxAssaultCorps && fTotals.loose >= 12) {
                    const chosen = campaignPlan.primaryTarget;
                    const ratio = activeAssaults.length === 0 ? 0.62 : 0.48;
                    const assaultRes = sim.issueAssaultOrder(state, fid, chosen.pos[0], chosen.pos[1], {
                        forceRatio: ratio,
                        reserveLooseUnits: chosen.reserveLooseUnits,
                        minimumAssaultUnits: chosen.minimumAssaultUnits,
                    });
                    if (assaultRes?.ok) {
                        campaignPlan.mainStrikeDispatched = true;
                        militaryActionDone = true;
                        const isPincer = activeAssaults.length >= 1;
                        emitThrottledStrategicBubble(sim, state, fid, {
                            title: isPincer ? '双路钳击' : '主力突击',
                            text: isPincer
                                ? `【${sit.personality.labelZh}】凭借 ${warPowerRatio}x 兵力优势展开第二路侧翼钳击，目标${chosen.name}！`
                                : `【${sit.personality.labelZh}】${chosen.reason}，集结混编团直取${chosen.name}！`,
                            category: BROADCAST_CATEGORIES.COMBAT,
                            priority: 74,
                        });
                    }
                }
            }
        }

        // 2f. 和平/固守期：优先依托山口咽喉或边境方向派遣区域巡逻警戒团（彻底移除防线/战线拉线概念！）
        if (!militaryActionDone && activeGarrisons.length === 0 && fTotals.loose >= 16 && sim.simTimeSec > 6.0) {
            const rivalPos = sit.nearestRival?.nearestCityPos;
            if (rivalPos) {
                const ax = anchors[0][0];
                const ay = anchors[0][1];
                const dx = rivalPos[0] - ax;
                const dy = rivalPos[1] - ay;
                const len = Math.hypot(dx, dy) || 1;
                const ux = dx / len;
                const uy = dy / len;
                const midX = campaignPlan?.chokepointPos ? campaignPlan.chokepointPos[0] : (ax + ux * Math.min(0.085, len * 0.34));
                const midY = campaignPlan?.chokepointPos ? campaignPlan.chokepointPos[1] : (ay + uy * Math.min(0.085, len * 0.34));
                const patRes = sim.issuePatrolAreaOrder(state, fid, midX, midY, {
                    radius: 0.036,
                    forceRatio: (sit.personality.profile.fortification >= 1.3 || campaignPlan?.avoidFrontalArmor) ? 0.42 : 0.34,
                });
                if (patRes?.ok) {
                    emitThrottledStrategicBubble(sim, state, fid, {
                        title: campaignPlan?.chokepointPos ? '山口警戒' : '区域巡逻',
                        text: campaignPlan?.chokepointPos
                            ? `【${sit.personality.labelZh}】抢占面向 ${sit.nearestRival.name} 的山口要道展开区域警戒！`
                            : `【${sit.personality.labelZh}】派兵沿面向 ${sit.nearestRival.name} 方向展开区域巡逻，防范侧翼渗透。`,
                        category: BROADCAST_CATEGORIES.STRATEGY,
                        priority: 62,
                    });
                }
            }
        }

        // 2g-1. AI 自主战时战略导弹齐射、敌后空降突击（Paratroopers）与跨海两栖/海上商贸航运（Ships）！
        stepAiMissileSiloOperations(sim, state, fid, sit);
        stepAiParatrooperOperations(sim, state, fid, sit, fTotals);
        stepAiNavalOperations(sim, state, fid, sit, fTotals, activeAssaults);

        // 2g. 使用和本地参谋建议相同的聚落库存、在建项目和选址判断。
        let ownSites = worldCtx.ownSitesByFaction.get(fid) ?? [];
        if (sit.suggestedBuild) {
            const { need, spot } = sit.suggestedBuild;
            const buildRes = constructWorldSiteAtPoint(state, {
                factionId: fid,
                kind: need.kind,
                planeX: spot[0],
                planeY: spot[1],
                nowMs: state.simulationTimeMs ?? 0,
                chargeCost: true,
                placement: { onlyNew: true, maxRingWorld: 0 },
            });
            if (buildRes?.ok) {
                ownSites = [...ownSites, buildRes.site];
                emitThrottledStrategicBubble(sim, state, fid, {
                    title: need.anchorCityName ? '新城基建' : '内政基建',
                    text: `【${sit.personality.labelZh}·${sit.eraLabelZh}】${need.reason}，动工兴建${need.labelZh || getSiteLabelZh(need.kind)}。`,
                    category: BROADCAST_CATEGORIES.ECONOMY,
                    priority: 60,
                    minIntervalSec: 22,
                });
            }
        }

        // 先登记本轮工地，再按各聚落尚未承诺的库存排产交通工具。
        stepAiTransportVehicleProduction(sim, state, fid, sit, ownSites);

        // 2h. 积极性格驱动的多前沿荒野拓城：按各原型 expansion 性格与多省城外环主动派出工兵开拓新省城！
        const ownPioneers = sim.pioneerMissions.filter((m) => m.factionId === fid).length;
        const expWeight = Number(sit.personality?.profile?.expansion) || 1.35;
        const maxParallelPioneers = (sit.money >= 860 && expWeight >= 1.5) ? 2 : 1;
        const minExpandMoney = sit.expandMinMoney ?? 430;
        const maxCities = sit.maxCitiesTarget ?? 6;
        const canExpand = sit.homelandThreats.length === 0
            && sit.posture !== SANDBOX_POSTURES.RECOVERY
            && ownPioneers < maxParallelPioneers
            && (state.factions[fid].money ?? 0) - (state.factions[fid].reservedMoney ?? 0) >= minExpandMoney
            && anchors.length < maxCities
            && sim.simTimeSec > 5.5;
        if (canExpand && sit.suggestedCitySpot) {
            const pRes = sim.dispatchPioneerCity(state, fid, sit.suggestedCitySpot[0], sit.suggestedCitySpot[1], { chargeCost: true });
            if (pRes?.ok) {
                emitThrottledStrategicBubble(sim, state, fid, {
                    title: '边疆拓城',
                    text: `【${sit.personality.labelZh}】勘定开阔平原走廊，派遣工兵开拓队前往建立第 ${anchors.length + 1} 座省城！`,
                    category: BROADCAST_CATEGORIES.ECONOMY,
                    priority: 68,
                    minIntervalSec: 14,
                });
            }
        }
    }
}

export function findOwnedBuildSpotNear(state, factionId, originX, originY, kind = WORLD_SITE_KINDS.MATERIAL_WAREHOUSE) {
    const sites = Object.values(state?.worldSites?.byId || {});
    const spot = findNonOverlappingSiteSpot(state, {
        factionId,
        kind,
        desiredX: originX,
        desiredY: originY,
        existingSites: sites,
        requireOwnership: true,
        allowExactDesired: false,
        startRingWorld: 3.4,
        maxRingWorld: 11.5,
        ringStepWorld: 0.95,
        angleSeed: sites.length + 1,
    });
    return spot ? [Number(spot[0].toFixed(4)), Number(spot[1].toFixed(4))] : null;
}

export function findNearbyWildernessCitySpot(state, originX, originY) {
    return findBestWildernessCitySpot(state, originX, originY);
}
