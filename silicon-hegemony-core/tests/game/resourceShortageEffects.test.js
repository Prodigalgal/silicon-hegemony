import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import { computeTerritoryShortageEffects, describeTerritoryShortageEffects } from '../../src/game/resourceShortageEffects.js';
import { replenishFormationsApTick, replenishFormationsManpowerTick } from '../../src/game/formations/formationApRules.js';
import { buildMissionLogisticsModifiers, resolveMissionDurationMs } from '../../src/game/missions/missionLogistics.js';
import { MISSION_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { advanceTechnologyResearch, calculateResearchOutput, getAvailableTechnologyIds, selectResearchTechnology } from '../../src/game/technologySystem.js';
import { buildAiComputeReadiness, buildAiComputeReadinessFromSummaries } from '../../src/game/aiComputeReadiness.js';
import { getFactionComputingPowerPerSupplyTick } from '../../src/engine/realtime/economy/territoryEconomy.js';

function createShortageTestState(seed = 'SHORTAGE-DIFF-1') {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Alpha State', isHuman: true },
        { name: 'Beta State', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: seed,
        regionCount: 48,
        archetype: 'continental',
    }));
    const owned = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital)
        || Object.values(state.territories).find((t) => t.owner === 'faction_1');
    owned.has_supply_shortage = false;
    owned.supply_shortage_severity = 0;
    owned.is_supplied = true;
    owned.supply_line_connected = true;
    owned.supply_load_ratio = 0.5;
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId[owned.id];
    return { engine, state, territory: owned, settlementId };
}

function setSettlementShortages(state, settlementId, shortagesMap) {
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.resourceShortages = shortagesMap;
    state.totalWarSandbox.economy.bySettlementId[settlementId] = {
        ...(state.totalWarSandbox.economy.bySettlementId[settlementId] || {}),
        settlementId,
        territoryId: settlement.territoryId,
        factionId: settlement.factionId,
        shortages: shortagesMap,
    };
}

test('现代以前算力库存和短缺对科研、侦察、战略算力产出及 AI 调度均无影响', () => {
    const { state, territory, settlementId } = createShortageTestState('ERA-COMPUTE-GATE');
    const id = territory.owner;
    const faction = state.factions[id];
    const recon = () => buildMissionLogisticsModifiers(state, MISSION_TYPES.RECON, [territory.id], []);
    for (const index of [0, 1, 2, 3]) {
        faction.era = { ...faction.era, index };
        faction.computing_power = 0;
        territory.server_node_level = 0;
        state.totalWarSandbox.economy.byFactionId[id] = { stockpile: { compute: 0 }, shortages: {} };
        const baseResearch = calculateResearchOutput(state, id);
        faction.computing_power = 180;
        territory.server_node_level = 1;
        state.totalWarSandbox.economy.byFactionId[id] = { stockpile: { compute: 500 }, production: { compute: 10 },
            shortages: { compute: { maxSeverity: 0.8 } } };
        setSettlementShortages(state, settlementId, { compute: { severity: 0.8 } });
        const readiness = buildAiComputeReadiness(state, id);
        assert.deepEqual(buildAiComputeReadinessFromSummaries(state, id), readiness);
        if (index < 3) {
            assert.equal(readiness.extraDelayMs, 0);
            assert.equal(recon()?.compute, undefined);
            assert.equal(computeTerritoryShortageEffects(state, territory).reconStrikeDurationMult, 1);
            assert.equal(calculateResearchOutput(state, id), baseResearch);
            assert.equal(getFactionComputingPowerPerSupplyTick(state, id), 0);
        } else {
            assert.ok(readiness.extraDelayMs > 0);
            assert.ok(recon()?.compute?.durationMultiplier > 1);
            assert.ok(calculateResearchOutput(state, id) > baseResearch);
            assert.ok(getFactionComputingPowerPerSupplyTick(state, id) > 0);
            state.totalWarSandbox.economy.byFactionId[id].shortages = {};
            assert.ok(calculateResearchOutput(state, id) > baseResearch * 2);
        }
    }
});

test('不同类型的物资短缺产生严格差异化的影响：缺燃料/弹药/电力/建材/芯片/算力绝不造成和平期人员减员', () => {
    const { state, territory, settlementId } = createShortageTestState('SHORTAGE-NO-KILL-1');
    const entityIds = state.totalWarSandbox.entities.byTerritoryId[territory.id] || [];
    const formations = entityIds
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter((e) => e?.metadata?.isFormation && e.factionId === 'faction_1');
    assert.ok(formations.length >= 2);

    // 设定一个满血步兵师与一个满血装甲师
    const inf = { ...formations[0], hp: formations[0].maxHp, metadata: { ...formations[0].metadata, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, ap: 0, maxAp: 4 } };
    const armor = { ...formations[1], hp: formations[1].maxHp, metadata: { ...formations[1].metadata, formationBranch: FORMATION_BRANCHES.ARMORED_DIVISION, ap: 0, maxAp: 4 } };
    state.totalWarSandbox.entities.byId[inf.id] = inf;
    state.totalWarSandbox.entities.byId[armor.id] = armor;

    // 1. 仅燃料 + 弹药 + 电力 + 工业建材 + 芯片 + 算力严重短缺（粮食充足、未断线未超载）
    setSettlementShortages(state, settlementId, {
        [RESOURCE_TYPES.FUEL]: { severity: 0.85 },
        [RESOURCE_TYPES.SHELL_AMMUNITION]: { severity: 0.85 },
        [RESOURCE_TYPES.POWER]: { severity: 0.80 },
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: { severity: 0.80 },
        [RESOURCE_TYPES.CHIPS]: { severity: 0.80 },
        [RESOURCE_TYPES.COMPUTE]: { severity: 0.80 },
    });

    const infFx = computeTerritoryShortageEffects(state, territory, inf);
    const armorFx = computeTerritoryShortageEffects(state, territory, armor);
    assert.equal(infFx.causesStarvationAttrition, false, '非粮食/非断补短缺不得触发人员饥饿减员');
    assert.equal(armorFx.causesStarvationAttrition, false);

    // 运行多次和平整补/损耗 tick：两支满血部队绝不能掉一滴血！
    for (let i = 0; i < 4; i += 1) {
        replenishFormationsManpowerTick(state);
    }
    assert.equal(state.totalWarSandbox.entities.byId[inf.id].hp, inf.maxHp, '缺油缺弹缺电不得扣减和平期步兵人员');
    assert.equal(state.totalWarSandbox.entities.byId[armor.id].hp, armor.maxHp, '缺油缺弹缺电不得扣减和平期装甲人员');

    // 2. 燃料短缺对装甲师 AP 与战力打击远重于步兵师
    assert.ok(armorFx.fuelApRegenMult < 0.55 && infFx.fuelApRegenMult > 0.80, '缺燃料应重创装甲 AP 恢复而对纯步兵影响极小');
    assert.ok(armorFx.fuelCombatMult < 0.70 && infFx.fuelCombatMult > 0.90, '缺燃料应重创装甲战力而对纯步兵影响极小');
    replenishFormationsApTick(state);
    const infApAfter = state.totalWarSandbox.entities.byId[inf.id].metadata.ap;
    const armorApAfter = state.totalWarSandbox.entities.byId[armor.id].metadata.ap;
    assert.ok(infApAfter > armorApAfter, `缺油环境下步兵 AP 恢复(${infApAfter})应明显快于装甲(${armorApAfter})`);

    // 3. 工业建材短缺拖慢建造耗时且拖慢重装备补损，但步兵补损不受建材影响
    const buildMods = buildMissionLogisticsModifiers(state, MISSION_TYPES.CONSTRUCT_BUILDING, [territory.id], []);
    assert.ok(buildMods?.industrialMaterials?.durationMultiplier > 1.5, '缺工业建材应显著延长建筑施工耗时');
    assert.ok(resolveMissionDurationMs({}, MISSION_TYPES.CONSTRUCT_BUILDING, buildMods) > 25000);
    assert.ok(armorFx.equipmentHealMult < 0.55 && infFx.equipmentHealMult === 1, '缺建材仅拖慢重装备补损，不影响纯步兵');

    // 4. 算力短缺拖慢战略侦察与导弹制导耗时
    const reconMods = buildMissionLogisticsModifiers(state, MISSION_TYPES.RECON, [territory.id], []);
    assert.ok(reconMods?.compute?.durationMultiplier > 1.2, '缺算力应延长侦察与制导任务耗时');

    // 5. 医疗短缺：不扣满血部队，但大幅拖慢伤兵补员并推高战损率
    setSettlementShortages(state, settlementId, {
        [RESOURCE_TYPES.MEDICINE]: { severity: 0.75 },
    });
    const medFx = computeTerritoryShortageEffects(state, territory, inf);
    assert.equal(medFx.causesStarvationAttrition, false);
    assert.ok(medFx.manpowerHealMult < 0.55, '缺医疗应显著降低伤兵补员速率');
    assert.ok(medFx.combatAttritionTakenMult > 1.20, '缺医疗应提高战斗伤亡率');

    // 满血部队在缺医疗下毫发无损
    replenishFormationsManpowerTick(state);
    assert.equal(state.totalWarSandbox.entities.byId[inf.id].hp, inf.maxHp);

    // 6. 唯有粮食严重短缺（饥荒）才会真正触发非战斗人员饥饿减员！
    setSettlementShortages(state, settlementId, {
        [RESOURCE_TYPES.FOOD]: { severity: 0.80 },
    });
    const foodFx = computeTerritoryShortageEffects(state, territory, inf);
    assert.equal(foodFx.causesStarvationAttrition, true, '缺粮必须触发人员饥饿减员');
    replenishFormationsManpowerTick(state);
    assert.ok(state.totalWarSandbox.entities.byId[inf.id].hp < inf.maxHp, '严重缺粮后部队发生饥饿减员');

    // 7. 芯片 + 算力短缺拖慢科技研发速度
    const faction = state.factions.faction_1;
    const firstTechId = getAvailableTechnologyIds(faction)[0];
    assert.ok(firstTechId, '应存在可研科技');
    const selRes = selectResearchTechnology(faction, firstTechId, { nowMs: 0 });
    assert.equal(selRes.ok, true);
    state.totalWarSandbox.economy.byFactionId.faction_1 = { shortages: {} };
    const snapClean = structuredClone(state);
    advanceTechnologyResearch(snapClean, { nowMs: 10000, tickMs: 10000 });
    const cleanProgress = snapClean.factions.faction_1.technology.progressByTechnologyId[firstTechId];

    const snapShort = structuredClone(state);
    snapShort.totalWarSandbox.economy.byFactionId.faction_1 = {
        shortages: {
            [RESOURCE_TYPES.CHIPS]: { maxSeverity: 0.9 },
            [RESOURCE_TYPES.COMPUTE]: { maxSeverity: 0.9 },
        },
    };
    advanceTechnologyResearch(snapShort, { nowMs: 10000, tickMs: 10000 });
    const shortProgress = snapShort.factions.faction_1.technology.progressByTechnologyId[firstTechId];
    assert.ok(shortProgress < cleanProgress * 0.72, `缺芯片与算力应明显拖慢科研(${shortProgress} vs ${cleanProgress})`);

    // 8. 分类短缺展示标签清晰列出每种资源与各自不同后果
    setSettlementShortages(state, settlementId, {
        [RESOURCE_TYPES.FUEL]: { severity: 0.65 },
        [RESOURCE_TYPES.SHELL_AMMUNITION]: { severity: 0.50 },
    });
    const badges = describeTerritoryShortageEffects(state, territory);
    assert.equal(badges.length, 2);
    assert.equal(badges[0].resourceType, RESOURCE_TYPES.FUEL);
    assert.ok(badges[0].effectZh.includes('AP'));
    assert.equal(badges[1].resourceType, RESOURCE_TYPES.SHELL_AMMUNITION);
    assert.ok(badges[1].effectZh.includes('火力'));
});
