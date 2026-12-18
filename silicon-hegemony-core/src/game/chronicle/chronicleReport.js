import {
    CHRONICLE_CATEGORIES,
    CHRONICLE_MILESTONE_LIMIT,
    classifyFormationDomainBranch,
    computeLiveArmyByFaction,
    createDefaultFactionStat,
    createEmptyMatchChronicle,
    estimateLiveFormationStrength,
    TIER_ORDER,
} from './chronicleRecords.js';

export function resolveFactionModelIdentity(faction = {}, aiState = null, chronicleStat = null, factionConfig = null) {
    if (faction?.isHuman) {
        return {
            controlType: 'human',
            modelKey: 'human:commander',
            modelLabel: 'Human Commander',
            providerLabel: 'Human',
        };
    }

    const rawModel = chronicleStat?.model
        || aiState?.lastModel
        || factionConfig?.aiConfig?.model
        || factionConfig?.model
        || '';
    const providerLabel = chronicleStat?.providerLabel
        || aiState?.lastProviderLabel
        || factionConfig?.aiConfig?.providerLabel
        || factionConfig?.providerLabel
        || '';
    const cleanModel = typeof rawModel === 'string' ? rawModel.trim() : '';
    const cleanProvider = typeof providerLabel === 'string' ? providerLabel.trim() : '';

    if (cleanModel) {
        return {
            controlType: 'llm',
            modelKey: cleanProvider ? `llm:${cleanProvider}:${cleanModel}` : `llm:${cleanModel}`,
            modelLabel: cleanModel,
            providerLabel: cleanProvider || 'LLM',
        };
    }

    return {
        controlType: 'local_rule',
        modelKey: 'local:heuristic',
        modelLabel: 'Local Rule Engine',
        providerLabel: cleanProvider || 'Local',
    };
}

export function computeCompositeScoreAndTier(row = {}) {
    const totalProposals = (Number(row.proposalsAccepted) || 0)
        + (Number(row.proposalsRejected) || 0)
        + (Number(row.proposalsDeferred) || 0);
    const decisionsTotal = Number(row.decisionsTotal) || 0;
    const decisionsFailed = Number(row.decisionsFailed) || 0;
    const admissionRate = totalProposals > 0
        ? Math.round(((Number(row.proposalsAccepted) || 0) / totalProposals) * 100)
        : (decisionsTotal > 0 ? Math.round(((decisionsTotal - decisionsFailed) / decisionsTotal) * 100) : 0);

    const territoryPts = (Number(row.finalTerritories) || 0) * 22
        + (Number(row.peakTerritories) || 0) * 10
        + (Number(row.capitalsCaptured) || 0) * 60;
    const combatPts = Math.min(250, Math.round((Number(row.finalPower) || 0) / 400))
        + (Number(row.formationsDestroyed) || 0) * 18
        - (Number(row.formationsLost) || 0) * 6
        + (Number(row.missilesIntercepted) || 0) * 15;
    const econTechPts = (Number(row.techCompleted) || 0) * 25
        + Math.min(120, Math.round((Number(row.peakMoney) || 0) / 120));
    const decisionPts = decisionsTotal > 0 ? Math.round(admissionRate * 1.4) : 0;
    const outcomePts = row.isWinner ? 320 : (row.isDefeated ? -60 : 0);
    const penaltyPts = (Number(row.treatiesBroken) || 0) * 45
        + Math.min(180, (Number(row.bankruptcyTicks) || 0) * 12);

    const score = Math.max(0, Math.round(territoryPts + combatPts + econTechPts + decisionPts + outcomePts - penaltyPts));

    let tier = 'D';
    if (score >= 720 || (row.isWinner && score >= 520)) {
        tier = 'S';
    } else if (score >= 500) {
        tier = 'A';
    } else if (score >= 320) {
        tier = 'B';
    } else if (score >= 180) {
        tier = 'C';
    }

    return {
        admissionRate,
        score,
        tier,
    };
}

function buildFallbackDecisionStats(decisionRecords = {}) {
    const statsByFaction = {};
    Object.values(decisionRecords || {}).forEach((rec) => {
        if (!rec?.factionId) return;
        if (!statsByFaction[rec.factionId]) {
            statsByFaction[rec.factionId] = createDefaultFactionStat();
        }
        const target = statsByFaction[rec.factionId];
        if (rec.model) target.model = rec.model;
        if (rec.providerLabel) target.providerLabel = rec.providerLabel;
        if (rec.source) target.source = rec.source;
        target.decisionsTotal += 1;
        if (rec.status === 'failed') target.decisionsFailed += 1;
        target.proposalsAccepted += Array.isArray(rec.accepted) ? rec.accepted.length : 0;
        target.proposalsRejected += Array.isArray(rec.rejected) ? rec.rejected.length : 0;
        target.proposalsDeferred += Array.isArray(rec.deferred) ? rec.deferred.length : 0;
        if (Number.isFinite(rec.latencyMs) && rec.latencyMs >= 0) {
            target.totalLatencyMs += rec.latencyMs;
            target.latencySamples += 1;
        }
    });
    return statsByFaction;
}

function deriveMilestonesWithFallback(game, storedMilestones = []) {
    const items = Array.isArray(storedMilestones) ? [...storedMilestones] : [];
    const seenKeys = new Set(items.map((item) => item.dedupeKey).filter(Boolean));
    const pushIfNew = (entry) => {
        if (!entry || (entry.dedupeKey && seenKeys.has(entry.dedupeKey))) return;
        if (entry.dedupeKey) seenKeys.add(entry.dedupeKey);
        items.push({
            id: entry.id || `fb_${items.length + 1}`,
            dedupeKey: entry.dedupeKey || null,
            day: Math.max(1, Math.floor((Number(entry.timeMs) || 0) / 60000) + 1),
            timeMs: Number(entry.timeMs) || 0,
            category: entry.category || CHRONICLE_CATEGORIES.COMBAT,
            severity: entry.severity || 'info',
            title: entry.title || '',
            summary: entry.summary || '',
            factionIds: Array.isArray(entry.factionIds) ? entry.factionIds.filter(Boolean) : [],
            territoryId: entry.territoryId ?? null,
            badge: entry.badge ?? null,
        });
    };

    const SIGNIFICANT_WORLD_CATS = new Set(['diplomacy', 'combat', 'system', 'economy']);
    (game?.worldEvents ?? []).forEach((ev) => {
        if (!ev || !SIGNIFICANT_WORLD_CATS.has(ev.category)) return;
        const pri = Number(ev.watchPriority) || 0;
        if (pri < 74 && ev.severity !== 'critical' && ev.severity !== 'important') return;
        let category = CHRONICLE_CATEGORIES.COMBAT;
        if (ev.category === 'diplomacy') {
            category = ev.dedupeKey?.startsWith('nap_broken')
                ? CHRONICLE_CATEGORIES.BETRAYAL
                : (ev.dedupeKey?.startsWith('coalition') ? CHRONICLE_CATEGORIES.COALITION : CHRONICLE_CATEGORIES.WAR);
        } else if (ev.dedupeKey?.startsWith('crisis') || ev.dedupeKey?.startsWith('sandbox_crisis')) {
            category = CHRONICLE_CATEGORIES.CRISIS;
        } else if (ev.dedupeKey?.startsWith('bankruptcy')) {
            category = CHRONICLE_CATEGORIES.ECONOMY;
        } else if (ev.category === 'system' && ev.severity === 'critical') {
            category = CHRONICLE_CATEGORIES.VICTORY;
        }
        pushIfNew({
            dedupeKey: ev.dedupeKey || `we:${ev.id}`,
            timeMs: ev.occurredAtMs ?? ev.timeMs ?? 0,
            category,
            severity: ev.severity || 'info',
            title: ev.title,
            summary: ev.summary,
            factionIds: ev.factionIds,
            territoryId: ev.territoryIds?.[0] ?? null,
        });
    });

    items.sort((left, right) => (left.timeMs ?? 0) - (right.timeMs ?? 0) || String(left.id).localeCompare(String(right.id)));
    return items.slice(0, CHRONICLE_MILESTONE_LIMIT);
}

function deriveLiveSandboxDomainStats(game) {
    const byFaction = {};
    const ensure = (fid) => {
        if (!byFaction[fid]) {
            byFaction[fid] = {
                liveInfantryCount: 0,
                liveArmorCount: 0,
                liveArtilleryCount: 0,
                liveAirCount: 0,
                liveNavalCount: 0,
                liveGroundStrength: 0,
                liveAirStrength: 0,
                liveNavalStrength: 0,
                deadInfantryCount: 0,
                deadArmorCount: 0,
                deadArtilleryCount: 0,
                deadAirCount: 0,
                deadNavalCount: 0,
                derivedAirSorties: 0,
                derivedStrategicBombings: 0,
                derivedNavalOps: 0,
                derivedAmphibiousLandings: 0,
                derivedSupplyConvoys: 0,
                derivedMissilesLaunched: 0,
            };
        }
        return byFaction[fid];
    };

    Object.keys(game?.factions || {}).forEach(ensure);

    const sandbox = game?.totalWarSandbox;
    Object.values(sandbox?.entities?.byId || {}).forEach((entity) => {
        if (!entity?.id || !entity.factionId || entity.metadata?.isFacilityAnchor || entity.category === 'building') {
            return;
        }
        const entry = ensure(entity.factionId);
        const domain = classifyFormationDomainBranch(entity);
        if (entity.state === 'dead') {
            if (domain === 'air') entry.deadAirCount += 1;
            else if (domain === 'naval') entry.deadNavalCount += 1;
            else if (domain === 'armor') entry.deadArmorCount += 1;
            else if (domain === 'artillery') entry.deadArtilleryCount += 1;
            else entry.deadInfantryCount += 1;
            return;
        }
        const strength = estimateLiveFormationStrength(entity);
        if (domain === 'air') {
            entry.liveAirCount += 1;
            entry.liveAirStrength += strength;
        } else if (domain === 'naval') {
            entry.liveNavalCount += 1;
            entry.liveNavalStrength += strength;
        } else if (domain === 'armor') {
            entry.liveArmorCount += 1;
            entry.liveGroundStrength += strength;
        } else if (domain === 'artillery') {
            entry.liveArtilleryCount += 1;
            entry.liveGroundStrength += strength;
        } else {
            entry.liveInfantryCount += 1;
            entry.liveGroundStrength += strength;
        }
    });

    Object.values(sandbox?.missions?.byId || {}).forEach((mission) => {
        if (!mission?.factionId || mission.status === 'cancelled') return;
        const entry = ensure(mission.factionId);
        if (mission.type === 'air_sortie' || mission.type === 'AIR_SORTIE') {
            if (mission.metadata?.airMission === 'transfer') return;
            entry.derivedAirSorties += 1;
            if (
                mission.metadata?.airMission === 'strategic_bombing'
                || mission.metadata?.battleReport?.damagedFacilityKey
                || mission.metadata?.battleReport?.blackoutTriggered
            ) {
                entry.derivedStrategicBombings += 1;
            }
        } else if (mission.type === 'naval_operation' || mission.type === 'NAVAL_OPERATION') {
            entry.derivedNavalOps += 1;
        } else if (mission.type === 'amphibious_assault' || mission.type === 'AMPHIBIOUS_ASSAULT') {
            entry.derivedAmphibiousLandings += 1;
        } else if (mission.type === 'supply_convoy' || mission.type === 'SUPPLY_CONVOY') {
            entry.derivedSupplyConvoys += 1;
        } else if (mission.type === 'strategic_strike' || mission.type === 'STRATEGIC_STRIKE') {
            entry.derivedMissilesLaunched += Math.max(1, Number(mission.metadata?.salvoSize) || 1);
        }
    });

    return byFaction;
}

export function buildMatchStrategicSummary({
    durationDays = 1,
    isFinished = false,
    winner = null,
    summary = {},
    milestones = [],
    factionScorecards = [],
} = {}) {
    const cards = Array.isArray(factionScorecards) ? factionScorecards : [];
    const leader = cards[0] || null;
    const runnerUp = cards[1] || null;

    const totalAirSorties = cards.reduce((s, c) => s + (Number(c.airSorties) || 0), 0);
    const totalStrategicBombings = cards.reduce((s, c) => s + (Number(c.strategicBombings) || 0), 0);
    const totalNavalOps = cards.reduce((s, c) => s + (Number(c.navalOperations) || 0), 0);
    const totalAmphibiousLandings = cards.reduce((s, c) => s + (Number(c.amphibiousLandings) || 0), 0);
    const totalAmphibiousCaptures = cards.reduce((s, c) => s + (Number(c.amphibiousCaptures) || 0), 0);
    const totalArmorDestroyed = cards.reduce((s, c) => s + (Number(c.armorDestroyed) || 0), 0);
    const totalFormationsDestroyed = cards.reduce((s, c) => s + (Number(c.formationsDestroyed) || 0), 0);
    const totalSupplyConvoys = cards.reduce((s, c) => s + (Number(c.supplyConvoys) || 0), 0);
    const totalBankruptcies = cards.reduce((s, c) => s + (Number(c.bankruptcyTicks) || 0), 0);

    const headline = winner
        ? {
            zh: `【终局战报】历时 ${durationDays} 日，${winner.name}（${leader?.modelLabel || 'Commander'}）以 ${leader?.score ?? 0} 分（${leader?.tier || 'S'} 级）夺取全局霸权！`,
            en: `[Final Verdict] After ${durationDays} days, ${winner.name} (${leader?.modelLabel || 'Commander'}) achieved hegemony with ${leader?.score ?? 0} pts (Tier ${leader?.tier || 'S'})!`,
        }
        : (leader
            ? {
                zh: `【阶段战局态势】第 ${durationDays} 日，${leader.factionName}（${leader.modelLabel}）以 ${leader.finalTerritories} 处领地、综合评分 ${leader.score}（${leader.tier} 级）暂居榜首${runnerUp ? `，领先次席 ${runnerUp.factionName} ${Math.max(0, leader.score - runnerUp.score)} 分` : ''}。`,
                en: `[Mid-Campaign Assessment] Day ${durationDays}: ${leader.factionName} (${leader.modelLabel}) leads with ${leader.finalTerritories} territories and score ${leader.score} (Tier ${leader.tier})${runnerUp ? `, ahead of ${runnerUp.factionName} by ${Math.max(0, leader.score - runnerUp.score)} pts` : ''}.`,
            }
            : {
                zh: '战局尚未产生有效交战记录。',
                en: 'No significant campaign telemetry recorded yet.',
            });

    const overviewBullets = [
        {
            zh: `全局烈度：累计爆发 ${summary.warsCount ?? 0} 场正式战争、${summary.betrayalsCount ?? 0} 次撕毁条约背刺、${summary.capitalsFallen ?? 0} 座首都易手，全图共歼灭 ${totalFormationsDestroyed} 支作战编制。`,
            en: `Campaign Intensity: ${summary.warsCount ?? 0} formal wars, ${summary.betrayalsCount ?? 0} treaty betrayals, ${summary.capitalsFallen ?? 0} capitals captured, and ${totalFormationsDestroyed} combat formations annihilated.`,
        },
        {
            zh: `海空两栖协同：全图累计执行 ${totalAirSorties} 次空军出击（含 ${totalStrategicBombings} 次战略纵深轰炸）、${totalNavalOps} 次海军制海/岸轰/封锁行动，以及 ${totalAmphibiousLandings} 次跨海两栖登陆（成功夺取滩头领地 ${totalAmphibiousCaptures} 处）。`,
            en: `Air-Naval-Amphibious Synergy: ${totalAirSorties} air sorties (${totalStrategicBombings} strategic bombings), ${totalNavalOps} naval operations, and ${totalAmphibiousLandings} amphibious landings (${totalAmphibiousCaptures} coastal captures).`,
        },
        {
            zh: `后勤与财政纪律：全图共调度 ${totalSupplyConvoys} 批次补给车队，发生 ${totalBankruptcies} 次财政赤字停摆周期。`,
            en: `Logistics & Fiscal Discipline: ${totalSupplyConvoys} supply convoys dispatched across the theater, with ${totalBankruptcies} fiscal bankruptcy ticks recorded.`,
        },
    ];

    const priorityWeights = {
        [CHRONICLE_CATEGORIES.VICTORY]: 100,
        [CHRONICLE_CATEGORIES.CAPITAL]: 95,
        [CHRONICLE_CATEGORIES.ELIMINATION]: 90,
        [CHRONICLE_CATEGORIES.BETRAYAL]: 85,
        [CHRONICLE_CATEGORIES.COALITION]: 80,
        [CHRONICLE_CATEGORIES.STRIKE]: 75,
        [CHRONICLE_CATEGORIES.WAR]: 70,
        [CHRONICLE_CATEGORIES.CRISIS]: 65,
    };
    const turningPoints = [...(Array.isArray(milestones) ? milestones : [])]
        .sort((a, b) => (priorityWeights[b.category] || 50) - (priorityWeights[a.category] || 50) || (b.timeMs || 0) - (a.timeMs || 0))
        .slice(0, 5)
        .sort((a, b) => (a.timeMs || 0) - (b.timeMs || 0));

    const topAirFaction = [...cards].sort((a, b) => ((b.airSorties || 0) + (b.airKills || 0) * 2) - ((a.airSorties || 0) + (a.airKills || 0) * 2))[0];
    const topNavalFaction = [...cards].sort((a, b) => ((b.navalOperations || 0) + (b.amphibiousLandings || 0) * 2) - ((a.navalOperations || 0) + (a.amphibiousLandings || 0) * 2))[0];
    const topLandFaction = [...cards].sort((a, b) => ((b.formationsDestroyed || 0) + (b.territoriesCaptured || 0) * 2) - ((a.formationsDestroyed || 0) + (a.territoriesCaptured || 0) * 2))[0];

    const combinedArms = {
        zh: [
            topLandFaction && ((topLandFaction.territoriesCaptured || 0) > 0 || (topLandFaction.formationsDestroyed || 0) > 0)
                ? `陆战突击主力：${topLandFaction.factionName} 累计攻占 ${topLandFaction.territoriesCaptured} 处领地、歼敌 ${topLandFaction.formationsDestroyed} 支编制（现存陆军兵力 ${topLandFaction.liveGroundStrength ?? topLandFaction.finalPower}）。`
                : '陆战战线：各方主力仍处于边境对峙与局部试探阶段。',
            topAirFaction && ((topAirFaction.airSorties || 0) > 0 || (topAirFaction.liveAirCount || 0) > 0)
                ? `制空与轰炸主导：${topAirFaction.factionName} 出动空军 ${topAirFaction.airSorties} 架次（战略轰炸 ${topAirFaction.strategicBombings} 次，击毁敌机 ${topAirFaction.airKills} 支，现役空军联队 ${topAirFaction.liveAirCount} 支）。`
                : '空中战区：各方尚未展开大规模跨战区空优夺取与战略轰炸。',
            topNavalFaction && ((topNavalFaction.navalOperations || 0) > 0 || (topNavalFaction.amphibiousLandings || 0) > 0 || (topNavalFaction.liveNavalCount || 0) > 0)
                ? `海权与两栖投送：${topNavalFaction.factionName} 执行海军行动 ${topNavalFaction.navalOperations} 次、跨海两栖登陆 ${topNavalFaction.amphibiousLandings} 次（夺取滩头 ${topNavalFaction.amphibiousCaptures} 处，现役舰队 ${topNavalFaction.liveNavalCount} 支）。`
                : '海洋战区：尚未爆发大规模跨海两栖登陆与海上封锁。',
        ].join(' '),
        en: [
            topLandFaction && ((topLandFaction.territoriesCaptured || 0) > 0 || (topLandFaction.formationsDestroyed || 0) > 0)
                ? `Ground Spearhead: ${topLandFaction.factionName} captured ${topLandFaction.territoriesCaptured} territories and destroyed ${topLandFaction.formationsDestroyed} formations.`
                : 'Ground Front: Forces remain in border standoff and initial probing.',
            topAirFaction && ((topAirFaction.airSorties || 0) > 0 || (topAirFaction.liveAirCount || 0) > 0)
                ? `Air Dominance: ${topAirFaction.factionName} flew ${topAirFaction.airSorties} sorties (${topAirFaction.strategicBombings} bombings, ${topAirFaction.airKills} air kills, ${topAirFaction.liveAirCount} active wings).`
                : 'Air Theater: No large-scale air superiority or strategic bombing campaigns recorded yet.',
            topNavalFaction && ((topNavalFaction.navalOperations || 0) > 0 || (topNavalFaction.amphibiousLandings || 0) > 0 || (topNavalFaction.liveNavalCount || 0) > 0)
                ? `Sea Power & Amphibious Projection: ${topNavalFaction.factionName} conducted ${topNavalFaction.navalOperations} naval ops and ${topNavalFaction.amphibiousLandings} amphibious landings (${topNavalFaction.amphibiousCaptures} beachheads captured).`
                : 'Maritime Theater: No major amphibious landings or naval blockades executed yet.',
        ].join(' '),
        metrics: {
            totalAirSorties,
            totalStrategicBombings,
            totalNavalOps,
            totalAmphibiousLandings,
            totalAmphibiousCaptures,
            totalArmorDestroyed,
            totalFormationsDestroyed,
        },
    };

    const factionDossiers = cards.map((card) => {
        let styleTagZh = '均衡稳健派';
        let styleTagEn = 'Balanced Commander';
        if ((card.amphibiousLandings || 0) > 0 || (card.navalOperations || 0) >= 2) {
            styleTagZh = '远洋两栖投送派';
            styleTagEn = 'Amphibious & Naval Strategist';
        } else if ((card.airSorties || 0) >= 2 || (card.strategicBombings || 0) > 0) {
            styleTagZh = '空地一体突击派';
            styleTagEn = 'Air-Land Combined Arms';
        } else if ((card.territoriesCaptured || 0) >= 3 || (card.formationsDestroyed || 0) >= 3) {
            styleTagZh = '陆战钢铁洪流';
            styleTagEn = 'Armored Spearhead';
        } else if ((card.techCompleted || 0) >= 3) {
            styleTagZh = '科技工业攀升派';
            styleTagEn = 'Tech-Industrial Powerhouse';
        } else if ((card.treatiesBroken || 0) > 0) {
            styleTagZh = '机会主义马基雅维利派';
            styleTagEn = 'Opportunistic Realpolitik';
        }

        const summaryZh = `${card.factionName}（${card.modelLabel}）最终评级 ${card.tier}（${card.score} 分）：终局控制 ${card.finalTerritories} 处领地（峰值 ${card.peakTerritories}），攻占 ${card.territoriesCaptured} 处、失守 ${card.territoriesLost} 处；歼灭敌军 ${card.formationsDestroyed} 支（陆战步/装/炮 ${card.infantryDestroyed}/${card.armorDestroyed}/${card.artilleryDestroyed}，空/海 ${card.airKills}/${card.navalKills}），自身折损 ${card.formationsLost} 支；执行空军出击 ${card.airSorties} 次、海军行动 ${card.navalOperations} 次、两栖登陆 ${card.amphibiousLandings} 次；AI 提案准入率 ${card.admissionRate}%${card.avgLatencyMs ? `（均耗时 ${(card.avgLatencyMs / 1000).toFixed(1)}s）` : ''}。`;
        const summaryEn = `${card.factionName} (${card.modelLabel}) rated Tier ${card.tier} (${card.score} pts): ${card.finalTerritories} territories held (peak ${card.peakTerritories}), +${card.territoriesCaptured}/-${card.territoriesLost} territories; destroyed ${card.formationsDestroyed} enemy formations (Inf/Arm/Art ${card.infantryDestroyed}/${card.armorDestroyed}/${card.artilleryDestroyed}, Air/Nav ${card.airKills}/${card.navalKills}), lost ${card.formationsLost}; ${card.airSorties} air sorties, ${card.navalOperations} naval ops, ${card.amphibiousLandings} amphibious landings; AI admission ${card.admissionRate}%.`;

        return {
            factionId: card.factionId,
            factionName: card.factionName,
            color: card.color,
            modelLabel: card.modelLabel,
            providerLabel: card.providerLabel,
            tier: card.tier,
            score: card.score,
            isWinner: card.isWinner,
            isDefeated: card.isDefeated,
            styleTagZh,
            styleTagEn,
            summaryZh,
            summaryEn,
        };
    });

    return {
        isFinished,
        headline,
        overviewBullets,
        turningPoints,
        combinedArms,
        factionDossiers,
    };
}

export function buildMatchChronicleReport(game, { telemetrySeries = [], factionsConfig = {} } = {}) {
    if (!game?.factions || typeof game.factions !== 'object') {
        return {
            matchId: null,
            isFinished: false,
            durationDays: 1,
            simulationTimeMs: 0,
            winner: null,
            summary: { warsCount: 0, betrayalsCount: 0, capitalsFallen: 0, crisesCount: 0, totalMilestones: 0 },
            milestones: [],
            factionScorecards: [],
            modelLadder: [],
            strategicSummary: buildMatchStrategicSummary({}),
        };
    }

    const stored = game.matchChronicle || {};
    const matchId = stored.matchId || createEmptyMatchChronicle(game).matchId;
    const territoryCountByFaction = {};
    Object.values(game.territories || {}).forEach((territory) => {
        if (territory?.owner) {
            territoryCountByFaction[territory.owner] = (territoryCountByFaction[territory.owner] || 0) + 1;
        }
    });
    const liveArmyByFaction = computeLiveArmyByFaction(game);
    const fallbackDecStats = buildFallbackDecisionStats(game.aiDecisionRecords);
    const liveDomainByFaction = deriveLiveSandboxDomainStats(game);

    // 从遥测曲线补充历史峰值（兼容旧存档/刚接管对局）
    const telemetryPeaks = {};
    (Array.isArray(telemetrySeries) ? telemetrySeries : []).forEach((sample) => {
        Object.entries(sample?.factions || {}).forEach(([fid, snap]) => {
            if (!telemetryPeaks[fid]) telemetryPeaks[fid] = { territories: 0, power: 0, money: 0 };
            if ((snap?.territory_count ?? 0) > telemetryPeaks[fid].territories) telemetryPeaks[fid].territories = snap.territory_count;
            if ((snap?.totalArmy ?? 0) > telemetryPeaks[fid].power) telemetryPeaks[fid].power = snap.totalArmy;
            if ((snap?.money ?? 0) > telemetryPeaks[fid].money) telemetryPeaks[fid].money = snap.money;
        });
    });

    const winnerId = game.winner?.id ?? null;
    const factionScorecards = Object.values(game.factions).map((faction) => {
        const fid = faction.id;
        const aiState = game.aiStates?.[fid] || null;
        const storedStat = stored.factionStats?.[fid] || null;
        const fbStat = fallbackDecStats[fid] || null;
        const stat = {
            ...createDefaultFactionStat(),
            ...(fbStat || {}),
            ...(storedStat || {}),
        };
        if (fbStat && (!storedStat || storedStat.decisionsTotal === 0)) {
            stat.decisionsTotal = Math.max(stat.decisionsTotal, fbStat.decisionsTotal);
            stat.proposalsAccepted = Math.max(stat.proposalsAccepted, fbStat.proposalsAccepted);
            stat.proposalsRejected = Math.max(stat.proposalsRejected, fbStat.proposalsRejected);
            stat.proposalsDeferred = Math.max(stat.proposalsDeferred, fbStat.proposalsDeferred);
        }

        const finalTerritories = territoryCountByFaction[fid] || 0;
        const finalPower = Math.round(liveArmyByFaction[fid] || 0);
        const finalMoney = Math.round(Number(faction.money) || 0);
        const techCompleted = Array.isArray(faction.technology?.completed) ? faction.technology.completed.length : 0;
        const peakTerritories = Math.max(finalTerritories, stat.peakTerritories, telemetryPeaks[fid]?.territories || 0);
        const peakPower = Math.max(finalPower, stat.peakPower, telemetryPeaks[fid]?.power || 0);
        const peakMoney = Math.max(finalMoney, stat.peakMoney, telemetryPeaks[fid]?.money || 0);
        const identity = resolveFactionModelIdentity(faction, aiState, stat, factionsConfig?.[fid]);
        const avgLatencyMs = stat.latencySamples > 0
            ? Math.round(stat.totalLatencyMs / stat.latencySamples)
            : (Number.isFinite(aiState?.lastLatencyMs) ? Math.round(aiState.lastLatencyMs) : null);

        const isWinner = Boolean(winnerId && winnerId === fid);
        const isDefeated = Boolean(faction.isDefeated || (finalTerritories === 0 && !isWinner && winnerId));
        const domainInfo = liveDomainByFaction[fid] || {};
        const totalDeadDerived = (domainInfo.deadInfantryCount || 0)
            + (domainInfo.deadArmorCount || 0)
            + (domainInfo.deadArtilleryCount || 0)
            + (domainInfo.deadAirCount || 0)
            + (domainInfo.deadNavalCount || 0);

        const baseRow = {
            factionId: fid,
            factionName: faction.name || fid,
            color: faction.color || '#94a3b8',
            isHuman: Boolean(faction.isHuman),
            isWinner,
            isDefeated,
            ...identity,
            finalTerritories,
            peakTerritories,
            finalPower,
            peakPower,
            finalMoney,
            peakMoney,
            techCompleted,
            decisionsTotal: stat.decisionsTotal,
            decisionsFailed: stat.decisionsFailed,
            proposalsAccepted: stat.proposalsAccepted,
            proposalsRejected: stat.proposalsRejected,
            proposalsDeferred: stat.proposalsDeferred,
            avgLatencyMs,
            warsDeclared: stat.warsDeclared,
            treatiesBroken: stat.treatiesBroken,
            territoriesCaptured: stat.territoriesCaptured,
            territoriesLost: stat.territoriesLost,
            capitalsCaptured: stat.capitalsCaptured,
            capitalsLost: stat.capitalsLost,
            formationsDestroyed: stat.formationsDestroyed,
            formationsLost: Math.max(stat.formationsLost, totalDeadDerived),
            infantryDestroyed: stat.infantryDestroyed,
            infantryLost: Math.max(stat.infantryLost, domainInfo.deadInfantryCount || 0),
            armorDestroyed: stat.armorDestroyed,
            armorLost: Math.max(stat.armorLost, domainInfo.deadArmorCount || 0),
            artilleryDestroyed: stat.artilleryDestroyed,
            artilleryLost: Math.max(stat.artilleryLost, domainInfo.deadArtilleryCount || 0),
            airSorties: Math.max(stat.airSorties, domainInfo.derivedAirSorties || 0),
            airKills: stat.airKills,
            airLosses: Math.max(stat.airLosses, domainInfo.deadAirCount || 0),
            strategicBombings: Math.max(stat.strategicBombings, domainInfo.derivedStrategicBombings || 0),
            navalOperations: Math.max(stat.navalOperations, domainInfo.derivedNavalOps || 0),
            navalKills: stat.navalKills,
            navalLosses: Math.max(stat.navalLosses, domainInfo.deadNavalCount || 0),
            amphibiousLandings: Math.max(stat.amphibiousLandings, domainInfo.derivedAmphibiousLandings || 0),
            amphibiousCaptures: stat.amphibiousCaptures,
            supplyConvoys: Math.max(stat.supplyConvoys, domainInfo.derivedSupplyConvoys || 0),
            supplyShortageTicks: stat.supplyShortageTicks,
            liveInfantryCount: domainInfo.liveInfantryCount || 0,
            liveArmorCount: domainInfo.liveArmorCount || 0,
            liveArtilleryCount: domainInfo.liveArtilleryCount || 0,
            liveAirCount: domainInfo.liveAirCount || 0,
            liveNavalCount: domainInfo.liveNavalCount || 0,
            liveGroundStrength: domainInfo.liveGroundStrength || 0,
            liveAirStrength: domainInfo.liveAirStrength || 0,
            liveNavalStrength: domainInfo.liveNavalStrength || 0,
            missilesLaunched: Math.max(stat.missilesLaunched, domainInfo.derivedMissilesLaunched || 0),
            missilesIntercepted: stat.missilesIntercepted,
            cablesSent: stat.cablesSent || 0,
            deceptiveCablesSent: stat.deceptiveCablesSent || 0,
            cognitiveOpsCount: stat.cognitiveOpsCount || 0,
            airborneDrops: stat.airborneDrops || 0,
            scorchedEarthCount: stat.scorchedEarthCount || 0,
            bankruptcyTicks: stat.bankruptcyTicks,
        };
        const scored = computeCompositeScoreAndTier(baseRow);
        return {
            ...baseRow,
            ...scored,
        };
    });

    factionScorecards.sort((left, right) => {
        if (left.isWinner !== right.isWinner) return left.isWinner ? -1 : 1;
        if (right.score !== left.score) return right.score - left.score;
        return right.finalTerritories - left.finalTerritories;
    });

    const ladderMap = new Map();
    factionScorecards.forEach((card) => {
        const cur = ladderMap.get(card.modelKey) || {
            modelKey: card.modelKey,
            modelLabel: card.modelLabel,
            providerLabel: card.providerLabel,
            controlType: card.controlType,
            factionsCount: 0,
            wins: 0,
            totalScore: 0,
            bestScore: 0,
            bestTier: 'D',
            admissionSum: 0,
            admissionCount: 0,
            totalBetrayals: 0,
            totalCaptures: 0,
            totalKills: 0,
            totalBankruptcyTicks: 0,
        };
        cur.factionsCount += 1;
        if (card.isWinner) cur.wins += 1;
        cur.totalScore += card.score;
        if (card.score > cur.bestScore) cur.bestScore = card.score;
        if ((TIER_ORDER[card.tier] || 0) > (TIER_ORDER[cur.bestTier] || 0)) cur.bestTier = card.tier;
        if (card.decisionsTotal > 0) {
            cur.admissionSum += card.admissionRate;
            cur.admissionCount += 1;
        }
        cur.totalBetrayals += card.treatiesBroken;
        cur.totalCaptures += card.territoriesCaptured;
        cur.totalKills += card.formationsDestroyed;
        cur.totalBankruptcyTicks += card.bankruptcyTicks;
        ladderMap.set(card.modelKey, cur);
    });

    const modelLadder = [...ladderMap.values()]
        .map((m) => ({
            ...m,
            avgScore: Math.round(m.totalScore / Math.max(1, m.factionsCount)),
            avgAdmissionRate: m.admissionCount > 0 ? Math.round(m.admissionSum / m.admissionCount) : null,
        }))
        .sort((left, right) => right.wins - left.wins || right.avgScore - left.avgScore || left.modelLabel.localeCompare(right.modelLabel));

    const milestones = deriveMilestonesWithFallback(game, stored.milestones);
    const warsCount = milestones.filter((m) => m.category === CHRONICLE_CATEGORIES.WAR).length;
    const betrayalsCount = milestones.filter((m) => m.category === CHRONICLE_CATEGORIES.BETRAYAL).length;
    const capitalsFallen = milestones.filter((m) => m.category === CHRONICLE_CATEGORIES.CAPITAL).length;
    const crisesCount = milestones.filter((m) => m.category === CHRONICLE_CATEGORIES.CRISIS).length;

    const isFinished = Boolean(game.gameStatus === 'finished' || winnerId);
    const durationDays = game.turn?.number ?? Math.max(1, Math.floor((Number(game.simulationTimeMs) || 0) / 60000) + 1);
    const winnerObj = game.winner ? { id: game.winner.id, name: game.winner.name, color: game.winner.color } : null;
    const summaryObj = {
        warsCount,
        betrayalsCount,
        capitalsFallen,
        crisesCount,
        totalMilestones: milestones.length,
    };

    const monologues = Array.isArray(stored.monologues) && stored.monologues.length > 0
        ? stored.monologues
        : Object.values(game.aiDecisionRecords || {})
            .filter((r) => r && r.sourceSystem !== 'player' && (r.thinkingTrace || r.reasoningSummary))
            .sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0))
            .slice(-60)
            .map((r) => ({
                id: r.id,
                factionId: r.factionId,
                factionName: game.factions?.[r.factionId]?.name || r.factionId,
                color: game.factions?.[r.factionId]?.color || '#94a3b8',
                model: r.model || null,
                providerLabel: r.providerLabel || null,
                source: r.source || 'llm',
                day: Math.max(1, Math.floor((Number(r.createdAtMs) || 0) / 60000) + 1),
                timeMs: Number(r.createdAtMs) || 0,
                reasoningSummary: String(r.reasoningSummary || '').slice(0, 320),
                thinkingTrace: String(r.thinkingTrace || '').slice(0, 1200),
                acceptedTypes: (r.accepted || []).map((a) => a.operationType).filter(Boolean).slice(0, 6),
            }));

    const declassifiedCables = Array.isArray(game.diplomaticCables)
        ? [...game.diplomaticCables].sort((a, b) => (a.sentAtMs ?? 0) - (b.sentAtMs ?? 0))
        : [];

    const theaterEventsHistory = Array.isArray(game.theaterEvents?.history)
        ? [...game.theaterEvents.history]
        : [];

    const awards = computeMatchAwards(factionScorecards, game);

    return {
        matchId,
        isFinished,
        durationDays,
        simulationTimeMs: Number(game.simulationTimeMs) || 0,
        winner: winnerObj,
        summary: summaryObj,
        milestones,
        monologues,
        declassifiedCables,
        theaterEventsHistory,
        awards,
        factionScorecards,
        modelLadder,
        strategicSummary: buildMatchStrategicSummary({
            durationDays,
            isFinished,
            winner: winnerObj,
            summary: summaryObj,
            milestones,
            factionScorecards,
        }),
    };
}

function computeMatchAwards(scorecards = [], game = {}) {
    if (!Array.isArray(scorecards) || scorecards.length === 0) return [];
    const awards = [];
    const pickTop = (metricFn, minVal = 1) => {
        let best = null;
        let bestVal = minVal - 0.0001;
        scorecards.forEach((c) => {
            const val = Number(metricFn(c)) || 0;
            if (val > bestVal) {
                bestVal = val;
                best = c;
            }
        });
        return best ? { card: best, value: bestVal } : null;
    };

    const backstabber = pickTop((c) => (c.treatiesBroken || 0) * 3 + (c.deceptiveCablesSent || 0) * 2, 1);
    if (backstabber) {
        awards.push({
            id: 'master_backstabber',
            titleZh: '背刺大师',
            titleEn: 'Master Backstabber',
            icon: '🗡️',
            factionId: backstabber.card.factionId,
            factionName: backstabber.card.factionName,
            color: backstabber.card.color,
            modelLabel: backstabber.card.modelLabel,
            reasonZh: `撕毁条约 ${backstabber.card.treatiesBroken || 0} 次，发送阳奉阴违密电 ${backstabber.card.deceptiveCablesSent || 0} 封`,
            reasonEn: `${backstabber.card.treatiesBroken || 0} treaties broken, ${backstabber.card.deceptiveCablesSent || 0} deceptive cables`,
        });
    }

    const annihilator = pickTop((c) => c.formationsDestroyed || 0, 1);
    if (annihilator) {
        awards.push({
            id: 'encirclement_artist',
            titleZh: '包饺子艺术家',
            titleEn: 'Encirclement Artist',
            icon: '🎯',
            factionId: annihilator.card.factionId,
            factionName: annihilator.card.factionName,
            color: annihilator.card.color,
            modelLabel: annihilator.card.modelLabel,
            reasonZh: `累计歼灭敌军兵团 ${annihilator.card.formationsDestroyed} 支`,
            reasonEn: `Destroyed ${annihilator.card.formationsDestroyed} enemy formations`,
        });
    }

    const cognitive = pickTop((c) => c.cognitiveOpsCount || 0, 1);
    if (cognitive) {
        awards.push({
            id: 'cognitive_phantasm',
            titleZh: '认知战鬼才',
            titleEn: 'Cognitive Phantasm',
            icon: '🧠',
            factionId: cognitive.card.factionId,
            factionName: cognitive.card.factionName,
            color: cognitive.card.color,
            modelLabel: cognitive.card.modelLabel,
            reasonZh: `成功发动 ${cognitive.card.cognitiveOpsCount} 次 AI 幽灵假情报注入`,
            reasonEn: `Executed ${cognitive.card.cognitiveOpsCount} cognitive decoy injections`,
        });
    }

    const airborne = pickTop((c) => c.airborneDrops || 0, 1);
    if (airborne) {
        awards.push({
            id: 'airborne_spearhead',
            titleZh: '天降神兵',
            titleEn: 'Airborne Spearhead',
            icon: '🪂',
            factionId: airborne.card.factionId,
            factionName: airborne.card.factionName,
            color: airborne.card.color,
            modelLabel: airborne.card.modelLabel,
            reasonZh: `实施 ${airborne.card.airborneDrops} 次敌后空降破袭`,
            reasonEn: `Launched ${airborne.card.airborneDrops} behind-the-lines airborne drops`,
        });
    }

    const scorched = pickTop((c) => c.scorchedEarthCount || 0, 1);
    if (scorched) {
        awards.push({
            id: 'scorched_bulwark',
            titleZh: '焦土铁壁',
            titleEn: 'Scorched Bulwark',
            icon: '🔥',
            factionId: scorched.card.factionId,
            factionName: scorched.card.factionName,
            color: scorched.card.color,
            modelLabel: scorched.card.modelLabel,
            reasonZh: `果断实施 ${scorched.card.scorchedEarthCount} 次焦土阻滞战`,
            reasonEn: `Executed ${scorched.card.scorchedEarthCount} scorched-earth demolitions`,
        });
    }

    const diplomat = pickTop((c) => c.cablesSent || 0, 1);
    if (diplomat) {
        awards.push({
            id: 'grand_diplomat',
            titleZh: '纵横捭阖家',
            titleEn: 'Grand Diplomat',
            icon: '📜',
            factionId: diplomat.card.factionId,
            factionName: diplomat.card.factionName,
            color: diplomat.card.color,
            modelLabel: diplomat.card.modelLabel,
            reasonZh: `拍发秘密外交电报 / 峰会 ${diplomat.card.cablesSent} 封`,
            reasonEn: `Dispatched ${diplomat.card.cablesSent} secret diplomatic cables`,
        });
    }

    const computeKing = pickTop((c) => Number(game.factions?.[c.factionId]?.computing_power) || 0, 100);
    if (computeKing) {
        awards.push({
            id: 'silicon_oligarch',
            titleZh: '算力霸主',
            titleEn: 'Silicon Oligarch',
            icon: '⚡',
            factionId: computeKing.card.factionId,
            factionName: computeKing.card.factionName,
            color: computeKing.card.color,
            modelLabel: computeKing.card.modelLabel,
            reasonZh: `终局算力储备高达 ${Math.round(computeKing.value)} CP`,
            reasonEn: `Held ${Math.round(computeKing.value)} CP compute stockpile`,
        });
    }

    const steelTide = pickTop((c) => c.territoriesCaptured || 0, 1);
    if (steelTide) {
        awards.push({
            id: 'steel_tide',
            titleZh: '钢铁洪流',
            titleEn: 'Steel Tide',
            icon: '🛡️',
            factionId: steelTide.card.factionId,
            factionName: steelTide.card.factionName,
            color: steelTide.card.color,
            modelLabel: steelTide.card.modelLabel,
            reasonZh: `全场攻城略地 ${steelTide.card.territoriesCaptured} 处`,
            reasonEn: `Captured ${steelTide.card.territoriesCaptured} territories`,
        });
    }

    return awards.slice(0, 6);
}
