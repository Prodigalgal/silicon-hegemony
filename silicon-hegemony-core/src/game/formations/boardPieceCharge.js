import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { INDUSTRY_SITE_KINDS } from '../industryCatalog.js';
import { RESOURCE_TYPES } from '../economyResourceCatalog.js';
import { findOperationalFactory } from '../battlefield/logistics/equipmentFactoryRules.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from '../battlefield/logistics/settlementCargo.js';
import { getFormationProfile } from './formationCatalog.js';

// One abstract game counter per manufactured vehicle. Replenishment uses
// ordinary settlement inventory, not any physical equipment or weapon logic.
export const BOARD_PIECE_RESUPPLY_COST = 1;
const SERVICE_CARGO = Object.freeze({ [RESOURCE_TYPES.MISSILE_AMMUNITION]: BOARD_PIECE_RESUPPLY_COST });

const FAILURES = Object.freeze(Object.fromEntries([
    ['invalid_unit', '请选择己方地区内待命的有效载具，或刷新单位状态。', 'Choose an idle vehicle in owned territory, or refresh unit status.'],
    ['already_empty', '装载已耗尽，需要补给。', 'The slot is empty. Resupply it first.'],
    ['already_full', '装载已满，无需补给。', 'The slot is already full.'],
    ['no_factory', '需要同省有一座在营的己方车辆工厂。', 'An operational owned vehicle factory is required in this province.'],
    ['no_missile_ammunition', '本地导弹库存不足。', 'There is not enough missile ammunition in local stock.'],
].map(([reason, error, errorEn]) => [reason, Object.freeze({ ok: false, reason, error, errorEn })])));

export function boardPieceRejectionLabel(error, english) {
    const result = Object.values(FAILURES).find(row => row.error === error);
    return english ? result?.errorEn : result?.error;
}

export function boardPieceCharge(unit) {
    if (getFormationProfile(unit?.type, { strict: true })?.gameUseCapacity !== 1) return null;
    return unit.metadata?.gameUsesLeft === 1 ? 1 : 0;
}

export function boardPieceChargeVersion(unit) {
    // Older saves had this one-slot capacity but no mutation version.
    const value = unit?.metadata?.gameChargeVersion ?? 0;
    return Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER ? value : null;
}

function selectedBoardPiece(state, factionId, { unitId, territoryId, producedAtMs, chargeVersion } = {}) {
    const entity = state?.totalWarSandbox?.entities?.byId?.[unitId];
    const faction = state?.factions?.[factionId];
    const version = boardPieceChargeVersion(entity);
    if (!state?.pixelSandboxEnabled || !faction?.isHuman || faction.isDefeated || faction.eliminated || state.gameStatus === 'finished'
        || boardPieceCharge(entity) === null || !entity.metadata?.physicalUnit
        || version === null || chargeVersion !== version || !Number.isFinite(producedAtMs) || producedAtMs < 0
        || entity.metadata.producedAtMs !== producedAtMs || entity.metadata.source !== 'army_production'
        || !(entity.hp > 0) || entity.state !== 'idle' || entity.missionId
        || entity.factionId !== factionId || entity.territoryId !== territoryId
        || state.territories?.[territoryId]?.owner !== factionId) return null;
    return entity;
}

function planBoardPieceResupply(state, factionId, selection) {
    const entity = selectedBoardPiece(state, factionId, selection);
    if (!entity) return FAILURES.invalid_unit;
    if (boardPieceCharge(entity) === 1) return FAILURES.already_full;
    const territoryId = entity.territoryId;
    const factory = findOperationalFactory(state, factionId, INDUSTRY_SITE_KINDS.VEHICLE_FACTORY, { territoryId });
    if (!factory) return FAILURES.no_factory;
    const endpoint = getSettlementCargoEndpoint(state, territoryId);
    if (!canSpendSettlementCargo(endpoint, SERVICE_CARGO)) return FAILURES.no_missile_ammunition;
    return { ok: true, entity, endpoint };
}

export function getBoardPieceResupplyQuote(state, factionId, selection) {
    const plan = planBoardPieceResupply(state, factionId, selection);
    return plan.ok ? { ok: true } : plan;
}

function writeBoardPieceCharge(state, entity, usesLeft) {
    const { totalWarSandbox: sandbox } = state;
    const { id: unitId, factionId, territoryId, metadata } = entity;
    const version = boardPieceChargeVersion(entity) + 1;
    const next = { ...entity, metadata: { ...metadata, gameUsesLeft: usesLeft, gameChargeVersion: version } };
    state.totalWarSandbox = { ...sandbox, entities: { ...sandbox.entities, byId: {
        ...sandbox.entities.byId, [unitId]: next,
    } } };
    if (sandbox.render) markPendingRenderEntityDelta(sandbox.render, unitId);
    queueWorldEvent(state, { category: usesLeft ? 'economy' : 'operation',
        sourceSystem: usesLeft ? 'board_piece_resupply' : 'board_piece_activation', severity: 'notice',
        factionIds: [factionId], territoryIds: [territoryId], dedupeKey: 'board_piece:' + unitId + ':' + version,
        title: usesLeft ? '载具已完成补给' : '载具完成一次地图行动',
        summary: usesLeft ? '消耗本地导弹库存 1 单位，恢复 1 格装载。' : '载具留在地图上，装载耗尽后可在车辆工厂补给。',
        details: { unitId, usesLeft } });
    return { ok: true, unitId, usesLeft };
}

export function useBoardPieceCharge(state, factionId, selection) {
    const entity = selectedBoardPiece(state, factionId, selection);
    if (!entity) return FAILURES.invalid_unit;
    if (boardPieceCharge(entity) !== 1) return FAILURES.already_empty;
    return writeBoardPieceCharge(state, entity, 0);
}

export function resupplyBoardPieceCharge(state, factionId, selection) {
    const plan = planBoardPieceResupply(state, factionId, selection);
    if (!plan.ok) return plan;
    if (!spendSettlementCargo(state, plan.endpoint, SERVICE_CARGO)) return FAILURES.no_missile_ammunition;
    return writeBoardPieceCharge(state, plan.entity, 1);
}
