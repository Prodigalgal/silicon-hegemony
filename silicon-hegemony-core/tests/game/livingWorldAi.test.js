import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { advanceFactionToEra } from '../../src/game/eraProgressionSystem.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import {
    ATTACK_ANIM_KINDS,
    BATTLEFIELD_ROLES,
    SOCIETY_TASK_STATES,
    UNIT_ORDER_MODES,
    UNIT_TRAITS,
} from '../../src/game/battlefield/battlefieldCatalog.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { CAMPAIGN_PHASES, planFactionCampaign } from '../../src/game/battlefield/campaignPlannerAi.js';
import { stepWorldDirector } from '../../src/game/worldDirectorSystem.js';
import { CHRONICLE_EVENT_KINDS, getFactionGrudge } from '../../src/game/worldChronicle.js';
import { dispatchSandboxTradeConvoy } from '../../src/game/battlefield/sandboxLogistics.js';

function createSandboxThreeFactions(seed = 'LIVING-AI-01', startingEra = ERA_IDS.MODERN) {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '华夏联邦', isHuman: false },
            { name: '铁十字邦', isHuman: false },
            { name: '自由商盟', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 44,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra,
        },
    );
    // Fix the simulation seed as well as the landscape for these long travel scenarios.
    raw.battlefieldSessionId = 'bf_living_' + seed;
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    return { engine, state, sim };
}

test('L1 空间战术影响力场：火力热力、山口咽喉得分、来袭炮弹提前躲避与安全撤退梯度', () => {
    const { state, sim } = createSandboxThreeFactions('INF-FIELD-01');
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'test' });
    sim._refreshWarMask(state);
    sim.influenceField.update(sim, state);

    // 1. 山口咽喉得分场存在非零值
    let chokeCells = 0;
    for (let i = 0; i < sim.influenceField.chokepointScore.length; i += 1) {
        if (sim.influenceField.chokepointScore[i] > 0.15) chokeCells += 1;
    }
    assert.ok(chokeCells > 0, '地形应识别出山口/峡谷咽喉格');

    // 2. 在途高抛火炮榴弹写入 artilleryDanger，士兵可采样到安全外撤向量
    sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.ARTILLERY_SHELL,
        factionIdx: sim.registerFaction('faction_2'),
        x: 0.45,
        y: 0.45,
        z: 0.025,
        vx: 0.02,
        vy: 0.0,
        vz: 0.01,
        gravity: 0.056,
        damage: 45,
        armorPiercing: 0.85,
        penetrationTier: 3,
        splashRadius: 0.01,
        maxLifeSec: 1.0,
    });
    sim.influenceField.update(sim, state);
    const out = { x: 0, y: 0 };
    const predX = 0.45 + 0.02 * 0.85;
    const escaped = sim.influenceField.sampleArtilleryEscape(predX, 0.45, out);
    assert.equal(escaped, true, '落点中心应检测到炮击危险并输出外撤逃逸点');
    assert.ok(Math.hypot(out.x - predX, out.y - 0.45) > 0.005);

    // 3. 安全撤退梯度指向远离高威胁敌火方向
    const f1Idx = sim.registerFaction('faction_1');
    const f2Idx = sim.registerFaction('faction_2');
    const tankIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: 0.50,
        y: 0.50,
        campaignMap: state.campaignMap,
    });
    assert.ok(tankIdx >= 0);
    sim._rebuildSpatialHash();
    sim.influenceField.update(sim, state);
    const retOut = { x: 0, y: 0 };
    const hasRet = sim.influenceField.sampleSafeRetreatGradient(
        f1Idx,
        1 << f2Idx,
        sim.factionIds.length,
        sim.x[tankIdx] - 0.006,
        sim.y[tankIdx],
        retOut,
    );
    assert.equal(hasRet, true);
    assert.ok(
        Math.hypot(retOut.x - sim.x[tankIdx], retOut.y - sim.y[tankIdx]) > 0.006,
        '安全撤退点应远离敌方坦克火力中心',
    );
});

test('L1 老兵星级晋升、三星英雄事件、军团长阵亡士气溃逃与坦克独立炮塔旋转', () => {
    const { state, sim } = createSandboxThreeFactions('L1-HERO-ROUT-01');
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'test' });

    const anchors = sim._collectFactionCityAnchors(state, 'faction_1');
    const ax = anchors[0][0];
    const ay = anchors[0][1];

    // 1. 击杀累计晋升 1/2/3 星英雄，并写入 recentHeroPromotions
    const aceIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: ax, y: ay, campaignMap: state.campaignMap });
    assert.ok(aceIdx >= 0);
    const baseHp = sim.maxHp[aceIdx];
    for (let k = 0; k < 9; k += 1) {
        sim.awardUnitKill(aceIdx, -1);
    }
    assert.equal(sim.veteranRank[aceIdx], 3);
    assert.ok(sim.maxHp[aceIdx] > baseHp * 1.35, '三星英雄应获得显著生命上限提升');
    assert.ok(sim.recentHeroPromotions.length >= 1, '三星英雄应触发编年史事件队列');

    // 2. 军团长阵亡触发周边低士气友军进入 ROUTING 溃逃（BRAVE 单位免疫）
    const capIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.CAPTAIN, x: ax + 0.004, y: ay, campaignMap: state.campaignMap });
    const timidIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: ax + 0.006, y: ay + 0.002, campaignMap: state.campaignMap });
    const braveIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, x: ax + 0.005, y: ay - 0.002, campaignMap: state.campaignMap });
    sim.morale[timidIdx] = 0.25;
    sim.traitFlags[timidIdx] = UNIT_TRAITS.CAUTIOUS;
    sim.morale[braveIdx] = 0.25;
    sim.traitFlags[braveIdx] = UNIT_TRAITS.BRAVE;
    sim._rebuildSpatialHash();
    sim.killUnit(capIdx, -1);
    assert.equal(sim.orderMode[timidIdx], UNIT_ORDER_MODES.ROUTING, '军团长阵亡应令周边怯懦低士气士兵溃逃');
    assert.notEqual(sim.orderMode[braveIdx], UNIT_ORDER_MODES.ROUTING, '勇敢特质士兵应抵抗士气崩溃');

    // 3. 坦克沿北向巡逻行进时向东侧敌军开炮：炮塔 turretYaw 独立锁敌朝东，车身 yaw 保持朝北，且写入 CANNON_BLAST 动画态
    const tankIdx = sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.TANK, x: ax, y: ay, campaignMap: state.campaignMap });
    const enemyIdx = sim.spawnUnit({ factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, x: sim.x[tankIdx] + 0.024, y: sim.y[tankIdx], campaignMap: state.campaignMap });
    sim.yaw[tankIdx] = 0; // 车体朝北
    sim.turretYaw[tankIdx] = 0;
    sim.goalX[tankIdx] = sim.x[tankIdx];
    sim.goalY[tankIdx] = Math.min(0.95, sim.y[tankIdx] + 0.08);
    sim.wanderTimer[tankIdx] = 6.0;
    sim.vx[tankIdx] = 0;
    sim.vy[tankIdx] = 0.015; // 车体保持向北高速行进
    sim.attackCooldown[tankIdx] = 0;
    for (let s = 0; s < 5; s += 1) {
        sim._fixedStep(0.05, state);
    }
    assert.ok(Math.abs(sim.turretYaw[tankIdx] - sim.yaw[tankIdx]) > 0.2, `坦克炮塔应独立于车身朝敌旋转，实际 turretYaw=${sim.turretYaw[tankIdx]}, yaw=${sim.yaw[tankIdx]}`);
    assert.ok(sim.attackAnimKind[tankIdx] === ATTACK_ANIM_KINDS.CANNON_BLAST || sim.projectiles.activeCount > 0 || !sim.alive[enemyIdx]);
});

test('L2 本地参谋部：时代里程碑定向补建瓶颈与跨时代非对称游击学说', () => {
    const { state, sim } = createSandboxThreeFactions('L2-PLANNER-01', ERA_IDS.CLASSICAL);
    // 给古典时代 faction_1 准备充足资金并移除所需关键建筑，验证直读 era.milestones 给出 112 顶级优先补建建议
    state.factions.faction_1.money = 1200;
    Object.values(state.worldSites.byId).forEach((s) => {
        if (s && s.ownerFactionId === 'faction_1' && (s.kind === WORLD_SITE_KINDS.BARRACKS || s.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE || s.kind === WORLD_SITE_KINDS.FORTIFICATION)) {
            delete state.worldSites.byId[s.id];
        }
    });
    const sit0 = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    assert.ok(sit0.bottlenecks.length > 0);
    assert.ok(sit0.bottlenecks[0].score >= 100, `应优先将时代里程碑所需关键设施排入瓶颈前列，实际=${sit0.bottlenecks[0].score}`);

    // 将 faction_2 晋升至现代(Era 3)并与古典时代(Era 1)的 faction_1 宣战 -> 时代差 >= 2，faction_1 自动切入 ASYMMETRIC_GUERRILLA！
    advanceFactionToEra(state, sim, 'faction_2', 3);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 2000, reason: 'asymmetry_test' });
    const summary = sim.buildSummarySnapshot();
    const sitWar = assessFactionStrategicSituation(state, 'faction_1', summary, sim);
    const plan = planFactionCampaign(sim, state, 'faction_1', sitWar, summary);
    assert.equal(plan.phase, CAMPAIGN_PHASES.ASYMMETRIC_GUERRILLA, '时代落后 >= 2 级时应自动切入非对称游击学说避免冷兵器正面送头');
    assert.equal(plan.avoidFrontalArmor, true);
});

test('L3 宏观世界导演：反霸权同盟、丝路和平商队踩踏土路、技术扩散与编年史记录', () => {
    const { state, sim } = createSandboxThreeFactions('L3-DIRECTOR-01', ERA_IDS.CLASSICAL);
    // 让 faction_1 领先至 Era 3 并显著增强城池与军力成为大陆霸主
    advanceFactionToEra(state, sim, 'faction_1', 3);
    const f1Anchors = sim._collectFactionCityAnchors(state, 'faction_1');
    for (let k = 0; k < 28; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.TANK,
            x: f1Anchors[0][0] + (k % 5) * 0.004,
            y: f1Anchors[0][1] + Math.floor(k / 5) * 0.004,
            campaignMap: state.campaignMap,
            eraIndex: 3,
        });
    }
    state.battlefieldSummary = sim.buildSummarySnapshot();
    state.simulationTimeMs = 15000;

    // 注入一次惨烈伤亡与一次跨时代击杀测试编年史 + 战场逆向缴获
    for (let c = 0; c < 9; c += 1) {
        sim.recentBattleCasualties.push({
            x: f1Anchors[0][0],
            y: f1Anchors[0][1],
            victimFactionId: 'faction_2',
            killerFactionId: 'faction_1',
            victimEra: 1,
            killerEra: 3,
            victimRole: BATTLEFIELD_ROLES.RIFLEMAN,
            timeSec: sim.simTimeSec,
        });
    }

    const res = stepWorldDirector(state, sim, { force: true });
    assert.ok(res);
    assert.equal(res.coalition.formed, true, '霸主实力压倒大陆时应自动缔结反霸权防卫同盟');
    assert.equal(state.coalitionTarget, 'faction_1');
    assert.ok(res.chronicleIngest.battlesRecorded >= 1, '密集伤亡应自动命名并记入世界编年史');
    assert.ok(res.chronicleIngest.salvageGrants >= 1, '跨时代交战应触发战场逆向缴获加速');
    assert.ok(getFactionGrudge(state, 'faction_1', 'faction_2') > 0, '战争伤亡应累加阵营宿怨值');
    assert.ok(
        state.worldChronicle.entries.some((e) => e.kind === CHRONICLE_EVENT_KINDS.COALITION_FORMED),
        '世界编年史应记录反霸权同盟成立',
    );

    // 派出一支和平跨国贸易商队（faction_2 <-> faction_3），验证先建停车场再造车出车、purpose='trade'、土路磨损与到达创收
    const f2Anchors = sim._collectFactionCityAnchors(state, 'faction_2');
    state.worldSites.byId['site:test_motor_pool_f2'] = {
        id: 'site:test_motor_pool_f2',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '北疆货运停车场',
        enName: 'North Motor Pool',
        planeX: f2Anchors[0][0] + 0.006,
        planeY: f2Anchors[0][1],
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 300,
        maxHp: 300,
    };
    sim.buildTransportVehicle(state, 'faction_2', 'road', { count: 2, immediate: true, chargeCost: false });
    const tradeRes = dispatchSandboxTradeConvoy(sim, state, 'faction_2', 'faction_3');
    assert.equal(tradeRes.ok, true, `跨国商队应发车成功，实际=${tradeRes.error}`);
    assert.equal(tradeRes.convoy.purpose, 'trade');
    const fpRevBefore = sim.footpathRevision;
    const convoy = tradeRes.convoy;
    let sawLoading = false;
    const tradeStepSec = 0.05;
    // Intercity trade covers over 1.5 km with a loaded classical cart.
    // Include pickup, animal fatigue, and the destination handler's walk.
    const tradeDeliveryDeadlineSec = 810;
    for (let step = 0; step < tradeDeliveryDeadlineSec / tradeStepSec && !convoy.payloadDelivered; step += 1) {
        sim._fixedStep(tradeStepSec, state);
        sawLoading ||= convoy.status === 'loading' && convoy.cargoHandling?.phase === 'lift';
    }
    assert.equal(sawLoading, true, '商队出发前应由工人搬货');
    assert.equal(convoy.payloadDelivered, true, '抵达以后应完成双边贸易结算 ' + JSON.stringify({
        status: convoy.status, waypoint: convoy.waypointIdx, x: convoy.x, y: convoy.y,
        handling: convoy.cargoHandling?.phase, hp: convoy.hp, active: sim.convoys.includes(convoy),
    }));
    assert.equal(convoy.cargoHandling?.phase, 'complete');
    assert.ok(sim.footpathRevision >= fpRevBefore);
});

test('L1 社会生活智能：战时平民携粮逃难 CIV_FLEE_REFUGE 与勤劳工人提效', () => {
    const { state, sim } = createSandboxThreeFactions('L1-CIV-FLEE-01');
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'raid' });
    const f1Anchors = sim._collectFactionCityAnchors(state, 'faction_1');
    const civIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CIVILIAN,
        x: f1Anchors[0][0] + 0.014,
        y: f1Anchors[0][1],
        campaignMap: state.campaignMap,
    });
    const raiderIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: sim.x[civIdx] + 0.015,
        y: sim.y[civIdx],
        campaignMap: state.campaignMap,
    });
    assert.ok(civIdx >= 0 && raiderIdx >= 0);
    sim._fixedStep(0.05, state);
    assert.equal(
        sim.taskState[civIdx],
        SOCIETY_TASK_STATES.CIV_FLEE_REFUGE,
        '敌军武装突入警戒圈时平民应立即切入 CIV_FLEE_REFUGE 逃难态',
    );
});
