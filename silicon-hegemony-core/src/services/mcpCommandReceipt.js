export function buildMcpCommandReceipt(game, factionId, commandId, batchKey = null) {
    if (!commandId) return null;
    const record = Object.values(game?.aiDecisionRecords ?? {}).find(
        (entry) => entry?.source === 'mcp' && entry.factionId === factionId && entry.mcpCommandId === commandId,
    );
    if (!record || record.status === 'admitting') return null;
    if (batchKey != null && record.mcpBatchKey != null && batchKey !== record.mcpBatchKey) {
        return { commandId, ok: false, status: 'rejected', code: 'request_conflict', error: '同一命令编号不能用于不同内容。' };
    }
    return formatReceipt(game, record);
}

function formatReceipt(game, record) {
    const outcomes = (items = []) => items.map((item) => ({
        ...(item.proposalId ? { proposalId: item.proposalId } : {}),
        ...(item.status ? { status: item.status } : {}),
        ...(item.missionId ? { missionId: item.missionId } : {}),
        ...(item.missionType ? { missionType: item.missionType } : {}),
        ...(item.operationId ? { operationId: item.operationId } : {}),
        ...(item.jobId ? { jobId: item.jobId } : {}),
        ...(item.convoyId != null ? { convoyId: item.convoyId, transportMode: item.transportMode } : {}),
        ...(item.goalId ? { goalId: item.goalId, revision: item.revision, requestId: item.requestId } : {}),
        type: item.operationType || item.type,
        reason: item.reason || item.objective || '',
    }));
    const accepted = outcomes(record.accepted);
    const deferred = outcomes(record.deferred);
    const rejected = outcomes(record.rejected);
    const status = accepted.length ? 'accepted' : deferred.length ? 'deferred' : 'rejected';
    const ok = status !== 'rejected';
    return {
        commandId: record.mcpCommandId,
        factionId: record.factionId,
        decisionRecordId: record.id,
        ok,
        status,
        ...(ok ? {} : { error: rejected[0]?.reason || '引擎未受理该指令。' }),
        acceptedCount: accepted.length,
        deferredCount: deferred.length,
        rejectedCount: rejected.length,
        accepted,
        deferred,
        rejected,
        simulationTimeMs: record.createdAtMs ?? game.simulationTimeMs ?? 0,
    };
}

export function buildMcpCommandStatuses(game, factionId) {
    const summary = game.battlefieldSummary;
    const shipments = new Map();
    for (const convoy of summary?.convoys ?? []) {
        if (convoy.factionId === factionId && convoy.shipment) {
            shipments.set(convoy.id, { ...convoy.shipment, mode: convoy.mode, convoyId: convoy.id });
        }
    }
    for (const outcome of summary?.settlementShipmentHistory?.[factionId] ?? []) {
        shipments.set(outcome.convoyId, outcome);
    }

    // A goal may own multiple shipments. Keep the original admission receipt
    // stable while reporting subsequent local execution on status queries.
    const byGoal = new Map();
    for (const shipment of shipments.values()) {
        if (!shipment.goalId) continue;
        if (!byGoal.has(shipment.goalId)) byGoal.set(shipment.goalId, []);
        byGoal.get(shipment.goalId).push(shipment);
    }
    const records = Object.values(game.aiDecisionRecords ?? {}).filter((record) => (
        record?.source === 'mcp' && record.factionId === factionId && record.mcpCommandId && record.status !== 'admitting'
    ));
    return Object.fromEntries(records.map((record) => {
        const receipt = formatReceipt(game, record);
        receipt.submittedAtMs = record.createdAtMs ?? null;
        receipt.accepted = receipt.accepted.map((item) => {
            if (item.goalId) return { ...item, shipments: byGoal.get(item.goalId) ?? [] };
            const shipment = shipments.get(item.convoyId);
            return shipment ? { ...item, shipment } : item;
        });
        return [record.mcpCommandId, receipt];
    }));
}
