import {
  ACTION_POINT_COSTS,
  ACTION_TYPES,
  COSTS,
  RECRUITMENT_POLICIES,
  TECH_DOCTRINES,
  normalizeDoctrineId,
} from '../game/constants.js';
import {
  getFactionDoctrineLevel,
  resolveAttackResearchCost,
  resolveDiplomacyAndCyberModifiers,
  resolveDoctrineNextLevelCost,
  resolveEconomyModifiers,
  resolveRecruitGeneralCost,
} from '../game/unifiedModifiers.js';
import { getTechnologyProfile } from '../game/technologyCatalog.js';
import { getTechnologyAvailability } from '../game/technologySystem.js';
import { actionValidationRules } from '../game/actionValidation.js';
import { getAdjacentTerritories, getFocusedTheaterTerritorySet } from '../game/mapUtils.js';
import { isRetiredGroundAction, PIXEL_GROUND_FORMATION_ERROR } from '../game/formations/pixelFormationRules.js';
import { strategicOperationError, usesStrategicCommand } from '../game/battlefield/autonomy/strategicCommandPolicy.js';

const DEFAULT_OPERATION_DURATION_MS = 6000;
const DEFAULT_QUEUE_CAP = 4;

const ACTION_DURATIONS_MS = {
  [ACTION_TYPES.ATTACK]: 9000,
  [ACTION_TYPES.MOVE]: 5000,
  [ACTION_TYPES.MOVE_SUPPLY]: 5000,
  [ACTION_TYPES.RECRUIT]: 12000,
  [ACTION_TYPES.BUILD_FORTIFICATION]: 16000,
  [ACTION_TYPES.BUILD_FACTORY]: 18000,
  [ACTION_TYPES.BUILD_CIVILIAN_FACTORY]: 18000,
  [ACTION_TYPES.BUILD_SUPPLY_DEPOT]: 18000,
  [ACTION_TYPES.BUILD_PROPAGANDA_TOWER]: 18000,
  [ACTION_TYPES.SCOUT]: 7000,
  [ACTION_TYPES.ESPIONAGE]: 10000,
  [ACTION_TYPES.PROPAGANDA]: 10000,
  [ACTION_TYPES.LOBBYING]: 7000,
  [ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT]: 5000,
  [ACTION_TYPES.PROPOSE_TRADE_AGREEMENT]: 5000,
  [ACTION_TYPES.RESEARCH_ATTACK]: 22000,
  [ACTION_TYPES.RESEARCH_TECHNOLOGY]: 1000,
  [ACTION_TYPES.CHOOSE_DOCTRINE]: 6000,
  [ACTION_TYPES.RESEARCH_DOCTRINE]: 22000,
  [ACTION_TYPES.RECRUIT_GENERAL]: 8000,
  [ACTION_TYPES.MOVE_GENERAL]: 5000,
  [ACTION_TYPES.CYBER_ATTACK_BLACKOUT]: 11000,
  [ACTION_TYPES.CYBER_ATTACK_HEIST]: 11000,
  [ACTION_TYPES.CYBER_ATTACK_DEEPFAKE]: 11000,
};

const TERRITORY_ACTIONS = new Set([
  ACTION_TYPES.RECRUIT,
  ACTION_TYPES.BUILD_FORTIFICATION,
  ACTION_TYPES.BUILD_FACTORY,
  ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
  ACTION_TYPES.BUILD_SUPPLY_DEPOT,
  ACTION_TYPES.BUILD_PROPAGANDA_TOWER,
  ACTION_TYPES.PROPAGANDA,
  ACTION_TYPES.LOBBYING,
]);

const RELATION_TARGET_ACTIONS = new Set([
  ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT,
  ACTION_TYPES.PROPOSE_TRADE_AGREEMENT,
]);

function pushLimited(list, item, limit = 12) {
  const next = Array.isArray(list) ? [...list, item] : [item];
  return next.slice(-limit);
}

function getOperationDuration(type) {
  return ACTION_DURATIONS_MS[type] ?? DEFAULT_OPERATION_DURATION_MS;
}

function normalizeOperationType(proposal) {
  return proposal.operationType ?? proposal.type ?? proposal.actionType ?? proposal.action?.type;
}

function normalizeParams(proposal) {
  if (proposal.action) return { ...proposal.action };
  const params = { ...(proposal.params ?? {}) };
  if (params.territoryId && !params.territory_id) params.territory_id = params.territoryId;
  if (params.fromId && !params.from_territory_id) params.from_territory_id = params.fromId;
  if (params.toId && !params.to_territory_id) params.to_territory_id = params.toId;
  if (params.targetId && !params.target_territory_id) params.target_territory_id = params.targetId;
  if (params.targetFactionId && !params.target_faction_id) params.target_faction_id = params.targetFactionId;
  if (params.targetFactionId && !params.to_faction_id) params.to_faction_id = params.targetFactionId;
  if (params.doctrineId && !params.doctrine) params.doctrine = params.doctrineId;
  if (params.strategy && !params.doctrine) params.doctrine = params.strategy;
  if (params.doctrineName && !params.doctrine) params.doctrine = params.doctrineName;
  if (typeof params.doctrine === 'string') params.doctrine = normalizeDoctrineId(params.doctrine);
  if (params.technologyId && !params.technology_id) params.technology_id = params.technologyId;
  if (params.troops && !params.army_to_send) {
    params.army_to_send = { regulars: params.troops, militia: 0 };
  }
  if (params.troops && !params.army_amount) params.army_amount = params.troops;
  return params;
}

// Do not normalize away unauthorized fields (including a second nested
// action). Legacy adapters are still needed by the non-pixel game.
const PROPOSAL_META = new Set([
  'proposalId', 'id', 'operationType', 'type', 'actionType', 'priority', 'objective', 'goal', 'expectedOutcome',
  'expected_outcome', 'expectedGain', 'riskSummary', 'risk_summary', 'mainRisk', 'reason', 'intent', 'justification',
]);

function normalizeStrategicProposal(raw, index) {
  const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const { params, action, ...rest } = item;
  const type = normalizeOperationType(item);
  const fields = Object.entries(rest).filter(([key]) => !PROPOSAL_META.has(key));
  const body = action ?? params ?? Object.fromEntries(fields);
  let error;
  if ((params != null && action != null) || ((params != null || action != null) && fields.length)) {
    error = `战略提案不能夹带字段 ${fields[0]?.[0] ?? 'params'}。`;
  } else if (typeof body !== 'object' || Array.isArray(body)
      || [item.type, item.actionType, body.type].some(value => value != null && value !== type)) {
    error = '战略提案的类型或参数不一致。';
  } else {
    error = strategicOperationError({ ...body, type });
  }
  const proposal = normalizeProposal({ ...item, params: null, action: { ...body, type } }, index);
  if (error) proposal.admissionError = error;
  return proposal;
}

function normalizeProposal(proposal, index) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) proposal = {};
  const operationType = normalizeOperationType(proposal);
  const params = normalizeParams(proposal);
  const action = {
    ...params,
    type: operationType,
  };

  return {
    id: proposal.proposalId ?? proposal.id ?? `proposal_${index + 1}`,
    operationType,
    priority: Number.isFinite(Number(proposal.priority)) ? Number(proposal.priority) : 0,
    objective: proposal.objective ?? proposal.goal ?? '',
    expectedOutcome: proposal.expectedOutcome ?? proposal.expected_outcome ?? proposal.expectedGain ?? '',
    riskSummary: proposal.riskSummary ?? proposal.risk_summary ?? proposal.mainRisk ?? '',
    reason: proposal.reason ?? proposal.intent ?? proposal.justification ?? '',
    action,
  };
}

export function normalizeDecisionToBatch(decision, aiMeta = null, strategic = false) {
  const proposals =
    decision?.proposals ??
    decision?.operationProposals ??
    decision?.operations ??
    decision?.actions ??
    [];

  const normalizedProposals = Array.isArray(proposals)
    ? proposals
        .map(strategic ? normalizeStrategicProposal : normalizeProposal)
        .filter((proposal) => strategic || Boolean(proposal.operationType))
        .sort((a, b) => b.priority - a.priority)
    : [];

  return {
    proposals: normalizedProposals,
    researchProposal: decision?.researchProposal ?? decision?.research_proposal ?? null,
    researchSelection: decision?.researchSelection ?? decision?.research_selection ?? null,
    intelProposal: decision?.intelProposal ?? decision?.intel_proposal ?? null,
    diplomaticResponses: decision?.diplomaticResponses ?? decision?.diplomatic_responses ?? [],
    memoryPatch: decision?.memoryPatch ?? decision?.memory_patch ?? null,
    aiMeta: aiMeta ?? decision?._aiMeta ?? null,
    reasoningSummary:
      decision?.reasoningSummary ??
      decision?.reasoning_summary ??
      decision?.justification ??
      '未提供 reasoningSummary。',
  };
}

function getActionPointCost(action) {
  return ACTION_POINT_COSTS[action.type] ?? 1;
}

function getMoneyCost(action, faction, state = null) {
  const buildMult = faction?.id ? resolveEconomyModifiers(state || { factions: { [faction.id]: faction } }, faction.id).buildCostMult : 1.0;
  switch (action.type) {
    case ACTION_TYPES.RECRUIT: {
      const policy = RECRUITMENT_POLICIES[action.policy];
      return policy?.cost ?? 100;
    }
    case ACTION_TYPES.BUILD_FORTIFICATION:
      return Math.round(COSTS.BUILD_FORTIFICATION * buildMult);
    case ACTION_TYPES.BUILD_FACTORY:
      return Math.round(COSTS.BUILD_FACTORY * buildMult);
    case ACTION_TYPES.BUILD_CIVILIAN_FACTORY:
      return Math.round(COSTS.BUILD_CIVILIAN_FACTORY * buildMult);
    case ACTION_TYPES.BUILD_SUPPLY_DEPOT:
      return Math.round(COSTS.BUILD_SUPPLY_DEPOT * buildMult);
    case ACTION_TYPES.BUILD_PROPAGANDA_TOWER:
      return Math.round(COSTS.BUILD_PROPAGANDA_TOWER * buildMult);
    case ACTION_TYPES.SCOUT:
      return COSTS.SCOUT;
    case ACTION_TYPES.ESPIONAGE:
      return COSTS.ESPIONAGE;
    case ACTION_TYPES.PROPAGANDA:
      return COSTS.PROPAGANDA;
    case ACTION_TYPES.LOBBYING:
      return COSTS.LOBBYING;
    case ACTION_TYPES.RESEARCH_ATTACK:
      return resolveAttackResearchCost(faction);
    case ACTION_TYPES.RESEARCH_TECHNOLOGY:
      return 0;
    case ACTION_TYPES.RESEARCH_DOCTRINE:
      return resolveDoctrineNextLevelCost(faction);
    case ACTION_TYPES.RECRUIT_GENERAL:
      return resolveRecruitGeneralCost(faction);
    default:
      return 0;
  }
}

function getComputingPowerCost(action, faction, state = null) {
  const cyberMult = faction?.id
    ? resolveDiplomacyAndCyberModifiers(state || { factions: { [faction.id]: faction } }, faction.id).cyberCostMult
    : 1.0;
  switch (action.type) {
    case ACTION_TYPES.CYBER_ATTACK_BLACKOUT:
      return Math.round((COSTS.CYBER_BLACKOUT ?? 0) * cyberMult);
    case ACTION_TYPES.CYBER_ATTACK_HEIST:
      return Math.round((COSTS.CYBER_HEIST ?? 0) * cyberMult);
    case ACTION_TYPES.CYBER_ATTACK_DEEPFAKE:
      return Math.round((COSTS.CYBER_DEEPFAKE ?? 0) * cyberMult);
    default:
      return 0;
  }
}

function getOwnedTerritories(state, factionId) {
  return Object.values(state.territories ?? {}).filter((territory) => territory.owner === factionId);
}

function getActionTerritoryIds(action = {}) {
  return [
    action.territory_id,
    action.territoryId,
    action.target_territory_id,
    action.targetTerritoryId,
    action.from_territory_id,
    action.fromTerritoryId,
    action.fromId,
    action.to_territory_id,
    action.toTerritoryId,
    action.toId,
  ].filter(Boolean);
}

function validateTheaterScope(state, action) {
  const theaterTerritorySet = getFocusedTheaterTerritorySet(state);
  if (!theaterTerritorySet) {
    return { ok: true };
  }

  const outOfTheaterTerritoryIds = getActionTerritoryIds(action)
    .filter((territoryId) => !theaterTerritorySet.has(territoryId));
  if (outOfTheaterTerritoryIds.length === 0) {
    return { ok: true };
  }

  return {
    ok: false,
    reason: `国家聚焦战区外 operation 被拒绝：${[...new Set(outOfTheaterTerritoryIds)].join(', ')} 不在当前显示国家内。`,
  };
}

export function validateRealtimeAction(state, factionId, action) {
  const faction = state.factions?.[factionId];
  if (!faction) {
    return { ok: false, reason: `未知 faction: ${factionId}` };
  }
  if (usesStrategicCommand(state)) {
    const reason = strategicOperationError(action);
    if (reason) return { ok: false, reason };
  }
  if (state.pixelSandboxEnabled && isRetiredGroundAction(action.type)) {
    return { ok: false, reason: PIXEL_GROUND_FORMATION_ERROR };
  }

  const validator = actionValidationRules[action.type];
  const paramError = validator ? validator(action, state) : `未知 action type: ${action.type}`;
  if (paramError) {
    return { ok: false, reason: paramError };
  }

  // Era-bound item research must not reserve an action point or enter the queue while locked.
  if (action.type === ACTION_TYPES.RESEARCH_TECHNOLOGY) {
    const id = action.technology_id ?? action.technologyId;
    if (getTechnologyProfile(id)?.minimumEraIndex != null) {
      const gate = getTechnologyAvailability(faction, id, state);
      if (!gate.available || faction.technology?.researching) {
        return { ok: false, reason: gate.reason === 'era_locked' ? '须先进入现代时代。' : '该研究已完成或科研位正忙。' };
      }
    }
  }

  const theaterValidation = validateTheaterScope(state, action);
  if (!theaterValidation.ok) {
    return theaterValidation;
  }

  if (TERRITORY_ACTIONS.has(action.type)) {
    const territoryId = action.territory_id ?? action.territoryId;
    const territory = state.territories?.[territoryId];
    if (!territory) return { ok: false, reason: `未知领土: ${territoryId}` };
    if (territory.owner !== factionId) return { ok: false, reason: '目标领土不属于该 faction。' };
  }

  if (action.type === ACTION_TYPES.RECRUIT) {
    const policy = RECRUITMENT_POLICIES[action.policy];
    if (!policy) {
      return { ok: false, reason: `未知征兵政策: ${action.policy}` };
    }
    const territoryId = action.territory_id ?? action.territoryId;
    const territory = state.territories?.[territoryId];
    if (!territory) {
      return { ok: false, reason: `未知领土: ${territoryId}` };
    }
    if ((territory.satisfaction ?? 0) < policy.threshold) {
      return {
        ok: false,
        reason: `民众支持度不足 (${Math.round(territory.satisfaction ?? 0)} < ${policy.threshold})。`,
      };
    }
  }

  if (action.type === ACTION_TYPES.ATTACK) {
    const fromId = action.from_territory_id ?? action.fromId;
    const toId = action.to_territory_id ?? action.toId;
    const from = state.territories?.[fromId];
    const to = state.territories?.[toId];
    if (!from || !to) return { ok: false, reason: '进攻来源或目标领土不存在。' };
    if (from.owner !== factionId) return { ok: false, reason: '进攻来源不属于该 faction。' };
    if (to.owner === factionId) return { ok: false, reason: '不能攻击自身领土。' };
    if (!getAdjacentTerritories(from.id).some((id) => id === to.id)) {
      return { ok: false, reason: '进攻目标不与来源领土邻接。' };
    }
    const regulars = action.army_to_send?.regulars ?? 0;
    const militia = action.army_to_send?.militia ?? 0;
    if ((from.army?.regulars ?? 0) < regulars || (from.army?.militia ?? 0) < militia) {
      return { ok: false, reason: '来源领土兵力不足。' };
    }
  }

  if (action.type === ACTION_TYPES.MOVE || action.type === ACTION_TYPES.MOVE_SUPPLY) {
    const fromId = action.from_territory_id ?? action.fromId;
    const toId = action.to_territory_id ?? action.toId;
    const from = state.territories?.[fromId];
    const to = state.territories?.[toId];
    if (!from || !to) return { ok: false, reason: '移动来源或目标领土不存在。' };
    if (from.owner !== factionId || to.owner !== factionId) {
      return { ok: false, reason: '移动两端必须都属于该 faction。' };
    }
    if (!getAdjacentTerritories(from.id).some((id) => id === to.id)) {
      return { ok: false, reason: '移动目标不与来源领土邻接。' };
    }
    if (action.type === ACTION_TYPES.MOVE && (from.army?.regulars ?? 0) < (action.army_amount ?? 0)) {
      return { ok: false, reason: '来源领土兵力不足。' };
    }
  }

  if (action.type === ACTION_TYPES.SCOUT) {
    const target = state.territories?.[action.territory_id ?? action.territoryId];
    if (!target) return { ok: false, reason: `未知目标领土: ${action.territory_id}` };
    if (target.owner === factionId) return { ok: false, reason: '不需要对自身领土执行该情报行动。' };
  }

  if (action.type === ACTION_TYPES.ESPIONAGE && action.target_territory_id) {
    const target = state.territories?.[action.target_territory_id];
    if (!target) return { ok: false, reason: `未知目标领土: ${action.target_territory_id}` };
    if (target.owner === factionId) return { ok: false, reason: '不需要对自身领土执行该情报行动。' };
  }

  if (RELATION_TARGET_ACTIONS.has(action.type)) {
    if (!state.factions?.[action.to_faction_id]) {
      return { ok: false, reason: `未知外交目标: ${action.to_faction_id}` };
    }
    if (action.to_faction_id === factionId) {
      return { ok: false, reason: '不能对自身发起外交行动。' };
    }
  }

  if (action.type === ACTION_TYPES.CHOOSE_DOCTRINE) {
    if (faction.doctrine) return { ok: false, reason: '已确立国家战略，无法重复选择。' };
    if (!TECH_DOCTRINES[action.doctrine]) return { ok: false, reason: `无效的国家战略: ${action.doctrine}` };
  }

  if (action.type === ACTION_TYPES.RESEARCH_DOCTRINE) {
    if (!faction.doctrine || !TECH_DOCTRINES[faction.doctrine]) return { ok: false, reason: '尚未选择国家战略。' };
    if (getFactionDoctrineLevel(faction) >= TECH_DOCTRINES[faction.doctrine].levels.length) {
      return { ok: false, reason: '国家战略等级已满。' };
    }
  }

  if (action.type === ACTION_TYPES.RECRUIT_GENERAL) {
    const territory = state.territories?.[action.territory_id ?? action.territoryId];
    if (!territory || territory.owner !== factionId) return { ok: false, reason: '招募将领目标领土必须属于该 faction。' };
    if (territory.generalId) return { ok: false, reason: '该领土已驻扎将领。' };
  }

  if (action.type === ACTION_TYPES.MOVE_GENERAL) {
    const gen = (faction.generals || []).find((g) => g.id === (action.general_id ?? action.generalId));
    const to = state.territories?.[action.to_territory_id ?? action.toTerritoryId ?? action.toId];
    if (!gen) return { ok: false, reason: '找不到指定将领。' };
    if (!to || to.owner !== factionId) return { ok: false, reason: '调动将领目的地必须属于该 faction。' };
    if (to.generalId) return { ok: false, reason: '目标领土已驻扎将领。' };
  }

  if (getOwnedTerritories(state, factionId).length === 0) {
    return { ok: false, reason: '该 faction 已无领土，不能提交 operation。' };
  }

  return { ok: true };
}

function countActiveOperations(state, factionId) {
  return Object.values(state.operations ?? {}).filter(
    (operation) =>
      operation.factionId === factionId &&
      (operation.status === 'running' || operation.status === 'queued'),
  ).length;
}

function countRunningOperations(state, factionId) {
  return Object.values(state.operations ?? {}).filter(
    (operation) => operation.factionId === factionId && operation.status === 'running',
  ).length;
}

function nextOperationId(state) {
  const next = state.realtime.nextOperationId ?? 1;
  state.realtime.nextOperationId = next + 1;
  return `op_${String(next).padStart(5, '0')}`;
}

function nextJobId(state) {
  const next = state.realtime.nextJobId ?? 1;
  state.realtime.nextJobId = next + 1;
  return `job_${String(next).padStart(5, '0')}`;
}

function createAcceptedOperation(state, factionId, proposal, resourceCost, startsImmediately, options = {}) {
  const now = state.simulationTimeMs ?? 0;
  const durationMs = getOperationDuration(proposal.action.type);
  const operationId = nextOperationId(state);
  const jobId = nextJobId(state);
  const status = startsImmediately ? 'running' : 'queued';

  state.operations[operationId] = {
    id: operationId,
    factionId,
    proposalId: proposal.id,
    type: proposal.action.type,
    action: proposal.action,
    priority: proposal.priority,
    decisionRecordId: options.decisionRecordId ?? null,
    objective: proposal.objective || proposal.reason || `${proposal.action.type} operation`,
    expectedOutcome: proposal.expectedOutcome || '',
    riskSummary: proposal.riskSummary || '',
    reason: proposal.reason,
    status,
    createdAtMs: now,
    startedAtMs: startsImmediately ? now : null,
    completedAtMs: null,
    jobId,
    reservedResources: resourceCost,
  };

  state.jobs[jobId] = {
    id: jobId,
    operationId,
    factionId,
    action: proposal.action,
    status,
    createdAtMs: now,
    startedAtMs: startsImmediately ? now : null,
    endsAtMs: startsImmediately ? now + durationMs : null,
    durationMs,
    reservedResources: resourceCost,
  };

  return { operationId, jobId, status };
}

export function admitOperationProposalBatch(state, factionId, decision, options = {}) {
  const batch = normalizeDecisionToBatch(decision, null, usesStrategicCommand(state));
  const faction = state.factions?.[factionId];
  const aiState = state.aiStates?.[factionId];
  const shouldUpdateAiState = options.updateAiState !== false;

  if (!faction || (!aiState && shouldUpdateAiState)) {
    return {
      accepted: [],
      deferred: [],
      rejected: [{ reason: `未知 faction 或 AI 状态: ${factionId}` }],
      batch,
    };
  }

  const accepted = [];
  const deferred = [];
  const rejected = [];
  const queueCap = faction.commandQueueCap ?? DEFAULT_QUEUE_CAP;
  const operationSlots = faction.operationSlots ?? 1;

  let remainingActionPoints = faction.actionPoints ?? 0;
  let reservedMoney = faction.reservedMoney ?? 0;
  let reservedComputingPower = faction.reservedComputingPower ?? 0;

  for (const proposal of batch.proposals) {
    const validation = proposal.admissionError
      ? { ok: false, reason: proposal.admissionError }
      : validateRealtimeAction(state, factionId, proposal.action);
    if (!validation.ok) {
      rejected.push({ proposal, reason: validation.reason });
      continue;
    }

    if (countActiveOperations(state, factionId) >= queueCap) {
      deferred.push({ proposal, reason: 'operation 队列已满。' });
      continue;
    }

    const apCost = getActionPointCost(proposal.action);
    const moneyCost = getMoneyCost(proposal.action, faction, state);
    const computingPowerCost = getComputingPowerCost(proposal.action, faction, state);
    const availableMoney = (faction.money ?? 0) - reservedMoney;
    const availableComputingPower = (faction.computing_power ?? 0) - reservedComputingPower;

    if (remainingActionPoints < apCost) {
      deferred.push({ proposal, reason: `行动点不足，需要 ${apCost}。` });
      continue;
    }

    if (availableMoney < moneyCost) {
      deferred.push({ proposal, reason: `资金不足，需要 ${moneyCost}。` });
      continue;
    }

    if (availableComputingPower < computingPowerCost) {
      deferred.push({ proposal, reason: `算力不足，需要 ${computingPowerCost}。` });
      continue;
    }

    remainingActionPoints -= apCost;
    reservedMoney += moneyCost;
    reservedComputingPower += computingPowerCost;

    const startsImmediately = countRunningOperations(state, factionId) < operationSlots;
    const resourceCost = {
      actionPoints: apCost,
      money: moneyCost,
      computingPower: computingPowerCost,
    };
    const result = createAcceptedOperation(state, factionId, proposal, resourceCost, startsImmediately, {
      decisionRecordId: options.decisionRecordId,
    });
    accepted.push({ proposal, ...result });
  }

  faction.actionPoints = remainingActionPoints;
  faction.reservedMoney = reservedMoney;
  faction.reservedComputingPower = reservedComputingPower;

  deferred.forEach((item) => {
    state.deferredCandidates[factionId] = pushLimited(state.deferredCandidates[factionId], item);
  });
  rejected.forEach((item) => {
    state.rejectedProposals[factionId] = pushLimited(state.rejectedProposals[factionId], item);
  });

  if (aiState) {
    if (shouldUpdateAiState) {
      aiState.lastDecisionSummary = batch.reasoningSummary;
      aiState.lastThinkAtMs = state.simulationTimeMs ?? 0;
      aiState.cooldownUntilMs = (state.simulationTimeMs ?? 0) + 8000;
      aiState.status = 'cooldown';
      aiState.queuePosition = null;
      aiState.activeRequest = null;
    }
    aiState.activeOperationIds = Object.values(state.operations)
      .filter((operation) => operation.factionId === factionId && operation.status === 'running')
      .map((operation) => operation.id);
    aiState.queuedOperationIds = Object.values(state.operations)
      .filter((operation) => operation.factionId === factionId && operation.status === 'queued')
      .map((operation) => operation.id);
  }

  return { accepted, deferred, rejected, batch };
}
