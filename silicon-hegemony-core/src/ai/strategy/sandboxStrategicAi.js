/**
 * @file sandboxStrategicAi.js
 * @description 动态像素沙盒多层智能战略评估与规划大脑：
 * - 为本地战术协调器（tacticalDoctrineCoordinator）、本地规划器（localCommandPlanner）、
 *   人类战区参谋长（theaterStaffSystem）与 LLM 最高统帅（buildPixelSandboxAiBriefing）提供统一的态势认知：
 *   1. 兵种加权战力评估与敌我军力对比；
 *   2. 本土威胁侦测（逼近己方主城/工厂/仓库的敌方军团与受损要地）；
 *   3. 高价值薄弱目标评分（优先切入无防备或薄弱敌方工厂/弹药库/兵营/主城，支持双路钳击）；
 *   4. 经济/人口/后勤/防线瓶颈诊断与朝向式选址（工事/兵营面向敌国方向，民生/仓库依托腹地）；
 *   5. 性格驱动的动态战略姿态状态机（HOMELAND_DEFENSE / COUNTER_ATTACK / WAR_OFFENSE / RECOVERY / EXPANSION / ECONOMIC_BOOM）。
 */

import { BUILDABLE_SITE_COST_MAP, SITE_KIND_LABELS, WORLD_SITE_KINDS } from '../../game/sovereignty/worldSiteCatalog.js';
import { getCivicConstructionStatus } from '../../game/civicPrerequisites.js';
import { FOUND_CITY_MONEY_COST } from '../../game/battlefield/logistics/logisticsFacilities.js';
import { civilianHousingCapacity } from '../../game/battlefield/society/housing.js';
import { planIndustry, planRoadFreight } from './planning/industryPlanning.js';
import { chooseConstruction, constructionSources, constructionStocks } from './planning/constructionPlanning.js';
import {
    assessWarFrontReserves,
    buildStrategicWorldContext,
    computeFactionForcePower,
    resolveSandboxFactionPersonality,
} from './planning/strategicWorldContext.js';
import {
    getAllowedConvoyModesForEra,
    getEraDefinition,
    getEraSiteLabel,
    getFactionEraIndex,
    isSiteKindUnlockedForEra,
} from '../../game/eraCatalog.js';
import { areFactionsAllied, DIPLOMACY_STATES, getDiplomaticRelation, isAtWar } from '../../game/diplomacySystem.js';
import { findBestWildernessCitySpot, findCoastalOwnedBuildSpot, r2, r3, r4 } from './planning/expansionSiteSearch.js';
import { evaluateFactionEraMilestones } from '../../game/eraProgressionSystem.js';
import { getBaseMapRaster } from '../../game/sovereignty/sovereigntyRaster.js';
import { getBattlefieldFactionContacts } from '../../game/battlefield/simulation/battlefieldFactionIntel.js';
import { getKnownRivalSites } from './planning/strategicSiteIntel.js';
import { usesStrategicCommand } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { recommendStrategicObjectives } from './planning/strategicObjectiveRecommendations.js';
import { estimateKnownRivalForces, estimateRivalPower } from './planning/strategicForceIntel.js';

export { computeFactionForcePower, resolveSandboxFactionPersonality, buildStrategicWorldContext } from './planning/strategicWorldContext.js';
export { findCoastalOwnedBuildSpot, findDirectionalOwnedBuildSpot, findBestWildernessCitySpot } from './planning/expansionSiteSearch.js';

export const SANDBOX_POSTURES = Object.freeze({
    HOMELAND_DEFENSE: 'HOMELAND_DEFENSE',
    COUNTER_ATTACK: 'COUNTER_ATTACK',
    WAR_OFFENSE: 'WAR_OFFENSE',
    RECOVERY: 'RECOVERY',
    EXPANSION: 'EXPANSION',
    ECONOMIC_BOOM: 'ECONOMIC_BOOM',
});

const POSTURE_LABEL_ZH = Object.freeze({
    [SANDBOX_POSTURES.HOMELAND_DEFENSE]: '本土急防',
    [SANDBOX_POSTURES.COUNTER_ATTACK]: '防反截击',
    [SANDBOX_POSTURES.WAR_OFFENSE]: '纵深突击',
    [SANDBOX_POSTURES.RECOVERY]: '固守整补',
    [SANDBOX_POSTURES.EXPANSION]: '边疆拓城',
    [SANDBOX_POSTURES.ECONOMIC_BOOM]: '强基扩产',
});

const SITE_TARGET_VALUE = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: 1.48,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 1.44,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 1.38,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 1.34,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 1.28,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 1.28,
    [WORLD_SITE_KINDS.BARRACKS]: 1.24,
    [WORLD_SITE_KINDS.AIRBASE]: 1.26,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 1.22,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 1.12,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 1.15,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 1.08,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 1.04,
    [WORLD_SITE_KINDS.GRANARY]: 0.96,
    [WORLD_SITE_KINDS.FORTIFICATION]: 0.92,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 0.90,
});

const SITE_LABEL_ZH = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: '主城',
    [WORLD_SITE_KINDS.FORTIFICATION]: '前线要塞',
    [WORLD_SITE_KINDS.FARMSTEAD]: '集体农庄',
    [WORLD_SITE_KINDS.GRANARY]: '战备粮仓',
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: '居民楼群',
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: '建材仓库',
    [WORLD_SITE_KINDS.AMMO_DEPOT]: '弹药军械库',
    [WORLD_SITE_KINDS.FUEL_DEPOT]: '油料库',
    [WORLD_SITE_KINDS.NAVAL_BASE]: '码头港口',
    [WORLD_SITE_KINDS.MOTOR_POOL]: '货运停车场',
    [WORLD_SITE_KINDS.BARRACKS]: '征兵营',
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: '后勤补给站',
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: '民用工厂',
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: '兵工厂',
    [WORLD_SITE_KINDS.AIRBASE]: '空军基地',
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: '防空导弹阵地',
    [WORLD_SITE_KINDS.AA_MG_TURRET]: '防空机枪阵地',
    [WORLD_SITE_KINDS.MISSILE_SILO]: '战略导弹阵地',
    [WORLD_SITE_KINDS.SERVER_NODE]: '硅基算力节点',
});

export function getSiteLabelZh(kind) {
    return SITE_LABEL_ZH[kind] || SITE_KIND_LABELS[kind]?.zh || kind || '设施';
}

export function getPostureLabelZh(posture) {
    return POSTURE_LABEL_ZH[posture] || posture || '常态部署';
}

/**
 * 全面战略态势评估：供协调器、战区参谋长、本地规则与 LLM 最高统帅共享。
 */
export function assessFactionStrategicSituation(state, factionId, summary = null, sim = null, {
    includeDirectives = true,
    includeConstruction = includeDirectives,
    preferredBuildKinds = null,
    includeOffensiveDirectives = true,
    includeCitySpot = true,
    worldCtx = null,
    collectCivicRanking,
} = {}) {
    const snap = summary || state?.battlefieldSummary || (sim ? sim.buildSummarySnapshot() : null);
    if (!state?.factions?.[factionId] || !snap) return null;

    const ctx = worldCtx || buildStrategicWorldContext(state, snap);
    const faction = state.factions[factionId];
    const factionEraIndex = ctx.eraByFaction.get(factionId) ?? getFactionEraIndex(faction, 3);
    const personality = resolveSandboxFactionPersonality(state, factionId);
    const prof = personality.profile;
    const ownTotals = snap.factionTotals?.[factionId] || {
        total: 0,
        regulars: 0,
        loose: 0,
        corpsUnits: 0,
        encircled: 0,
        rifleman: 0,
        mg_trooper: 0,
        tank: 0,
        artillery: 0,
        aa_vehicle: 0,
        worker: 0,
        civilian: 0,
        militia: 0,
    };
    const ownPower = ctx.powerByFaction.get(factionId) ?? computeFactionForcePower(ownTotals, factionEraIndex);
    const rivalSites = state.pixelSandboxEnabled ? getKnownRivalSites(state, snap, factionId) : ctx.allSites;
    const rivalCitiesByFaction = state.pixelSandboxEnabled ? new Map() : ctx.citiesByFaction;
    if (state.pixelSandboxEnabled) {
        for (const site of rivalSites) {
            if (site.kind !== WORLD_SITE_KINDS.CITY || site.status === 'ruined') continue;
            const cities = rivalCitiesByFaction.get(site.ownerFactionId) ?? [];
            cities.push(site);
            rivalCitiesByFaction.set(site.ownerFactionId, cities);
        }
    }
    const ownSites = ctx.ownSitesByFaction.get(factionId) || [];
    const ownCities = ctx.citiesByFaction.get(factionId) || [];
    const ownAnchors = ownCities.length > 0
        ? ownCities.map((c) => [c.planeX, c.planeY, c])
        : (sim ? sim._collectFactionCityAnchors(state, factionId).map((p) => [p[0], p[1], null]) : []);
    const primaryAnchor = ownAnchors[0] || [0.5, 0.5, null];

    const ownCorps = ctx.corpsByFaction.get(factionId) || [];
    const factionIds = ctx.aliveFactionIds;

    // 1. 敌我关系与实力矩阵（复用预分组 citiesByFaction / powerByFaction，零全表 filter！）
    const rivals = [];
    const warEnemies = [];
    const rivalAnchors = [];
    const forceReports = state.pixelSandboxEnabled
        ? estimateKnownRivalForces(snap, factionId, Math.max((state.simulationTimeMs ?? 0) / 1000, snap.factionIntel?.sampledAtSec ?? 0)) : null;
    for (let i = 0; i < factionIds.length; i += 1) {
        const otherId = factionIds[i];
        if (otherId === factionId) continue;
        const otherFaction = state.factions[otherId];
        if (!otherFaction || otherFaction.isDefeated) continue;
        const otherTotals = forceReports ? null : snap.factionTotals?.[otherId];
        const otherEraIndex = ctx.eraByFaction.get(otherId) ?? getFactionEraIndex(otherFaction, 3);
        const otherCities = rivalCitiesByFaction.get(otherId) || [];
        const forceReport = forceReports?.get(otherId);
        const otherPower = forceReports ? estimateRivalPower(forceReport, otherCities.length, otherEraIndex)
            : (ctx.powerByFaction.get(otherId) ?? computeFactionForcePower(otherTotals, otherEraIndex));
        let minDistSq = Infinity;
        let nearestCity = null;
        for (let ci = 0; ci < otherCities.length; ci += 1) {
            const c = otherCities[ci];
            rivalAnchors.push([c.planeX, c.planeY]);
            const dx = c.planeX - primaryAnchor[0];
            const dy = c.planeY - primaryAnchor[1];
            const d2 = dx * dx + dy * dy;
            if (d2 < minDistSq) {
                minDistSq = d2;
                nearestCity = c;
            }
        }
        const minDist = Number.isFinite(minDistSq) ? Math.sqrt(minDistSq) : Infinity;
        const rel = getDiplomaticRelation(state, factionId, otherId);
        const atWar = rel.state === DIPLOMACY_STATES.WAR || isAtWar(state, factionId, otherId);
        const allied = areFactionsAllied(state, factionId, otherId);
        const ceasefire = rel.state === DIPLOMACY_STATES.CEASEFIRE;
        const ratio = r2(ownPower / Math.max(8, otherPower));
        const rivalEntry = {
            factionId: otherId,
            name: otherFaction.name || otherId,
            isHuman: Boolean(otherFaction.isHuman),
            atWar,
            allied,
            ceasefire,
            relationState: rel.state,
            warStartedAtMs: rel.warStartedAtMs ?? null,
            eraIndex: otherEraIndex,
            power: otherPower,
            powerRatio: ratio,
            cityCount: otherCities.length,
            regulars: forceReports ? (forceReport?.observedUnits ?? 0) : (Number(otherTotals?.regulars) || 0),
            forceIntel: forceReports ? {
                source: forceReport?.observedUnits ? 'observed' : forceReport?.confidence > 0 ? 'last_seen' : 'estimate',
                confidence: Math.round((forceReport?.confidence ?? 0) * 100) / 100,
                observedUnits: forceReport?.observedUnits ?? 0,
            } : { source: 'public_roster', confidence: 1 },
            distance: Number.isFinite(minDist) ? r3(minDist) : 0.9,
            nearestCityPos: nearestCity ? [r4(nearestCity.planeX), r4(nearestCity.planeY)] : null,
            nearestCityIntel: nearestCity?.observationStatus ?? null,
        };
        rivals.push(rivalEntry);
        if (atWar) warEnemies.push(rivalEntry);
    }
    rivals.sort((a, b) => a.distance - b.distance);
    warEnemies.sort((a, b) => b.powerRatio - a.powerRatio || a.distance - b.distance);
    const strongestWarEnemy = warEnemies.reduce((strongest, enemy) => (
        !strongest || enemy.power > strongest.power || (enemy.power === strongest.power && enemy.distance < strongest.distance)
            ? enemy
            : strongest
    ), null);
    const nearestRival = strongestWarEnemy || rivals.find((r) => !r.allied) || rivals[0] || null;
    const bestWarRatio = warEnemies[0]?.powerRatio ?? 1;
    const enemyWarPower = warEnemies.reduce((total, enemy) => total + enemy.power, 0);
    const warPowerRatio = warEnemies.length > 0 ? r2(ownPower / Math.max(8, enemyWarPower)) : 1;
    const offensiveThreshold = r2(0.90 / Math.max(0.62, prof.riskTolerance));
    const recoveryThreshold = r2(0.64 / Math.max(0.62, prof.riskTolerance));
    const frontBudgets = warEnemies.length > 1
        ? assessWarFrontReserves(warEnemies, ownCorps, primaryAnchor, ownPower, ownTotals, recoveryThreshold, offensiveThreshold)
        : null;
    const availableAssaultUnits = ownTotals.availableAssaultUnits ?? ownTotals.loose ?? 0;

    // 2. 本土威胁侦测（仅检查处于交战状态的敌方军团）
    const warEnemySet = new Set();
    for (let i = 0; i < warEnemies.length; i += 1) warEnemySet.add(warEnemies[i].factionId);
    const warEnemyCorps = getBattlefieldFactionContacts(snap, factionId)
        .filter((contact) => contact.observationStatus === 'observed' && warEnemySet.has(contact.factionId));
    const homelandThreats = [];
    const threatCapSq = 0.165 * 0.165;
    for (let i = 0; i < warEnemyCorps.length; i += 1) {
        const ec = warEnemyCorps[i];
        let closestSite = null;
        let minD2 = threatCapSq;
        for (let s = 0; s < ownSites.length; s += 1) {
            const site = ownSites[s];
            if (site.kind === WORLD_SITE_KINDS.FARMLAND) continue;
            const dx = ec.pos[0] - site.planeX;
            const dy = ec.pos[1] - site.planeY;
            const d2 = dx * dx + dy * dy;
            if (d2 <= minD2) {
                minD2 = d2;
                closestSite = site;
            }
        }
        if (closestSite) {
            const minD = Math.sqrt(minD2);
            const isCritical = minD <= 0.088 || (closestSite.kind === WORLD_SITE_KINDS.CITY && minD <= 0.125);
            homelandThreats.push({
                enemyFactionId: ec.factionId,
                enemyCorpsId: ec.corpsId,
                enemyUnits: ec.units,
                pos: [r4(ec.pos[0]), r4(ec.pos[1])],
                observedAtSec: ec.observedAtSec,
                threatenedSiteId: closestSite.id,
                threatenedSiteName: closestSite.name || getSiteLabelZh(closestSite.kind),
                threatenedSiteKind: closestSite.kind,
                threatenedSitePos: [r4(closestSite.planeX), r4(closestSite.planeY)],
                distance: r3(minD),
                urgency: isCritical ? 'CRITICAL' : 'HIGH',
            });
        }
    }
    homelandThreats.sort((a, b) => (
        (a.urgency === 'CRITICAL' ? 0 : 1) - (b.urgency === 'CRITICAL' ? 0 : 1)
        || a.distance - b.distance
        || b.enemyUnits - a.enemyUnits
    ));

    // 3. 高价值薄弱敌方目标评分（用于主攻 + 双路钳击）
    const priorityTargets = [];
    if (warEnemySet.size > 0) {
        const guardR2 = 0.068 * 0.068;
        for (let i = 0; i < rivalSites.length; i += 1) {
            const s = rivalSites[i];
            if (!s || s.kind === WORLD_SITE_KINDS.FARMLAND) continue;
            const isEnemySite = s.status !== 'ruined' && warEnemySet.has(s.ownerFactionId);
            const isContestedRuin = s.status === 'ruined' && (s.ruinedByFactionId === factionId || s.formerOwnerFactionId === factionId);
            if (!isEnemySite && !isContestedRuin) continue;
            const frontBudget = frontBudgets?.get(isEnemySite ? s.ownerFactionId : null);
            if (frontBudget && availableAssaultUnits < frontBudget.reserveLooseUnits + frontBudget.minimumAssaultUnits) continue;

            const baseVal = isContestedRuin ? 1.18 : (SITE_TARGET_VALUE[s.kind] || 0.85);
            const dist = Math.hypot(s.planeX - primaryAnchor[0], s.planeY - primaryAnchor[1]);
            let nearbyEnemyUnits = 0;
            for (let c = 0; c < warEnemyCorps.length; c += 1) {
                const ec = warEnemyCorps[c];
                const dx = ec.pos[0] - s.planeX;
                const dy = ec.pos[1] - s.planeY;
                if (dx * dx + dy * dy <= guardR2) {
                    nearbyEnemyUnits += ec.units;
                }
            }
            const observedDefensePenalty = Math.min(0.45, nearbyEnemyUnits * 0.015);
            const score = r3(baseVal - observedDefensePenalty - dist * 1.45);
            const reason = isContestedRuin
                ? '抢占废墟并掩护工兵修复收编'
                : (nearbyEnemyUnits === 0
                    ? `敌方${getSiteLabelZh(s.kind)}，附近守军待核实`
                    : `集中主力强攻敌方${getSiteLabelZh(s.kind)}`);
            priorityTargets.push({
                siteId: s.id,
                name: s.name || getSiteLabelZh(s.kind),
                kind: s.kind,
                ownerFactionId: s.ownerFactionId || null,
                pos: [r4(s.planeX), r4(s.planeY)],
                observationStatus: s.observationStatus ?? null,
                observedAtSec: s.observedAtSec ?? null,
                distance: r3(dist),
                nearbyEnemyUnits: nearbyEnemyUnits || null,
                defenseIntel: nearbyEnemyUnits > 0 ? 'observed' : 'unknown',
                score,
                reason,
                ...frontBudget,
            });
        }
        priorityTargets.sort((a, b) => b.score - a.score);
    }

    // 4. 经济、住房、军事与后勤瓶颈诊断（单遍聚合 kindCounts / constructingSites / housingCap，消除 25+ 次 .filter()！）
    const kindCounts = Object.create(null);
    const constructingSites = [];
    let opCityCount = 0;
    let opResLevels = 0;
    for (let i = 0; i < ownSites.length; i += 1) {
        const s = ownSites[i];
        kindCounts[s.kind] = (kindCounts[s.kind] || 0) + 1;
        if (s.status === 'constructing') {
            constructingSites.push(s);
        } else {
            if (s.kind === WORLD_SITE_KINDS.CITY) opCityCount += 1;
            else if (s.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) opResLevels += Math.max(1, Number(s.level) || 1);
        }
    }
    const countKind = (k) => kindCounts[k] || 0;
    const constructingCount = constructingSites.length;
    const money = Number(faction.money) || 0;
    const cash = Math.max(0, money - (Number(faction.reservedMoney) || 0));
    const stocks = constructionStocks(state, factionId, ownSites, constructingSites, snap, sim);
    const sourcesByNeed = new Map();
    const activeTowns = stocks?.size ?? ownCities.length;
    const maxParallelBuilds = cash >= 560 ? Math.min(3, Math.max(1, activeTowns)) : 1;
    const housingCap = civilianHousingCapacity(opCityCount, opResLevels);
    const committedLevels = opResLevels + constructingSites.filter(s => s.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK).length;
    const heavyCount = (Number(ownTotals.tank) || 0) + (Number(ownTotals.artillery) || 0) + (Number(ownTotals.aa_vehicle) || 0);
    const bottlenecks = [];

    const addBottleneck = (kind, score, reason, isFrontlineFacing = false, isChokepointPreferred = false, anchorCity = null) => {
        if (!isSiteKindUnlockedForEra(kind, factionEraIndex)) return;
        if (kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK && civilianHousingCapacity(opCityCount, committedLevels + 1)
            <= civilianHousingCapacity(opCityCount, committedLevels)) return;
        const ax = anchorCity ? anchorCity.planeX : primaryAnchor[0];
        const ay = anchorCity ? anchorCity.planeY : primaryAnchor[1];
        for (let ci = 0; ci < constructingSites.length; ci += 1) {
            const cs = constructingSites[ci];
            if (cs.kind !== kind) continue;
            const dx = cs.planeX - ax;
            const dy = cs.planeY - ay;
            if (dx * dx + dy * dy < 0.007225) return; // 0.085^2
        }
        const minCost = BUILDABLE_SITE_COST_MAP[kind] ?? 300;
        const sources = constructionSources(stocks, kind, factionEraIndex, anchorCity);
        if (kind === WORLD_SITE_KINDS.FARMSTEAD && stocks && !sources.length) return;
        const need = {
            kind,
            labelZh: getEraSiteLabel(kind, factionEraIndex, 'zh', getSiteLabelZh(kind)),
            score: r2(score),
            affordable: cash >= minCost && (!sources || sources.length > 0)
                && getCivicConstructionStatus(state, factionId, kind, factionEraIndex, anchorCity?.regionId).ready,
            minCost,
            isFrontlineFacing,
            isChokepointPreferred,
            anchorPos: [r4(ax), r4(ay)],
            anchorCityId: anchorCity?.id || null,
            anchorCityName: anchorCity?.name || null,
            reason,
        };
        sourcesByNeed.set(need, sources);
        bottlenecks.push(need);
    };

    planIndustry(stocks, faction, factionEraIndex, homelandThreats.length > 0, addBottleneck, state);
    planRoadFreight(stocks, ownSites, faction, factionEraIndex, homelandThreats.length > 0, addBottleneck);
    // A single town can staff two three-person crews while establishing road
    // freight. Only the supply chain above may use this second construction slot.
    const parallelIndustry = includeConstruction && !faction.isHuman && activeTowns === 1
        && constructingCount === 1 && cash >= 560 && ownTotals.worker >= 6 && !homelandThreats.length
        && !countKind(WORLD_SITE_KINDS.VEHICLE_FACTORY) ? new Set(bottlenecks) : null;

    // 4a. 时代演进里程碑瓶颈定向加速：直读 faction.era.milestones，精准补建解锁下一时代的关键设施与人口/产值短板！
    const eraEval = faction.era?.milestones
        ? { milestones: faction.era.milestones }
        : evaluateFactionEraMilestones(state, sim, factionId);
    const ms = eraEval?.milestones || null;
    if (ms && factionEraIndex < 4) {
        if (ms.buildings && !ms.buildings.keyBuildingMet && Array.isArray(ms.buildings.requiredSiteKinds)) {
            for (let ri = 0; ri < ms.buildings.requiredSiteKinds.length; ri += 1) {
                const reqKind = ms.buildings.requiredSiteKinds[ri];
                if (countKind(reqKind) === 0) {
                    const isFront = reqKind === WORLD_SITE_KINDS.BARRACKS || reqKind === WORLD_SITE_KINDS.FORTIFICATION;
                    addBottleneck(
                        reqKind,
                        112,
                        `冲刺下一时代里程碑：急需补建关键设施${getEraSiteLabel(reqKind, factionEraIndex, 'zh', getSiteLabelZh(reqKind))}`,
                        isFront,
                        isFront,
                    );
                }
            }
        }
        if (ms.population && !ms.population.met && (ms.population.ratio ?? 1) < 0.88 && countKind(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) < 4) {
            addBottleneck(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, 98 * (0.7 + prof.welfare * 0.3), '时代晋升人口未达标，优先扩建居住区拉升人口增长', false, false);
        }
        if (ms.economy && !ms.economy.met && (ms.economy.ratio ?? 1) < 0.85
            && (factionEraIndex < 2 || countKind(WORLD_SITE_KINDS.CIVILIAN_FACTORY) < Math.max(2, activeTowns * 2))) {
            const econKind = factionEraIndex >= 2 ? WORLD_SITE_KINDS.CIVILIAN_FACTORY : WORLD_SITE_KINDS.FARMSTEAD;
            if (isSiteKindUnlockedForEra(econKind, factionEraIndex)) {
                addBottleneck(econKind, 92 * (0.65 + prof.industry * 0.35), '时代晋升产值未达标，加速扩建腹地经济支柱', false, false);
            }
        }
    }

    // 原始与古典阶段重点补足农棚/草棚/粮仓/堆场与校场，加速文明自然演进
    if (factionEraIndex <= 1 && countKind(WORLD_SITE_KINDS.FARMSTEAD) < Math.max(2, activeTowns + 1)) {
        addBottleneck(WORLD_SITE_KINDS.FARMSTEAD, 76 * (0.6 + prof.welfare * 0.4), '开垦原始农棚扩产粮食与文明产值', false);
    }
    if (factionEraIndex >= 4 && countKind(WORLD_SITE_KINDS.SERVER_NODE) < 2) {
        addBottleneck(WORLD_SITE_KINDS.SERVER_NODE, 75 * prof.industry, '建设硅基算力节点扩大全军智能指挥优势', false);
    }

    if (homelandThreats.length > 0 && countKind(WORLD_SITE_KINDS.FORTIFICATION) < ownCities.length + 2) {
        addBottleneck(WORLD_SITE_KINDS.FORTIFICATION, 96 * prof.fortification, '敌军逼近本土，急需构筑前线要塞阻滞攻势', true, true);
    }
    if (countKind(WORLD_SITE_KINDS.AMMO_DEPOT) < Math.max(1, Math.min(2, ownCities.length))) {
        const w = warEnemies.length > 0 ? 90 : 72;
        addBottleneck(WORLD_SITE_KINDS.AMMO_DEPOT, w * prof.logistics, '补足弹药军械储备，保障前线持续火力', true);
    }
    if (countKind(WORLD_SITE_KINDS.BARRACKS) < Math.max(1, Math.min(3, ownCities.length + (warEnemies.length > 0 ? 1 : 0)))) {
        const w = (ownTotals.regulars < 32 || warEnemies.length > 0) ? 86 : 64;
        addBottleneck(WORLD_SITE_KINDS.BARRACKS, w * (0.7 + prof.aggression * 0.35), '扩建征兵营，加速民兵转正与主力补员', true, true);
    }
    if ((housingCap > 0 && (ownTotals.civilian || 0) >= housingCap - 4) || countKind(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) < 2) {
        addBottleneck(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, 74 * prof.welfare, '扩容居民楼群，拉升人口自然增长与兵员池', false);
    }
    if (countKind(WORLD_SITE_KINDS.MATERIAL_WAREHOUSE) < Math.max(2, activeTowns + 1)) {
        addBottleneck(WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, 68 * prof.industry, '增建建材仓库，提升工人施工与抢修效率', false);
    }
    if (countKind(WORLD_SITE_KINDS.GRANARY) < Math.max(2, activeTowns)) {
        addBottleneck(WORLD_SITE_KINDS.GRANARY, 66 * (0.5 + prof.welfare * 0.5), '增建战备粮仓，放大农田交粮 GDP 收益', false);
    }
    if (heavyCount >= 6 && countKind(WORLD_SITE_KINDS.FUEL_DEPOT) < 1) {
        addBottleneck(WORLD_SITE_KINDS.FUEL_DEPOT, 65 * prof.logistics, '配套油料库以维系装甲与炮兵机动', false);
    }
    if (countKind(WORLD_SITE_KINDS.MILITARY_FACTORY) < (warEnemies.length > 0 ? 2 : 1) + (prof.aggression >= 1.3 ? 1 : 0)) {
        addBottleneck(WORLD_SITE_KINDS.MILITARY_FACTORY, (warEnemies.length > 0 ? 84 : 62) * (0.6 + prof.aggression * 0.4), '兴建兵工厂以量产重型坦克与自行火炮', false);
    }
    if (countKind(WORLD_SITE_KINDS.CIVILIAN_FACTORY) < (prof.industry >= 1.3 ? 2 : 1)) {
        addBottleneck(WORLD_SITE_KINDS.CIVILIAN_FACTORY, 67 * prof.industry, '新建民用工厂扩大财政税收与工业产出', false);
    }
    if (countKind(WORLD_SITE_KINDS.FORTIFICATION) < (prof.fortification >= 1.3 ? 3 : 1)) {
        addBottleneck(WORLD_SITE_KINDS.FORTIFICATION, 60 * prof.fortification, '在朝向强敌一侧山口要道构筑前沿工事锁死通道', true, true);
    }
    if (ownCities.length >= 1 && countKind(WORLD_SITE_KINDS.AIRBASE) < Math.max(1, Math.ceil(ownCities.length / 2))) {
        addBottleneck(WORLD_SITE_KINDS.AIRBASE, (warEnemies.length > 0 ? 78 : 66) * prof.logistics, '建设空军基地，解锁跑道起飞攻击无人机与重型空运', false);
    }
    const seaRaster = getBaseMapRaster(state?.campaignMap);
    const portLimit = stocks ? Math.min(3, activeTowns) : Math.max(2, Math.min(3, ownCities.length));
    if (seaRaster?.hasSea && countKind(WORLD_SITE_KINDS.NAVAL_BASE) < portLimit) {
        // 海岛缺原料仍需要港口。先挑能供料的城，缺料时保留需求并标记为暂不可建。
        const anchors = (ownAnchors.length ? ownAnchors : [primaryAnchor]).filter(([, , city]) =>
            !stocks || !city || stocks.get(city.regionId)?.portCount === 0);
        const ready = constructionSources(stocks, WORLD_SITE_KINDS.NAVAL_BASE, factionEraIndex);
        const viable = ([x, y]) => findCoastalOwnedBuildSpot(state, factionId, x, y);
        const coast = anchors.find(anchor => ready?.some(town => town.warehouses.includes(anchor[2])) && viable(anchor))
            ?? anchors.find(viable);
        if (coast) {
            addBottleneck(
                WORLD_SITE_KINDS.NAVAL_BASE,
                (countKind(WORLD_SITE_KINDS.NAVAL_BASE) === 0 ? 92 : 68) * prof.logistics,
                '在己方海岸修建海军军港与码头，派遣舰船开展跨海登陆、海运补给与海上贸易',
                false,
                false,
                coast[2],
            );
        }
    }
    if (countKind(WORLD_SITE_KINDS.MISSILE_SILO) < Math.max(1, Math.min(2, ownCities.length))) {
        addBottleneck(
            WORLD_SITE_KINDS.MISSILE_SILO,
            (warEnemies.length > 0 ? 94 : 74) * (0.65 + prof.aggression * 0.35),
            '兴建战略导弹发射阵地，构建远程精确导弹打击威慑能力',
            false,
            false,
        );
    }
    if (countKind(WORLD_SITE_KINDS.MOTOR_POOL) < Math.max(1, ownCities.length)) {
        const firstParking = countKind(WORLD_SITE_KINDS.MOTOR_POOL) === 0;
        const needsDispatch = firstParking && countKind(WORLD_SITE_KINDS.VEHICLE_FACTORY) > 0 && !homelandThreats.length;
        addBottleneck(
            WORLD_SITE_KINDS.MOTOR_POOL,
            needsDispatch ? 146 : (firstParking ? 84 : 62) * prof.logistics,
            '修建货运停车场或车马驿站，供车辆发车和就近停放',
            false,
        );
    }
    if (countKind(WORLD_SITE_KINDS.AA_MG_TURRET) < Math.max(1, ownCities.length)) {
        addBottleneck(WORLD_SITE_KINDS.AA_MG_TURRET, (warEnemies.length > 0 ? 80 : 62) * prof.fortification, '构筑防空机枪阵地，拦截低空无人机与来袭导弹', true, false);
    }
    if (countKind(WORLD_SITE_KINDS.AIR_DEFENSE_SITE) < Math.max(1, ownCities.length)) {
        addBottleneck(WORLD_SITE_KINDS.AIR_DEFENSE_SITE, (warEnemies.length > 0 ? 84 : 66) * prof.fortification, '部署防空导弹雷达阵地，中远程拦截敌方无人机与空降运输机', true, false);
    }

    // 4b. 逐城卫星城区基建蓝图：彻底解决「AI 只建一个光杆新省城、不配基础设施」问题！
    //     每座己方主城（尤其是新落成的边疆省城）独立评估周边 0.082 半径内的民生、农业、仓储、工业与防空配套缺口，
    //     对设施 <= 3 座的空壳新城给予高优先级 (+24) 基建拉升，促使其迅速长成繁荣完备的卫星城镇！
    for (let ci = 0; ci < ownCities.length; ci += 1) {
        const city = ownCities[ci];
        const localSites = ownSites.filter(
            (s) => s.id !== city.id
                && s.kind !== WORLD_SITE_KINDS.FARMLAND
                && Math.hypot(s.planeX - city.planeX, s.planeY - city.planeY) <= 0.085,
        );
        const localHas = (k) => localSites.some((s) => s.kind === k);
        const localConstructing = localSites.some((s) => s.status === 'constructing');
        if (localConstructing) continue;

        const isNewCity = !city.isCapital;
        const newCityBoost = isNewCity ? (localSites.length <= 2 ? 26 : (localSites.length <= 5 ? 16 : 6)) : 0;
        const cityTag = city.name || (isNewCity ? '新省城' : '首都');

        if (!localHas(WORLD_SITE_KINDS.FARMSTEAD)) {
            addBottleneck(WORLD_SITE_KINDS.FARMSTEAD, 72 + newCityBoost, `为${cityTag}配套农庄保障粮食与周边产值`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK)) {
            addBottleneck(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, 71 + newCityBoost, `为${cityTag}兴建居住社区拉升人口规模`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.MATERIAL_WAREHOUSE)) {
            addBottleneck(WORLD_SITE_KINDS.MATERIAL_WAREHOUSE, 69 + newCityBoost, `为${cityTag}配置建材仓库加速新城施工`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.GRANARY)) {
            addBottleneck(WORLD_SITE_KINDS.GRANARY, 66 + newCityBoost, `为${cityTag}新建粮仓承接周边农田交粮`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.BARRACKS)) {
            addBottleneck(WORLD_SITE_KINDS.BARRACKS, 68 + newCityBoost * 0.9, `为${cityTag}建立征兵营就地武装守备与新军`, true, true, city);
        }
        if (!localHas(WORLD_SITE_KINDS.FORTIFICATION)) {
            addBottleneck(WORLD_SITE_KINDS.FORTIFICATION, 65 + newCityBoost * 0.85, `在${cityTag}前沿修筑防御工事稳固新疆`, true, true, city);
        }
        if (!localHas(WORLD_SITE_KINDS.CIVILIAN_FACTORY)) {
            addBottleneck(WORLD_SITE_KINDS.CIVILIAN_FACTORY, 67 + newCityBoost * 0.85, `推动${cityTag}工业化，新建民用工厂扩大财政税收`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.MILITARY_FACTORY) && (isNewCity ? localSites.length >= 3 : true)) {
            addBottleneck(WORLD_SITE_KINDS.MILITARY_FACTORY, 64 + newCityBoost * 0.75, `在${cityTag}配套兵工厂就近生产重装备`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.SUPPLY_DEPOT) && isNewCity) {
            addBottleneck(WORLD_SITE_KINDS.SUPPLY_DEPOT, 62 + newCityBoost * 0.75, `在${cityTag}设立铁路/公路物流转运枢纽`, false, false, city);
        }
        if (!localHas(WORLD_SITE_KINDS.AIR_DEFENSE_SITE)) {
            addBottleneck(WORLD_SITE_KINDS.AIR_DEFENSE_SITE, 66 + newCityBoost * 0.8, `为${cityTag}部署区域防空导弹/高炮阵地`, true, false, city);
        }
        if (isNewCity && !localHas(WORLD_SITE_KINDS.AIRBASE) && countKind(WORLD_SITE_KINDS.AIRBASE) < Math.ceil(ownCities.length / 2)) {
            addBottleneck(WORLD_SITE_KINDS.AIRBASE, 63 + newCityBoost * 0.7, `在前沿省城${cityTag}修建空军基地，缩短无人机打击与空运航程`, false, false, city);
        }
        if (factionEraIndex >= 4 && !localHas(WORLD_SITE_KINDS.SERVER_NODE)) {
            addBottleneck(WORLD_SITE_KINDS.SERVER_NODE, 64 + newCityBoost * 0.7, `为${cityTag}接入硅基算力节点`, false, false, city);
        }
        if (factionEraIndex >= 4 && !localHas(WORLD_SITE_KINDS.MISSILE_SILO) && countKind(WORLD_SITE_KINDS.MISSILE_SILO) < 2) {
            addBottleneck(WORLD_SITE_KINDS.MISSILE_SILO, (warEnemies.length > 0 ? 76 : 62) + newCityBoost * 0.6, `为${cityTag}部署远程战略导弹阵地`, false, false, city);
        }
    }
    bottlenecks.sort((a, b) => b.score - a.score);
    const candidates = constructingCount < maxParallelBuilds ? bottlenecks
        : parallelIndustry && bottlenecks.filter(need => parallelIndustry.has(need));
    const suggestedBuild = includeConstruction && candidates
        ? chooseConstruction(state, factionId, factionEraIndex, candidates, sourcesByNeed,
            homelandThreats[0]?.pos ?? nearestRival?.nearestCityPos, sim, preferredBuildKinds)
        : null;

    // 5. 战略姿态与扩张性格参数（每种性格均具备真实扩疆动力，彻底消除「缩在老家不扩张」僵局！）
    const expansionTrait = Number(prof.expansion) || 1.35;
    const maxCitiesTarget = Math.max(5, Math.min(7, Math.round(3.6 + expansionTrait * 1.85)));
    const expandMinMoney = Math.max(380, Math.round(485 - (expansionTrait - 1.0) * 95));
    const suggestedCitySpot = (includeCitySpot && ownCities.length < maxCitiesTarget && money >= expandMinMoney - 40)
        ? findBestWildernessCitySpot(state, primaryAnchor[0], primaryAnchor[1], {
            rivalAnchors,
            originAnchors: ownAnchors,
            allCities: ctx.allCities,
            cacheFactionId: factionId,
        })
        : null;

    let posture = SANDBOX_POSTURES.ECONOMIC_BOOM;
    if (homelandThreats.some((t) => t.urgency === 'CRITICAL')) {
        posture = SANDBOX_POSTURES.HOMELAND_DEFENSE;
    } else if (homelandThreats.length > 0) {
        posture = ownPower >= (enemyWarPower || 10) * 0.85
            ? SANDBOX_POSTURES.COUNTER_ATTACK
            : SANDBOX_POSTURES.HOMELAND_DEFENSE;
    } else if (warEnemies.length > 0) {
        if (warPowerRatio >= offensiveThreshold && (ownTotals.regulars || 0) >= 12) {
            posture = SANDBOX_POSTURES.WAR_OFFENSE;
        } else if (warPowerRatio < recoveryThreshold || (ownTotals.regulars || 0) < 10) {
            posture = SANDBOX_POSTURES.RECOVERY;
        } else {
            posture = SANDBOX_POSTURES.COUNTER_ATTACK;
        }
    } else if (suggestedCitySpot && money >= expandMinMoney && (ownTotals.regulars || 0) >= 8) {
        posture = SANDBOX_POSTURES.EXPANSION;
    }

    // 6. 生成 1~3 条经过坐标校验的可执行高层建议指令（仅 LLM/参谋简报调用方需要，协调器传 includeDirectives: false 跳过冗余选址）
    const recommendedDirectives = [];
    if (includeDirectives && usesStrategicCommand(state)) {
        recommendedDirectives.push(...recommendStrategicObjectives(state, factionId, snap, {
            offensiveTarget: includeOffensiveDirectives && posture === SANDBOX_POSTURES.WAR_OFFENSE ? priorityTargets[0] : null,
            homelandThreats, suggestedCitySpot, suggestedBuild, expansion: posture === SANDBOX_POSTURES.EXPANSION,
            ownTotals, primaryAnchor, collectCivicRanking,
        }));
    } else if (includeDirectives) {
        const allowedConvoys = getAllowedConvoyModesForEra(factionEraIndex);
        const lowAmmoCorps = ownCorps.find((c) => (c.ammoRatio ?? 1) < 0.50 || (c.encircledRatio ?? 0) > 0.35);
        if (lowAmmoCorps) {
            recommendedDirectives.push({
                type: 'DISPATCH_LOGISTICS',
                corpsId: lowAmmoCorps.id,
                mode: ((lowAmmoCorps.encircledRatio ?? 0) > 0.35 && allowedConvoys.includes('air')) ? 'air' : 'auto',
                cargoScale: r2(Math.max(0.8, Math.min(2.0, (lowAmmoCorps.unitCount || 15) / 20))),
                reason: `前线${lowAmmoCorps.name}弹药告急(${Math.round((lowAmmoCorps.ammoRatio ?? 1) * 100)}%)，急派补给驰援`,
            });
        }

        if (homelandThreats.length > 0) {
            const topThreat = homelandThreats[0];
            recommendedDirectives.push({
                type: 'ASSAULT_SECTOR',
                target: topThreat.pos,
                forceRatio: topThreat.urgency === 'CRITICAL' ? 0.72 : 0.55,
                reason: `敌军逼近${topThreat.threatenedSiteName}，急调主力回防截击`,
            });
        } else if (includeOffensiveDirectives && posture === SANDBOX_POSTURES.WAR_OFFENSE && priorityTargets.length > 0) {
            const t0 = priorityTargets[0];
            recommendedDirectives.push({
                type: 'ASSAULT_SECTOR',
                target: t0.pos,
                siteId: t0.siteId,
                forceRatio: warPowerRatio >= 1.35 ? 0.55 : 0.65,
                reason: t0.reason,
            });
            if (!frontBudgets && warPowerRatio >= 1.35 && priorityTargets.length > 1 && (ownTotals.loose || 0) >= 18) {
                const t1 = priorityTargets.find((cand) => Math.hypot(cand.pos[0] - t0.pos[0], cand.pos[1] - t0.pos[1]) >= 0.065);
                if (t1) {
                    recommendedDirectives.push({
                        type: 'ASSAULT_SECTOR',
                        target: t1.pos,
                        siteId: t1.siteId,
                        forceRatio: 0.45,
                        reason: `兵力占优(${warPowerRatio}x)，发起双路钳击直取${t1.name}`,
                    });
                }
            }
        } else if (posture === SANDBOX_POSTURES.EXPANSION && suggestedCitySpot
            && cash >= FOUND_CITY_MONEY_COST + (suggestedBuild?.need.minCost ?? 0)) {
            recommendedDirectives.push({
                type: 'FOUND_CITY',
                target: suggestedCitySpot,
                reason: '派工兵向开阔肥沃荒野拓建边疆新主城',
            });
        }

        if (suggestedBuild && recommendedDirectives.length < 3) {
            const { need, spot } = suggestedBuild;
            recommendedDirectives.push({
                type: 'BUILD_AT_POINT',
                kind: need.kind,
                planeX: spot[0],
                planeY: spot[1],
                reason: need.reason,
            });
        }

        const hasGarrisonOrPatrol = ownCorps.some((c) => c.orderType === 'garrison' || c.orderType === 'patrol');
        if (recommendedDirectives.length === 0 && !hasGarrisonOrPatrol && nearestRival?.nearestCityPos && (ownTotals.loose || 0) >= 14) {
            const ax = primaryAnchor[0];
            const ay = primaryAnchor[1];
            const dx = nearestRival.nearestCityPos[0] - ax;
            const dy = nearestRival.nearestCityPos[1] - ay;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len;
            const uy = dy / len;
            const midX = ax + ux * Math.min(0.085, len * 0.34);
            const midY = ay + uy * Math.min(0.085, len * 0.34);
            const perpX = -uy * 0.048;
            const perpY = ux * 0.048;
            recommendedDirectives.push({
                type: 'GARRISON_FRONTLINE',
                from: [r4(midX - perpX), r4(midY - perpY)],
                to: [r4(midX + perpX), r4(midY + perpY)],
                forceRatio: 0.38,
                reason: `沿面向${nearestRival.name}方向展开常备警戒防线`,
            });
        }
    }

    return {
        factionId,
        eraIndex: factionEraIndex,
        eraId: getEraDefinition(factionEraIndex).id,
        eraLabelZh: getEraDefinition(factionEraIndex).zh,
        personality,
        posture,
        postureLabelZh: getPostureLabelZh(posture),
        ownPower,
        ownCitiesCount: ownCities.length,
        primaryAnchor: [r4(primaryAnchor[0]), r4(primaryAnchor[1])],
        constructingCount,
        money,
        housingCap,
        rivals,
        warEnemies,
        nearestRival,
        bestWarRatio,
        warPowerRatio,
        homelandThreats,
        priorityTargets: priorityTargets.slice(0, 6),
        bottlenecks: bottlenecks.slice(0, 8),
        suggestedBuild,
        suggestedCitySpot,
        maxCitiesTarget,
        expandMinMoney,
        recommendedDirectives: recommendedDirectives.slice(0, 3),
    };
}
