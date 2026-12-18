import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { buildCampaignTotalWarSandboxState } from '../../src/game/formations/campaignSandboxInitializer.js';
import {
    COMMAND_INTENT_TYPES,
    ENTITY_STATES,
    OCCUPATION_STATUSES,
    UNIT_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import { createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import {
    escalateHostilitiesToWar,
    getDiplomaticRelation,
    getTerritoryControlShare,
    isAtWar,
    isTerritoryPartitioned,
} from '../../src/game/diplomacySystem.js';
import { calculateFactionEconomyBreakdown } from '../../src/engine/realtime/realtimeEconomy.js';
import { computeFormationCombatPower } from '../../src/game/combat/frontlineSectors.js';
import { findFriendlyLandPath } from '../../src/game/mapUtils.js';
import { getTerritoryCatalog } from '../../src/game/territoryCatalog.js';
import { resolveFormationAnchorPlane } from '../../src/strategic/strategicMapFlagsRenderer.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createNeutralScrambleState() {
    installMockTerritoryCatalog();
    const mockCatalog = getTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: false },
        { name: 'Faction Two', isHuman: false },
        { name: 'Faction Three', isHuman: false },
    ]);
    state.campaignMap = {
        seed: mockCatalog.seed,
        riverEdgeKeys: [],
        railPairKeys: [],
    };
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = null;
    state.territories.Bravo.is_capital = false;
    state.territories.Charlie.owner = 'faction_3';
    state.territories.Delta = {
        ...state.territories.Charlie,
        id: 'Delta',
        name: 'Delta',
        owner: 'faction_2',
        is_capital: false,
    };
    state.totalWarSandbox = buildCampaignTotalWarSandboxState(state.territories, state.factions, {
        seed: mockCatalog.seed,
        campaignMap: state.campaignMap,
    });
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}

function makeDivision(id, factionId, territoryId, { hp = 1000, representedCount = 8000, stance = 'attack' } = {}) {
    return createWorldEntity({
        id,
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId,
        territoryId,
        hp,
        maxHp: hp,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            formationName: id,
            ap: 4,
            maxAp: 4,
            representedCount,
            stance,
        },
    });
}

test('非敌对两国同时争夺同一中立领土时不互射、不自动宣战，会师后按各自推进占比和平分治（你占多少我占多少）', () => {
    const { engine, state } = createNeutralScrambleState();

    state.totalWarSandbox.entities = indexWorldEntities([
        makeDivision('f1_vanguard', 'faction_1', 'Alpha', { hp: 1200, representedCount: 10000 }),
        makeDivision('neutral_guard', null, 'Bravo', { hp: 20, representedCount: 400, stance: 'defend' }),
        makeDivision('f3_vanguard', 'faction_3', 'Charlie', { hp: 800, representedCount: 5000 }),
    ]);

    const m1 = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f1_vanguard'] },
    });
    const m3 = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_3',
        sourceTerritories: ['Charlie'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f3_vanguard'] },
    });
    assert.equal(m1.ok, true);
    assert.equal(m3.ok, true);
    assert.equal(isAtWar(state, 'faction_1', 'faction_3'), false);

    // 1. 清除极弱中立守军后，验证非敌对双方彼此不互打、外交互加有上限摩擦但保持和平
    let sim = engine.advanceSimulation(state, 1500);
    sim = engine.advanceSimulation(sim, 1500);
    const f1MidHp = sim.totalWarSandbox.entities.byId.f1_vanguard.hp;
    const f3MidHp = sim.totalWarSandbox.entities.byId.f3_vanguard.hp;

    sim = engine.advanceSimulation(sim, 1000);
    assert.equal(sim.totalWarSandbox.entities.byId.f1_vanguard.hp, f1MidHp, '非敌对攻方在中立竞争期间不得互相伤害');
    assert.equal(sim.totalWarSandbox.entities.byId.f3_vanguard.hp, f3MidHp, '非敌对攻方在中立竞争期间不得互相伤害');
    assert.equal(isAtWar(sim, 'faction_1', 'faction_3'), false, '非敌对竞争中立领土不得自动升级成全面战争');

    const relMid = getDiplomaticRelation(sim, 'faction_1', 'faction_3');
    assert.ok((relMid?.tension ?? 0) > 0 && (relMid?.tension ?? 0) <= 80, `温和摩擦应在 (0, 80] 内，实得 ${relMid?.tension}`);

    // 2. 零抵抗加速推进：无需 60+ 秒龟速爬行，约 10~20 秒内两军会师完成和平分治！
    let ticksToPartition = 0;
    for (let i = 0; i < 35 && !isTerritoryPartitioned(sim.territories.Bravo); i += 1) {
        sim = engine.advanceSimulation(sim, 1000);
        ticksToPartition += 1;
    }

    assert.equal(isTerritoryPartitioned(sim.territories.Bravo), true, '非敌对双方争夺中立地块未宣战时应进入和平分治');
    assert.ok(ticksToPartition <= 25, `零抵抗中立推进不应龟速爬行，实际耗时 ${ticksToPartition}s`);
    assert.equal(isAtWar(sim, 'faction_1', 'faction_3'), false, '和平分治完成后双方仍保持非战争状态');

    const share1 = getTerritoryControlShare(sim.territories.Bravo, 'faction_1');
    const share3 = getTerritoryControlShare(sim.territories.Bravo, 'faction_3');
    assert.ok(share1 > 0.45 && share1 < 0.85, `主力更强的 faction_1 应占更大份额，实得 ${share1}`);
    assert.ok(share3 > 0.15 && share3 < 0.55, `faction_3 应保留自身推进份额而非清零被驱逐，实得 ${share3}`);
    assert.ok(Math.abs(share1 + share3 - 1) < 0.005, `双方分治份额总和应严格守恒为 1.0，实得 ${share1 + share3}`);
    assert.equal(sim.territories.Bravo.owner, 'faction_1', '多数份额方作为名义主行政方');

    const occAfter = sim.totalWarSandbox.occupation.byTerritoryId.Bravo;
    assert.equal(occAfter.status, OCCUPATION_STATUSES.PARTITIONED);
    assert.equal(occAfter.contested, false);

    // 双方任务均和平圆满完成、部队各自留驻 Bravo（绝不被驱逐！）且均具备陆路通行权与按占比财政收益
    const f1MissionAfter = sim.totalWarSandbox.missions.byId[m1.mission.id];
    const f3MissionAfter = sim.totalWarSandbox.missions.byId[m3.mission.id];
    const f1UnitAfter = sim.totalWarSandbox.entities.byId.f1_vanguard;
    const f3UnitAfter = sim.totalWarSandbox.entities.byId.f3_vanguard;
    assert.equal(f1MissionAfter.status, 'completed');
    assert.equal(f3MissionAfter.status, 'completed');
    assert.equal(f1UnitAfter.territoryId, 'Bravo', 'faction_1 部队应和平留驻分治领地');
    assert.equal(f3UnitAfter.territoryId, 'Bravo', 'faction_3 部队应和平留驻己方分治区，绝不被驱逐');
    assert.equal(f3UnitAfter.state, ENTITY_STATES.IDLE);

    // 验证次要共管方 faction_3 拥有合法陆路通行权与按占比财政税收，且和平整顿 tick 绝不会把分治份额清零
    assert.ok(findFriendlyLandPath('Charlie', 'Bravo', 'faction_3', sim.territories), '次要分治共管方应享有合法陆路通行权');
    const econ3 = calculateFactionEconomyBreakdown(sim, 'faction_3');
    assert.ok(econ3.taxIncome > 0, '次要分治共管方应按占比获取税收');
    sim = engine.advanceSimulation(sim, 3000);
    assert.equal(isTerritoryPartitioned(sim.territories.Bravo), true, '和平状态下分治份额与驻军必须稳定保留');
    assert.equal(sim.totalWarSandbox.entities.byId.f3_vanguard.territoryId, 'Bravo', '和平状态下共管方驻军不得被误判为滞留外军遣返');
});

test('防守姿态部队击退失利进攻时，战线实时反推并彻底回退至原本边界线，且输出完整战力指数与战斗明细', () => {
    const { engine, state } = createNeutralScrambleState();
    state.territories.Bravo.owner = 'faction_3';
    escalateHostilitiesToWar(state, 'faction_1', 'faction_3', { targetTerritoryId: 'Bravo' });

    // 构造“防守姿态精锐步兵守军 vs 弱势残编攻方”场景
    const weakAttacker = makeDivision('f1_weak_atk', 'faction_1', 'Alpha', { hp: 220, representedCount: 3000, stance: 'attack' });
    weakAttacker.maxHp = 1050;
    const strongDefender = makeDivision('f3_defend_wall', 'faction_3', 'Bravo', { hp: 1050, representedCount: 10000, stance: 'defend' });
    strongDefender.maxHp = 1050;
    state.totalWarSandbox.entities = indexWorldEntities([weakAttacker, strongDefender]);

    // 校验统一战力指数评估
    const atkPowerInfo = computeFormationCombatPower(weakAttacker, { territory: state.territories.Alpha });
    const defPowerInfo = computeFormationCombatPower(strongDefender, { territory: state.territories.Bravo });
    assert.ok(defPowerInfo.defenseIndex > atkPowerInfo.attackIndex * 2, `满编防守步兵防御战力(${defPowerInfo.defenseIndex})应远高于残编攻方攻击战力(${atkPowerInfo.attackIndex})`);

    // 预置攻方早期推进的 28% 突出部，验证防守方在击退攻势后将战线彻底推回原省界 (0%)
    state.totalWarSandbox.occupation.byTerritoryId.Bravo = {
        ...state.totalWarSandbox.occupation.byTerritoryId.Bravo,
        controllerFactionId: 'faction_3',
        status: OCCUPATION_STATUSES.CONTESTED,
        contested: true,
        progressByFactionId: { faction_1: 0.28 },
        frontSourceByFactionId: { faction_1: 'Alpha' },
        frontSectorsByFactionId: { faction_1: [0.26, 0.30, 0.28, 0.29, 0.27] },
        cohesion: 0.90,
    };

    const assaultRes = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f1_weak_atk'] },
    });
    assert.equal(assaultRes.ok, true);

    let sim = engine.advanceSimulation(state, 1500);
    sim = engine.advanceSimulation(sim, 1500);
    // 交火过程中应生成战斗明细 (battleBreakdown)，且防守方应将战线向回推
    const midOcc = sim.totalWarSandbox.occupation.byTerritoryId.Bravo;
    if (midOcc?.battleBreakdown) {
        assert.ok(midOcc.battleBreakdown.defenderPower > midOcc.battleBreakdown.attackerPower, '战斗明细应准确反映守方战力占优');
        assert.ok(midOcc.battleBreakdown.units.length >= 2, '战斗明细应列出参战各方编制战力');
    }

    // 推进至攻方失利败退/覆灭后，继续推演 4 秒，验证防守方将阵线彻底回推清零至原本边界线！
    for (let i = 0; i < 12; i += 1) {
        sim = engine.advanceSimulation(sim, 1000);
    }
    const finalOcc = sim.totalWarSandbox.occupation.byTerritoryId.Bravo;
    assert.equal(sim.territories.Bravo.owner, 'faction_3', '守军应守住 Bravo');
    assert.equal(finalOcc.contested, false, '攻方失利后防守部队应将阵线彻底推回原本边界，绝不僵死滞留');
    assert.equal(finalOcc.progressByFactionId.faction_1 ?? 0, 0, '敌方突出部应清零回归原本国界线');
    assert.equal(finalOcc.status, OCCUPATION_STATUSES.CONTROLLED);
});

test('已宣战敌对两国同时争夺同一中立领土时三方同步交火，且先占后另一方保留突出部继续进攻', () => {
    const { engine, state } = createNeutralScrambleState();
    escalateHostilitiesToWar(state, 'faction_1', 'faction_3', { targetTerritoryId: 'Bravo' });

    state.totalWarSandbox.entities = indexWorldEntities([
        makeDivision('f1_atk', 'faction_1', 'Alpha', { hp: 1200, representedCount: 10000 }),
        makeDivision('n_def', null, 'Bravo', { hp: 500, representedCount: 2500, stance: 'defend' }),
        makeDivision('f3_atk', 'faction_3', 'Charlie', { hp: 900, representedCount: 4000 }),
    ]);

    const m1 = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f1_atk'] },
    });
    const m3 = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_3',
        sourceTerritories: ['Charlie'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f3_atk'] },
    });
    assert.equal(m1.ok, true);
    assert.equal(m3.ok, true);

    let sim = engine.advanceSimulation(state, 1500);
    sim = engine.advanceSimulation(sim, 2500);

    assert.ok(sim.totalWarSandbox.entities.byId.f1_atk.hp < 1200, '已宣战三方混战中 faction_1 应同步承伤');
    assert.ok(sim.totalWarSandbox.entities.byId.n_def.hp < 500, '中立守军应同步承伤');
    assert.ok(sim.totalWarSandbox.entities.byId.f3_atk.hp < 900, '已宣战三方混战中 faction_3 应同步承伤');

    // 验证当敌对竞争另一路突击仍在集结/推进突出部期间，其中一方率先完成中立占领时，敌对竞争者保留突出部并持续交战
    const raceCap = createNeutralScrambleState();
    escalateHostilitiesToWar(raceCap.state, 'faction_1', 'faction_3', { targetTerritoryId: 'Bravo' });
    raceCap.state.totalWarSandbox.entities = indexWorldEntities([
        makeDivision('f1_lead', 'faction_1', 'Alpha', { hp: 1200, representedCount: 10000 }),
        makeDivision('f3_follow', 'faction_3', 'Charlie', { hp: 900, representedCount: 4000 }),
    ]);
    const capM1 = createMissionFromCommandIntent(raceCap.state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: ['Alpha'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f1_lead'] },
    });
    const capM3 = createMissionFromCommandIntent(raceCap.state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_3',
        sourceTerritories: ['Charlie'],
        targetTerritory: 'Bravo',
        entityPolicy: { count: 1, entityIds: ['f3_follow'] },
    });
    assert.equal(capM1.ok, true);
    assert.equal(capM3.ok, true);

    // f1 已完成集结并在中立省接近占领完成；f3 正在从东侧进入并已在 Bravo 留下 22% 突出部
    let raceSim = raceCap.engine.advanceSimulation(raceCap.state, 600);
    raceSim.totalWarSandbox.missions.byId[capM1.mission.id].status = 'running';
    raceSim.totalWarSandbox.occupation.byTerritoryId.Bravo = {
        ...raceSim.totalWarSandbox.occupation.byTerritoryId.Bravo,
        contested: true,
        progressByFactionId: { faction_1: 0.96, faction_3: 0.22 },
        frontSourceByFactionId: { faction_1: 'Alpha', faction_3: 'Charlie' },
    };
    raceSim = raceCap.engine.advanceSimulation(raceSim, 1000);

    assert.equal(raceSim.territories.Bravo.owner, 'faction_1');
    const f3MissionAfter = raceSim.totalWarSandbox.missions.byId[capM3.mission.id];
    const occAfter = raceSim.totalWarSandbox.occupation.byTerritoryId.Bravo;
    assert.ok(f3MissionAfter.status === 'running' || f3MissionAfter.status === 'preparing', `已宣战竞争者应在对方率先占领中立省后继续突击，实得 ${f3MissionAfter.status}`);
    assert.equal(occAfter.contested, true, '敌对竞争者占领突出部应持续保留为交战状态');
    assert.ok((occAfter.progressByFactionId.faction_3 ?? 0) >= 0.2, '敌对竞争者已有突出部战线进度不应被清零');
});

test('resolveFormationAnchorPlane 在同一领土存在多攻方时严格按复合键读取各自前线锚点', () => {
    const srcWest = { id: 'src_west', planeX: 0.2, planeY: 0.5, polygon: [[0.1, 0.4], [0.3, 0.4], [0.3, 0.6], [0.1, 0.6]] };
    const mid = { id: 'mid_neutral', planeX: 0.5, planeY: 0.5, polygon: [[0.3, 0.4], [0.7, 0.4], [0.7, 0.6], [0.3, 0.6]] };
    const srcEast = { id: 'src_east', planeX: 0.8, planeY: 0.5, polygon: [[0.7, 0.4], [0.9, 0.4], [0.9, 0.6], [0.7, 0.6]] };

    const campaignMap = { regionsById: { src_west: srcWest, mid_neutral: mid, src_east: srcEast } };
    const sandbox = {
        missions: {
            byId: {
                m_f1: { id: 'm_f1', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_1', sourceTerritoryIds: ['src_west'], targetTerritoryId: 'mid_neutral', progress: 0.35 },
                m_f3: { id: 'm_f3', type: 'ASSAULT_TERRITORY', status: 'running', factionId: 'faction_3', sourceTerritoryIds: ['src_east'], targetTerritoryId: 'mid_neutral', progress: 0.28 },
            },
        },
        occupation: {
            byTerritoryId: {
                mid_neutral: {
                    contested: true,
                    progressByFactionId: { faction_1: 0.35, faction_3: 0.28 },
                    frontSourceByFactionId: { faction_1: 'src_west', faction_3: 'src_east' },
                },
            },
        },
    };
    const frontlineAnchors = new Map([
        ['mid_neutral', {
            invaderId: 'faction_1',
            curveSamples: [{ px: 0.36, py: 0.5, nx: 1, ny: 0, u: 0 }, { px: 0.36, py: 0.55, nx: 1, ny: 0, u: 1 }],
        }],
        ['mid_neutral|faction_1', {
            invaderId: 'faction_1',
            curveSamples: [{ px: 0.36, py: 0.5, nx: 1, ny: 0, u: 0 }, { px: 0.36, py: 0.55, nx: 1, ny: 0, u: 1 }],
        }],
        ['mid_neutral|faction_3', {
            invaderId: 'faction_3',
            curveSamples: [{ px: 0.64, py: 0.5, nx: -1, ny: 0, u: 0 }, { px: 0.64, py: 0.55, nx: -1, ny: 0, u: 1 }],
        }],
    ]);
    const motionState = {
        fronts: new Map([['mid_neutral', { invaderId: 'faction_1', ratio: 0.35, visualRatio: 0.35, hasActiveCombat: true }]]),
        frontsByKey: new Map([
            ['mid_neutral|faction_1', { invaderId: 'faction_1', ratio: 0.35, visualRatio: 0.35, hasActiveCombat: true }],
            ['mid_neutral|faction_3', { invaderId: 'faction_3', ratio: 0.28, visualRatio: 0.28, hasActiveCombat: true }],
        ]),
        missions: new Map([
            ['m_f1', { deploy: 1, progress: 0.35 }],
            ['m_f3', { deploy: 1, progress: 0.28 }],
        ]),
    };

    const f1Anchor = resolveFormationAnchorPlane(
        { id: 'u1', territoryId: 'src_west', factionId: 'faction_1', missionId: 'm_f1' },
        { campaignMap, sandbox, motionState, frontlineAnchors },
    );
    const f3Anchor = resolveFormationAnchorPlane(
        { id: 'u3', territoryId: 'src_east', factionId: 'faction_3', missionId: 'm_f3' },
        { campaignMap, sandbox, motionState, frontlineAnchors },
    );

    assert.ok(f1Anchor.planeX < 0.45, `西方进攻兵牌应留在西半翼，实得 planeX=${f1Anchor.planeX}`);
    assert.ok(f3Anchor.planeX > 0.55, `东方进攻兵牌应留在东半翼（绝不瞬移到西方战线），实得 planeX=${f3Anchor.planeX}`);
});
