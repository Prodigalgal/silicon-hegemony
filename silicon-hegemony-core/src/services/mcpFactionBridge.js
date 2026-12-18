/**
 * @file mcpFactionBridge.js
 * @description 《硅基霸权》MCP 外部 AI 托管桥接模块：
 * - 为每个选择“临时 MCP Token”模式的 AI 势力生成与管理临时令牌（无需填写任何 LLM 端点与 API Key）；
 * - 浏览器端按 ~1.2s 周期将受战争迷雾（Fog of War）与认知战严格过滤后的本势力态势快照推送至后端 MCP 桥接服务，
 *   并即时拉取外部 MCP Agent（Claude Code / Codex / Cursor / Antigravity / OpenClaw 等）下达的指令，
 *   经由真实引擎准入校验执行后回传回执。
 */

import { pickTileAtPlane } from '../game/tactical/tacticalTileState.js';
import { makeHexKey } from '../game/campaignMap/hexGridMath.js';
import { ACTION_TYPES } from '../game/constants.js';
import { resolveFactionPlan } from '../ai/strategy/factionPlanOptions.js';
import { resolveFactionResearchGating } from '../game/technologySystem.js';
import { submitAiDecision } from '../store/gameSlice.js';
import { strategicGoalError, usesStrategicCommand, STRATEGIC_COMMAND_REQUIRED } from '../game/battlefield/autonomy/strategicCommandPolicy.js';
import { readAutonomyGoalCommand } from '../game/battlefield/autonomy/autonomyGoalPolicy.js';
import { buildMcpCommandReceipt } from './mcpCommandReceipt.js';
import { buildMcpFactionSnapshot } from './mcpFactionSnapshot.js';

export { buildMcpFactionSnapshot };
import { AI_EXECUTION_MODES, isMcpTokenMode } from '../ai/endpoint/aiProviders.js';

const HOST_SYNC_INTERVAL_MS = 1200;

export function getMcpApiBasePath(explicitBase = null) {
    const trimmed = String(explicitBase || '').trim().replace(/\/+$/, '');
    if (trimmed) {
        return trimmed.endsWith('/api/mcp') ? trimmed : `${trimmed}/api/mcp`;
    }
    if (typeof window !== 'undefined' && window.location) {
        const pathname = window.location.pathname || '';
        const basePath = pathname.startsWith('/silicon-hegemony') ? '/silicon-hegemony' : '';
        return `${basePath}/api/mcp`;
    }
    return '/silicon-hegemony/api/mcp';
}

export function getPublicMcpEndpointUrl(token = '', explicitOrigin = null) {
    const basePath = getMcpApiBasePath();
    let origin = String(explicitOrigin || '').trim().replace(/\/+$/, '');
    if (!origin && typeof window !== 'undefined' && window.location?.origin) {
        origin = window.location.origin;
    }
    const url = origin ? `${origin}${basePath}` : basePath;
    const cleanToken = String(token || '').trim();
    return cleanToken ? `${url}?token=${encodeURIComponent(cleanToken)}` : url;
}

export function buildMcpClientConfigJson({
    endpointUrl = '',
    token = '',
    factionId = 'faction_2',
    factionName = '',
} = {}) {
    const cleanToken = String(token || '').trim();
    const baseUrl = String(endpointUrl || getPublicMcpEndpointUrl('')).split('?')[0];
    const safeSlug = String(factionId || 'faction').replace(/[^a-zA-Z0-9_-]/g, '_');
    const serverKey = `silicon-hegemony-${safeSlug}`;
    const config = {
        mcpServers: {
            [serverKey]: {
                type: 'streamable-http',
                url: cleanToken ? `${baseUrl}?token=${encodeURIComponent(cleanToken)}` : baseUrl,
                headers: cleanToken ? { Authorization: `Bearer ${cleanToken}` } : {},
                _meta: {
                    game: 'Silicon Hegemony',
                    factionId,
                    factionName: factionName || factionId,
                },
            },
        },
    };
    return JSON.stringify(config, null, 2);
}

export async function createMcpTokenSession({
    factions = [],
    bridgeId = '',
    bridgeSecret = '',
    matchLabel = '',
    apiBase = null,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (typeof fetchImpl !== 'function') {
        throw new Error('当前环境不支持 fetch，无法申请临时 MCP Token。');
    }
    const url = `${getMcpApiBasePath(apiBase)}/sessions`;
    const resp = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            bridgeId: bridgeId || undefined,
            bridgeSecret: bridgeSecret || undefined,
            matchLabel: matchLabel || undefined,
            factions: factions.map((f) => ({
                factionId: f.factionId || f.id,
                factionName: f.factionName || f.name || f.factionId || f.id,
            })),
        }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `生成临时 MCP Token 失败 (HTTP ${resp.status})`);
    }
    return data;
}

export async function rotateMcpFactionToken({
    bridgeId,
    bridgeSecret,
    factionId,
    factionName = '',
    apiBase = null,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (!bridgeId || !bridgeSecret || !factionId) {
        throw new Error('缺少 bridgeId / bridgeSecret / factionId。');
    }
    const url = `${getMcpApiBasePath(apiBase)}/sessions/${encodeURIComponent(bridgeId)}/rotate`;
    const resp = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bridgeSecret, factionId, factionName }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `刷新 MCP Token 失败 (HTTP ${resp.status})`);
    }
    return data;
}

export async function revokeMcpSession({
    bridgeId,
    bridgeSecret,
    apiBase = null,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (!bridgeId || !bridgeSecret || typeof fetchImpl !== 'function') return false;
    const url = `${getMcpApiBasePath(apiBase)}/sessions/${encodeURIComponent(bridgeId)}`;
    const resp = await fetchImpl(url, {
        method: 'DELETE',
        headers: { 'X-Bridge-Secret': bridgeSecret },
    }).catch(() => null);
    return Boolean(resp?.ok);
}

const PIXEL_SANDBOX_INTENTS = new Set([
    'ASSAULT_SECTOR', 'GARRISON_FRONTLINE', 'PATROL_AREA', 'RETREAT_REGROUP', 'FOUND_CITY', 'DISPATCH_LOGISTICS',
    'AUTONOMY_GOAL',
]);

function normalizeMcpActionToProposalOrIntent(rawAction = {}, factionId = '') {
    const type = String(rawAction?.type || '').trim().toUpperCase();
    if (!type) return null;
    if (PIXEL_SANDBOX_INTENTS.has(type)) {
        return { kind: 'intent', item: { ...rawAction, type, factionId } };
    }
    // 兼容常见简写，自动映射到原生引擎动作类型
    if (type === 'ASSAULT' || type === 'ATTACK') {
        const fromId = rawAction.from_territory_id || rawAction.sourceTerritoryId || rawAction.sourceTerritories?.[0];
        const toId = rawAction.to_territory_id || rawAction.targetTerritoryId || rawAction.targetTerritory;
        return {
            kind: 'intent',
            item: {
                type: 'ASSAULT',
                factionId,
                sourceTerritories: fromId ? [fromId] : (rawAction.sourceTerritories || []),
                targetTerritory: toId,
                entityPolicy: rawAction.entityPolicy || rawAction.entity_policy || undefined,
            },
        };
    }
    if (type === 'AMPHIBIOUS_ASSAULT' || type === 'AIRBORNE_DROP' || type === 'AIR_SORTIE' || type === 'NAVAL_OP' || type === 'NAVAL_OPERATION' || type === 'STRIKE' || type === 'STRATEGIC_STRIKE' || type === 'SUPPLY' || type === 'RECON') {
        return {
            kind: 'intent',
            item: {
                ...rawAction,
                type: type === 'NAVAL_OPERATION' ? 'NAVAL_OP' : (type === 'STRATEGIC_STRIKE' ? 'STRIKE' : type),
                factionId,
                sourceTerritories: rawAction.sourceTerritories
                    || (rawAction.from_territory_id ? [rawAction.from_territory_id] : (rawAction.sourceTerritoryId ? [rawAction.sourceTerritoryId] : [])),
                targetTerritory: rawAction.targetTerritory || rawAction.to_territory_id || rawAction.targetTerritoryId,
            },
        };
    }
    if (type === 'MOVE_TO_TILE' || type === 'ASSAULT_TILE' || type === 'FRONTLINE_ADVANCE') {
        return {
            kind: 'intent',
            item: {
                type,
                factionId,
                targetTileId: rawAction.target_tile_id || rawAction.targetTileId || rawAction.tile_id || rawAction.tileId || null,
                targetStateId: rawAction.target_state_id || rawAction.targetStateId || rawAction.to_territory_id || rawAction.targetTerritoryId || null,
                formationIds: Array.isArray(rawAction.formation_ids)
                    ? rawAction.formation_ids
                    : (Array.isArray(rawAction.formationIds) ? rawAction.formationIds : undefined),
            },
        };
    }
    if (type === 'BUILD_TILE_DEFENSE') {
        return {
            kind: 'intent',
            item: {
                type: 'BUILD_TILE_DEFENSE',
                factionId,
                kind: rawAction.kind || rawAction.defense_kind || rawAction.defenseKind || 'fortification',
                tileId: rawAction.tile_id || rawAction.tileId || rawAction.target_tile_id || null,
            },
        };
    }
    if (type === 'BUILD_RAILWAY') {
        return {
            kind: 'intent',
            item: {
                type: 'BUILD_RAILWAY',
                factionId,
                tileId: rawAction.tile_id || rawAction.tileId || rawAction.target_tile_id || null,
                stateId: rawAction.state_id || rawAction.stateId || rawAction.territory_id || rawAction.territoryId || null,
                autoConnectCorridor: Boolean(rawAction.auto_connect_corridor ?? rawAction.autoConnectCorridor),
                repairAllInState: Boolean(rawAction.repair_all_in_state ?? rawAction.repairAllInState),
            },
        };
    }
    if (type === 'DISPATCH_RAIL_SUPPLY' || type === 'DISPATCH_SUPPLY' || type === 'AIRLIFT_SUPPLY' || type === 'ROAD_SUPPLY') {
        return {
            kind: 'intent',
            item: {
                type: 'DISPATCH_RAIL_SUPPLY',
                factionId,
                originTileId: rawAction.origin_tile_id || rawAction.originTileId || null,
                originTerritory: rawAction.origin_territory_id ?? rawAction.originTerritory ?? null,
                targetTileId: rawAction.target_tile_id || rawAction.targetTileId || rawAction.tile_id || rawAction.tileId || null,
                targetTerritory: rawAction.target_territory_id || rawAction.target_territory || rawAction.targetTerritory || rawAction.territory_id || rawAction.territoryId || null,
                resource: rawAction.resource ?? null,
                amount: rawAction.amount ?? null,
                transportMode: rawAction.transport_mode || rawAction.transportMode || (type === 'AIRLIFT_SUPPLY' ? 'air' : (type === 'ROAD_SUPPLY' ? 'road' : 'auto')),
                cargoScale: Number.isFinite(Number(rawAction.cargo_scale ?? rawAction.cargoScale)) ? Number(rawAction.cargo_scale ?? rawAction.cargoScale) : null,
            },
        };
    }
    if (type === 'FOUND_PROVINCE') {
        return {
            kind: 'intent',
            item: {
                type: 'FOUND_PROVINCE',
                factionId,
                targetTileId: rawAction.target_tile_id || rawAction.targetTileId || rawAction.tile_id || rawAction.tileId || null,
            },
        };
    }
    if (type === 'PRODUCE_FORMATION') {
        return {
            kind: 'intent',
            item: {
                type: 'PRODUCE_FORMATION',
                factionId,
                territoryId: rawAction.territory_id || rawAction.territoryId || rawAction.targetTerritory || null,
                tileId: rawAction.tile_id || rawAction.tileId || null,
                branch: rawAction.branch || rawAction.formation_branch || rawAction.formationBranch || null,
                entityType: rawAction.entity_type || rawAction.entityType || null,
            },
        };
    }
    if (type === 'MOVE_TO_POINT' || type === 'ADVANCE_TO_POINT') {
        return {
            kind: 'intent',
            item: {
                type,
                factionId,
                targetPlaneX: Number(rawAction.target_plane_x ?? rawAction.targetPlaneX ?? rawAction.planeX ?? rawAction.x),
                targetPlaneY: Number(rawAction.target_plane_y ?? rawAction.targetPlaneY ?? rawAction.planeY ?? rawAction.y),
                formationIds: Array.isArray(rawAction.formation_ids)
                    ? rawAction.formation_ids
                    : (Array.isArray(rawAction.formationIds) ? rawAction.formationIds : undefined),
                entityPolicy: rawAction.entityPolicy || rawAction.entity_policy || undefined,
            },
        };
    }
    if (type === 'BUILD_AT_POINT') {
        return {
            kind: 'intent',
            item: {
                type: 'BUILD_AT_POINT',
                factionId,
                siteKind: rawAction.site_kind || rawAction.siteKind || rawAction.building_type || rawAction.kind,
                planeX: Number(rawAction.plane_x ?? rawAction.planeX ?? rawAction.x),
                planeY: Number(rawAction.plane_y ?? rawAction.planeY ?? rawAction.y),
            },
        };
    }
    if (type === 'MOVE') {
        const fromId = rawAction.from_territory_id || rawAction.sourceTerritoryId || rawAction.sourceTerritories?.[0];
        const toId = rawAction.to_territory_id || rawAction.targetTerritoryId || rawAction.targetTerritory;
        return {
            kind: 'intent',
            item: {
                type: 'MOVE',
                factionId,
                sourceTerritories: fromId ? [fromId] : (rawAction.sourceTerritories || []),
                targetTerritory: toId,
                entityPolicy: rawAction.entityPolicy || rawAction.entity_policy || undefined,
            },
        };
    }
    return {
        kind: 'proposal',
        item: { ...rawAction, type },
    };
}

/**
 * 将外部 MCP 工具调用转换并派发到真实游戏状态机（兼容单机与联机增量同步），返回精确执行回执。
 */
const STRATEGIC_BATCH_FIELDS = new Set([
    'actions', 'commandIntents', 'clientRequestId', 'researchSelection', 'research_selection', 'reasoning_summary',
    'reasoningSummary', 'thinkingTrace', 'thinking_trace', 'long_term_goal', 'short_term_objective',
]);

function validateStrategicBatch(payload) {
    if (payload.planId != null) {
        if (!payload.planId || !payload.planSelection || Object.keys(payload)
            .some(key => !['planId', 'planSelection', 'clientRequestId'].includes(key))) {
            return '已预检的计划不能夹带其他指令。';
        }
        return null;
    }
    const extra = Object.keys(payload).find(key => !STRATEGIC_BATCH_FIELDS.has(key));
    if (extra) return `战略批量提交不接受字段 ${extra}。`;
    for (const key of ['actions', 'commandIntents']) {
        if (!Object.hasOwn(payload, key)) continue;
        if (!Array.isArray(payload[key])) return `${key} 必须是目标数组。`;
        for (const [i, action] of payload[key].entries()) {
            const error = strategicGoalError(action);
            if (error) return `${key}[${i}]：${error}`;
        }
    }
    for (const [key, value] of Object.entries(payload)) {
        if (!['actions', 'commandIntents'].includes(key) && typeof value !== 'string') return `${key} 必须是文本。`;
    }
    if (!payload.actions?.length && !payload.commandIntents?.length && !payload.researchSelection && !payload.research_selection) {
        return '请提交战略目标、科研选择或有效预检计划。';
    }
    return null;
}

function redactMcpSecrets(message, secrets = []) {
    let text = String(message ?? '');
    if (!text) return '';
    for (const secret of secrets) {
        const clean = typeof secret === 'string' ? secret.trim() : '';
        if (clean.length >= 4) {
            text = text.split(clean).join('[REDACTED]');
        }
    }
    return text
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
        .replace(/([?&](?:token|bridgeSecret|apiKey|api_key)=)[^&\s]+/gi, '$1[REDACTED]')
        .replace(/\b(?:shm|mcps|sk)-[A-Za-z0-9_-]{4,}/g, '[REDACTED]');
}

function enrichMcpResearchReceipt(receipt, state, factionId, fallbackResearchId = null) {
    if (!receipt || receipt.status !== 'rejected' || !Array.isArray(receipt.rejected)) {
        return receipt;
    }
    const researchRejection = receipt.rejected.find((item) => item?.type === 'RESEARCH_SELECTION');
    if (!researchRejection) {
        return receipt;
    }
    const requestedTechId = state?.aiDecisionRecords?.[receipt.decisionRecordId]?.researchSelection || fallbackResearchId;
    const gating = requestedTechId ? resolveFactionResearchGating(state, factionId, requestedTechId) : null;
    if (researchRejection.reason === 'missing_facilities' && gating && !gating.ok && gating.code === 'missing_facilities') {
        return {
            ...receipt,
            code: 'missing_facilities',
            missingFacilities: gating.missingFacilities,
            formattedError: gating.formattedError,
            rejected: receipt.rejected.map((item) => (
                item === researchRejection
                    ? {
                        ...item,
                        code: 'missing_facilities',
                        missingFacilities: gating.missingFacilities,
                        formattedReason: gating.formattedError,
                    }
                    : item
            )),
        };
    }
    if (researchRejection.reason === 'missing_prerequisites' && gating && !gating.ok && gating.code === 'missing_prerequisites') {
        return {
            ...receipt,
            code: 'missing_prerequisites',
            missingPrerequisites: gating.missingPrerequisites,
            rejected: receipt.rejected.map((item) => (
                item === researchRejection
                    ? {
                        ...item,
                        code: 'missing_prerequisites',
                        missingPrerequisites: gating.missingPrerequisites,
                    }
                    : item
            )),
        };
    }
    return receipt;
}

export async function executeMcpBridgeCommand({
    dispatch,
    getState,
    factionId,
    command = {},
} = {}) {
    const commandId = command?.commandId || null;
    const toolName = String(command?.toolName || '').trim();
    const payload = command?.payload && typeof command.payload === 'object' ? command.payload : {};
    const clientName = command?.clientName || 'External MCP Agent';

    const stateBefore = getState?.()?.game?.game;
    const faction = stateBefore?.factions?.[factionId];
    if (!stateBefore || !faction) {
        return { commandId, ok: false, error: `势力 ${factionId} 不存在或对局未启动。` };
    }
    if (typeof commandId !== 'string' || !commandId.trim()) {
        return { ok: false, status: 'rejected', error: '缺少 MCP 命令编号。' };
    }
    const context = { commandId, factionId, toolName };
    const strategic = usesStrategicCommand(stateBefore);
    if (strategic) {
        const error = faction.isHuman || faction.eliminated || stateBefore.gameStatus === 'finished'
            ? '当前势力未授权外部指挥。'
            : toolName === 'submit_command_batch' ? validateStrategicBatch(payload)
                : toolName === 'diplomacy_action' ? null : STRATEGIC_COMMAND_REQUIRED;
        if (error) return { ...context, ok: false, status: 'rejected', error,
            ...(faction.isHuman && payload.planId ? { code: 'unauthorized_plan' } : {}) };
    }
    // Check the effective writes even on a direct host retry (without the
    // Java bridge). Keep free-form reasoning and diplomatic text out of the key.
    const mcpBatchKey = strategic && toolName === 'submit_command_batch'
        ? JSON.stringify([payload.planId ?? null, payload.researchSelection ?? payload.research_selection ?? null,
            [...(payload.actions ?? []), ...(payload.commandIntents ?? [])].map(readAutonomyGoalCommand)])
        : null;
    const requestedResearchId = toolName === 'submit_command_batch'
        ? String(payload.research_selection || payload.researchSelection || '').trim() || null
        : null;
    const prior = buildMcpCommandReceipt(stateBefore, factionId, commandId, mcpBatchKey);
    if (prior) return { ...context, ...enrichMcpResearchReceipt(prior, stateBefore, factionId, requestedResearchId) };
    if (faction.isDefeated) {
        return { commandId, ok: false, error: `势力 ${faction.name || factionId} 已战败出局，无法下达新指令。` };
    }

    const decision = {
        proposals: [],
        commandIntents: [],
        diplomaticResponses: [],
        diplomaticCables: [],
        reasoningSummary: '',
        thinkingTrace: '',
    };

    if (toolName === 'submit_command_batch' && payload.planId) {
        const plan = resolveFactionPlan(stateBefore, factionId, payload.planSelection);
        if (!plan.ok) {
            const optionId = String(payload.planSelection?.optionId || '');
            const techId = optionId.startsWith('research-') ? optionId.slice('research-'.length) : null;
            const gating = techId ? resolveFactionResearchGating(stateBefore, factionId, techId) : null;
            const planError = plan.code === 'expired_plan'
                ? '预检计划已过期，请重新获取候选。'
                : (plan.code === 'unauthorized_plan'
                    ? '当前势力无权执行该预检计划。'
                    : '预检计划已失效，请重新获取候选。');
            return {
                ...context,
                ok: false,
                status: 'rejected',
                code: plan.code,
                error: planError,
                ...(gating && !gating.ok && gating.code === 'missing_facilities'
                    ? {
                        availabilityReason: gating.code,
                        missingFacilities: gating.missingFacilities,
                        formattedError: gating.formattedError,
                    }
                    : {}),
            };
        }
        if (plan.decision?.researchSelection) {
            const gating = resolveFactionResearchGating(stateBefore, factionId, plan.decision.researchSelection);
            if (!gating.ok) {
                return {
                    ...context,
                    ok: false,
                    status: 'rejected',
                    code: gating.code,
                    reason: gating.reason,
                    ...(gating.missingFacilities.length ? { missingFacilities: gating.missingFacilities } : {}),
                    ...(gating.missingPrerequisites.length ? { missingPrerequisites: gating.missingPrerequisites } : {}),
                    error: gating.formattedError || gating.reason,
                };
            }
        }
        Object.assign(decision, plan.decision);
    } else if (toolName === 'submit_command_batch') {
        const rawActions = Array.isArray(payload.actions) ? payload.actions : [];
        if (strategic) decision.commandIntents.push(...rawActions);
        else rawActions.forEach((act) => {
            const mapped = normalizeMcpActionToProposalOrIntent(act, factionId);
            if (!mapped) return;
            if (mapped.kind === 'intent') decision.commandIntents.push(mapped.item);
            else decision.proposals.push(mapped.item);
        });
        if (Array.isArray(payload.commandIntents)) {
            decision.commandIntents.push(...payload.commandIntents);
        }
        if (Array.isArray(payload.proposals)) {
            decision.proposals.push(...payload.proposals);
        }
        if (payload.research_selection || payload.researchSelection) {
            decision.researchSelection = String(payload.research_selection || payload.researchSelection).trim();
        }
        decision.reasoningSummary = String(payload.reasoning_summary || payload.reasoningSummary || '外部 MCP 指挥官下达战略指令').trim();
        decision.thinkingTrace = String(payload.thinking_trace || payload.thinkingTrace || '').trim();
        if (payload.long_term_goal || payload.short_term_objective) {
            decision.memoryPatch = {
                ...(payload.long_term_goal ? { longTermGoal: String(payload.long_term_goal).trim() } : {}),
                ...(payload.short_term_objective ? { shortTermObjective: String(payload.short_term_objective).trim() } : {}),
            };
        }
    } else if (toolName === 'diplomacy_action') {
        const actionType = String(payload.action || '').trim().toUpperCase();
        const targetId = String(payload.target_faction_id || payload.targetFactionId || '').trim();
        if (actionType === 'SEND_CABLE') {
            const recipients = Array.isArray(payload.recipient_faction_ids) && payload.recipient_faction_ids.length > 0
                ? payload.recipient_faction_ids.map((id) => String(id).trim()).filter(Boolean)
                : (targetId ? [targetId] : []);
            const message = String(payload.message || '').trim();
            if (recipients.length === 0 || !message) {
                return { commandId, ok: false, error: 'SEND_CABLE 必须提供 target_faction_id 或 recipient_faction_ids 以及 message 正文。' };
            }
            decision.diplomaticCables.push({
                toFactionIds: recipients,
                subject: String(payload.subject || 'MCP 加密外交电报').trim(),
                message,
                stance: String(payload.tone || payload.stance || 'neutral').trim(),
            });
            decision.reasoningSummary = `向 ${recipients.join(', ')} 发送秘密外交电报`;
        } else if (actionType === 'ACCEPT_PROPOSAL' || actionType === 'REJECT_PROPOSAL') {
            if (!targetId) {
                return { commandId, ok: false, error: `${actionType} 必须提供 target_faction_id。` };
            }
            decision.diplomaticResponses.push({
                from_faction_id: targetId,
                proposal_type: String(payload.proposal_type || payload.proposalType || 'ceasefire').trim().toLowerCase(),
                response: actionType === 'ACCEPT_PROPOSAL' ? 'ACCEPT' : 'REJECT',
            });
            decision.reasoningSummary = `${actionType === 'ACCEPT_PROPOSAL' ? '接受' : '拒绝'}来自 ${targetId} 的外交提案`;
        } else if (actionType === 'DECLARE_WAR' || actionType === 'PROPOSE_CEASEFIRE' || actionType === 'PROPOSE_ALLIANCE') {
            if (!targetId) {
                return { commandId, ok: false, error: `${actionType} 必须提供 target_faction_id。` };
            }
            decision.proposals.push({
                operationType: ACTION_TYPES[actionType],
                params: { to_faction_id: targetId },
            });
            decision.reasoningSummary = `对 ${targetId} 发起外交行动：${actionType}`;
        } else {
            return { commandId, ok: false, error: `不支持的外交动作类型: ${actionType}` };
        }
    } else if (toolName === 'move_to_tile' || toolName === 'assault_tile' || toolName === 'frontline_advance') {
        const intentType = toolName === 'move_to_tile'
            ? 'MOVE_TO_TILE'
            : (toolName === 'frontline_advance' ? 'FRONTLINE_ADVANCE' : 'ASSAULT_TILE');
        let targetTileId = String(payload.target_tile_id || payload.targetTileId || payload.tile_id || payload.tileId || '').trim() || null;
        const targetStateId = String(payload.target_state_id || payload.targetStateId || payload.target_territory_id || payload.to_territory_id || payload.targetTerritoryId || '').trim() || null;
        const rawQ = payload.target_q ?? payload.targetQ ?? payload.q;
        const rawR = payload.target_r ?? payload.targetR ?? payload.r;
        if (!targetTileId && rawQ !== undefined && rawR !== undefined && Number.isInteger(Number(rawQ)) && Number.isInteger(Number(rawR))) {
            targetTileId = stateBefore.campaignMap?.hexGrid?.tileIdByHexKey?.[makeHexKey(Number(rawQ), Number(rawR))] || null;
        }
        if (!targetTileId && Number.isFinite(Number(payload.target_plane_x)) && Number.isFinite(Number(payload.target_plane_y))) {
            targetTileId = pickTileAtPlane(stateBefore.campaignMap, Number(payload.target_plane_x), Number(payload.target_plane_y))?.id || null;
        }
        if (!targetTileId && !targetStateId) {
            return { commandId, ok: false, error: `${toolName} 必须提供有效的 target_tile_id、六角坐标 (target_q, target_r)、归一化坐标或 target_territory_id。` };
        }
        decision.commandIntents.push({
            type: intentType,
            factionId,
            targetTileId,
            targetStateId,
            formationIds: Array.isArray(payload.formation_ids)
                ? payload.formation_ids
                : (Array.isArray(payload.formationIds) ? payload.formationIds : undefined),
        });
        decision.reasoningSummary = String(payload.reason || `${intentType} -> ${targetTileId || targetStateId}`).trim();
    } else if (toolName === 'build_tile_defense') {
        let tileId = String(payload.tile_id || payload.tileId || payload.target_tile_id || '').trim() || null;
        const rawQ = payload.q ?? payload.target_q;
        const rawR = payload.r ?? payload.target_r;
        if (!tileId && rawQ !== undefined && rawR !== undefined && Number.isInteger(Number(rawQ)) && Number.isInteger(Number(rawR))) {
            tileId = stateBefore.campaignMap?.hexGrid?.tileIdByHexKey?.[makeHexKey(Number(rawQ), Number(rawR))] || null;
        }
        if (!tileId && Number.isFinite(Number(payload.plane_x)) && Number.isFinite(Number(payload.plane_y))) {
            tileId = pickTileAtPlane(stateBefore.campaignMap, Number(payload.plane_x), Number(payload.plane_y))?.id || null;
        }
        const kind = String(payload.site_kind || payload.kind || payload.defense_kind || payload.defenseKind || 'fortification').trim();
        if (!tileId) {
            return { commandId, ok: false, error: 'build_tile_defense 必须提供有效的 tile_id、六角坐标 (q, r) 或 (plane_x, plane_y)。' };
        }
        decision.commandIntents.push({
            type: 'BUILD_TILE_DEFENSE',
            factionId,
            kind,
            tileId,
        });
        decision.reasoningSummary = `在微地块 ${tileId} 修筑前线设施 ${kind}`;
    } else if (toolName === 'move_to_point' || toolName === 'advance_to_point') {
        const intentType = toolName === 'move_to_point' ? 'MOVE_TO_POINT' : 'ADVANCE_TO_POINT';
        const tx = Number(payload.target_plane_x ?? payload.targetPlaneX ?? payload.planeX ?? payload.x);
        const ty = Number(payload.target_plane_y ?? payload.targetPlaneY ?? payload.planeY ?? payload.y);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
            return { commandId, ok: false, error: `${toolName} 必须提供有效的 target_plane_x / target_plane_y（0..1 归一化地图坐标）。` };
        }
        decision.commandIntents.push({
            type: intentType,
            factionId,
            targetPlaneX: tx,
            targetPlaneY: ty,
            formationIds: Array.isArray(payload.formation_ids)
                ? payload.formation_ids
                : (Array.isArray(payload.formationIds) ? payload.formationIds : undefined),
        });
        decision.reasoningSummary = String(payload.reason || (intentType === 'MOVE_TO_POINT'
            ? `军团自由坐标机动至 (${Math.round(tx * 1000)}, ${Math.round(ty * 1000)})`
            : `军团自由坐标推进战线至 (${Math.round(tx * 1000)}, ${Math.round(ty * 1000)})`)).trim();
    } else if (toolName === 'build_at_point') {
        const px = Number(payload.plane_x ?? payload.planeX ?? payload.x);
        const py = Number(payload.plane_y ?? payload.planeY ?? payload.y);
        const siteKind = String(payload.site_kind || payload.siteKind || payload.kind || '').trim();
        if (!Number.isFinite(px) || !Number.isFinite(py) || !siteKind) {
            return { commandId, ok: false, error: 'build_at_point 必须提供 site_kind 与有效的 plane_x / plane_y 坐标。' };
        }
        decision.commandIntents.push({
            type: 'BUILD_AT_POINT',
            factionId,
            siteKind,
            planeX: px,
            planeY: py,
        });
        decision.reasoningSummary = `在坐标 (${Math.round(px * 1000)}, ${Math.round(py * 1000)}) 建设 ${siteKind}`;
    } else if (toolName === 'configure_theater_staff') {
        const enabled = payload.enabled !== false;
        const posture = String(payload.posture || 'DEFENSIVE_HOLD').trim().toUpperCase();
        decision.proposals.push({
            type: ACTION_TYPES.CONFIGURE_THEATER_STAFF,
            enabled,
            posture,
        });
        decision.reasoningSummary = enabled
            ? `启用战区参谋长托管（姿态：${posture}）`
            : '关闭战区参谋长前线托管';
    } else {
        return { commandId, ok: false, error: `未知 MCP 指令工具: ${toolName}` };
    }

    if (strategic) {
        decision.commandIntents = decision.commandIntents.map((intent, i) => intent?.type === 'AUTONOMY_GOAL'
            ? { ...intent, requestId: intent.requestId ?? `${commandId}:${i}` } : intent);
    }
    const startedAt = Date.now();
    try {
        const result = await dispatch(submitAiDecision({
            factionId,
            decision,
            aiMeta: {
                source: 'mcp',
                mcpCommandId: commandId,
                ...(mcpBatchKey ? { mcpBatchKey } : {}),
                ...(toolName === 'submit_command_batch' && payload.planId ? { mcpPlan: payload.planSelection } : {}),
                model: clientName,
                providerLabel: 'MCP Token',
                reasoningEffort: null,
                thinkingTrace: decision.thinkingTrace || '',
                latencyMs: Math.max(1, Date.now() - startedAt),
            },
        }));
        const stateAfter = getState?.()?.game?.game;
        const hostReceipt = result?.payload?.aiDecisionReceipt;
        if (hostReceipt?.commandId === commandId && hostReceipt.factionId === factionId) {
            return {
                ...context,
                ...enrichMcpResearchReceipt(hostReceipt, stateAfter || stateBefore, factionId, decision.researchSelection || requestedResearchId),
            };
        }
        const receipt = buildMcpCommandReceipt(stateAfter, factionId, commandId);
        if (receipt) {
            return {
                ...context,
                ...enrichMcpResearchReceipt(receipt, stateAfter || stateBefore, factionId, decision.researchSelection || requestedResearchId),
            };
        }
        if (submitAiDecision.rejected.match(result)) {
            return {
                ...context,
                ok: false,
                status: 'dispatch_failed',
                error: result.payload || result.error?.message || '引擎未确认提交。',
            };
        }
        return { ...context, ok: false, status: 'unconfirmed', error: '未收到此命令的引擎回执。' };
    } catch (error) {
        return { ...context, ok: false, status: 'unconfirmed', error: error?.message || '未收到此命令的引擎回执。' };
    }
}

class McpHostBridgeManager {
    dispatch = null;
    getState = null;
    gameClient = null;
    timerId = null;
    syncInFlight = false;
    provisionInFlight = false;
    pendingReceiptsByBridgeId = new Map();
    telemetryByFactionId = {};
    listeners = new Set();

    subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        this.listeners.add(listener);
        listener(this.getStatusSnapshot());
        return () => this.listeners.delete(listener);
    }

    emit() {
        const snap = this.getStatusSnapshot();
        this.listeners.forEach((fn) => {
            try {
                fn(snap);
            } catch {
                // ignore listener errors
            }
        });
    }

    getStatusSnapshot() {
        return {
            running: Boolean(this.timerId),
            telemetryByFactionId: { ...this.telemetryByFactionId },
        };
    }

    start({ dispatch, getState, gameClient }) {
        this.dispatch = dispatch;
        this.getState = getState;
        this.gameClient = gameClient;
        if (this.timerId) return;
        this.timerId = setInterval(() => {
            void this.syncNow();
        }, HOST_SYNC_INTERVAL_MS);
        void this.syncNow();
        this.emit();
    }

    stop() {
        if (this.timerId) {
            clearInterval(this.timerId);
            this.timerId = null;
        }
        this.syncInFlight = false;
        this.provisionInFlight = false;
        this.pendingReceiptsByBridgeId.clear();
        this.emit();
    }

    _collectManagedMcpFactions() {
        const state = this.getState?.();
        const game = state?.game?.game;
        if (!game) return [];
        const isOnline = Boolean(state?.room?.isOnline && this.gameClient?.isOnline);
        const configs = this.gameClient?.getAiConfigurations?.() || {};
        const managed = [];
        for (const [fid, cfg] of Object.entries(configs)) {
            const faction = game.factions?.[fid];
            if (!faction || faction.isHuman || faction.isDefeated) continue;
            if (!isMcpTokenMode(cfg)) continue;
            if (isOnline && typeof this.gameClient?.isMyAiResponsibility === 'function' && !this.gameClient.isMyAiResponsibility(fid)) {
                continue;
            }
            managed.push({
                factionId: fid,
                factionName: faction.name || cfg.name || fid,
                config: cfg,
            });
        }
        return managed;
    }

    async _ensureTokensProvisioned(managed) {
        const missing = managed.filter((m) => !m.config.mcpBridgeId || !m.config.mcpBridgeSecret || !m.config.mcpToken);
        if (missing.length === 0 || this.provisionInFlight) return;
        this.provisionInFlight = true;
        try {
            const existing = managed.find((m) => m.config.mcpBridgeId && m.config.mcpBridgeSecret);
            const session = await createMcpTokenSession({
                factions: managed.map((m) => ({ factionId: m.factionId, factionName: m.factionName })),
                bridgeId: existing?.config?.mcpBridgeId || '',
                bridgeSecret: existing?.config?.mcpBridgeSecret || '',
                matchLabel: 'Silicon Hegemony Active Match',
            });
            const currentConfigs = this.gameClient?.getAiConfigurations?.() || {};
            const nextConfigs = { ...currentConfigs };
            managed.forEach((m) => {
                const issued = session.tokensByFactionId?.[m.factionId];
                if (!issued?.token) return;
                nextConfigs[m.factionId] = {
                    ...(nextConfigs[m.factionId] || {}),
                    aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
                    llmEnabled: false,
                    mcpBridgeId: session.bridgeId,
                    mcpBridgeSecret: session.bridgeSecret,
                    mcpToken: issued.token,
                    mcpExpiresAtMs: session.expiresAtMs || 0,
                };
                if (this.gameClient?.isOnline && typeof this.gameClient.saveLocalAiConfig === 'function') {
                    this.gameClient.saveLocalAiConfig(m.factionId, {
                        aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
                        mcpBridgeId: session.bridgeId,
                        mcpBridgeSecret: session.bridgeSecret,
                        mcpToken: issued.token,
                        mcpExpiresAtMs: session.expiresAtMs || 0,
                    });
                }
            });
            if (!this.gameClient?.isOnline && typeof this.gameClient?.setAiConfigurations === 'function') {
                this.gameClient.setAiConfigurations(nextConfigs);
            }
            this.emit();
        } catch (err) {
            console.warn('[McpHostBridge] 自动签发临时 MCP Token 失败:', redactMcpSecrets(err?.message || err));
        } finally {
            this.provisionInFlight = false;
        }
    }

    async syncNow() {
        if (this.syncInFlight || !this.dispatch || !this.getState) return;
        const managed = this._collectManagedMcpFactions();
        if (managed.length === 0) return;

        await this._ensureTokensProvisioned(managed);
        const ready = this._collectManagedMcpFactions().filter(
            (m) => m.config.mcpBridgeId && m.config.mcpBridgeSecret,
        );
        if (ready.length === 0) return;

        this.syncInFlight = true;
        try {
            const byBridge = new Map();
            ready.forEach((m) => {
                const key = `${m.config.mcpBridgeId}|${m.config.mcpBridgeSecret}`;
                if (!byBridge.has(key)) {
                    byBridge.set(key, {
                        bridgeId: m.config.mcpBridgeId,
                        bridgeSecret: m.config.mcpBridgeSecret,
                        factions: [],
                    });
                }
                byBridge.get(key).factions.push(m);
            });

            const game = this.getState?.()?.game?.game;
            if (!game) return;

            for (const group of byBridge.values()) {
                const snapshotsByFactionId = {};
                group.factions.forEach((m) => {
                    const snap = buildMcpFactionSnapshot(game, m.factionId);
                    if (snap) snapshotsByFactionId[m.factionId] = snap;
                });
                const pendingReceipts = this.pendingReceiptsByBridgeId.get(group.bridgeId) || [];

                const url = `${getMcpApiBasePath()}/bridge/${encodeURIComponent(group.bridgeId)}/sync`;
                const resp = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        bridgeSecret: group.bridgeSecret,
                        factions: group.factions.map((m) => ({ factionId: m.factionId, factionName: m.factionName })),
                        snapshotsByFactionId,
                        receipts: pendingReceipts,
                        gameMeta: {
                            gameStatus: game.gameStatus,
                            simulationTimeMs: game.simulationTimeMs ?? 0,
                            day: game.turn?.number ?? 1,
                            isPaused: Boolean(this.getState?.()?.game?.isPaused),
                        },
                    }),
                });
                if (!resp.ok) {
                    if (resp.status === 401) {
                        // 会话已过期或令牌已撤回：记录脱敏遥测状态，严禁泄露密钥/令牌
                        const nowMs = Date.now();
                        group.factions.forEach((m) => {
                            this.telemetryByFactionId[m.factionId] = {
                                ...(this.telemetryByFactionId[m.factionId] || {}),
                                authRevoked: true,
                                lastHttpStatus: 401,
                                updatedAtMs: nowMs,
                            };
                        });
                        this.emit();
                        continue;
                    }
                    continue;
                }
                const data = await resp.json().catch(() => null);
                if (!data?.ok) continue;
                this.pendingReceiptsByBridgeId.set(group.bridgeId, []);

                if (data.factionTelemetry && typeof data.factionTelemetry === 'object') {
                    this.telemetryByFactionId = {
                        ...this.telemetryByFactionId,
                        ...data.factionTelemetry,
                    };
                    this.emit();
                }

                const pendingCommands = Array.isArray(data.pendingCommands) ? data.pendingCommands : [];
                if (pendingCommands.length > 0) {
                    const executedReceipts = [];
                    for (const cmd of pendingCommands) {
                        const authorized = this._collectManagedMcpFactions().some((entry) => (
                            entry.factionId === cmd.factionId && entry.config.mcpBridgeId === group.bridgeId
                        ));
                        if (!authorized) {
                            executedReceipts.push({ commandId: cmd.commandId, factionId: cmd.factionId, ok: false,
                                status: 'rejected', code: 'authority_changed', error: '该势力的 MCP 托管已变更。' });
                            continue;
                        }
                        const receipt = await executeMcpBridgeCommand({
                            dispatch: this.dispatch,
                            getState: this.getState,
                            factionId: cmd.factionId,
                            command: cmd,
                        });
                        executedReceipts.push(receipt);
                    }
                    // 下一次同步一起回执和拉单，避免回执请求拉取下一批指令后丢失。
                    this.pendingReceiptsByBridgeId.set(group.bridgeId, executedReceipts);
                }
            }
        } catch (err) {
            const groupSecrets = ready.flatMap((m) => [m.config?.mcpBridgeSecret, m.config?.mcpToken]);
            console.warn('[McpHostBridge] 同步异常:', redactMcpSecrets(err?.message || err, groupSecrets));
        } finally {
            this.syncInFlight = false;
        }
    }
}

export const McpHostBridgeController = new McpHostBridgeManager();
