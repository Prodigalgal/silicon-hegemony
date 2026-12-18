import { AIR_ENTITY_TYPES, COMBAT_ENTITY_TYPES, NAVAL_ENTITY_TYPES, countIdleEntities } from './localPlannerWorld.js';
import { ENTITY_CATEGORIES, ENTITY_STATES, MISSION_TYPES } from '../../../game/totalWarSandboxSchema.js';
import { isAirFormation, isNavalFormation } from '../../../game/formations/formationCatalog.js';
import { getActiveTheaterAirControl, getActiveTheaterSeaControl, isAssaultMissionType } from '../../../game/missions/airNavalMission.js';
import {
    clamp01,
    inverseCurve,
    linearCurve,
    logisticCurve,
    scoreConsiderations,
} from '../../decisions/aiUtilityScoring.js';
import { getAdjacentTerritories } from '../../../game/mapUtils.js';
import { WAR_DECLARATION_TENSION_THRESHOLD, summarizeDiplomacy } from '../../../game/diplomacySystem.js';
import { getResourceShortageSeverity } from './localPlannerSupply.js';
import { RESOURCE_TYPES } from '../../../game/economyResourceCatalog.js';
import { isBorderTerritory } from './localPlannerCandidates.js';

/**
 * 以下 utility 评分函数取代旧的硬编码分数。
 *
 * 每个意图拆成若干考虑因素，各自用响应曲线映射到 0-1，再按性格加权组合。
 * 关键收益：同一个"进攻"决策在不同局势下会得到不同分数，
 * 因为边境压力、兵力优势、补给就绪、战损耐受是相互作用的。
 */
export function roundUtilityNumber(value) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.round(numeric * 1000) / 1000 : 0;
}

/**
 * 把效用明细压成可读的短摘要，供 UI 与调试输出。
 * 只保留权重最高的几项，避免刷屏。
 */
export function summarizeUtilityBreakdown(breakdown = []) {
    return [...breakdown]
        .sort((left, right) => right.weight - left.weight)
        .slice(0, 4)
        .map((item) => ({
            name: item.name,
            raw: roundUtilityNumber(item.raw),
            weight: roundUtilityNumber(item.weight),
            personalityWeight: roundUtilityNumber(item.personalityWeight),
        }));
}

/**
 * 读取当前战略承诺。用 aiMemories 承载，这样承诺能跨 tick 保留，
 * 也随存档一起持久化，无需新增状态根。
 */
export function resolveCurrentCommitment(factionId, gameState) {
    return gameState?.aiMemories?.[factionId]?.localPlannerCommitment ?? null;
}

/** 敌我兵力对比（1 表示势均力敌），用于进攻/防御判断。 */
function resolveFactionPowerRatio(gameState, factionId) {
    const own = countFactionCombatEntities(gameState, factionId);
    const rivalMax = Object.keys(gameState?.factions ?? {})
        .filter((otherId) => otherId !== factionId)
        .reduce((max, otherId) => Math.max(max, countFactionCombatEntities(gameState, otherId)), 0);

    if (rivalMax <= 0) {
        return own > 0 ? 2 : 0;
    }

    return own / rivalMax;
}

function countFactionCombatEntities(gameState, factionId) {
    return Object.values(gameState?.totalWarSandbox?.entities?.byId ?? {})
        .filter((entity) => (
            entity
            && entity.factionId === factionId
            && COMBAT_ENTITY_TYPES.has(entity.type)
            && entity.state !== ENTITY_STATES.DEAD
        ))
        .length;
}

/** 势力整体短缺压力：取所有自有 settlement 中最高短缺严重度。 */
function resolveFactionShortagePressure(gameState, factionId) {
    const summaries = Object.values(gameState?.totalWarSandbox?.economy?.bySettlementId ?? {})
        .filter((summary) => summary?.factionId === factionId);
    let maxSeverity = 0;
    summaries.forEach((summary) => {
        Object.values(summary?.shortages ?? {}).forEach((shortage) => {
            const severity = clamp01(shortage?.severity);
            if (severity > maxSeverity) {
                maxSeverity = severity;
            }
        });
    });
    return maxSeverity;
}

/** 势力控制的 avg satisfaction（0-1），民生与民粹性格关心它。 */
function resolveFactionSatisfaction(gameState, factionId) {
    const owned = Object.values(gameState?.territories ?? {})
        .filter((territory) => territory?.owner === factionId);
    if (owned.length === 0) {
        return 0.5;
    }

    const average = owned.reduce((sum, territory) => sum + (Number(territory.satisfaction) || 50), 0) / owned.length;
    return clamp01(average / 100);
}

/** 己方边境压力：邻接非己方地块数的归一化比例。 */
function resolveBorderPressure(gameState, factionId) {
    const owned = Object.values(gameState?.territories ?? {})
        .filter((territory) => territory?.owner === factionId);
    const totalBorders = owned.reduce((sum, territory) => {
        return sum + getAdjacentTerritories(territory.id)
            .filter((targetId) => gameState.territories?.[targetId]?.owner !== factionId)
            .length;
    }, 0);

    // 边境越多，越需要兼顾防御而非一味扩张。
    return clamp01(totalBorders / Math.max(1, owned.length * 2));
}

function countTargetMobileDefenders(gameState, factionId, territoryId) {
    const sandbox = gameState?.totalWarSandbox;
    return (sandbox?.entities?.byTerritoryId?.[territoryId] || [])
        .map((id) => sandbox?.entities?.byId?.[id])
        .filter((entity) => (
            entity
            && entity.factionId !== factionId
            && entity.state !== ENTITY_STATES.DEAD
            && (entity.hp ?? 1) > 0
            && !isAirFormation(entity)
            && !isNavalFormation(entity)
            && (entity.category === ENTITY_CATEGORIES.UNIT || entity.category === ENTITY_CATEGORIES.VEHICLE)
        ))
        .length;
}

/** 进攻效用：边境压力 × 兵力优势 × 补给就绪 × 风险耐受。 */
export function scoreAssaultUtility(factionId, gameState, intent, personality) {
    const source = gameState.territories?.[intent.sourceTerritories?.[0]];
    const target = gameState.territories?.[intent.targetTerritory];
    const idleCombatCount = source
        ? countIdleEntities(gameState, factionId, source.id, COMBAT_ENTITY_TYPES)
        : 0;
    const targetDefenderCount = countTargetMobileDefenders(gameState, factionId, intent.targetTerritory);
    const diplomacySummary = summarizeDiplomacy(gameState, factionId);
    const isAtWarTarget = Boolean(target?.owner && (diplomacySummary.atWarWith ?? []).includes(target.owner));
    const isUndefendedWarGap = isAtWarTarget && targetDefenderCount === 0;
    const rawPowerRatio = resolveFactionPowerRatio(gameState, factionId);
    const rawWarAlignment = resolveWarGoalAlignment(gameState, factionId, intent.targetTerritory);
    const rawBorderPressure = resolveBorderPressure(gameState, factionId);

    return scoreConsiderations([
        {
            // 有兵可派才谈得上进攻。1 兵即视为具备基本进攻能力（0.6），
            // 更多兵力只带来边际提升，避免"兵力少就完全不敢打"。
            name: 'availableForce',
            value: idleCombatCount <= 0 ? 0 : linearCurve(idleCombatCount, 0.5, 4) * 0.4 + 0.6,
            weight: 1.4,
        },
        {
            // 敌方空虚则更有把握；仅统计可作战单位/载具，不被民建工厂误导。
            name: 'targetWeakness',
            value: targetDefenderCount === 0 ? 1 : inverseCurve(targetDefenderCount, 6),
            weight: 1.0,
        },
        {
            // 己方整体军力占优时才倾向扩张；战时面对敌方空城缺口可直接果断长驱直入。
            name: 'powerAdvantage',
            value: isUndefendedWarGap
                ? Math.max(0.88, logisticCurve(rawPowerRatio, 0.9, 5))
                : logisticCurve(rawPowerRatio, 0.9, 5),
            weight: 1.2,
            personalityKey: 'aggression',
        },
        {
            // 补给短缺会显著压低进攻意愿。
            name: 'supplyReadiness',
            value: clamp01(1 - resolveFactionShortagePressure(gameState, factionId)),
            weight: 1.1,
            personalityKey: 'logistics',
        },
        {
            // 边境压力大时进攻既是扩张也是争夺主动。
            name: 'borderPressure',
            value: isUndefendedWarGap
                ? Math.max(0.75, linearCurve(rawBorderPressure, 0.1, 0.8))
                : linearCurve(rawBorderPressure, 0.1, 0.8),
            weight: 0.7,
        },
        {
            // 打中立地比打有主地更容易；处于交战且对面无守军时视为战机优先。
            name: 'targetIsEnemy',
            value: target?.owner ? (isUndefendedWarGap ? 0.96 : 0.8) : 1,
            weight: 0.5,
            personalityKey: 'riskTolerance',
        },
        {
            // 战争目标驱动的优先级：目标地块比随机边境更值得打。
            name: 'warGoalAlignment',
            value: isUndefendedWarGap ? Math.max(0.95, rawWarAlignment) : rawWarAlignment,
            weight: 1.0,
        },
        {
            // 已在交战的关系可以放心升级；处于停火窗口则压低意愿。
            name: 'diplomaticWindow',
            value: resolveDiplomaticWindowValue(gameState, factionId, target),
            weight: 0.6,
        },
    ], personality);
}

/**
 * 计算目标地块与当前战争目标的对齐度。
 * 命中目标地块得满分，同属交战国得中等分，其余按中立处理。
 */
function resolveWarGoalAlignment(gameState, factionId, targetTerritoryId) {
    const diplomacy = summarizeDiplomacy(gameState, factionId);
    const activeGoals = diplomacy.activeWarGoals ?? [];

    const matchedGoal = activeGoals.find((goal) => (
        (goal.targetTerritoryIds ?? []).includes(targetTerritoryId)
    ));
    if (matchedGoal) {
        return 1;
    }
    // 有战争目标但不匹配 → 轻微降低；完全没有战争目标时保持中性，
    // 避免"还没设目标"本身变成对进攻的惩罚，否则 AI 会迟迟不肯动手。
    if (activeGoals.length > 0) {
        return 0.6;
    }

    return 0.7;
}

/**
 * 外交窗口：交战国可放手进攻，停火期则收敛。
 * 无战争关系时给中性偏低值，暗示"需要先制造事端"。
 */
function resolveDiplomaticWindowValue(gameState, factionId, target) {
    if (!target?.owner) {
        return 1;
    }

    const relation = summarizeDiplomacy(gameState, factionId).relations
        .find((item) => item.factionId === target.owner);
    // 默认（和平且无紧张）保持中性偏高：外交只应当"抑制不宣而战"，
    // 不该让常规边境争夺变得不可行，否则会与既有玩法冲突。
    if (!relation) {
        return 0.85;
    }

    if (relation.state === 'war') {
        return 1;
    }
    if (relation.state === 'ceasefire') {
        return 0.2;
    }
    if (relation.state === 'tension') {
        // 紧张关系是最自然的开战前夜：给高于和平的加成，
        // 让"反复摩擦 → 开战"成为一条可理解、可预期的因果链。
        return Math.min(1, 0.9 + relation.tension / 1000);
    }

    return 0.8;
}

/**
 * 判断是否应当向目标势力正式宣战。
 *
 * 条件是紧张度已累积到阈值。这把"外交摩擦"转成"正式战争"，
 * 让 P7 的战争目标与胜负有了实际入口；和平且无摩擦时不会平白无故开战。
 */
export function shouldDeclareWarOnTarget(gameState, factionId, targetFactionId) {
    const relation = summarizeDiplomacy(gameState, factionId).relations
        .find((item) => item.factionId === targetFactionId);
    if (!relation) {
        return false;
    }

    return relation.state === 'tension' && relation.tension >= WAR_DECLARATION_TENSION_THRESHOLD;
}

/** 补给效用：短缺严重度 × 敌方威胁（被围困时补给更关键）。 */
export function scoreSupplyUtility(factionId, gameState, intent, personality) {
    const targetSettlement = Object.values(gameState.totalWarSandbox?.settlements?.byId ?? {})
        .find((settlement) => settlement.territoryId === intent.targetTerritory);
    const severity = targetSettlement
        ? getResourceShortageSeverity(gameState, targetSettlement, intent.resourceType)
        : 0;

    return scoreConsiderations([
        {
            name: 'shortageSeverity',
            value: linearCurve(severity, 0.05, 0.9),
            weight: 1.8,
        },
        {
            // 缺弹对防空/前线是硬伤，优先于一般短缺。
            name: 'criticalResource',
            value: intent.resourceType === RESOURCE_TYPES.AMMUNITION ? 0.9 : 0.6,
            weight: 0.8,
            personalityKey: 'logistics',
        },
        {
            // 后勤型指挥官更愿意先把链路铺好。
            name: 'logisticsDoctrine',
            value: 0.7,
            weight: 0.5,
            personalityKey: 'logistics',
        },
    ], personality);
}

/** 建设效用：按建筑类型区分性格倾向。 */
export function scoreBuildUtility(factionId, gameState, intent, personality) {
    const isBorder = isBorderTerritory(gameState, factionId, intent.territoryId);
    const buildingType = intent.buildingType;
    const personalityKeyByBuilding = {
        civilian_factory: 'industry',
        military_factory: 'aggression',
        fortification: 'fortification',
        supply_depot: 'logistics',
    };
    const buildingNeed = {
        civilian_factory: 0.8,
        supply_depot: 0.7,
        fortification: isBorder ? 0.85 : 0.4,
        military_factory: 0.6,
    }[buildingType] ?? 0.5;

    return scoreConsiderations([
        { name: 'buildingNeed', value: buildingNeed, weight: 1.4 },
        {
            name: 'doctrineFit',
            value: 0.75,
            weight: 1.3,
            personalityKey: personalityKeyByBuilding[buildingType] ?? 'industry',
        },
        {
            // 民生满意度低时，民粹型势力更该投资民用。
            name: 'welfarePressure',
            value: clamp01(1 - resolveFactionSatisfaction(gameState, factionId)),
            weight: buildingType === 'civilian_factory' ? 0.8 : 0.3,
            personalityKey: 'welfare',
        },
        {
            name: 'researchLeverage',
            value: buildingType === 'civilian_factory' ? 0.6 : 0.4,
            weight: 0.4,
            personalityKey: 'research',
        },
    ], personality);
}

/**
 * 侦察效用：只在"确实还没摸清边界"时才有价值。
 *
 * 早期版本给了固定高分，导致侦察在与有效进攻比较时不当胜出——
 * 那会让 AI 显得畏战、宁可反复侦查也不推进。现在改为依赖态势：
 * 已经侦察过的方向价值下降，军力充裕时更该进攻而非继续看。
 */
export function scoreReconUtility(factionId, gameState, intent, personality) {
    const faction = gameState.factions?.[factionId] ?? {};
    const scoutedCount = (faction.scouted_territories ?? []).length;
    const targetAlreadyScouted = (faction.scouted_territories ?? []).includes(intent.targetTerritory);
    const combatStrength = countFactionCombatEntities(gameState, factionId);

    return scoreConsiderations([
        {
            // 未侦察过的目标才有情报价值；已侦察过的重复侦察收益很低。
            name: 'intelGap',
            value: targetAlreadyScouted ? 0.15 : 0.8,
            weight: 1.2,
        },
        {
            // 谨慎型势力更重视情报，但不会因此放弃进攻机会。
            name: 'caution',
            value: 0.55,
            weight: 0.7,
            personalityKey: 'fortification',
        },
        {
            // 军力越充裕，越不该把资源耗在侦查上。
            name: 'forceAvailable',
            value: inverseCurve(combatStrength, 6),
            weight: 0.8,
        },
        {
            name: 'intelLeverage',
            value: scoutedCount === 0 ? 0.7 : 0.4,
            weight: 0.5,
            personalityKey: 'research',
        },
    ], personality);
}

/**
 * 集结效用：纯兜底，分数刻意压得很低。
 * 只有其它行动都不可行时才会被选中，避免势力频繁"原地集合"而不作为。
 */
export function scoreMusterUtility(factionId, gameState, intent, personality) {
    return scoreConsiderations([
        {
            name: 'idleFallback',
            value: 0.18,
            weight: 1.0,
        },
        {
            // 好战势力即便无事也倾向保持部队就绪。
            name: 'readinessDoctrine',
            value: 0.3,
            weight: 0.5,
            personalityKey: 'aggression',
        },
    ], personality);
}

/** 战时后方兵力前调效用：开战后把纵深空闲主力调往一线，避免主力呆在后方不动。 */
export function scoreRedeployUtility(factionId, gameState, intent, personality) {
    const targetCount = countIdleEntities(gameState, factionId, intent.targetTerritory, COMBAT_ENTITY_TYPES);
    const frontThinness = targetCount <= 1 ? 0.88 : 0.45;
    return scoreConsiderations([
        {
            name: 'frontlineThinness',
            value: frontThinness,
            weight: 1.4,
        },
        {
            name: 'wartimeUrgency',
            value: 0.78,
            weight: 1.1,
            personalityKey: 'aggression',
        },
        {
            name: 'maneuverLogistics',
            value: clamp01(1 - resolveFactionShortagePressure(gameState, factionId)),
            weight: 0.7,
            personalityKey: 'logistics',
        },
    ], personality);
}

/** 空军出击效用：有战机待命 × 前线激战或战略目标价值 × 无重复制空。 */
export function scoreAirSortieUtility(factionId, gameState, intent, personality) {
    const sourceId = intent.sourceTerritories?.[0];
    const targetId = intent.targetTerritory;
    const airIdle = sourceId ? countIdleEntities(gameState, factionId, sourceId, AIR_ENTITY_TYPES) : 0;
    const isSupportingGround = Object.values(gameState.totalWarSandbox?.missions?.byId ?? {}).some((m) => (
        m
        && m.factionId === factionId
        && isAssaultMissionType(m.type)
        && m.targetTerritoryId === targetId
        && (m.status === 'running' || m.status === 'preparing')
    ));
    const existingAir = getActiveTheaterAirControl(gameState, targetId);
    const target = gameState.territories?.[targetId];

    return scoreConsiderations([
        {
            name: 'availableAirWing',
            value: airIdle > 0 ? 0.92 : 0,
            weight: 1.4,
        },
        {
            name: 'groundSupportSynergy',
            value: isSupportingGround ? 0.98 : ((target?.factories || 0) > 0 ? 0.76 : 0.58),
            weight: 1.2,
            personalityKey: 'aggression',
        },
        {
            name: 'airspaceGap',
            value: existingAir?.factionId === factionId ? 0.32 : 0.9,
            weight: 1.0,
        },
        {
            name: 'fuelSupplyReadiness',
            value: clamp01(1 - resolveFactionShortagePressure(gameState, factionId)),
            weight: 0.6,
            personalityKey: 'logistics',
        },
    ], personality);
}

/** 海军行动效用：有舰队待命 × 敌港经济/岸防封锁收益 × 跨海护航准备。 */
export function scoreNavalOpUtility(factionId, gameState, intent, personality) {
    const sourceId = intent.sourceTerritories?.[0];
    const targetId = intent.targetTerritory;
    const fleetIdle = sourceId ? countIdleEntities(gameState, factionId, sourceId, NAVAL_ENTITY_TYPES) : 0;
    const target = gameState.territories?.[targetId];
    const existingSea = getActiveTheaterSeaControl(gameState, targetId);

    return scoreConsiderations([
        {
            name: 'availableFleet',
            value: fleetIdle > 0 ? 0.92 : 0,
            weight: 1.4,
        },
        {
            name: 'maritimeChokepoint',
            value: target?.owner ? clamp01(0.55 + (Number(target.money_yield) || 0) / 180) : 0.62,
            weight: 1.1,
            personalityKey: 'aggression',
        },
        {
            name: 'seaControlGap',
            value: existingSea?.factionId === factionId ? 0.25 : 0.9,
            weight: 1.0,
        },
    ], personality);
}

/** 两栖登陆效用：跨海桥头堡必要性 × 制海护航度 × 登陆守备虚实。 */
export function scoreAmphibiousUtility(factionId, gameState, intent, personality) {
    const sourceId = intent.sourceTerritories?.[0];
    const targetId = intent.targetTerritory;
    const idleCombat = sourceId ? countIdleEntities(gameState, factionId, sourceId, COMBAT_ENTITY_TYPES) : 0;
    const defenders = countTargetMobileDefenders(gameState, factionId, targetId);
    const seaCtrl = getActiveTheaterSeaControl(gameState, targetId);
    const hasEscort = seaCtrl?.factionId === factionId;
    const target = gameState.territories?.[targetId];

    return scoreConsiderations([
        {
            name: 'availableLandingForce',
            value: idleCombat > 0 ? (linearCurve(idleCombat, 0.5, 4) * 0.35 + 0.65) : 0,
            weight: 1.4,
        },
        {
            name: 'seaControlEscort',
            value: hasEscort ? 0.95 : (defenders === 0 ? 0.72 : 0.42),
            weight: 1.3,
            personalityKey: 'riskTolerance',
        },
        {
            name: 'beachheadWeakness',
            value: defenders === 0 ? 1.0 : inverseCurve(defenders, 5),
            weight: 1.1,
        },
        {
            name: 'diplomaticWindow',
            value: resolveDiplomaticWindowValue(gameState, factionId, target),
            weight: 0.7,
        },
    ], personality);
}
