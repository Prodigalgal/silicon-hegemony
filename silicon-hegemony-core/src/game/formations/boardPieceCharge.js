import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { getFormationProfile } from './formationCatalog.js';

// A board-piece counter lives on the manufactured entity, not on its faction.
// Missing, malformed or stale counters never create stock after a reload or a click.
export function boardPieceCharge(unit) {
    if (getFormationProfile(unit?.type, { strict: true })?.gameUseCapacity !== 1) return null;
    return unit.metadata?.gameUsesLeft === 1 ? 1 : 0;
}

export function useBoardPieceCharge(state, factionId, { unitId, territoryId, producedAtMs } = {}) {
    const sandbox = state.totalWarSandbox;
    const entity = sandbox?.entities?.byId?.[unitId];
    if (!state.pixelSandboxEnabled || !state.factions?.[factionId]?.isHuman || !entity
        || boardPieceCharge(entity) === null || !entity.metadata?.physicalUnit
        || !Number.isFinite(producedAtMs) || producedAtMs < 0 || entity.metadata.producedAtMs !== producedAtMs
        || entity.metadata.source !== 'army_production' || !(entity.hp > 0) || entity.state !== 'idle'
        || entity.missionId || entity.factionId !== factionId || entity.territoryId !== territoryId
        || state.territories?.[territoryId]?.owner !== factionId) {
        return { ok: false, error: '请选择己方地区内待命的重型发射车。' };
    }
    if (boardPieceCharge(entity) !== 1) return { ok: false, error: '该单位的一次性装载已经耗尽。' };
    const next = { ...entity, metadata: { ...entity.metadata, gameUsesLeft: 0 } };
    state.totalWarSandbox = { ...sandbox, entities: { ...sandbox.entities, byId: {
        ...sandbox.entities.byId, [unitId]: next,
    } } };
    if (sandbox.render) markPendingRenderEntityDelta(sandbox.render, unitId);
    queueWorldEvent(state, { category: 'operation', sourceSystem: 'board_piece_activation', severity: 'notice',
        factionIds: [factionId], territoryIds: [territoryId], dedupeKey: 'board_piece:' + unitId,
        title: '重型发射车的一次性行动已结算', summary: '载具留在本地区，装载标记已移除，不可再补装。',
        details: { unitId, usesLeft: 0 } });
    return { ok: true, unitId };
}
