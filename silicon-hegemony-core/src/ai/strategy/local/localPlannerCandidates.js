import {
    scoreAirSortieUtility,
    scoreAmphibiousUtility,
    scoreAssaultUtility,
    scoreBuildUtility,
    scoreMusterUtility,
    scoreNavalOpUtility,
    scoreReconUtility,
    scoreRedeployUtility,
    scoreSupplyUtility,
} from './localPlannerUtility.js';
import { getLocalPlannerCopy } from './localPlannerCopy.js';
import {
    DEFAULT_SUPPLY_CARGO_AMOUNT,
    getSupplyResourceName,
    selectSupplyShipment,
} from './localPlannerSupply.js';
import { COMMAND_INTENT_TYPES, ENTITY_CATEGORIES, ENTITY_STATES, MISSION_TYPES, VEHICLE_ENTITY_TYPES } from '../../../game/totalWarSandboxSchema.js';
import { summarizeDiplomacy } from '../../../game/diplomacySystem.js';
import { isAirFormation, isNavalFormation } from '../../../game/formations/formationCatalog.js';
import {
    AIR_MISSION_MODES,
    NAVAL_MISSION_MODES,
    computeTerritoryPlaneDistance,
    getActiveTheaterAirControl,
    getActiveTheaterSeaControl,
    isAssaultMissionType,
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    supportsAirMission,
    supportsNavalMission,
    territoryHasNavalBaseOrFleet,
} from '../../../game/missions/airNavalMission.js';
import {
    ACTIVE_MISSION_STATUSES,
    AIR_ENTITY_TYPES,
    BUILDER_ENTITY_TYPES,
    BUILDING_COST_BY_TYPE,
    COMBAT_ENTITY_TYPES,
    NAVAL_ENTITY_TYPES,
    RECON_ENTITY_TYPES,
    buildIntentId,
    countActiveMissions,
    countIdleEntities,
    countReadyEntitiesForMission,
    factionHasTechnology,
    getOwnedTerritories,
} from './localPlannerWorld.js';
import { getAdjacentTerritories } from '../../../game/mapUtils.js';
import { TECHNOLOGY_IDS } from '../../../game/technologyCatalog.js';

/**
 * 生成所有可执行候选意图并各自打分。
 * 仍然复用原有的 select*Intent 构造函数，只把"选哪个"交给效用评分，
 * 把改动限制在决策层，不触碰意图构造与合法性校验。
 */
export function countEnemyMobileDefenders(gameState, factionId, territoryId) {
    const sandbox = gameState?.totalWarSandbox;
    return (sandbox?.entities?.byTerritoryId?.[territoryId] || [])
        .map((entityId) => sandbox?.entities?.byId?.[entityId])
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

export function buildScoredIntentCandidates(factionId, gameState, options, personality) {
    const builders = [
        { id: 'supply', build: () => selectSupplyIntent(factionId, gameState, options), score: (intent) => scoreSupplyUtility(factionId, gameState, intent, personality) },
        { id: 'assault', build: () => selectAssaultIntent(factionId, gameState, options), score: (intent) => scoreAssaultUtility(factionId, gameState, intent, personality) },
        { id: 'amphibious', build: () => selectAmphibiousAssaultIntent(factionId, gameState, options), score: (intent) => scoreAmphibiousUtility(factionId, gameState, intent, personality) },
        { id: 'air_sortie', build: () => selectAirSortieIntent(factionId, gameState, options), score: (intent) => scoreAirSortieUtility(factionId, gameState, intent, personality) },
        { id: 'naval_op', build: () => selectNavalOpIntent(factionId, gameState, options), score: (intent) => scoreNavalOpUtility(factionId, gameState, intent, personality) },
        { id: 'build', build: () => selectBuildIntent(factionId, gameState, options), score: (intent) => scoreBuildUtility(factionId, gameState, intent, personality) },
        { id: 'redeploy', build: () => selectRedeployMoveIntent(factionId, gameState, options), score: (intent) => scoreRedeployUtility(factionId, gameState, intent, personality) },
        { id: 'recon', build: () => selectReconIntent(factionId, gameState, options), score: (intent) => scoreReconUtility(factionId, gameState, intent, personality) },
        { id: 'muster', build: () => selectMusterIntent(factionId, gameState, options), score: (intent) => scoreMusterUtility(factionId, gameState, intent, personality) },
    ];

    return builders
        .map((builder) => {
            const intent = builder.build();
            if (!intent) {
                return null;
            }

            const { score, breakdown } = builder.score(intent);
            if (!Number.isFinite(score) || score <= 0) {
                return null;
            }

            return { id: builder.id, intent, score, breakdown };
        })
        .filter(Boolean);
}

function selectSupplyIntent(factionId, gameState, options) {
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const shipment = selectSupplyShipment(gameState, factionId);
    if (!shipment) {
        return null;
    }
    const { target, source } = shipment;
    const amount = Math.max(1, Math.min(DEFAULT_SUPPLY_CARGO_AMOUNT, Math.floor(source.resourceAvailable)));
    return {
        type: COMMAND_INTENT_TYPES.SUPPLY,
        factionId,
        amount,
        createdBy: 'local_rules',
        entityPolicy: { count: 1, assignment: 'auto' },
        intentId: buildIntentId('local_supply', factionId, gameState),
        priority: Math.max(85, target.score),
        reason: copy.supplyReason(
            source.territory?.name ?? source.settlement.territoryId,
            target.territory?.name ?? target.settlement.territoryId,
            amount,
            getSupplyResourceName(target.resourceType, options.responseLanguage),
        ),
        resourceType: target.resourceType,
        sourceTerritories: [source.settlement.territoryId],
        targetTerritory: target.settlement.territoryId,
    };
}

function collectAssaultCandidates(factionId, gameState) {
    const atWarSet = new Set(summarizeDiplomacy(gameState, factionId)?.atWarWith ?? []);
    const activeAssaultTargets = new Set(
        Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
            .filter((m) => m && m.factionId === factionId && m.type === MISSION_TYPES.ASSAULT_TERRITORY && ACTIVE_MISSION_STATUSES.has(m.status))
            .map((m) => m.targetTerritoryId)
            .filter(Boolean),
    );
    return getOwnedTerritories(gameState, factionId)
        .filter((territory) => countIdleEntities(gameState, factionId, territory.id, COMBAT_ENTITY_TYPES) > 0)
        .flatMap((source) => getAdjacentTerritories(source.id)
            .map((targetId) => gameState.territories?.[targetId])
            .filter((target) => target && target.owner !== factionId)
            .map((target) => {
                const readyCount = countReadyEntitiesForMission(
                    gameState,
                    factionId,
                    source,
                    target,
                    MISSION_TYPES.ASSAULT_TERRITORY,
                    COMBAT_ENTITY_TYPES,
                );
                if (readyCount <= 0) return null;
                const defenderCount = countEnemyMobileDefenders(gameState, factionId, target.id);
                const isAtWarTarget = Boolean(target.owner && atWarSet.has(target.owner));
                return {
                    source,
                    target,
                    readyCount,
                    defenderCount,
                    isAtWarTarget,
                    alreadyAttacking: activeAssaultTargets.has(target.id),
                    score: scoreAssaultCandidate(gameState, factionId, source, target, {
                        atWarSet,
                        defenderCount,
                        alreadyAttacking: activeAssaultTargets.has(target.id),
                    }),
                };
            })
            .filter(Boolean))
        .sort((left, right) => right.score - left.score || left.target.id.localeCompare(right.target.id));
}

function selectAssaultIntent(factionId, gameState, options) {
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const candidates = collectAssaultCandidates(factionId, gameState);

    const candidate = candidates[0];
    if (!candidate) {
        return null;
    }

    const entityCount = candidate.defenderCount === 0
        ? Math.min(2, candidate.readyCount)
        : Math.min(3, candidate.readyCount);
    return {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId,
        createdBy: 'local_rules',
        sourceTerritories: [candidate.source.id],
        targetTerritory: candidate.target.id,
        entityPolicy: { count: entityCount, assignment: 'auto' },
        priority: candidate.score,
        intentId: buildIntentId('local_assault', factionId, gameState),
        reason: copy.assaultReason(candidate.source.name ?? candidate.source.id, candidate.target.name ?? candidate.target.id),
    };
}

export function selectSecondaryWartimeAssaultIntent(factionId, gameState, options, primaryIntent) {
    if (!primaryIntent || primaryIntent.type !== COMMAND_INTENT_TYPES.ASSAULT) {
        return null;
    }
    const faction = gameState?.factions?.[factionId];
    if (!faction || (faction.actionPoints ?? 0) < 2) {
        return null;
    }
    const queueCap = faction.commandQueueCap ?? 4;
    if (queueCap - countActiveMissions(gameState, factionId) < 2) {
        return null;
    }
    const primarySource = primaryIntent.sourceTerritories?.[0];
    const primaryTarget = primaryIntent.targetTerritory;
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const secondary = collectAssaultCandidates(factionId, gameState)
        .find((cand) => (
            cand.isAtWarTarget
            && !cand.alreadyAttacking
            && cand.source.id !== primarySource
            && cand.target.id !== primaryTarget
            && cand.defenderCount <= cand.readyCount
        ));
    if (!secondary) {
        return null;
    }

    const entityCount = secondary.defenderCount === 0
        ? Math.min(2, secondary.readyCount)
        : Math.min(3, secondary.readyCount);
    return {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId,
        createdBy: 'local_rules',
        sourceTerritories: [secondary.source.id],
        targetTerritory: secondary.target.id,
        entityPolicy: { count: entityCount, assignment: 'auto' },
        priority: Math.max(1, secondary.score - 4),
        intentId: buildIntentId('local_assault_2', factionId, gameState),
        reason: copy.assaultReason(secondary.source.name ?? secondary.source.id, secondary.target.name ?? secondary.target.id),
    };
}

function selectRedeployMoveIntent(factionId, gameState, options) {
    const atWarSet = new Set(summarizeDiplomacy(gameState, factionId)?.atWarWith ?? []);
    if (atWarSet.size === 0) {
        return null;
    }
    const ownedList = getOwnedTerritories(gameState, factionId);
    const ownedIds = new Set(ownedList.map((item) => item.id));
    if (ownedList.length < 2) {
        return null;
    }

    // 标出所有直接面对交战敌国的一线地块，并从一线出发做 BFS 求出后方地块到前线的最短友好下一跳。
    const distFromFront = new Map();
    const nextHopToFront = new Map();
    const queue = [];
    for (const territory of ownedList) {
        const facesWarEnemy = getAdjacentTerritories(territory.id)
            .some((adjId) => {
                const adjOwner = gameState.territories?.[adjId]?.owner;
                return adjOwner && atWarSet.has(adjOwner);
            });
        if (facesWarEnemy) {
            distFromFront.set(territory.id, 0);
            queue.push(territory.id);
        }
    }
    if (queue.length === 0) {
        return null;
    }

    let head = 0;
    while (head < queue.length) {
        const curId = queue[head++];
        const curDist = distFromFront.get(curId);
        for (const adjId of getAdjacentTerritories(curId)) {
            if (!ownedIds.has(adjId) || distFromFront.has(adjId)) continue;
            distFromFront.set(adjId, curDist + 1);
            nextHopToFront.set(adjId, curId);
            queue.push(adjId);
        }
    }

    const rearSources = ownedList
        .filter((territory) => (distFromFront.get(territory.id) ?? 0) >= 1)
        .filter((territory) => countIdleEntities(gameState, factionId, territory.id, COMBAT_ENTITY_TYPES) > 0)
        .sort((left, right) => (distFromFront.get(left.id) ?? 99) - (distFromFront.get(right.id) ?? 99));

    for (const source of rearSources) {
        const nextStepId = nextHopToFront.get(source.id);
        const target = nextStepId ? gameState.territories?.[nextStepId] : null;
        if (!target || target.owner !== factionId) continue;
        const readyCount = countReadyEntitiesForMission(
            gameState,
            factionId,
            source,
            target,
            MISSION_TYPES.MOVE_TO_TERRITORY,
            COMBAT_ENTITY_TYPES,
        );
        if (readyCount <= 0) continue;
        const copy = getLocalPlannerCopy(options.responseLanguage);
        return {
            type: COMMAND_INTENT_TYPES.MOVE,
            factionId,
            createdBy: 'local_rules',
            sourceTerritories: [source.id],
            targetTerritory: target.id,
            entityPolicy: { count: Math.min(2, readyCount), assignment: 'auto' },
            priority: 64,
            intentId: buildIntentId('local_redeploy', factionId, gameState),
            reason: copy.redeployReason(source.name ?? source.id, target.name ?? target.id),
        };
    }

    return null;
}

function selectBuildIntent(factionId, gameState, options) {
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const faction = gameState.factions[factionId];
    const isCampaign = Boolean(gameState?.campaignMap);
    const candidates = getOwnedTerritories(gameState, factionId)
        .filter((territory) => isCampaign || countIdleEntities(gameState, factionId, territory.id, BUILDER_ENTITY_TYPES) > 0)
        .map((territory) => {
            const buildingType = selectNeededBuildingType(gameState, factionId, territory);
            if (!buildingType) {
                return null;
            }
            const cost = BUILDING_COST_BY_TYPE[buildingType] ?? 0;
            if ((faction.money ?? 0) < cost) {
                return null;
            }
            return {
                territory,
                buildingType,
                score: scoreBuildCandidate(gameState, factionId, territory, buildingType),
            };
        })
        .filter(Boolean)
        .sort((left, right) => right.score - left.score || left.territory.id.localeCompare(right.territory.id));

    const candidate = candidates[0];
    if (!candidate) {
        return null;
    }

    return {
        type: COMMAND_INTENT_TYPES.BUILD,
        factionId,
        createdBy: 'local_rules',
        territoryId: candidate.territory.id,
        buildingType: candidate.buildingType,
        priority: candidate.score,
        intentId: buildIntentId('local_build', factionId, gameState),
        reason: copy.buildReason(candidate.territory.name ?? candidate.territory.id, candidate.buildingType),
    };
}

function selectReconIntent(factionId, gameState, options) {
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const isCampaign = Boolean(gameState?.campaignMap);
    const scoutedSet = new Set(gameState.factions?.[factionId]?.scouted_territories ?? []);
    const activeReconTargets = new Set(
        Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
            .filter((m) => m && m.factionId === factionId && m.type === MISSION_TYPES.RECON && ACTIVE_MISSION_STATUSES.has(m.status))
            .map((m) => m.targetTerritoryId)
            .filter(Boolean),
    );
    const candidate = getOwnedTerritories(gameState, factionId)
        .filter((territory) => isCampaign || countIdleEntities(gameState, factionId, territory.id, RECON_ENTITY_TYPES) > 0)
        .flatMap((source) => getAdjacentTerritories(source.id)
            .map((targetId) => gameState.territories?.[targetId])
            .filter((target) => (
                target
                && target.owner
                && target.owner !== factionId
                && !scoutedSet.has(target.id)
                && !activeReconTargets.has(target.id)
            ))
            .map((target) => ({ source, target })))
        .sort((left, right) => left.target.id.localeCompare(right.target.id))[0];

    if (!candidate) {
        return null;
    }

    return {
        type: COMMAND_INTENT_TYPES.RECON,
        factionId,
        createdBy: 'local_rules',
        sourceTerritories: [candidate.source.id],
        targetTerritory: candidate.target.id,
        entityPolicy: { count: 1, assignment: 'auto' },
        priority: 45,
        intentId: buildIntentId('local_recon', factionId, gameState),
        reason: copy.reconReason(candidate.source.name ?? candidate.source.id, candidate.target.name ?? candidate.target.id),
    };
}

function selectMusterIntent(factionId, gameState, options) {
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const source = getOwnedTerritories(gameState, factionId)
        .find((territory) => countIdleEntities(gameState, factionId, territory.id, COMBAT_ENTITY_TYPES) > 0);
    if (!source) {
        return null;
    }

    return {
        type: COMMAND_INTENT_TYPES.MUSTER,
        factionId,
        createdBy: 'local_rules',
        entityPolicy: { count: 1, assignment: 'auto' },
        priority: 20,
        intentId: buildIntentId('local_muster', factionId, gameState),
        reason: copy.musterReason(source.name ?? source.id),
    };
}

function selectNeededBuildingType(gameState, factionId, territory) {
    const isBorder = getAdjacentTerritories(territory.id)
        .some((targetId) => gameState.territories?.[targetId]?.owner !== factionId);

    if ((territory.civilian_factories ?? 0) < 2) {
        return 'civilian_factory';
    }
    if ((territory.supply_depots ?? 0) < 1) {
        return 'supply_depot';
    }
    if (isBorder && (territory.fort_level ?? 0) < 1) {
        return 'fortification';
    }
    if ((territory.factories ?? 0) < 1) {
        return 'military_factory';
    }
    return null;
}

export function isBorderTerritory(gameState, factionId, territoryId) {
    return getAdjacentTerritories(territoryId)
        .some((targetId) => gameState?.territories?.[targetId]?.owner !== factionId);
}

function scoreAssaultCandidate(gameState, factionId, source, target, { atWarSet = null, defenderCount = null, alreadyAttacking = false } = {}) {
    const idleCombatCount = countIdleEntities(gameState, factionId, source.id, COMBAT_ENTITY_TYPES);
    const targetDefenders = defenderCount ?? countEnemyMobileDefenders(gameState, factionId, target.id);
    const isAtWarTarget = Boolean(target.owner && atWarSet?.has(target.owner));
    const targetIsEnemy = target.owner ? 1 : 0;
    const emptyWarGapBonus = isAtWarTarget && targetDefenders === 0 ? 30 : 0;
    const wartimeAdvantageBonus = isAtWarTarget && targetDefenders <= idleCombatCount ? 14 : 0;
    const duplicatePenalty = alreadyAttacking ? 18 : 0;
    return 70
        + targetIsEnemy * 20
        + emptyWarGapBonus
        + wartimeAdvantageBonus
        + Math.min(10, idleCombatCount * 3)
        - Math.min(18, targetDefenders * 4)
        - duplicatePenalty;
}

function scoreBuildCandidate(gameState, factionId, territory, buildingType) {
    const isBorder = getAdjacentTerritories(territory.id)
        .some((targetId) => gameState.territories?.[targetId]?.owner !== factionId);
    const faction = gameState.factions?.[factionId];
    const logisticsBonus = factionHasTechnology(faction, TECHNOLOGY_IDS.AUTOMATED_LOGISTICS) && buildingType === 'supply_depot' ? 8 : 0;
    const airDefenseBonus = factionHasTechnology(faction, TECHNOLOGY_IDS.INTEGRATED_AIR_DEFENSE) && buildingType === 'fortification' && isBorder ? 6 : 0;
    const smartGridBonus = factionHasTechnology(faction, TECHNOLOGY_IDS.SMART_GRID) && buildingType === 'civilian_factory' ? 3 : 0;
    const buildingWeight = {
        civilian_factory: 65,
        supply_depot: 56,
        fortification: isBorder ? 62 : 38,
        military_factory: 52,
    }[buildingType] ?? 40;

    return buildingWeight + logisticsBonus + airDefenseBonus + smartGridBonus + Math.min(10, Math.floor((territory.money_yield ?? 0) / 40));
}

function selectAirSortieIntent(factionId, gameState, options) {
    const atWarSet = new Set(summarizeDiplomacy(gameState, factionId)?.atWarWith ?? []);
    if (atWarSet.size === 0) return null;
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const activeAirTargets = new Set(
        Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
            .filter((m) => m && m.factionId === factionId && m.type === MISSION_TYPES.AIR_SORTIE && ACTIVE_MISSION_STATUSES.has(m.status))
            .map((m) => m.targetTerritoryId)
            .filter(Boolean),
    );
    const activeContestedTargets = new Set(
        Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
            .filter((m) => m && m.factionId === factionId && isAssaultMissionType(m.type) && ACTIVE_MISSION_STATUSES.has(m.status))
            .map((m) => m.targetTerritoryId)
            .filter(Boolean),
    );

    const sources = getOwnedTerritories(gameState, factionId)
        .filter((t) => countIdleEntities(gameState, factionId, t.id, AIR_ENTITY_TYPES) > 0);
    if (sources.length === 0) return null;

    const enemyTerritories = Object.values(gameState.territories ?? {})
        .filter((t) => t && t.owner && atWarSet.has(t.owner) && !activeAirTargets.has(t.id));

    let best = null;
    for (const source of sources) {
        const hasBomber = countIdleEntities(gameState, factionId, source.id, new Set([VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT])) > 0;
        for (const target of enemyTerritories) {
            if (!isWithinAirRange(gameState, source.id, target.id)) continue;
            const activeAir = getActiveTheaterAirControl(gameState, target.id);
            const isFront = activeContestedTargets.has(target.id)
                || getAdjacentTerritories(target.id).some((nb) => gameState.territories?.[nb]?.owner === factionId);
            const preferredMode = isFront
                ? (hasBomber ? AIR_MISSION_MODES.CAS : AIR_MISSION_MODES.AIR_SUPERIORITY)
                : (hasBomber && (target.factories || 0) > 0 ? AIR_MISSION_MODES.STRATEGIC_BOMBING : AIR_MISSION_MODES.AIR_SUPERIORITY);
            const fallbackMode = preferredMode === AIR_MISSION_MODES.CAS ? AIR_MISSION_MODES.AIR_SUPERIORITY : AIR_MISSION_MODES.CAS;
            const airMission = [preferredMode, fallbackMode].find((mode) => countReadyEntitiesForMission(
                gameState, factionId, source, target, MISSION_TYPES.AIR_SORTIE, AIR_ENTITY_TYPES,
                (formation) => supportsAirMission(formation, mode) && isWithinAirRange(gameState, source.id, target.id, formation),
            ) > 0);
            if (!airMission) continue;
            if (activeAir?.factionId === factionId && airMission !== AIR_MISSION_MODES.STRATEGIC_BOMBING && activeAir.mission === airMission) {
                continue;
            }
            const score = (isFront ? 30 : 12)
                + (activeContestedTargets.has(target.id) ? 24 : 0)
                + ((target.factories || 0) * 6)
                + (!activeAir ? 12 : 0)
                - computeTerritoryPlaneDistance(gameState, source.id, target.id) * 18;
            if (!best || score > best.score) {
                best = { source, target, airMission, score };
            }
        }
    }

    if (!best) return null;
    return {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE,
        factionId,
        createdBy: 'local_rules',
        sourceTerritories: [best.source.id],
        targetTerritory: best.target.id,
        airMission: best.airMission,
        entityPolicy: { count: 1, assignment: 'auto' },
        priority: 76,
        intentId: buildIntentId('local_air_sortie', factionId, gameState),
        reason: copy.airSortieReason(best.source.name ?? best.source.id, best.target.name ?? best.target.id, best.airMission),
    };
}

function selectNavalOpIntent(factionId, gameState, options) {
    const atWarSet = new Set(summarizeDiplomacy(gameState, factionId)?.atWarWith ?? []);
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const activeNavalTargets = new Set(
        Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
            .filter((m) => m && m.factionId === factionId && m.type === MISSION_TYPES.NAVAL_OPERATION && ACTIVE_MISSION_STATUSES.has(m.status))
            .map((m) => m.targetTerritoryId)
            .filter(Boolean),
    );
    const sources = getOwnedTerritories(gameState, factionId)
        .filter((t) => isTerritoryCoastal(gameState, t.id) && countIdleEntities(gameState, factionId, t.id, NAVAL_ENTITY_TYPES) > 0);
    if (sources.length === 0) return null;

    const coastalTargets = Object.values(gameState.territories ?? {})
        .filter((t) => t && t.owner !== factionId && isTerritoryCoastal(gameState, t.id) && !activeNavalTargets.has(t.id));

    let best = null;
    for (const source of sources) {
        for (const target of coastalTargets) {
            if (!isWithinNavalRange(gameState, source.id, target.id)) continue;
            const isAtWarTarget = Boolean(target.owner && atWarSet.has(target.owner));
            // 非交战时不随意向他国发军事封锁，仅在战时封锁敌港或抢中立沿海制海权
            if (target.owner && !isAtWarTarget) continue;
            const seaCtrl = getActiveTheaterSeaControl(gameState, target.id);
            if (seaCtrl?.factionId === factionId) continue;

            const modes = !target.owner
                ? [NAVAL_MISSION_MODES.SEA_CONTROL]
                : ((target.fort_level || 0) >= 1
                    ? [NAVAL_MISSION_MODES.SHORE_BOMBARDMENT, NAVAL_MISSION_MODES.BLOCKADE]
                    : [NAVAL_MISSION_MODES.BLOCKADE]);
            const navalMission = modes.find((mode) => countReadyEntitiesForMission(
                gameState, factionId, source, target, MISSION_TYPES.NAVAL_OPERATION, NAVAL_ENTITY_TYPES,
                (formation) => supportsNavalMission(formation, mode),
            ) > 0);
            if (!navalMission) continue;
            const score = (isAtWarTarget ? 32 : 16)
                + ((target.money_yield || 0) * 0.15)
                + ((target.fort_level || 0) * 5)
                - computeTerritoryPlaneDistance(gameState, source.id, target.id) * 16;
            if (!best || score > best.score) {
                best = { source, target, navalMission, score };
            }
        }
    }

    if (!best) return null;
    return {
        type: COMMAND_INTENT_TYPES.NAVAL_OP,
        factionId,
        createdBy: 'local_rules',
        sourceTerritories: [best.source.id],
        targetTerritory: best.target.id,
        navalMission: best.navalMission,
        entityPolicy: { count: 1, assignment: 'auto' },
        priority: 74,
        intentId: buildIntentId('local_naval_op', factionId, gameState),
        reason: copy.navalOpReason(best.source.name ?? best.source.id, best.target.name ?? best.target.id, best.navalMission),
    };
}

function selectAmphibiousAssaultIntent(factionId, gameState, options) {
    const atWarSet = new Set(summarizeDiplomacy(gameState, factionId)?.atWarWith ?? []);
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const activeTargets = new Set(
        Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
            .filter((m) => m && m.factionId === factionId && isAssaultMissionType(m.type) && ACTIVE_MISSION_STATUSES.has(m.status))
            .map((m) => m.targetTerritoryId)
            .filter(Boolean),
    );
    const coastalSources = getOwnedTerritories(gameState, factionId)
        .filter((t) => territoryHasNavalBaseOrFleet(gameState, factionId, t.id) && countIdleEntities(gameState, factionId, t.id, COMBAT_ENTITY_TYPES) > 0);
    if (coastalSources.length === 0) return null;

    const allCoastalTargets = Object.values(gameState.territories ?? {})
        .filter((t) => t && t.owner !== factionId && isTerritoryCoastal(gameState, t.id) && !activeTargets.has(t.id));

    let best = null;
    for (const source of coastalSources) {
        const landAdjacentSet = new Set(getAdjacentTerritories(source.id));
        for (const target of allCoastalTargets) {
            if (landAdjacentSet.has(target.id)) continue; // 陆邻优先走陆路 ASSAULT
            if (!isWithinAmphibiousRange(gameState, source.id, target.id)) continue;
            const ready = countReadyEntitiesForMission(gameState, factionId, source, target, MISSION_TYPES.AMPHIBIOUS_ASSAULT, COMBAT_ENTITY_TYPES);
            if (ready <= 0) continue;

            const defenders = countEnemyMobileDefenders(gameState, factionId, target.id);
            const seaCtrl = getActiveTheaterSeaControl(gameState, target.id);
            const hasSeaControl = seaCtrl?.factionId === factionId;
            const enemySeaControl = Boolean(target.owner && seaCtrl?.factionId === target.owner);
            const isAtWarTarget = Boolean(target.owner && atWarSet.has(target.owner));
            // 敌方握有制海权且无我方护航时暂不送人头；优先打无主海岛或我方已掌控海域的交战目标
            if (target.owner && !isAtWarTarget) continue;
            if (enemySeaControl && defenders > 0) continue;

            const score = (hasSeaControl ? 28 : 0)
                + (defenders === 0 ? 26 : -defenders * 6)
                + (isAtWarTarget ? 18 : 10)
                - computeTerritoryPlaneDistance(gameState, source.id, target.id) * 20;
            if (!best || score > best.score) {
                best = { source, target, ready, score, hasSeaControl, defenders };
            }
        }
    }

    if (!best) return null;
    const entityCount = best.defenders === 0 ? Math.min(2, best.ready) : Math.min(3, best.ready);
    return {
        type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        factionId,
        createdBy: 'local_rules',
        sourceTerritories: [best.source.id],
        targetTerritory: best.target.id,
        entityPolicy: { count: entityCount, assignment: 'auto' },
        priority: 75,
        intentId: buildIntentId('local_amphibious', factionId, gameState),
        reason: copy.amphibiousReason(best.source.name ?? best.source.id, best.target.name ?? best.target.id),
    };
}
