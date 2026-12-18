import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { findFriendlyLandPath, getAdjacentTerritories, getTerritoryVisibilityDistances } from '../../src/game/mapUtils.js';
import { areFactionsAllied, getAlliedFactionIds, isAtWar } from '../../src/game/diplomacySystem.js';
import { isFormationEntity } from '../../src/game/formations/formationCatalog.js';
import { COMBAT_PACING_SCALE } from '../../src/game/combat/frontlineResolutionSystem.js';
import { analyzeSiegeGeometry } from '../../src/game/combat/frontlineSectors.js';
import { findFriendlyEscapeTerritory } from '../../src/game/combat/frontlineAttrition.js';
import { resolveMultiFactionContestedTerritories } from '../../src/game/combat/multiFactionCombatSystem.js';
import { createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import { buildAiBoardTerritories } from '../../src/game/aiBoardTerritories.js';
import { computeFactionIntelSuppression } from '../../src/game/cognitiveWarfare.js';
import { CABLE_STANCES } from '../../src/game/diplomaticCables.js';
import { STAFF_POSTURES, processTheaterStaffTick } from '../../src/game/theaterStaffSystem.js';
import { THEATER_EVENT_INTERVAL_MS, processTheaterEventsTick } from '../../src/game/theaterEventsSystem.js';
import { applyScorchedEarth } from '../../src/game/tacticalOperations.js';
import { buildMatchChronicleReport } from '../../src/game/matchChronicleAnalytics.js';
import {
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
    updateWorldEntityInIndexes,
} from '../../src/game/totalWarSandboxSchema.js';

function createExpansionTestState(seed = 'EXPANSION-TEST-1', extraFactions = []) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Player Republic', isHuman: true },
        { name: 'Silicon Empire', isHuman: false },
        { name: 'Cyber Coalition', isHuman: false },
        ...extraFactions,
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: seed,
        regionCount: 48,
        archetype: 'continental',
    }));
    Object.values(state.factions).forEach((f) => {
        f.money = 5000;
        f.computing_power = 2000;
        f.actionPoints = 20;
    });
    return { engine, state };
}

function deepFreezeStateForReduxGuard(state) {
    Object.values(state.territories || {}).forEach((t) => Object.freeze(t));
    Object.freeze(state.territories);
    if (Array.isArray(state.diplomaticCables)) Object.freeze(state.diplomaticCables);
    if (Array.isArray(state.diplomaticProposals)) Object.freeze(state.diplomaticProposals);
    return state;
}

function spawnTankAt(state, id, factionId, territoryId, hp = 1200) {
    const t = state.territories[territoryId];
    const entity = createWorldEntity({
        id,
        type: VEHICLE_ENTITY_TYPES.TANK,
        factionId,
        territoryId,
        hp,
        maxHp: hp,
        position: { longitude: t?.longitude ?? 0, latitude: t?.latitude ?? 0, localX: 0.5, localY: 0.5, altitude: 0 },
        metadata: {
            isFormation: true,
            formationBranch: 'armored_division',
            formationName: id,
            ap: 4,
            maxAp: 4,
            representedCount: 8000,
        },
    });
    state.totalWarSandbox.entities.byId[entity.id] = entity;
    state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId));
    return entity;
}

test('10x 拟真战争节奏：COMBAT_PACING_SCALE 为 0.10 且正面强攻拉锯远超单次短脉冲', () => {
    assert.equal(COMBAT_PACING_SCALE, 0.10);
    const { engine, state } = createExpansionTestState('PACING-10X-1');
    const owned = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    state.territories[targetId].owner = 'faction_2';
    (state.totalWarSandbox.entities.byTerritoryId[targetId] || []).forEach((eid) => {
        const e = state.totalWarSandbox.entities.byId[eid];
        if (e) state.totalWarSandbox.entities.byId[eid] = { ...e, factionId: 'faction_2', hp: 1800, maxHp: 1800 };
    });

    const form = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    let nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.ATTACK,
        from_territory_id: owned.id,
        to_territory_id: targetId,
        entityPolicy: { count: 1, entityIds: [form.id] },
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);

    nextState = engine.advanceSimulation(nextState, 1500);
    nextState = engine.advanceSimulation(nextState, 4000);
    nextState = engine.advanceSimulation(nextState, 4500);
    const occ = nextState.totalWarSandbox.occupation.byTerritoryId[targetId];
    assert.equal(nextState.territories[targetId].owner, 'faction_2');
    assert.ok((occ.progressByFactionId.faction_1 ?? 0) > 0, 'expected non-zero frontline progress');
    assert.ok((occ.progressByFactionId.faction_1 ?? 0) < 0.7, `expected 10x prolonged pacing (<0.7 after 10s), got ${occ.progressByFactionId.faction_1}`);
});

test('完善玩家操作：撤回在途任务 CANCEL_MISSION 与互动外交（宣战 / 提议停火 / 结盟 / 接受提案）', () => {
    const { engine, state } = createExpansionTestState('PLAYER-OPS-1');
    const owned = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const form = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );

    // 1. 发起进攻后通过 CANCEL_MISSION 撤回，释放兵团为 IDLE
    let nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.ATTACK,
        from_territory_id: owned.id,
        to_territory_id: targetId,
        entityPolicy: { count: 1, entityIds: [form.id] },
    }]);
    const activeMission = Object.values(nextState.totalWarSandbox.missions.byId).find((m) => m.factionId === 'faction_1');
    assert.ok(activeMission, 'expected active attack mission');

    nextState = engine.submitPlayerOperations(nextState, 'faction_1', [{
        type: ACTION_TYPES.CANCEL_MISSION,
        mission_id: activeMission.id,
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);
    assert.equal(nextState.totalWarSandbox.missions.byId[activeMission.id].status, MISSION_STATUSES.CANCELLED);
    assert.equal(nextState.totalWarSandbox.entities.byId[form.id].state, ENTITY_STATES.IDLE);
    assert.equal(nextState.totalWarSandbox.entities.byId[form.id].missionId, null);

    // 2. 主动正式宣战 -> 双方进入交战态 -> 提议停火产生待回应外交提案
    nextState = engine.submitPlayerOperations(nextState, 'faction_1', [{
        type: ACTION_TYPES.DECLARE_WAR,
        target_faction_id: 'faction_2',
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);
    assert.equal(isAtWar(nextState, 'faction_1', 'faction_2'), true);

    nextState = engine.submitPlayerOperations(nextState, 'faction_1', [{
        type: ACTION_TYPES.PROPOSE_CEASEFIRE,
        target_faction_id: 'faction_2',
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);
    const ceasefireOffer = (nextState.diplomaticProposals || []).find(
        (p) => p.type === 'CEASEFIRE' && p.from === 'faction_1' && p.to === 'faction_2',
    );
    assert.ok(ceasefireOffer, 'expected pending CEASEFIRE diplomatic proposal');

    // 3. 玩家也可以通过 RESPOND_DIPLOMACY 接受 AI 发来的军事同盟提案
    nextState.diplomaticProposals.push({
        from: 'faction_3',
        to: 'faction_1',
        type: 'MILITARY_ALLIANCE',
    });
    deepFreezeStateForReduxGuard(nextState);
    nextState = engine.submitPlayerOperations(nextState, 'faction_1', [{
        type: ACTION_TYPES.RESPOND_DIPLOMACY,
        from_faction_id: 'faction_3',
        proposal_type: 'MILITARY_ALLIANCE',
        response: 'ACCEPT',
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);
    assert.equal(areFactionsAllied(nextState, 'faction_1', 'faction_3'), true);
    assert.ok(getAlliedFactionIds(nextState, 'faction_1').includes('faction_3'));
});

test('自然语言秘密外交电报 / 多国密谈：玩家发电加速 AI 冷却、注入敌方 Prompt、AI 回电并在战后解密', () => {
    const { engine, state } = createExpansionTestState('CABLES-SUMMIT-1');
    state.aiStates.faction_2.status = 'cooldown';
    state.aiStates.faction_2.cooldownUntilMs = (state.simulationTimeMs || 0) + 60000;

    let nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.SEND_DIPLOMATIC_CABLE,
        to_faction_ids: ['faction_2', 'faction_3'],
        subject: '联合夹击协议',
        message: '我们一起停火，联手在北方防线夹击第三方。',
        stance: CABLE_STANCES.ALLIANCE,
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);
    assert.equal(nextState.diplomaticCables.length, 1);
    assert.equal(nextState.diplomaticCables[0].isGroupSummit, true);
    assert.ok(
        nextState.aiStates.faction_2.cooldownUntilMs <= (nextState.simulationTimeMs || 0) + 3000,
        'human cable should accelerate recipient AI cooldown',
    );

    const aiBoard = buildAiBoardContext(nextState, nextState.factions.faction_2);
    assert.equal(aiBoard.diplomacy.inboxCables.length, 1);
    assert.equal(aiBoard.diplomacy.inboxCables[0].isGroupSummit, true);
    assert.match(aiBoard.diplomacy.inboxCables[0].message, /联手/);

    nextState = engine.submitAiDecision(nextState, 'faction_2', {
        reasoningSummary: '表面答应停火结盟，实则暗中调兵准备背刺。',
        thinkingTrace: 'Player Republic 想要联手，但我可以先麻痹对方，两分钟后空降其后方枢纽。',
        diplomaticCables: [{
            toFactionIds: ['faction_1'],
            subject: '绝密复电',
            message: '完全同意贵方提议，我方立刻撤回边境重兵！',
            stance: CABLE_STANCES.DECEPTIVE,
        }],
        actions: [],
    }, { model: 'deepseek-r1', providerLabel: 'TestLLM', source: 'llm' });

    assert.equal(nextState.diplomaticCables.length, 2);
    assert.equal(nextState.diplomaticCables[0].isDeceptive, true);

    const report = buildMatchChronicleReport(nextState);
    assert.ok(Array.isArray(report.monologues) && report.monologues.length >= 1, 'expected AI inner monologue in chronicle');
    assert.match(report.monologues[0].thinkingTrace, /麻痹对方/);
    assert.ok(Array.isArray(report.declassifiedCables) && report.declassifiedCables.length === 2);
    assert.equal(report.declassifiedCables[0].isDeceptive, true);
    assert.ok(Array.isArray(report.awards) && report.awards.length >= 1, 'expected post-match awards');
});

test('硅基霸权认知战与算力致盲：幽灵假情报仅欺骗目标 AI 视野，停电压缩有效视野跳数', () => {
    const { engine, state } = createExpansionTestState('COGNITIVE-WAR-1');
    const f2Owned = Object.values(state.territories).find((t) => t.owner === 'faction_2');
    const distFromF2 = getTerritoryVisibilityDistances('faction_2', state.territories, { maxHops: 3 });
    let decoyTargetId = null;
    for (const [tid, d] of distFromF2.entries()) {
        if (d >= 1 && d <= 2 && state.territories[tid]?.owner !== 'faction_2') {
            decoyTargetId = tid;
            break;
        }
    }
    assert.ok(decoyTargetId, 'expected visible non-f2 territory within 2 hops of faction_2');

    (state.totalWarSandbox.entities.byTerritoryId[decoyTargetId] || []).forEach((eid) => {
        const e = state.totalWarSandbox.entities.byId[eid];
        if (e && e.factionId !== 'faction_2') e.state = ENTITY_STATES.DEAD;
    });
    const beforeBoard = buildAiBoardTerritories(state, state.factions.faction_2, new Set(Object.keys(state.territories)));
    const beforeIntel = beforeBoard.knownNonOwnedTerritories.find((item) => item.id === decoyTargetId);
    assert.ok(beforeIntel, 'expected decoyTargetId in faction_2 knownNonOwnedTerritories');
    const baselineHigh = Array.isArray(beforeIntel.estimatedDefenders) ? beforeIntel.estimatedDefenders[1] : (beforeIntel.estimatedDefenders ?? 0);

    const nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.COGNITIVE_DECOY,
        target_faction_id: 'faction_2',
        territory_id: decoyTargetId,
        fake_defenders: 4,
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);

    const f2BoardAfter = buildAiBoardTerritories(nextState, nextState.factions.faction_2, new Set(Object.keys(nextState.territories)));
    const f2IntelAfter = f2BoardAfter.knownNonOwnedTerritories.find((item) => item.id === decoyTargetId);
    const afterHigh = Array.isArray(f2IntelAfter.estimatedDefenders) ? f2IntelAfter.estimatedDefenders[1] : (f2IntelAfter.estimatedDefenders ?? 0);
    assert.ok(
        afterHigh >= baselineHigh + 4,
        `expected phantom +4 defenders on victim AI board (baseline=${baselineHigh}, after=${afterHigh})`,
    );
    assert.equal(f2IntelAfter.undefended, false);

    const f3Board = buildAiBoardTerritories(nextState, nextState.factions.faction_3, new Set(Object.keys(nextState.territories)));
    const f3Intel = f3Board.knownNonOwnedTerritories.find((item) => item.id === decoyTargetId);
    if (f3Intel) {
        const f3High = Array.isArray(f3Intel.estimatedDefenders) ? f3Intel.estimatedDefenders[1] : (f3Intel.estimatedDefenders ?? 0);
        assert.ok(f3High < baselineHigh + 4);
    }

    const capitalId = f2Owned.id;
    nextState.territories[capitalId].is_capital = true;
    nextState.territories[capitalId].is_blackout = true;
    const intelState = computeFactionIntelSuppression(nextState, 'faction_2');
    assert.ok(intelState.effectiveVisibilityHops <= 2, `expected degraded visibility hops <= 2, got ${intelState.effectiveVisibilityHops}`);
    assert.ok(intelState.defenderNoiseBonus >= 1);
});

test('AI 战区参谋长托管：自动撤回前线残编并记录参谋长日志', () => {
    const { engine, state } = createExpansionTestState('THEATER-STAFF-1');
    const f1Owned = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const frontT = f1Owned.find((t) => getAdjacentTerritories(t.id).some((nb) => state.territories[nb]?.owner !== 'faction_1'));
    assert.ok(frontT, 'expected frontline territory');

    const rearCandidateId = getAdjacentTerritories(frontT.id).find((nb) => {
        const t = state.territories[nb];
        if (!t) return false;
        t.owner = 'faction_1';
        return true;
    });
    getAdjacentTerritories(rearCandidateId).forEach((nb) => {
        if (state.territories[nb]) state.territories[nb].owner = 'faction_1';
    });
    const trueFront = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).includes(rearCandidateId)
        && getAdjacentTerritories(t.id).some((nb) => state.territories[nb]?.owner !== 'faction_1')
    ));
    assert.ok(trueFront, 'expected frontline adjacent to rear');

    const frontForm = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === trueFront.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    const shatteredEntity = frontForm || spawnTankAt(state, 'ent_shattered_staff_test', 'faction_1', trueFront.id, 1000);
    shatteredEntity.hp = Math.round((shatteredEntity.maxHp || 1000) * 0.12);
    updateWorldEntityInIndexes(state.totalWarSandbox.entities, null, shatteredEntity);

    const nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.CONFIGURE_THEATER_STAFF,
        enabled: true,
        posture: STAFF_POSTURES.DEFEND_LINE,
        directive: '残编轮换回撤休整，严禁主动招惹和平邻国',
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 1);
    assert.equal(nextState.theaterStaffByFactionId.faction_1.enabled, true);

    const issued = processTheaterStaffTick(nextState, (nextState.simulationTimeMs || 0) + 6000);
    assert.ok(issued >= 1, 'expected theater staff to issue at least 1 retreat/reinforcement order');
    assert.ok((nextState.theaterStaffByFactionId.faction_1.recentActions || []).length >= 1);
});

test('大纵深战术爽点：焦土撤退不可变安全、空降破袭奇袭夺控、动态地缘事件分支抉择', () => {
    const { state } = createExpansionTestState('DEEP-OPS-1');
    const f1Owned = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    f1Owned.factories = 4;
    f1Owned.supply_depots = 2;

    deepFreezeStateForReduxGuard(state);
    const scorchRes = applyScorchedEarth(state, 'faction_1', { territoryId: f1Owned.id, nowMs: 1000 });
    assert.equal(scorchRes.ok, true);
    assert.ok(state.territories[f1Owned.id].scorchedUntilMs > 1000);
    assert.equal(state.territories[f1Owned.id].factories, 2);

    const { engine: eng2, state: st2 } = createExpansionTestState('AIRBORNE-TEST-2');
    const home = Object.values(st2.territories).find((t) => t.owner === 'faction_1');
    home.airbases = 1;
    const adj1 = getAdjacentTerritories(home.id)[0];
    const rearTargetId = getAdjacentTerritories(adj1).find((id) => id !== home.id && st2.territories[id]?.owner !== 'faction_1') || adj1;
    st2.territories[rearTargetId].owner = 'faction_2';
    (st2.totalWarSandbox.entities.byTerritoryId[rearTargetId] || []).forEach((eid) => {
        const e = st2.totalWarSandbox.entities.byId[eid];
        if (e && e.factionId !== 'faction_1') e.state = ENTITY_STATES.DEAD;
    });
    const paraForm = Object.values(st2.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === home.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    let stAfterDrop = eng2.submitPlayerOperations(st2, 'faction_1', [{
        type: ACTION_TYPES.AIRBORNE_DROP,
        from_territory_id: home.id,
        to_territory_id: rearTargetId,
        entityPolicy: { count: 1, entityIds: [paraForm.id] },
    }]);
    assert.equal(stAfterDrop.playerOperationFeedback.accepted, 1);
    const dropMission = Object.values(stAfterDrop.totalWarSandbox.missions.byId).find((m) => m.type === MISSION_TYPES.AIRBORNE_DROP);
    assert.ok(dropMission, 'expected AIRBORNE_DROP mission created');

    for (let step = 0; step < 8; step += 1) {
        stAfterDrop = eng2.advanceSimulation(stAfterDrop, 3000);
    }
    assert.equal(stAfterDrop.territories[rearTargetId].owner, 'faction_1');

    const activeEvent = processTheaterEventsTick(stAfterDrop, THEATER_EVENT_INTERVAL_MS + 5000);
    assert.ok(activeEvent, 'expected dynamic theater event to trigger');
    const chosenOpt = activeEvent.options[activeEvent.options.length - 1];
    const stResolved = eng2.submitPlayerOperations(stAfterDrop, 'faction_1', [{
        type: ACTION_TYPES.RESOLVE_THEATER_EVENT,
        event_id: activeEvent.id,
        option_id: chosenOpt.id,
    }]);
    assert.equal(stResolved.playerOperationFeedback.accepted, 1);
    assert.equal(stResolved.theaterEvents.activeEvent, null, 'event should archive after all human factions resolve');
    assert.equal(stResolved.theaterEvents.history.length, 1);
});

test('四面八方围攻战线计算：3+方向彻底合围触发 isEncircled、保留全部 frontSourcesByFactionId 并大幅加速破防', () => {
    const { engine, state } = createExpansionTestState('SIEGE-360-TEST');
    const center = Object.values(state.territories).find((t) => !t.is_capital && getAdjacentTerritories(t.id).length >= 4)
        || Object.values(state.territories).find((t) => getAdjacentTerritories(t.id).length >= 4);
    assert.ok(center, 'expected hub territory with >=4 neighbors');
    const neighbors = getAdjacentTerritories(center.id);

    // 清理随机预生成的旧势力实体，避免首 tick 在出发省触发无关本地清场
    [center.id, ...neighbors].forEach((tid) => {
        (state.totalWarSandbox.entities.byTerritoryId[tid] || []).forEach((eid) => {
            delete state.totalWarSandbox.entities.byId[eid];
        });
    });
    state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId));

    // 令 center 归 faction_2 驻守，四周全部邻省归 faction_1 形成彻底四面合围
    center.owner = 'faction_2';
    center.terrain = 'PLAINS';
    center.fort_level = 0;
    spawnTankAt(state, 'def_center_1', 'faction_2', center.id, 2400);
    neighbors.forEach((nbId, idx) => {
        state.territories[nbId].owner = 'faction_1';
        const atkUnit = spawnTankAt(state, `atk_ring_${idx}`, 'faction_1', nbId, 1400);
        if (idx < 3) {
            const res = createMissionFromCommandIntent(state, {
                type: 'ASSAULT',
                factionId: 'faction_1',
                sourceTerritories: [nbId],
                targetTerritory: center.id,
                entityPolicy: { count: 1, entityIds: [atkUnit.id] },
                durationMs: 24000,
            }, { nowMs: 0 });
            assert.equal(res.ok, true);
        }
    });

    const geo = analyzeSiegeGeometry(state, state.totalWarSandbox, center.id, 'faction_1', neighbors[0]);
    assert.equal(geo.isEncircled, true);
    assert.equal(geo.ownAxisCount, 3);
    assert.equal(geo.totalSiegeAxes, 3);
    assert.ok(geo.envelopmentMult > 2.0, `expected >2.0 envelopmentMult under 360° 3-axis siege, got ${geo.envelopmentMult}`);
    assert.ok(geo.encirclementCohesionMult > 1.8);

    let nextState = engine.advanceSimulation(state, 1500);
    nextState = engine.advanceSimulation(nextState, 4000);
    const occ = nextState.totalWarSandbox.occupation.byTerritoryId[center.id];
    assert.ok(Array.isArray(occ.frontSourcesByFactionId?.faction_1));
    assert.equal(occ.frontSourcesByFactionId.faction_1.length, 3);
    assert.equal(occ.encirclementSummary?.isEncircled, true);
    assert.equal(occ.encirclementSummary?.totalAxes, 3);
});

test('不同阵营围殴战线计算：3 阵营同时围殴第 4 阵营省，面积守恒 <= 0.96 且生成各自 5 扇区与多向源头', () => {
    const { state } = createExpansionTestState('DOGPILE-4WAY-TEST', [{ name: 'Desert Dominion', isHuman: false }]);
    const center = Object.values(state.territories).find((t) => getAdjacentTerritories(t.id).length >= 4);
    const nbs = getAdjacentTerritories(center.id);

    center.owner = 'faction_4';
    // 清理测试目标与进攻出发省上随机预生成的旧实体，避免原属部队在首 tick 触发无关本地清场
    [center.id, nbs[0], nbs[1], nbs[2]].forEach((tid) => {
        (state.totalWarSandbox.entities.byTerritoryId[tid] || []).forEach((eid) => {
            delete state.totalWarSandbox.entities.byId[eid];
        });
    });
    state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId));
    spawnTankAt(state, 'def_dogpile_1', 'faction_4', center.id, 3000);

    const attackerConfigs = [
        { fid: 'faction_1', src: nbs[0] },
        { fid: 'faction_2', src: nbs[1] },
        { fid: 'faction_3', src: nbs[2] },
    ];
    attackerConfigs.forEach(({ fid, src }, idx) => {
        state.territories[src].owner = fid;
        const unit = spawnTankAt(state, `dogpile_atk_${idx}`, fid, src, 1500);
        const res = createMissionFromCommandIntent(state, {
            type: 'ASSAULT',
            factionId: fid,
            sourceTerritories: [src],
            targetTerritory: center.id,
            entityPolicy: { count: 1, entityIds: [unit.id] },
            durationMs: 24000,
        }, { nowMs: 0 });
        assert.equal(res.ok, true);
        // 推进至接战状态
        state.totalWarSandbox.missions.byId[res.mission.id].status = MISSION_STATUSES.RUNNING;
        state.totalWarSandbox.missions.byId[res.mission.id].progress = 0.25;
    });

    // 运行多步多方围殴结算（确保三方仍存活且同场交锋，验证面积守恒与三方独立战线）
    for (let step = 0; step < 10; step += 1) {
        resolveMultiFactionContestedTerritories(state, 3500, (step + 1) * 3500);
    }
    const occ = state.totalWarSandbox.occupation.byTerritoryId[center.id];
    assert.ok(occ && occ.contested, 'expected contested occupation during 3-faction dogpile');
    const sumProg = attackerConfigs.reduce((s, { fid }) => s + (occ.progressByFactionId[fid] || 0), 0);
    assert.ok(sumProg > 0.12 && sumProg <= 0.961, `expected area-conserved progress sum in (0.12..0.96], got ${sumProg}`);
    attackerConfigs.forEach(({ fid, src }) => {
        assert.ok((occ.progressByFactionId[fid] || 0) > 0, `expected progress for ${fid}`);
        assert.equal(occ.frontSectorsByFactionId[fid]?.length, 5, `expected 5 sectors for ${fid}`);
        assert.ok(occ.frontSourcesByFactionId[fid]?.includes(src), `expected front source ${src} for ${fid}`);
    });
    assert.equal(occ.encirclementSummary?.attackerCount, 3);
    assert.equal(occ.encirclementSummary?.isAlliedJoint, false);
});

test('同联盟协助（借道、派兵协防、同盟撤退）与同联盟联合进攻（互不开火、零摩擦共同夺占）', () => {
    const { engine, state } = createExpansionTestState('ALLIANCE-OPS-TEST');
    // 缔结 faction_1 <-> faction_3 正式军事同盟
    state.diplomaticTies.faction_1 = { faction_3: { type: 'MILITARY_ALLIANCE', turns_left: Infinity } };
    state.diplomaticTies.faction_3 = { faction_1: { type: 'MILITARY_ALLIANCE', turns_left: Infinity } };
    assert.equal(areFactionsAllied(state, 'faction_1', 'faction_3'), true);

    const center = Object.values(state.territories).find((t) => getAdjacentTerritories(t.id).length >= 3);
    const nbs = getAdjacentTerritories(center.id);
    const f1Home = nbs[0];
    const f3AllyTile = nbs[1];
    const enemyTile = nbs[2];

    state.territories[f1Home].owner = 'faction_1';
    state.territories[f3AllyTile].owner = 'faction_3';
    state.territories[center.id].owner = 'faction_3';
    state.territories[enemyTile].owner = 'faction_2';

    // 1. 借道与协防：faction_1 可借道盟友领土寻路，也可直接 MOVE 派兵进驻盟友领土 center 协防！
    const alliedPath = findFriendlyLandPath(f1Home, f3AllyTile, 'faction_1', state.territories, state.campaignMap.adjacencyById, {
        alliedFactionIds: ['faction_3'],
    });
    assert.ok(Array.isArray(alliedPath) && alliedPath[0] === f1Home && alliedPath[alliedPath.length - 1] === f3AllyTile);

    const expeditionUnit = spawnTankAt(state, 'ally_expedition_1', 'faction_1', f1Home, 1400);
    const moveRes = createMissionFromCommandIntent(state, {
        type: 'MOVE',
        factionId: 'faction_1',
        sourceTerritories: [f1Home],
        targetTerritory: center.id,
        entityPolicy: { count: 1, entityIds: [expeditionUnit.id] },
        durationMs: 2000,
    }, { nowMs: 0 });
    assert.equal(moveRes.ok, true, `expected allied reinforcement MOVE ok, got ${JSON.stringify(moveRes.errors)}`);

    // 派兵到达盟友省后驻防，敌军入侵时协防部队绝不被遣返，且可撤退至盟友领土
    let stAfterArrive = engine.advanceSimulation(state, 1500);
    for (let step = 0; step < 5; step += 1) {
        stAfterArrive = engine.advanceSimulation(stAfterArrive, 3000);
    }
    assert.equal(stAfterArrive.totalWarSandbox.entities.byId[expeditionUnit.id].territoryId, center.id);
    const escapeForF1 = findFriendlyEscapeTerritory(stAfterArrive, enemyTile, 'faction_1');
    assert.ok(escapeForF1, 'expected allied neighbor accepted as escape territory');

    // 2. 同盟禁止互打：不能直接向盟友领土下达进攻指令
    const forbiddenAtk = createMissionFromCommandIntent(stAfterArrive, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [f1Home],
        targetTerritory: f3AllyTile,
    }, { nowMs: 4000 });
    assert.equal(forbiddenAtk.ok, false);

    // 3. 同盟联合进攻：faction_1（从盟友省 center 出击！）与 faction_3（从 f3AllyTile 出击！）共同围攻敌国 enemyTile
    (stAfterArrive.totalWarSandbox.entities.byTerritoryId[enemyTile] || []).forEach((eid) => {
        delete stAfterArrive.totalWarSandbox.entities.byId[eid];
    });
    stAfterArrive.totalWarSandbox.entities = indexWorldEntities(Object.values(stAfterArrive.totalWarSandbox.entities.byId));
    const f3Attacker = spawnTankAt(stAfterArrive, 'ally_f3_spear', 'faction_3', f3AllyTile, 1500);
    const enemyDef = spawnTankAt(stAfterArrive, 'enemy_f2_weak', 'faction_2', enemyTile, 180);
    const m1 = createMissionFromCommandIntent(stAfterArrive, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [center.id],
        targetTerritory: enemyTile,
        entityPolicy: { count: 1, entityIds: [expeditionUnit.id] },
        durationMs: 20000,
    }, { nowMs: 4000 });
    assert.equal(m1.ok, true, `expected attacking enemy from allied launchpad ok, got ${JSON.stringify(m1.errors)}`);
    const m3 = createMissionFromCommandIntent(stAfterArrive, {
        type: 'ASSAULT',
        factionId: 'faction_3',
        sourceTerritories: [f3AllyTile],
        targetTerritory: enemyTile,
        entityPolicy: { count: 1, entityIds: [f3Attacker.id] },
        durationMs: 20000,
    }, { nowMs: 4000 });
    assert.equal(m3.ok, true);

    stAfterArrive.totalWarSandbox.missions.byId[m1.mission.id].status = MISSION_STATUSES.RUNNING;
    stAfterArrive.totalWarSandbox.missions.byId[m1.mission.id].progress = 0.25;
    stAfterArrive.totalWarSandbox.missions.byId[m3.mission.id].status = MISSION_STATUSES.RUNNING;
    stAfterArrive.totalWarSandbox.missions.byId[m3.mission.id].progress = 0.25;

    // 联军共同击溃敌军（全歼或击溃撤离） -> 互不开火、不宣战、零摩擦完成联合夺占！
    for (let step = 0; step < 12; step += 1) {
        if (stAfterArrive.territories[enemyTile].owner !== 'faction_2') break;
        resolveMultiFactionContestedTerritories(stAfterArrive, 3000, 5000 + step * 3000);
    }
    const defAfter = stAfterArrive.totalWarSandbox.entities.byId[enemyDef.id];
    assert.ok(
        defAfter.state === ENTITY_STATES.DEAD || defAfter.territoryId !== enemyTile,
        `expected enemy defender dead or routed out of ${enemyTile}, got state=${defAfter.state} tid=${defAfter.territoryId}`,
    );
    assert.ok(
        stAfterArrive.territories[enemyTile].owner === 'faction_1' || stAfterArrive.territories[enemyTile].owner === 'faction_3',
        `expected allied joint capture, got owner=${stAfterArrive.territories[enemyTile].owner}`,
    );
    assert.equal(isAtWar(stAfterArrive, 'faction_1', 'faction_3'), false, 'allies must NEVER escalate to war during joint offensive');
    assert.equal(areFactionsAllied(stAfterArrive, 'faction_1', 'faction_3'), true);
    assert.notEqual(stAfterArrive.totalWarSandbox.entities.byId[expeditionUnit.id].state, ENTITY_STATES.DEAD);
    assert.notEqual(stAfterArrive.totalWarSandbox.entities.byId[f3Attacker.id].state, ENTITY_STATES.DEAD);
});
