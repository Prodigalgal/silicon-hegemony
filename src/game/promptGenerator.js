/**
 * @file promptGenerator.js
 * @description 为实时制 AI 生成分层上下文 Prompt。
 */

import { ACTION_TYPES } from './constants.js';
import { COMMANDER_ARCHETYPES } from '../store/prompt.js';
import { getAdjacencySnapshot, getAdjacentTerritories, getVisibleTerritoryIds } from './mapUtils.js';

function asJson(value) {
    return JSON.stringify(value, null, 2);
}

function normalizeResponseLanguage(language) {
    return language === 'en' ? 'en' : 'zh';
}

function buildResponseLanguageContract(language) {
    const responseLanguage = normalizeResponseLanguage(language);

    if (responseLanguage === 'en') {
        return {
            uiLanguage: 'en',
            naturalLanguage: 'English',
            policy: 'Write every natural-language field in the JSON response in English.',
            naturalLanguageFields: [
                'proposals[].reason',
                'researchProposal.reason',
                'intelProposal.topUnknownsToResolve[]',
                'memoryPatch.longTermGoal',
                'memoryPatch.shortTermObjective',
                'memoryPatch.notes[]',
                'reasoningSummary',
            ],
            machineReadablePolicy: 'Do not translate JSON keys, ACTION_TYPES, enum values, IDs, territory/faction identifiers, status values, or numeric fields.',
        };
    }

    return {
        uiLanguage: 'zh',
        naturalLanguage: '简体中文',
        policy: 'JSON response 中所有自然语言字段必须使用简体中文。',
        naturalLanguageFields: [
            'proposals[].reason',
            'researchProposal.reason',
            'intelProposal.topUnknownsToResolve[]',
            'memoryPatch.longTermGoal',
            'memoryPatch.shortTermObjective',
            'memoryPatch.notes[]',
            'reasoningSummary',
        ],
        machineReadablePolicy: '不要翻译 JSON key、ACTION_TYPES、enum、ID、territory/faction 标识符、status 值或数值字段。',
    };
}

function armyTotal(army = {}) {
    return (army.regulars ?? 0) + (army.militia ?? 0);
}

function estimateRange(value, confidence) {
    const spread = confidence >= 0.8 ? 0.12 : confidence >= 0.55 ? 0.28 : 0.5;
    return {
        min: Math.max(0, Math.floor(value * (1 - spread))),
        max: Math.ceil(value * (1 + spread)),
        confidence,
    };
}

function getIntelConfidence({ isAdjacent, isScouted, spyNetworkLevel }) {
    if (spyNetworkLevel >= 3) return 0.9;
    if (spyNetworkLevel >= 2) return 0.78;
    if (spyNetworkLevel >= 1) return 0.65;
    if (isScouted) return 0.6;
    if (isAdjacent) return 0.5;
    return 0.25;
}

function getSpyNetworkLevel(faction, ownerId) {
    return faction.spyNetworks?.[ownerId]?.level ?? faction.spy_networks?.[ownerId]?.level ?? 0;
}

function getFactionTerritories(state, factionId) {
    return Object.values(state.territories ?? {}).filter((territory) => territory.owner === factionId);
}

function getFocusedTheaterTerritorySet(state) {
    if (state.startView?.scope !== 'COUNTRY') {
        return null;
    }

    const territoryIds = state.mapDisplayTerritoryIds;
    if (!Array.isArray(territoryIds) || territoryIds.length === 0) {
        return null;
    }

    const worldTerritoryCount = Object.keys(state.territories ?? {}).length;
    if (territoryIds.length >= worldTerritoryCount) {
        return null;
    }

    return new Set(territoryIds);
}

function buildTheaterContext(state) {
    const theaterTerritorySet = getFocusedTheaterTerritorySet(state);
    const allowedTerritoryIds = theaterTerritorySet ? [...theaterTerritorySet] : [];

    return {
        mapScope: state.startView?.scope ?? 'WORLD',
        countryName: state.startView?.countryName ?? null,
        isOperationRestrictedToTheater: Boolean(theaterTerritorySet),
        allowedTerritoryIds,
        allowedTerritoryCount: allowedTerritoryIds.length,
        policy: theaterTerritorySet
            ? '当前是国家聚焦战区。只能围绕 allowedTerritoryIds 内的行政区块提交 operation；任何引用战区外 territory 的 proposal 都会被程序准入拒绝并记录为 rejected。'
            : '当前是世界地图，可围绕已知可见世界状态提交 operation。',
    };
}

function isInTheater(territoryId, theaterTerritorySet) {
    return !theaterTerritorySet || theaterTerritorySet.has(territoryId);
}

function buildStrategicContext(faction, factionAiConfig, state, factionTerritories) {
    const totalSupply = factionTerritories.reduce((sum, territory) => sum + (territory.supply || 0), 0);
    const baseStrategy = COMMANDER_ARCHETYPES[factionAiConfig.commanderName]?.description || '';
    const supplementalStrategy = factionAiConfig.supplementalStrategy || '';
    const memory = state.aiMemories?.[faction.id] ?? {};

    return {
        simulationTimeMs: state.simulationTimeMs ?? 0,
        simulationDay: state.turn?.number ?? 1,
        faction: {
            id: faction.id,
            name: faction.name,
            commanderArchetype: factionAiConfig.commanderName || 'Custom',
            strategy: [baseStrategy, supplementalStrategy].filter(Boolean).join('\n\n'),
            longTermGoal: memory.longTermGoal || faction.longTermGoal || '尚未制定',
            shortTermObjective: memory.shortTermObjective || faction.shortTermObjective || '尚未制定',
        },
        resources: {
            money: faction.money,
            reservedMoney: faction.reservedMoney ?? 0,
            computingPower: faction.computing_power ?? 0,
            reservedComputingPower: faction.reservedComputingPower ?? 0,
            actionPoints: faction.actionPoints ?? 0,
            actionPointCap: faction.actionPointCap ?? 10,
            operationSlots: faction.operationSlots ?? 1,
            commandQueueCap: faction.commandQueueCap ?? 4,
            taxRate: faction.tax_rate,
            supply: totalSupply,
        },
        totals: {
            population: faction.totalPopulation || 0,
            army: armyTotal(faction.totalArmy),
            attackBonus: faction.attack_bonus ?? 0,
        },
        tech: {
            doctrine: faction.doctrine || null,
            doctrineLevels: faction.doctrineLevels || {},
            attackTechLevel: faction.techLevel ?? 1,
            suggestedRoadmap: [
                '经济压力大时优先 BUILD_CIVILIAN_FACTORY / BUILD_FACTORY。',
                '边境冲突频繁时优先 RESEARCH_ATTACK 或强化 doctrine。',
                '需要更精确敌情时优先 SCOUT / ESPIONAGE / cyber 情报。',
            ],
        },
    };
}

function buildOperationalContext(faction, state, factionTerritories, theaterTerritorySet) {
    const ownTerritoriesInTheater = factionTerritories.filter((territory) => isInTheater(territory.id, theaterTerritorySet));
    const ownTerritories = ownTerritoriesInTheater.map((territory) => ({
        id: territory.id,
        name: territory.name,
        population: territory.population,
        army: territory.army,
        satisfaction: territory.satisfaction,
        factories: territory.factories,
        civilian_factories: territory.civilian_factories,
        fort_level: territory.fort_level,
        supply: territory.supply,
        has_supply_shortage: territory.has_supply_shortage,
        is_supplied: territory.is_supplied,
        is_capital: territory.is_capital,
        adjacent: getAdjacentTerritories(territory.id)
            .filter((territoryId) => isInTheater(territoryId, theaterTerritorySet)),
    }));

    const operations = Object.values(state.operations ?? {})
        .filter((operation) => operation.factionId === faction.id)
        .map((operation) => ({
            id: operation.id,
            type: operation.type,
            status: operation.status,
            priority: operation.priority,
            action: operation.action,
            reservedResources: operation.reservedResources,
            createdAtMs: operation.createdAtMs,
            startedAtMs: operation.startedAtMs,
            completedAtMs: operation.completedAtMs,
        }));

    return {
        ownTerritories,
        outsideTheaterOwnedTerritoryCount: theaterTerritorySet
            ? factionTerritories.filter((territory) => !theaterTerritorySet.has(territory.id)).length
            : 0,
        runningOperations: operations.filter((operation) => operation.status === 'running'),
        queuedOperations: operations.filter((operation) => operation.status === 'queued'),
        deferredCandidates: state.deferredCandidates?.[faction.id] ?? [],
        rejectedProposals: state.rejectedProposals?.[faction.id] ?? [],
    };
}

function buildIntelContext(faction, state, factionTerritories, theaterTerritorySet) {
    const visibleIds = getVisibleTerritoryIds(faction.id, state.territories, faction.scouted_territories);
    const ownIds = new Set(factionTerritories.map((territory) => territory.id));
    const adjacentIds = new Set(factionTerritories.flatMap((territory) => getAdjacentTerritories(territory.id)));
    const scoutedIds = new Set(faction.scouted_territories ?? []);

    const knownTerritories = [...visibleIds]
        .filter((territoryId) => isInTheater(territoryId, theaterTerritorySet))
        .filter((territoryId) => !ownIds.has(territoryId))
        .map((territoryId) => {
            const territory = state.territories[territoryId];
            const spyNetworkLevel = getSpyNetworkLevel(faction, territory?.owner);
            const confidence = getIntelConfidence({
                isAdjacent: adjacentIds.has(territoryId),
                isScouted: scoutedIds.has(territoryId),
                spyNetworkLevel,
            });
            return {
                territory_id: territory.id,
                owner: territory.owner || 'Unowned',
                armyEstimate: estimateRange(armyTotal(territory.army), confidence),
                fortLevelEstimate: estimateRange(territory.fort_level ?? 0, Math.max(confidence, 0.55)),
                populationEstimate: estimateRange(territory.population ?? 0, confidence),
                confidence,
                source: spyNetworkLevel > 0 ? `spy_network_level_${spyNetworkLevel}` : adjacentIds.has(territoryId) ? 'border' : 'scouted',
            };
        });

    const worldOverview = Object.values(state.factions ?? {})
        .filter((otherFaction) => otherFaction.id !== faction.id)
        .map((otherFaction) => {
            const spyNetworkLevel = getSpyNetworkLevel(faction, otherFaction.id);
            const confidence = spyNetworkLevel > 0 ? Math.min(0.9, 0.45 + spyNetworkLevel * 0.15) : 0.35;
            return {
                faction_id: otherFaction.id,
                name: otherFaction.name,
                estimatedStrength: estimateRange(armyTotal(otherFaction.totalArmy), confidence),
                visibleBorderCount: knownTerritories.filter((territory) => territory.owner === otherFaction.id).length,
                spyNetworkLevel,
            };
        });

    const topUnknowns = worldOverview
        .filter((entry) => entry.estimatedStrength.confidence < 0.7)
        .slice(0, 5)
        .map((entry) => ({
            type: 'enemy_capability',
            target: entry.faction_id,
            question: `无法确认 ${entry.name} 的真实兵力、科技路线与下一步目标。`,
        }));

    const adjacencyContextIds = new Set([
        ...[...visibleIds].filter((territoryId) => isInTheater(territoryId, theaterTerritorySet)),
        ...factionTerritories
            .map((territory) => territory.id)
            .filter((territoryId) => isInTheater(territoryId, theaterTerritorySet)),
    ]);

    return {
        fogOfWarPolicy: '不要假设不可见敌方的精确资源、兵力或科技。只能基于区间、confidence、邻接、侦察和间谍渗透推理。',
        knownTerritories,
        worldOverview,
        adjacency: getAdjacencySnapshot(adjacencyContextIds),
        spyNetworks: faction.spyNetworks ?? faction.spy_networks ?? {},
        topUnknowns,
    };
}

function buildSubsystemSignals(faction, state, theaterTerritorySet) {
    const diplomaticRelations = state.diplomaticTies?.[faction.id]
        ? Object.entries(state.diplomaticTies[faction.id])
            .map(([targetId, pact]) => ({
                with_faction_id: targetId,
                type: pact.type,
                turns_left: pact.turns_left,
            }))
        : [];

    const incomingProposals = (state.diplomaticProposals ?? [])
        .filter((proposal) => proposal.to === faction.id)
        .map((proposal) => ({ from_faction_id: proposal.from, proposal_type: proposal.type }));

    const recentDecisionRecords = Object.values(state.aiDecisionRecords ?? {})
        .filter((record) => record.factionId === faction.id)
        .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0))
        .slice(0, 4)
        .map((record) => ({
            id: record.id,
            status: record.status,
            reasoningSummary: record.reasoningSummary,
            accepted: (record.accepted ?? []).map((item) => ({
                proposalId: item.proposalId,
                operationType: item.operationType,
                operationId: item.operationId,
                status: item.status,
                objective: item.objective,
            })),
            deferred: (record.deferred ?? []).map((item) => ({
                proposalId: item.proposalId,
                operationType: item.operationType,
                reason: item.reason,
            })),
            rejected: (record.rejected ?? []).map((item) => ({
                proposalId: item.proposalId,
                operationType: item.operationType,
                reason: item.reason,
            })),
            recentOutcomes: (record.outcomes ?? []).slice(-4),
        }));

    const admissionFeedback = recentDecisionRecords.reduce((summary, record) => {
        summary.accepted += record.accepted.length;
        summary.deferred += record.deferred.length;
        summary.rejected += record.rejected.length;
        record.deferred.forEach((item) => summary.recentReasons.push(item.reason));
        record.rejected.forEach((item) => summary.recentReasons.push(item.reason));
        record.recentOutcomes
            .filter((outcome) => outcome.status === 'failed')
            .forEach((outcome) => summary.recentReasons.push(outcome.reason));
        return summary;
    }, { accepted: 0, deferred: 0, rejected: 0, recentReasons: [] });

    return {
        diplomaticRelations,
        incomingProposals,
        recentWorldEvents: (state.worldEvents ?? []).slice(0, 12),
        recentDecisionRecords,
        admissionFeedback: {
            ...admissionFeedback,
            recentReasons: admissionFeedback.recentReasons.filter(Boolean).slice(0, 8),
        },
        hotspots: (state.hotspots ?? [])
            .filter((hotspot) => isInTheater(hotspot.territoryId, theaterTerritorySet))
            .slice(0, 6)
            .map((hotspot) => ({
                territoryId: hotspot.territoryId,
                factionId: hotspot.factionId,
                category: hotspot.category,
                title: hotspot.title,
                score: Math.round(hotspot.score ?? 0),
            })),
        recentLog: (state.log ?? []).slice(0, 12).map((entry) => entry.message),
        systemNotes: [
            '这是实时制看海沙盘，不存在当前回合 activeFaction。',
            '你可以一次提交多个 proposal，程序会按 priority、AP、资源、情报有效性和队列上限做准入控制。',
            'AP/资源不足的 proposal 会进入 deferred；非法、过期或越权情报会进入 rejected。',
        ],
    };
}

function buildActionCatalog() {
    return {
        economy: [
            ACTION_TYPES.BUILD_FACTORY,
            ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
            ACTION_TYPES.BUILD_SUPPLY_DEPOT,
            ACTION_TYPES.SET_TAX_RATE,
        ],
        military: [
            ACTION_TYPES.ATTACK,
            ACTION_TYPES.MOVE,
            ACTION_TYPES.MOVE_SUPPLY,
            ACTION_TYPES.RECRUIT,
            ACTION_TYPES.BUILD_FORTIFICATION,
            ACTION_TYPES.RECRUIT_GENERAL,
            ACTION_TYPES.MOVE_GENERAL,
        ],
        intel: [
            ACTION_TYPES.SCOUT,
            ACTION_TYPES.ESPIONAGE,
            ACTION_TYPES.CYBER_ATTACK_BLACKOUT,
            ACTION_TYPES.CYBER_ATTACK_HEIST,
            ACTION_TYPES.CYBER_ATTACK_DEEPFAKE,
        ],
        politicsAndDiplomacy: [
            ACTION_TYPES.PROPAGANDA,
            ACTION_TYPES.LOBBYING,
            ACTION_TYPES.BUILD_PROPAGANDA_TOWER,
            ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT,
            ACTION_TYPES.PROPOSE_TRADE_AGREEMENT,
        ],
        technology: [
            ACTION_TYPES.RESEARCH_ATTACK,
            ACTION_TYPES.CHOOSE_DOCTRINE,
            ACTION_TYPES.RESEARCH_DOCTRINE,
        ],
        parameterHints: {
            ATTACK: '{ from_territory_id, to_territory_id, army_to_send: { regulars, militia } }',
            MOVE: '{ from_territory_id, to_territory_id, army_amount }',
            MOVE_SUPPLY: '{ from_territory_id, to_territory_id, supply_amount }',
            territoryAction: '{ territory_id }',
            SCOUT: '{ territory_id }',
            ESPIONAGE: '{ subtype, target_territory_id 或 target_faction_id }',
            diplomacy: '{ to_faction_id }',
            doctrine: '{ doctrine }',
        },
    };
}

function buildOutputContract(language) {
    const responseLanguage = normalizeResponseLanguage(language);

    if (responseLanguage === 'en') {
        return {
            requiredFormat: 'Return valid JSON only. Do not return Markdown, comments, or extra prose.',
            schema: {
                proposals: [{
                    proposalId: 'string',
                    operationType: 'One ACTION_TYPES value',
                    priority: '0-100, higher means more important',
                    params: 'Object matching action catalog parameters',
                    reason: 'One English sentence explaining the strategic intent',
                }],
                researchProposal: {
                    doctrine: 'Optional, technology/doctrine preference',
                    reason: 'Optional English explanation',
                },
                intelProposal: {
                    topUnknownsToResolve: ['Optional English items describing unknowns to resolve'],
                },
                diplomaticResponses: [{
                    proposal_id: 'Optional',
                    response: 'accept or reject',
                }],
                memoryPatch: {
                    longTermGoal: 'Optional English text',
                    shortTermObjective: 'Optional English text',
                    notes: ['Optional English notes, max 3 long-term memory items'],
                },
                reasoningSummary: 'Brief English reasoning summary for the spectator UI',
            },
        };
    }

    return {
        requiredFormat: '只返回合法 JSON，不要 Markdown，不要注释。',
        schema: {
            proposals: [{
                proposalId: 'string',
                operationType: 'ACTION_TYPES 中的一个',
                priority: '0-100，越高越优先',
                params: '与 action catalog 参数匹配的对象',
                reason: '一句话解释战略意图',
            }],
            researchProposal: {
                doctrine: '可选，科技/路线倾向',
                reason: '可选',
            },
            intelProposal: {
                topUnknownsToResolve: ['可选，想优先解决的未知项'],
            },
            diplomaticResponses: [{
                proposal_id: '可选',
                response: 'accept 或 reject',
            }],
            memoryPatch: {
                longTermGoal: '可选',
                shortTermObjective: '可选',
                notes: ['可选，最多 3 条长期记忆'],
            },
            reasoningSummary: '面向观战 UI 的简短推理摘要',
        },
    };
}

export function generatePromptForFaction(faction, factionAiConfig, state, options = {}) {
    console.log(`[日志][PromptGenerator] 开始为势力 ${faction.name} 生成实时制分层提示。`);
    const responseLanguage = normalizeResponseLanguage(options.responseLanguage);
    const factionTerritories = getFactionTerritories(state, faction.id);
    const theaterTerritorySet = getFocusedTheaterTerritorySet(state);
    const promptPayload = {
        StrategicContext: buildStrategicContext(faction, factionAiConfig, state, factionTerritories),
        TheaterContext: buildTheaterContext(state),
        OperationalContext: buildOperationalContext(faction, state, factionTerritories, theaterTerritorySet),
        IntelContext: buildIntelContext(faction, state, factionTerritories, theaterTerritorySet),
        SubsystemSignals: buildSubsystemSignals(faction, state, theaterTerritorySet),
        ActionCatalog: buildActionCatalog(),
        ResponseLanguage: buildResponseLanguageContract(responseLanguage),
        OutputContract: buildOutputContract(responseLanguage),
    };

    if (responseLanguage === 'en') {
        return [
            `You are the strategic AI for ${faction.name}. The game is a real-time spectator sandbox inspired by Civilization, Stellaris, and Hearts of Iron, where the main mode is watching AI factions fight and evolve.`,
            'You are not taking a turn. You are submitting one OperationProposalBatch for the current real-time world state.',
            'Think with strategic depth, but output JSON only. Do not output Markdown, explanatory paragraphs, or extra text.',
            'All natural-language fields in the JSON response must be English. Do not translate JSON keys, ACTION_TYPES, enum values, IDs, status values, or any machine-readable data.',
            asJson(promptPayload),
        ].join('\n\n');
    }

    return [
        `你正在扮演 ${faction.name} 的战略 AI。游戏核心是类文明、群星、钢铁雄心风格的实时策略沙盘，主模式是玩家看 AI 大乱斗。`,
        '你不是在“走一个回合”，而是在当前实时世界状态下提交一个 OperationProposalBatch。',
        '请做战略深度推理，但最终只输出 JSON。不要输出 Markdown、解释段落或多余文本。',
        'JSON response 中所有自然语言字段必须使用简体中文。不要翻译 JSON key、ACTION_TYPES、enum、ID、status 或任何机器可解析数据。',
        asJson(promptPayload),
    ].join('\n\n');
}
