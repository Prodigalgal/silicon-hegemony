import { buildAssaultDiagnosticCandidates } from './gameLoopTestScenarios.js';
import { buildStrategicStrikeDiagnosticCandidates } from './gameDiagnostics.js';
import { RESOURCE_TYPES } from '../game/economyResourceCatalog.js';
import { summarizeEconomyState } from '../game/economyResourceSystem.js';
import { summarizeSupplyLogisticsState } from '../game/supplyLogisticsSystem.js';
import { summarizeTechnologyState } from '../game/technologySystem.js';
import { CIVILIAN_JOB_STATUSES, MISSION_STATUSES } from '../game/totalWarSandboxSchema.js';
import { CANONICAL_WAR_GOAL_TYPES, summarizeDiplomacy, summarizeGlobalWars } from '../game/diplomacySystem.js';
import { getAdjacentTerritories } from '../game/mapUtils.js';

export function serializeGameLoopDiagnostics(latestGameData, reduxState) {
    const operations = latestGameData?.operations ?? {};
    const jobs = latestGameData?.jobs ?? {};
    const missions = latestGameData?.totalWarSandbox?.missions?.byId ?? {};
    const settlements = latestGameData?.totalWarSandbox?.settlements?.byId ?? {};
    const agents = latestGameData?.totalWarSandbox?.agents?.byId ?? {};
    const civilianJobs = latestGameData?.totalWarSandbox?.civilianJobs?.byId ?? {};
    const civilianEvents = latestGameData?.totalWarSandbox?.civilianEvents?.recent ?? [];
    const combatEvents = latestGameData?.totalWarSandbox?.combatEvents?.recent ?? [];
    const operationValues = Object.values(operations);
    const jobValues = Object.values(jobs);
    const missionValues = Object.values(missions);
    const latestAiDecisionRecords = buildLatestAiDecisionRecordDiagnostics(latestGameData, reduxState?.room?.isOnline === false);
    const assaultCandidates = buildAssaultDiagnosticCandidates(latestGameData);
    const movementCandidates = buildMovementDiagnosticCandidates(latestGameData);
    const strategicStrikeCandidates = buildStrategicStrikeDiagnosticCandidates(latestGameData);
    const latestBattleReports = buildLatestBattleReportDiagnostics(latestGameData);
    const economySummary = summarizeEconomyState(latestGameData?.totalWarSandbox);
    const supplyLogisticsSummary = summarizeSupplyLogisticsState(latestGameData?.totalWarSandbox);
    const interceptorResupplyDiagnostics = buildInterceptorResupplyDiagnostics(latestGameData);
    const technologySummary = summarizeTechnologyState(latestGameData?.factions);
    const placement = reduxState?.game?.game?.lastSandboxFeedback ?? latestGameData?.lastSandboxFeedback;
    const ownToolOutcome = placement?.civicPlacement && (!reduxState?.room?.isOnline
        || (placement.factionId && placement.factionId === reduxState.room.myFactionId))
        ? { ok: Boolean(placement.ok), action:placement.action, mode:placement.placementMode,
            count: placement.count ?? 0, cost: placement.cost ?? 0,
            constructionStatus:placement.constructionStatus ?? null,
            occurredAtMs:placement.occurredAtMs ?? null,
            summary:placement.summary ?? placement.error ?? null }
        : null;

    return JSON.stringify({
        latestCivicSandboxToolOutcome: ownToolOutcome,
        gameStatus: latestGameData?.gameStatus,
        simulationTimeMs: latestGameData?.simulationTimeMs,
        simulationSpeed: latestGameData?.simulationSpeed,
        isPaused: latestGameData?.isPaused,
        playableTerritoryCount: latestGameData?.playableTerritoryIds?.length,
        mapDisplayTerritoryCount: latestGameData?.mapDisplayTerritoryIds?.length,
        winner: latestGameData?.winner?.id ?? null,
        startLocationConfig: latestGameData?.startLocationConfig,
        startView: latestGameData?.startView,
        territoryCount: Object.keys(latestGameData?.territories ?? {}).length,
        aiStates: latestGameData?.aiStates,
        latestAiDecisionRecords,
        operationCounts: {
            total: operationValues.length,
            running: operationValues.filter((operation) => operation.status === 'running').length,
            queued: operationValues.filter((operation) => operation.status === 'queued').length,
            completed: operationValues.filter((operation) => operation.status === 'completed').length,
            failed: operationValues.filter((operation) => operation.status === 'failed').length,
            archived: latestGameData?.realtime?.operationArchives?.length ?? 0,
        },
        jobCounts: {
            total: jobValues.length,
            running: jobValues.filter((job) => job.status === 'running').length,
            queued: jobValues.filter((job) => job.status === 'queued').length,
            completed: jobValues.filter((job) => job.status === 'completed').length,
            failed: jobValues.filter((job) => job.status === 'failed').length,
            archived: latestGameData?.realtime?.jobArchives?.length ?? 0,
        },
        missionCounts: {
            total: missionValues.length,
            active: missionValues.filter((mission) => [
                MISSION_STATUSES.QUEUED,
                MISSION_STATUSES.PREPARING,
                MISSION_STATUSES.RUNNING,
                MISSION_STATUSES.PAUSED,
            ].includes(mission.status)).length,
            running: missionValues.filter((mission) => [
                MISSION_STATUSES.PREPARING,
                MISSION_STATUSES.RUNNING,
            ].includes(mission.status)).length,
            queued: missionValues.filter((mission) => [
                MISSION_STATUSES.QUEUED,
                MISSION_STATUSES.PAUSED,
            ].includes(mission.status)).length,
            completed: missionValues.filter((mission) => mission.status === MISSION_STATUSES.COMPLETED).length,
            failed: missionValues.filter((mission) => mission.status === MISSION_STATUSES.FAILED).length,
            cancelled: missionValues.filter((mission) => mission.status === MISSION_STATUSES.CANCELLED).length,
        },
        missionDiagnostics: missionValues
            .filter((mission) => mission?.id)
            .sort((left, right) => left.id.localeCompare(right.id))
            .slice(0, 48)
            .map((mission) => ({
                assignedEntityIds: mission.assignedEntityIds || [],
                battleReport: mission.metadata?.battleReport
                    ? {
                        ammunitionReadiness: mission.metadata.battleReport.ammunitionReadiness ?? null,
                        areaAirDefense: mission.metadata.battleReport.areaAirDefense ?? null,
                        combatEventIds: mission.metadata.battleReport.combatEventIds || [],
                        computeReadiness: mission.metadata.battleReport.computeReadiness ?? null,
                        damageDealt: mission.metadata.battleReport.damageDealt ?? 0,
                        damagedBuildingIds: mission.metadata.battleReport.damagedBuildingIds || [],
                        destroyedEntityIds: mission.metadata.battleReport.destroyedEntityIds || [],
                        fuelReadiness: mission.metadata.battleReport.fuelReadiness ?? null,
                        hits: mission.metadata.battleReport.hits ?? 0,
                        intercepted: Boolean(mission.metadata.battleReport.intercepted),
                        interceptorAmmoSpent: mission.metadata.battleReport.interceptorAmmoSpent ?? 0,
                        interceptorEntityIds: mission.metadata.battleReport.interceptorEntityIds || [],
                        interceptSaturation: mission.metadata.battleReport.interceptSaturation ?? null,
                        missileStockpileAfter: Number.isFinite(mission.metadata.battleReport.missileStockpileAfter)
                            ? mission.metadata.battleReport.missileStockpileAfter
                            : null,
                        failureReason: mission.metadata.battleReport.failureReason ?? null,
                        misses: mission.metadata.battleReport.misses ?? 0,
                        powerReadiness: mission.metadata.battleReport.powerReadiness ?? null,
                        radarDetection: mission.metadata.battleReport.radarDetection ?? null,
                        radarPowerQuality: mission.metadata.battleReport.radarPowerQuality ?? null,
                        strategicStrike: Boolean(mission.metadata.battleReport.strategicStrike),
                        strikeAuthorization: mission.metadata.battleReport.strikeAuthorization ?? null,
                        weaponType: mission.metadata.battleReport.weaponType ?? null,
                    }
                    : null,
                cargoManifest: mission.metadata?.cargoManifest ?? null,
                cargoReport: mission.metadata?.cargoReport
                    ? {
                        appliedAtMs: mission.metadata.cargoReport.appliedAtMs ?? null,
                        errors: mission.metadata.cargoReport.errors || [],
                        ok: Boolean(mission.metadata.cargoReport.ok),
                        resourceType: mission.metadata.cargoReport.resourceType ?? null,
                        sourceSettlementId: mission.metadata.cargoReport.sourceSettlementId ?? null,
                        sourceStockpileAfter: mission.metadata.cargoReport.sourceStockpileAfter ?? null,
                        sourceStockpileBefore: mission.metadata.cargoReport.sourceStockpileBefore ?? null,
                        sourceTerritoryId: mission.metadata.cargoReport.sourceTerritoryId ?? null,
                        targetSettlementId: mission.metadata.cargoReport.targetSettlementId ?? null,
                        targetStockpileAfter: mission.metadata.cargoReport.targetStockpileAfter ?? null,
                        targetStockpileBefore: mission.metadata.cargoReport.targetStockpileBefore ?? null,
                        targetTerritoryId: mission.metadata.cargoReport.targetTerritoryId ?? null,
                        transferredAmount: mission.metadata.cargoReport.transferredAmount ?? 0,
                    }
                    : null,
                id: mission.id,
                interceptionPolicy: mission.metadata?.interceptionPolicy ?? null,
                progress: mission.progress ?? 0,
                sourceTerritoryIds: mission.sourceTerritoryIds || [],
                status: mission.status,
                targetTerritoryId: mission.targetTerritoryId ?? null,
                type: mission.type,
            })),
        civilianCounts: {
            settlements: Object.keys(settlements).length,
            agents: Object.keys(agents).length,
            jobs: Object.keys(civilianJobs).length,
            runningJobs: Object.values(civilianJobs).filter((job) => job.status === CIVILIAN_JOB_STATUSES.RUNNING).length,
            queuedJobs: Object.values(civilianJobs).filter((job) => job.status === CIVILIAN_JOB_STATUSES.QUEUED).length,
            completedJobs: Object.values(civilianJobs).filter((job) => job.status === CIVILIAN_JOB_STATUSES.COMPLETED).length,
            recentEvents: civilianEvents.length,
        },
        settlementProductionFocuses: Object.values(settlements)
            .filter((settlement) => settlement?.id)
            .sort((left, right) => left.id.localeCompare(right.id))
            .slice(0, 48)
            .map((settlement) => {
                const productionLineSummary = settlement.productionLineSummary ?? {};
                const focusState = settlement.productionLineFocus ?? settlement.productionFocus ?? {};
                return {
                    focus: productionLineSummary.focus ?? null,
                    focusPreset: focusState.preset ?? productionLineSummary.focus?.preset ?? 'balanced',
                    focusSignature: focusState.signature ?? productionLineSummary.focus?.signature ?? null,
                    settlementId: settlement.id,
                    territoryId: settlement.territoryId ?? null,
                    updatedAtMs: focusState.updatedAtMs ?? null,
                };
            }),
        economySummary,
        supplyLogisticsSummary,
        interceptorResupplyDiagnostics,
        technologySummary,
        // 外交态势：供 P9 长局验收与 UI 追踪战争/停火/战争目标进度。
        diplomacySummary: summarizeDiplomacyState(latestGameData),
        combatEventCounts: {
            total: combatEvents.length,
            projectileEffects: combatEvents.filter((event) => [
                'shot_fired',
                'hit',
                'miss',
                'out_of_range',
                'entity_destroyed',
                'building_damaged',
                'missile_launched',
                'missile_intercepted',
                'strategic_impact',
                'retreat',
                'occupation_changed',
            ].includes(event.type)).length,
            shots: combatEvents.filter((event) => event.type === 'shot_fired').length,
            hits: combatEvents.filter((event) => event.type === 'hit').length,
            missileIntercepts: combatEvents.filter((event) => event.type === 'missile_intercepted').length,
            misses: combatEvents.filter((event) => event.type === 'miss').length,
            retreats: combatEvents.filter((event) => event.type === 'retreat').length,
        },
        recentCombatEvents: combatEvents.slice(0, 12).map((event) => ({
            id: event.id,
            ammunitionReadiness: event.ammunitionReadiness ?? null,
            areaAirDefense: event.areaAirDefense ?? null,
            computeReadiness: event.computeReadiness ?? null,
            fuelReadiness: event.fuelReadiness ?? null,
            interceptorAmmoSpent: event.interceptorAmmoSpent ?? 0,
            interceptorEntityIds: event.interceptorEntityIds || [],
            interceptChance: event.interceptChance ?? null,
            interceptSaturation: event.interceptSaturation ?? null,
            missionId: event.missionId ?? null,
            powerReadiness: event.powerReadiness ?? null,
            radarDetection: event.radarDetection ?? null,
            radarPowerQuality: event.radarPowerQuality ?? null,
            roll: event.roll ?? null,
            sourceEntityIds: event.sourceEntityIds || [],
            targetEntityId: event.targetEntityId ?? null,
            territoryId: event.territoryId ?? null,
            type: event.type,
            weaponType: event.weaponType ?? null,
        })),
        historySnapshotCount: reduxState.history?.snapshots?.length ?? 0,
        playerOperationFeedback: latestGameData?.playerOperationFeedback ?? null,
        assaultCandidates,
        movementCandidates,
        strategicStrikeCandidates,
        latestBattleReports,
        latestLogisticsEvents: (latestGameData?.worldEvents ?? [])
            .filter((event) => event?.category === 'logistics')
            .slice(0, 12),
        latestSupplyLogisticsEvents: (latestGameData?.totalWarSandbox?.supplyLogistics?.recent ?? [])
            .slice(0, 12),
        latestEconomyEvents: (latestGameData?.worldEvents ?? [])
            .filter((event) => event?.category === 'economy')
            .slice(0, 12),
        latestEvents: (latestGameData?.worldEvents ?? []).slice(0, 5),
        // 战斗/占领事件单独过滤暴露：世界自演化会持续产生 civilian 事件，
        // 若只从截断的 latestEvents 里找占领事件，会被挤出窗口导致误判。
        latestOccupationEvents: (latestGameData?.worldEvents ?? [])
            .filter((event) => (
                event?.category === 'combat'
                && event?.details?.battleReport
                && (event.details.battleReport.captured
                    || event.details.battleReport.contested
                    || String(event.title ?? '').includes('占')
                    || String(event.title ?? '').includes('争'))
            ))
            .slice(0, 12),
    }, null, 2);
}

function buildLatestAiDecisionRecordDiagnostics(gameData, showLocalReviews = false) {
    return Object.values(gameData?.aiDecisionRecords ?? {})
        .filter((record) => record?.id)
        .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0)
            || right.id.localeCompare(left.id))
        .slice(0, 12)
        .map((record) => ({
            id: record.id,
            acceptedCount: record.accepted?.length ?? 0,
            commandIntents: (record.commandIntents ?? []).slice(0, 8).map((intent) => ({
                intentId: intent.intentId ?? null,
                missionId: intent.missionId ?? null,
                missionType: intent.missionType ?? null,
                priority: intent.priority ?? null,
                reason: intent.reason ?? null,
                status: intent.status ?? null,
                type: intent.type ?? null,
            })),
            createdAtMs: record.createdAtMs ?? null,
            deferredCount: record.deferred?.length ?? 0,
            factionId: record.factionId ?? null,
            factionName: record.factionName ?? null,
            jobIds: record.jobIds ?? [],
            memoryPatch: record.memoryPatch ?? null,
            missionIds: record.missionIds ?? [],
            operationIds: record.operationIds ?? [],
            proposalCount: record.proposals?.length ?? 0,
            reasoningSummary: record.reasoningSummary ?? '',
            rejectedCount: record.rejected?.length ?? 0,
            sourceSystem: record.sourceSystem ?? 'ai',
            ...(showLocalReviews && record.civicReview ? { civicReview: record.civicReview } : {}),
            status: record.status ?? null,
            updatedAtMs: record.updatedAtMs ?? null,
        }));
}

/**
 * 汇总外交态势供调试输出。
 * 以第一个势力视角给出交战列表与战争目标进度，便于 smoke 断言"战争真的发生了"。
 */
function summarizeDiplomacyState(gameData) {
    const factionId = Object.values(gameData?.factions ?? {})
        .find((faction) => faction?.isHuman)?.id
        ?? Object.keys(gameData?.factions ?? {})[0]
        ?? null;
    if (!factionId) {
        return {
            factionId: null,
            atWarWith: [],
            alliedWith: [],
            hostileFactionIds: [],
            sanctionedTargets: [],
            sanctionedBy: [],
            sanctions: { imposed: [], received: [], effects: null },
            warGoalTypes: CANONICAL_WAR_GOAL_TYPES,
            activeWarGoals: [],
            resolvedWarGoals: [],
            recentEvents: [],
            globalWars: [],
            warCount: 0,
            relations: [],
        };
    }

    const summary = summarizeDiplomacy(gameData, factionId, { verbose: true });
    return {
        ...summary,
        globalWars: summarizeGlobalWars(gameData),
    };
}

function buildLatestBattleReportDiagnostics(gameData) {
    return (gameData?.worldEvents ?? [])
        .map((event) => {
            const report = event?.details?.battleReport;
            if (!report) {
                return null;
            }

            return {
                ammunitionReadiness: report.ammunitionReadiness ?? null,
                captured: Boolean(report.captured),
                damageDealt: report.damageDealt ?? 0,
                damageTaken: report.damageTaken ?? 0,
                eventId: event.id,
                fuelReadiness: report.fuelReadiness ?? null,
                hits: report.hits ?? 0,
                missionId: report.missionId,
                misses: report.misses ?? 0,
                retreated: Boolean(report.retreated),
                shotsFired: report.shotsFired ?? 0,
                title: event.title,
            };
        })
        .filter(Boolean)
        .slice(0, 5);
}

function buildInterceptorResupplyDiagnostics(gameData) {
    const economy = gameData?.totalWarSandbox?.economy || {};
    const fromSummaries = Object.values(economy.bySettlementId || {})
        .filter((summary) => (summary.interceptorResupply?.ammunitionSpent ?? 0) > 0)
        .map((summary) => ({
            ammunitionSpent: summary.interceptorResupply.ammunitionSpent ?? 0,
            resuppliedEntityIds: summary.interceptorResupply.resuppliedEntityIds || [],
            resourceType: summary.interceptorResupply.resourceType ?? RESOURCE_TYPES.MISSILE_AMMUNITION,
            settlementId: summary.settlementId,
            source: 'settlement_summary',
            stockpileAfterAmmunition: summary.stockpileAfter?.[summary.interceptorResupply.resourceType ?? RESOURCE_TYPES.MISSILE_AMMUNITION] ?? null,
            stockpileBeforeAmmunition: summary.stockpileBefore?.[summary.interceptorResupply.resourceType ?? RESOURCE_TYPES.MISSILE_AMMUNITION] ?? null,
            territoryId: summary.territoryId,
            updatedAtMs: summary.updatedAtMs ?? null,
        }));
    const fromEvents = (economy.recent || [])
        .filter((event) => event.type === 'interceptor_resupply')
        .map((event) => ({
            ammunitionSpent: event.ammunitionSpent ?? 0,
            resuppliedEntityIds: event.resuppliedEntityIds || [],
            resourceType: event.resourceType ?? RESOURCE_TYPES.MISSILE_AMMUNITION,
            settlementId: event.settlementId,
            source: 'economy_event',
            stockpileAfterAmmunition: event.stockpileAfterAmmunition ?? null,
            stockpileBeforeAmmunition: event.stockpileBeforeAmmunition ?? null,
            territoryId: event.territoryId,
            updatedAtMs: event.occurredAtMs ?? null,
        }));

    return [...fromEvents, ...fromSummaries]
        .sort((left, right) => (right.updatedAtMs ?? 0) - (left.updatedAtMs ?? 0))
        .slice(0, 16);
}

function buildMovementDiagnosticCandidates(game) {
    const humanFaction = Object.values(game?.factions || {}).find((faction) => faction?.isHuman);
    const factionId = humanFaction?.id;
    const territories = game?.territories || {};
    const entitiesByTerritoryId = game?.totalWarSandbox?.entities?.byTerritoryId || {};
    const entitiesById = game?.totalWarSandbox?.entities?.byId || {};

    if (!factionId) {
        return [];
    }

    const hasAssignableMover = (territoryId) => (entitiesByTerritoryId[territoryId] || [])
        .map((entityId) => entitiesById[entityId])
        .some((entity) => (
            entity?.factionId === factionId
            && !entity.missionId
            && entity.state === 'idle'
            && (entity.category === 'unit' || entity.category === 'vehicle')
        ));

    return Object.values(territories)
        .filter((territory) => territory?.owner === factionId)
        .filter((territory) => hasAssignableMover(territory.id))
        .flatMap((territory) => (
            getAdjacentTerritories(territory.id)
                .map((targetTerritoryId) => territories[targetTerritoryId])
                .filter((target) => target && target.owner === factionId)
                .map((target) => ({
                    fromTerritoryId: territory.id,
                    fromName: territory.name,
                    fromLongitude: territory.longitude ?? null,
                    fromLatitude: territory.latitude ?? null,
                    toTerritoryId: target.id,
                    toName: target.name,
                    toLongitude: target.longitude ?? null,
                    toLatitude: target.latitude ?? null,
                }))
        ))
        .slice(0, 12);
}
