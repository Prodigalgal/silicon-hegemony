// Keep both previews on the same seeded settlement, with separate inventories.
export async function harvestPreviewState(sessionId) {
    const { buildProceduralCampaignGameState } = await import('@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js');
    const { RealtimeSimulationEngine } = await import('@silicon-hegemony/core/engine/RealtimeSimulationEngine.js');
    const { disposeBattlefieldSimulation } = await import('@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js');
    const { BattlefieldSimulation } = await import('@silicon-hegemony/core/game/battlefield/battlefieldSim.js');
    const game = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    game.battlefieldSessionId = sessionId;
    const state = new RealtimeSimulationEngine().initializeState(game);
    disposeBattlefieldSimulation(state.battlefieldSessionId);
    const sim = new BattlefieldSimulation({ capacity: 8, seed: 17 });
    const site = { ...state.worldSites.byId['site:city:sector_002'], kind: 'granary', modelYaw: 0, id: 'sample-store' };
    state.worldSites = { byId: { [site.id]: site } };
    const stock = () => state.totalWarSandbox.settlements.byId['settlement:sector_002'].storage;
    return { sim, state, site, stock };
}

// Record the fixed simulation steps, including the occupied bay after the load leaves the worker.
export async function recordHarvestMotion(frame, unit, site, stock, row) {
    const { SOCIETY_TASK_STATES: TASK } = await import('@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js');
    const { getSiteFootprint, siteFootprintDistance } = await import('@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js');
    const { getReceivingPose, RECEIVED_SEC } = await import('@silicon-hegemony/core/game/sovereignty/receivingBays.js');
    const { updateUnitStridePhases } = await import('@silicon-hegemony/core/game/battlefield/simulation/physicalMotion.js');
    const { stepUnitBlackboardDecay } = await import('@silicon-hegemony/core/game/battlefield/simulation/battlefieldTargeting.js');
    const { stepCropWork, ROW_WORK_SEC } = await import('@silicon-hegemony/core/game/battlefield/society/cropWork.js');
    const { stepHarvestDelivery } = await import('@silicon-hegemony/core/game/battlefield/society/harvestDelivery.js');
    const { stepReceivingBays } = await import('@silicon-hegemony/core/game/battlefield/society/warehouseBays.js');
    const { queueOrApplyMutation } = await import('@silicon-hegemony/core/game/battlefield/society/societyMutations.js');
    const { hesitationLeft } = await import('@silicon-hegemony/core/game/battlefield/unitComposure.js');
    const { WORLD_UNITS_PER_METRE: m } = await import('@silicon-hegemony/core/game/physicalScale.js');
    const { sim, state, dt } = frame;
    const { i, fid, spec } = unit;
    const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: 3 });
    const resource = row ? 'grain' : 'food';
    const other = row ? 'food' : 'grain';
    stock()[resource] = 0;
    const unchanged = stock()[other];
    const ticks = [], stages = {};
    let load, key;
    sim.aliveListLen = 1;
    sim.aliveIndices[0] = i;
    for (let k = 0; k < 35 / dt; k++) {
        sim.stepCount = k;
        sim.simTimeSec = k * dt;
        sim.prevX[i] = sim.x[i];
        sim.prevY[i] = sim.y[i];
        sim.prevStridePhase[i] = sim.stridePhase[i];
        sim.prevYaw[i] = sim.yaw[i];
        if (!row && k < 66) sim.suppression[i] = 0.78;
        stepUnitBlackboardDecay(sim, dt);
        stepReceivingBays(sim, state, dt);
        if (sim.taskState[i] === TASK.CIV_FARMING || sim.taskState[i] === TASK.CIV_LIFT_HARVEST) {
            stepCropWork(frame, unit, spec.worldRadius);
        } else if (stages.stored == null) {
            const delivery = stepHarvestDelivery(frame, unit, spec.worldRadius);
            if (delivery) {
                const record = sim.receivingBays.get(key);
                if (!load || delivery.harvestId !== load.id || delivery.unitUid !== sim.unitUid[i] || delivery.siteId !== site.id
                    || delivery.bayKey !== key || !record || Math.abs(record.elapsed - RECEIVED_SEC) > 1e-6
                    || getReceivingPose(record.bay, record).intake < 1) {
                    throw new Error('Delivery did not match the completed intake at tick ' + k);
                }
                queueOrApplyMutation(sim, state, delivery, false);
                stages.stored = k;
            }
        }
        updateUnitStridePhases(sim);
        const pose = {};
        for (const field of ['unitUid', 'x', 'y', 'prevX', 'prevY', 'yaw', 'prevYaw', 'vx', 'vy', 'taskTimer', 'taskState',
            'taskTargetSiteId', 'goalX', 'goalY', 'carryKind', 'stridePhase', 'prevStridePhase', 'fatigue', 'tension', 'actionRetry', 'suppression']) {
            pose[field] = sim[field][i];
        }
        const cargo = sim.harvestLoads.get(i);
        if (cargo && !load) load = structuredClone(cargo);
        key ??= cargo?.bayKey;
        const record = sim.receivingBays.get(key);
        const gap = siteFootprintDistance(footprint, pose.x, pose.y) / m;
        const stored = stages.stored != null;
        if (gap < 0.72 || stock()[other] !== unchanged || stock()[resource] !== (stored ? load.amount : 0)
            || (load && !stored && (cargo?.id !== load.id || cargo.uid !== pose.unitUid || cargo.amount !== load.amount))
            || (stored && cargo) || (record && record.phase !== 'closing' && (record.worker !== i
                || record.uid !== pose.unitUid || record.loadId !== cargo?.id || record.bay.key !== cargo.bayKey))) {
            throw new Error('Invalid contact, load or stock at tick ' + k);
        }
        if (pose.taskState === TASK.CIV_FARMING && pose.taskTimer < ROW_WORK_SEC - 1e-5) stages.work ??= k;
        if (pose.taskState === TASK.CIV_LIFT_HARVEST) stages.lift ??= k;
        if (pose.taskState === TASK.CIV_HAUL_HARVEST) stages.carry ??= k;
        if (gap < 1 && Math.abs(Math.sin(pose.yaw - pose.prevYaw)) > 0.05) stages.turn ??= k;
        if (pose.taskState === TASK.CIV_UNLOAD_HARVEST) stages.unload ??= k;
        if (record) stages[record.phase] ??= k;
        if (stored && !record) stages.closed ??= k;
        const retry = hesitationLeft(sim, i) > 0;
        if (retry) stages.retry ??= k;
        const turn = sim.walkingTurns.get(i);
        ticks.push({ pose, gap, retry, grain: stock().grain, food: stock().food, carried: cargo?.amount ?? 0,
            turn: turn?.step === k ? { ...turn } : null,
            row: row && { ...row }, load: structuredClone(cargo), record: record && { ...record } });
        if (stages.closed != null && k >= stages.closed + 0.6 / dt) break;
    }
    const { carry, turn, unload, opening, placing, intake, stored, closing, closed } = stages;
    if (!(carry < turn && turn < unload && unload === opening && opening < placing && placing < intake && intake < stored
        && stored === closing && closing < closed) || load?.resource !== resource || load.uid !== sim.unitUid[i]
        || sim.harvestLoads.size || sim.receivingBays.size || sim.societyStats[fid].harvestsDelivered !== 1
        || stock()[resource] !== load.amount || ticks[stored].gap > 0.92) {
        throw new Error('Incomplete handoff: ' + JSON.stringify({ stages, load, stock: stock()[resource] }));
    }
    return { site, ticks, stages, dt, completion: stored, load };
}

// Legacy saves only have a sack flag. Force one unlucky roll to expose the retry path.
export async function harvestTrace() {
    const { sim, state, site, stock } = await harvestPreviewState('bf_harvest_preview');
    const { getSiteFootprint, siteFootprintDistance } = await import('@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js');
    const { getReceivingBays } = await import('@silicon-hegemony/core/game/sovereignty/receivingBays.js');
    const { BATTLEFIELD_ROLES: R, BATTLEFIELD_STEP_DT: dt, SOCIETY_TASK_STATES: TASK, CARRY_KINDS, ROLE_SPEC_BY_CODE }
        = await import('@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js');
    const { WORLD_UNITS_PER_METRE: m, SANDTABLE_WORLD_W: W, SANDTABLE_WORLD_H: H } = await import('@silicon-hegemony/core/game/physicalScale.js');
    const footprint = getSiteFootprint(site, { eraIndex: 3 });
    const { stand } = getReceivingBays(site, state.campaignMap, 3)[1];
    const fid = site.ownerFactionId;
    const i = sim.spawnUnit({ role: R.CIVILIAN, factionId: fid, exactPosition: true, eraIndex: 3,
        x: stand[0] + 2.1 * m / W, y: stand[1] + 2.2 * m / H });
    sim.yaw[i] = sim.prevYaw[i] = Math.atan2(-2.1, -2.2);
    sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    sim.taskTargetSiteId[i] = site.id;
    [sim.goalX[i], sim.goalY[i]] = stand;
    sim._nextRand = () => 0;
    const unit = { i, fid, faction: state.factions[fid], spec: ROLE_SPEC_BY_CODE[R.CIVILIAN], operationalSites: [site] };
    const frame = { sim, state, dt, sitesById: state.worldSites.byId, RW: 1, RH: 1, terrainCost: [1],
        isCellPassable: (x, y) => siteFootprintDistance(footprint, x, y) >= unit.spec.worldRadius };
    const trace = await recordHarvestMotion(frame, unit, site, stock);
    if (!(trace.stages.retry < trace.stages.opening) || trace.ticks.some(t => t.retry && (t.food || !t.load))) {
        throw new Error('Expected a retry with the same undelivered sack');
    }
    return trace;
}

export async function setupHarvestMotion(trace) {
    const { setupReceivingMotion } = await import('/preview/receivingMotion.mjs');
    setupReceivingMotion(trace);
}
