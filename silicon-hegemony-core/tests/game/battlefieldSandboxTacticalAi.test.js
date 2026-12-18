import { getSiteFootprint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getFactionEraIndex } from '../../src/game/eraCatalog.js';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createFourFactionSandboxState, setWarBetween } from './battlefieldSandboxFixtures.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import assert from 'node:assert/strict';
import { assessFactionStrategicSituation, computeFactionForcePower, SANDBOX_POSTURES } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import { createLocalRuleCommandDecision } from '../../src/game/localCommandPlanner.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { stepTacticalDoctrineCoordinator } from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE, SOCIETY_TASK_STATES, SQUAD_MICRO_ROLES, UNIT_INTENT_KINDS } from '../../src/game/battlefield/battlefieldCatalog.js';
import { configureTheaterStaff, processTheaterStaffTick, STAFF_POSTURES } from '../../src/game/theaterStaffSystem.js';
import { getBaseMapRaster, querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { constructWorldSiteAtPoint, isSitePlacementValidOnTerrain } from '../../src/game/sovereignty/worldSites.js';
import { applyCampaignFacilityConstruction } from '../../src/game/formations/missionFormationAdapter.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';

test('Multi-Layer AI Intelligence: homeland defense, personality postures, focus-fire/counter-battery, idle corps recycling, Theater Staff co-pilot, local planner & LLM tacticalIntelligence', () => {
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(createFourFactionSandboxState('AI-INTELLIGENCE-UPGRADE-01'));
    const sim = ensureBattlefieldSimulation(state);
    assert.ok(sim);

    state.factions.faction_1.money = 1400;
    state.factions.faction_2.money = 1400;
    state.factions.faction_3.money = 1400;
    state.aiConfig = {
        faction_2: { commanderName: 'Aggressive Warlord' },
        faction_3: { commanderName: 'Defensive Schemer' },
        faction_4: { commanderName: 'Economic Industrialist' },
    };

    // 1. Strategic Situation Assessment & Personality-Driven Bottleneck/Posture Differentiation
    const snap0 = sim.buildSummarySnapshot();
    const sitWarlord = assessFactionStrategicSituation(state, 'faction_2', snap0, sim);
    const sitSchemer = assessFactionStrategicSituation(state, 'faction_3', snap0, sim);
    assert.ok(sitWarlord && sitSchemer);
    assert.equal(sitWarlord.personality.archetype, 'Aggressive Warlord');
    assert.equal(sitSchemer.personality.archetype, 'Defensive Schemer');
    assert.ok(sitWarlord.ownPower > 15, `expected meaningful weighted force power, got ${sitWarlord.ownPower}`);
    assert.ok(computeFactionForcePower({ tank: 5 }) > computeFactionForcePower({ rifleman: 10 }));
    assert.ok(sitWarlord.recommendedDirectives.length >= 1, 'expected actionable pre-validated directives');

    // 2. LLM Briefing exposes rich tacticalIntelligence + Local Planner generates native pixel-sandbox directives
    const board = buildAiBoardContext(state, state.factions.faction_2);
    assert.ok(board.pixelSandbox?.tacticalIntelligence, 'expected Board.pixelSandbox.tacticalIntelligence');
    assert.equal(board.pixelSandbox.tacticalIntelligence.personality, 'Aggressive Warlord');
    assert.ok(Array.isArray(board.pixelSandbox.tacticalIntelligence.powerComparison));
    assert.ok(Array.isArray(board.pixelSandbox.tacticalIntelligence.recommendedDirectives));
    assert.ok(board.pixelSandbox.tacticalIntelligence.recommendedDirectives.length >= 1);

    const localDecision = createLocalRuleCommandDecision('faction_2', state, { responseLanguage: 'zh' });
    assert.ok(localDecision.commandIntents.length >= 1, 'expected native pixel-sandbox commandIntents from local planner');
    assert.match(localDecision.reasoningSummary, /铁血军阀/, 'expected rich personality-tagged reasoningSummary');

    // 3. Homeland Threat Detection & Emergency Interception by TacticalDoctrineCoordinator
    setWarBetween(state, 'faction_1', 'faction_2');
    const f2Cap = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    assert.ok(f2Cap);
    // Spawn a hostile faction_1 corps right on faction_2's doorstep
    const threatRes = sim.issueAssaultOrder(state, 'faction_1', f2Cap.planeX, f2Cap.planeY, { forceRatio: 0.45 });
    assert.equal(threatRes.ok, true);
    const threatCorps = sim.corpsById.get(threatRes.corpsId);
    assert.ok(threatCorps && threatCorps.captainIdx >= 0);
    sim.x[threatCorps.captainIdx] = Math.min(0.94, f2Cap.planeX + 0.045);
    sim.y[threatCorps.captainIdx] = f2Cap.planeY;

    const snapThreat = sim.buildSummarySnapshot();
    const sitThreat = assessFactionStrategicSituation(state, 'faction_2', snapThreat, sim);
    assert.equal(sitThreat.posture, SANDBOX_POSTURES.HOMELAND_DEFENSE, 'expected HOMELAND_DEFENSE posture when enemy corps approaches capital');
    assert.ok(sitThreat.homelandThreats.length >= 1, 'expected detected homeland threat');
    assert.equal(sitThreat.homelandThreats[0].urgency, 'CRITICAL');

    sim.simTimeSec += 4.5;
    stepTacticalDoctrineCoordinator(sim, state);
    const f2Corps = [...sim.corpsById.values()].filter((c) => c.factionId === 'faction_2');
    assert.ok(
        f2Corps.some((c) => c.orderType === 'assault' && Math.hypot(c.targetX - sim.x[threatCorps.captainIdx], c.targetY - sim.y[threatCorps.captainIdx]) < 0.04),
        'expected faction_2 AI to launch emergency interception corps toward homeland threat',
    );
    assert.ok(
        (Array.isArray(state.broadcastBubbles) ? state.broadcastBubbles : []).some((b) => b.factionId === 'faction_2'),
        'expected AI strategic reasoning to surface as a map broadcast bubble',
    );

    // 4. Focus-Fire Wounded Finishing & Artillery Counter-Battery Targeting
    const f3Cap = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_3' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    setWarBetween(state, 'faction_3', 'faction_4');
    // Pick an open passable spot slightly away from f3Cap's garrison so only our controlled test units interact
    const testSpot = [Math.min(0.90, f3Cap.planeX + 0.04), f3Cap.planeY];
    const artIdx = sim.spawnUnit({
        factionId: 'faction_3',
        role: BATTLEFIELD_ROLES.ARTILLERY,
        x: testSpot[0],
        y: testSpot[1],
        campaignMap: state.campaignMap,
    });
    const enemyRifleIdx = sim.spawnUnit({
        factionId: 'faction_4',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: sim.x[artIdx] + 0.032,
        y: sim.y[artIdx],
        campaignMap: state.campaignMap,
    });
    const enemyArtIdx = sim.spawnUnit({
        factionId: 'faction_4',
        role: BATTLEFIELD_ROLES.ARTILLERY,
        x: sim.x[artIdx],
        y: sim.y[artIdx] + 0.036,
        campaignMap: state.campaignMap,
    });
    sim.yaw[artIdx] = Math.PI / 2;
    sim.attackCooldown[artIdx] = 0;
    sim.advance(0.25, state);
    // Artillery should slew toward enemy artillery (counter-battery 0.46x weight) rather than closer enemy rifleman
    const expectedArtYaw = Math.atan2(sim.x[enemyArtIdx] - sim.x[artIdx], sim.y[enemyArtIdx] - sim.y[artIdx]);
    const expectedRifleYaw = Math.atan2(sim.x[enemyRifleIdx] - sim.x[artIdx], sim.y[enemyRifleIdx] - sim.y[artIdx]);
    const angleDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    assert.ok(
        angleDiff(sim.yaw[artIdx], expectedArtYaw) < angleDiff(sim.yaw[artIdx], expectedRifleYaw),
        `expected artillery counter-battery to aim closer to enemy artillery (${expectedArtYaw.toFixed(2)}) than rifleman (${expectedRifleYaw.toFixed(2)}), got yaw=${sim.yaw[artIdx].toFixed(2)}`,
    );

    // 5. Idle Holding Corps Auto-Dispersal back to Territory Patrol
    const holdRes = sim.issueAssaultOrder(state, 'faction_4', f3Cap.planeX, f3Cap.planeY, { forceRatio: 0.25 });
    assert.equal(holdRes.ok, true);
    const holdCorps = sim.corpsById.get(holdRes.corpsId);
    holdCorps.state = 'holding';
    holdCorps.inCombat = false;
    holdCorps.idleHoldSec = 22.1;
    sim.advance(0.1, state);
    assert.equal(sim.corpsById.has(holdRes.corpsId), false, 'expected quiet idle holding assault corps to auto-disperse after 22s');

    // 6. Staff creates regional goals rather than issuing immediate unit orders.
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });
    // 确保首都机场跑道处于冷却完毕状态，不受前置无人机起飞冷却影响
    sim._airbaseLaunchReadyAtBySiteId?.clear();
    const staffCfgRes = configureTheaterStaff(state, 'faction_1', {
        enabled: true,
        posture: STAFF_POSTURES.BLITZ_BREAKTHROUGH,
        nowMs: 10000,
    });
    assert.equal(staffCfgRes.ok, true);
    threatCorps.ammoRatio = 0.20;
    threatCorps.encircledRatio = 0.60;
    sim.convoys = sim.convoys.filter((cv) => cv.corpsId !== threatCorps.id);
    const staffIssued = processTheaterStaffTick(state, 20000);
    assert.ok(staffIssued >= 1, `expected pixel-sandbox Theater Staff to execute directives, got ${staffIssued}`);
    assert.ok([...sim.autonomyGoals.values()].some(goal => goal.factionId === 'faction_1' && goal.issuer === 'staff'));
    assert.equal(sim.convoys.some(cv => cv.corpsId === threatCorps.id), false);
    assert.ok(
        (state.theaterStaffByFactionId.faction_1.recentActions || []).length >= 1,
        'expected Theater Staff to record human-readable Chinese action log',
    );
});

test('Water Exclusion, Full Role Progression Tree, Legacy Build 3D/Territory Sync & Rigid Mountain Collision', () => {
    const state = createFourFactionSandboxState('COAST-ROLES-MTN-FIX-01');
    state.factions.faction_1.industryResearchIds = ['mod_unit_rifleman', 'mod_unit_militia', 'mod_unit_pioneer'];
    state.factions.faction_1.money = 3000;
    const raster = getBaseMapRaster(state.campaignMap);
    assert.ok(raster && raster.seaDist && raster.mountainDist && raster.smoothLand);

    // 1. 初始永久建筑全部位于干爽陆地（非军港建筑绝不落水或压山）
    Object.values(state.worldSites.byId).forEach((s) => {
        if (!s || s.kind === WORLD_SITE_KINDS.NAVAL_BASE) return;
        const footprint = getSiteFootprint(s, { campaignMap: state.campaignMap, eraIndex: getFactionEraIndex(state.factions[s.ownerFactionId], 3) });
        const ok = isSitePlacementValidOnTerrain(state, s.planeX, s.planeY, s.kind, { allowRelaxedCoast: true, footprint });
        assert.equal(ok, true, `expected starter site ${s.id} (${s.kind}) to sit cleanly on dry land, not water/mountain`);
    });

    // 2. 水域严禁修建除码头/军港外的一切建筑
    let seaCell = null;
    for (let gy = 2; gy < raster.height - 2 && !seaCell; gy += 1) {
        for (let gx = 2; gx < raster.width - 2; gx += 1) {
            if (raster.regionGrid[gy * raster.width + gx] < 0) {
                seaCell = [(gx + 0.5) / raster.width, (gy + 0.5) / raster.height];
                break;
            }
        }
    }
    if (seaCell) {
        const rejectFact = constructWorldSiteAtPoint(state, {
            factionId: 'faction_1',
            kind: WORLD_SITE_KINDS.CIVILIAN_FACTORY,
            planeX: seaCell[0],
            planeY: seaCell[1],
            nowMs: 100,
        });
        assert.equal(rejectFact.ok, false, 'civilian_factory must NEVER be constructible in water');
        assert.match(rejectFact.error, /水域|军港|码头|岸线/);

        const rejectFort = constructWorldSiteAtPoint(state, {
            factionId: 'faction_1',
            kind: WORLD_SITE_KINDS.FORTIFICATION,
            planeX: seaCell[0],
            planeY: seaCell[1],
            nowMs: 100,
        });
        assert.equal(rejectFort.ok, false, 'fortification must NEVER be constructible in water');
    }

    // 3. 传统面板建造入口 applyCampaignFacilityConstruction 在像素沙盒下必须生成 3D worldSite 并同步扩张领土！
    const f1OwnedTid = Object.keys(state.territories).find((tid) => state.territories[tid]?.owner === 'faction_1' && !state.territories[tid]?.is_capital)
        || Object.keys(state.territories).find((tid) => state.territories[tid]?.owner === 'faction_1');
    assert.ok(f1OwnedTid);
    const siteIdsBeforeLegacy = new Set(Object.keys(state.worldSites.byId));
    const legacyBuilt = applyCampaignFacilityConstruction(
        state,
        { targetTerritoryId: f1OwnedTid, factionId: 'faction_1' },
        'civilian_factory',
    );
    assert.equal(legacyBuilt, true, 'expected legacy facility construction to succeed');
    const newlyCreatedSite = Object.values(state.worldSites.byId).find((s) => s && !siteIdsBeforeLegacy.has(s.id));
    assert.ok(
        newlyCreatedSite,
        'expected legacy build path to materialize a 3D worldSite in pixel sandbox mode',
    );
    assert.equal(newlyCreatedSite.status, 'operational');
    assert.equal(
        querySovereigntyAtPlane(state, newlyCreatedSite.planeX, newlyCreatedSite.planeY).ownerFactionId,
        'faction_1',
        'expected newly constructed worldSite to be owned in sovereigntyField',
    );
    // 在无实控建筑的边疆区块建造设施后，主权领土范围必须立即向外扩张！
    const neutralFrontierTid = Object.keys(state.territories).find((tid) => {
        const t = state.territories[tid];
        const reg = state.campaignMap.regionsById[tid];
        if (!t || !reg || t.hubControllerId) return false;
        const p = querySovereigntyAtPlane(state, reg.planeX, reg.planeY);
        return p.isLand && !p.isMountain && !p.ownerFactionId;
    });
    assert.ok(neutralFrontierTid, 'expected an unbuilt neutral frontier territory for expansion check');
    const revBeforeExpand = state.sovereigntyField.revision;
    const expandBuilt = applyCampaignFacilityConstruction(
        state,
        { targetTerritoryId: neutralFrontierTid, factionId: 'faction_1' },
        'fortification',
    );
    assert.equal(expandBuilt, true);
    assert.ok(
        state.sovereigntyField.revision > revBeforeExpand,
        'expected newly built facility in frontier region to immediately expand sovereigntyField',
    );

    // 4. 完整社会转职链：平民 -> 工人/民兵，工人 -> 工兵，民兵 -> 士兵
    const sim = new BattlefieldSimulation({ seed: 202688 });
    sim.seedInitialArmies(state);
    const f1Idx = sim.factionIdxById.get('faction_1');
    const cap1 = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    assert.ok(cap1);
    // 清除 Faction 1 初始工人，补充一批平民与民兵以验证 平民->工人 与 工人->工兵 与 民兵->士兵 全链路
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i] && sim.factionIdx[i] === f1Idx && (sim.role[i] === BATTLEFIELD_ROLES.WORKER || sim.role[i] === BATTLEFIELD_ROLES.PIONEER)) {
            sim.killUnit(i);
        }
    }
    for (let k = 0; k < 14; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.CIVILIAN,
            x: cap1.planeX + ((k % 5) - 2) * 0.003,
            y: cap1.planeY + (Math.floor(k / 5) - 1) * 0.003,
            campaignMap: state.campaignMap,
        });
    }
    for (let k = 0; k < 8; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.MILITIA,
            x: cap1.planeX + ((k % 4) - 1.5) * 0.003,
            y: cap1.planeY + 0.008,
            campaignMap: state.campaignMap,
        });
    }
    for (let s = 0; s < 1000; s += 1) {
        sim.advance(0.15, state);
    }
    const snap = sim.buildSummarySnapshot();
    const f1Tot = snap.factionTotals.faction_1;
    assert.ok(f1Tot.workersTrained >= 1, `expected civilians to train into workers, got ${f1Tot.workersTrained}`);
    assert.ok(f1Tot.militiaEnlisted >= 1 || f1Tot.militia >= 1, 'expected civilian -> militia pipeline active');
    assert.ok(f1Tot.regularsPromoted >= 1, `expected militia to promote into regulars, got ${f1Tot.regularsPromoted}`);

    // 再补充富余工人以验证 工人 -> 工兵 进修转化
    for (let k = 0; k < 10; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.WORKER,
            x: cap1.planeX + ((k % 5) - 2) * 0.003,
            y: cap1.planeY - 0.006,
            campaignMap: state.campaignMap,
        });
    }
    // Leave time for the trainee to walk to the perimeter on the enlarged map.
    for (let s = 0; s < 1200; s += 1) {
        sim.advance(0.15, state);
        if (s % 40 === 39 && sim.buildSummarySnapshot().factionTotals.faction_1.pioneersTrained) break;
    }
    const snap2 = sim.buildSummarySnapshot();
    assert.ok(
        snap2.factionTotals.faction_1.pioneersTrained >= 1,
        `expected surplus workers to train into pioneers, got ${snap2.factionTotals.faction_1.pioneersTrained}`,
    );

    // 5. 刚性山脉碰撞与越界弹射：即使把单位强塞进山脉格内，推进 1 步后也必须被弹射至开阔陆地且绝无单位停留在山内！
    let mtnPt = null;
    for (let i = 0; i < raster.mountainMask.length; i += 1) {
        if (raster.mountainMask[i]) {
            const gx = i % raster.width;
            const gy = (i - gx) / raster.width;
            mtnPt = [(gx + 0.5) / raster.width, (gy + 0.5) / raster.height];
            break;
        }
    }
    assert.ok(mtnPt);
    const probeTank = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.TANK,
        x: cap1.planeX,
        y: cap1.planeY,
        campaignMap: state.campaignMap,
    });
    assert.ok(probeTank >= 0);
    // 强行将坦克塞入山体格，验证 Phase C 刚性碰撞立即将其弹回干爽陆地
    sim.x[probeTank] = mtnPt[0];
    sim.y[probeTank] = mtnPt[1];
    sim.advance(0.1, state);
    assert.equal(
        isPassablePlanePoint(state.campaignMap, sim.x[probeTank], sim.y[probeTank]),
        true,
        'expected unit forced into mountain cell to be immediately ejected onto passable land',
    );
    // 推进期间下达区域巡逻令并检查零单位卡在山脉中
    sim.issuePatrolAreaOrder(state, 'faction_1', mtnPt[0], mtnPt[1], { radius: 0.04, forceRatio: 0.3 });
    for (let s = 0; s < 60; s += 1) {
        sim.advance(0.15, state);
    }
    let insideMtnCount = 0;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (!sim.alive[i]) continue;
        const gx = Math.max(0, Math.min(raster.width - 1, Math.floor(sim.x[i] * raster.width)));
        const gy = Math.max(0, Math.min(raster.height - 1, Math.floor(sim.y[i] * raster.height)));
        if (raster.mountainMask[gy * raster.width + gx]) insideMtnCount += 1;
    }
    assert.equal(insideMtnCount, 0, `expected ZERO alive units trapped inside mountainMask, got ${insideMtnCount}`);
});

test('Squad Micro-AI, Utility AI Blackboard, Suppression/Cover Mitigation, Captain Whistle, Footpath Wear & WorldBox Social Gathering', () => {
    const state = createFourFactionSandboxState('SQUAD-UTILITY-LIVING-01');
    state.factions.faction_1.money = 2400;
    state.factions.faction_2.money = 2400;
    setWarBetween(state, 'faction_1', 'faction_2');

    const sim = new BattlefieldSimulation({ seed: 202699 });
    sim.registerFaction('faction_1');
    sim.registerFaction('faction_2');
    const raster = getBaseMapRaster(state.campaignMap);
    assert.ok(raster && sim.footpathWear);

    const cap1 = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY,
    );
    assert.ok(cap1);

    // 1. 掩体与卧倒真实减伤验证：同威力炮弹命中掩体+压制步兵，伤血严格少于无掩体暴露步兵
    const exposedRifle = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: cap1.planeX + 0.015,
        y: cap1.planeY,
        campaignMap: state.campaignMap,
    });
    const coveredRifle = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: cap1.planeX + 0.019,
        y: cap1.planeY,
        campaignMap: state.campaignMap,
    });
    sim.coverBonus[exposedRifle] = 0;
    sim.suppression[exposedRifle] = 0;
    sim.coverBonus[coveredRifle] = 0.22;
    sim.suppression[coveredRifle] = 0.65;
    const pIdx = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.MG_TROOPER,
        factionIdx: sim.factionIdxById.get('faction_2'),
        startX: cap1.planeX + 0.025,
        startY: cap1.planeY,
        targetX: sim.x[exposedRifle],
        targetY: sim.y[exposedRifle],
    });
    sim.projectiles._applyHitDamage(pIdx, exposedRifle, sim, 1.0);
    sim.projectiles._applyHitDamage(pIdx, coveredRifle, sim, 1.0);
    const dmgExposed = sim.maxHp[exposedRifle] - sim.hp[exposedRifle];
    const dmgCovered = sim.maxHp[coveredRifle] - sim.hp[coveredRifle];
    assert.ok(
        dmgCovered < dmgExposed * 0.72,
        `expected covered+prone rifleman to take <=72% damage (${dmgCovered.toFixed(1)} vs ${dmgExposed.toFixed(1)})`,
    );

    // 2. 炮弹近弹宽域压制圈 + SUPPRESSED 微图标触发
    const splashTarget = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: cap1.planeX + 0.032,
        y: cap1.planeY + 0.008,
        campaignMap: state.campaignMap,
    });
    sim.suppression[splashTarget] = 0;
    sim._rebuildSpatialHash();
    sim._refreshWarMask(state);
    const shellIdx = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.ARTILLERY_SHELL,
        factionIdx: sim.factionIdxById.get('faction_2'),
        x: sim.x[splashTarget] + 0.013, // 处于核心爆炸圈外 (0.0102) 但处于 1.75x 压制圈内 (0.0178)
        y: sim.y[splashTarget],
        z: 0.001,
        vx: 0,
        vy: 0,
        vz: -0.01,
        gravity: 0.01,
        damage: 54,
        armorPiercing: 0.85,
        splashRadius: 0.0102,
        maxLifeSec: 1.0,
    });
    sim.projectiles._detonateSplash(shellIdx, sim, state, -1, false);
    assert.ok(
        sim.suppression[splashTarget] >= 0.15,
        `expected outer artillery splash ring to suppress nearby infantry, got ${sim.suppression[splashTarget]}`,
    );

    // 3. 战友阵亡情绪传染 + 军团长吹哨稳线清除压制
    const capUnit = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CAPTAIN,
        x: cap1.planeX - 0.012,
        y: cap1.planeY + 0.010,
        campaignMap: state.campaignMap,
    });
    const squadA = [];
    for (let k = 0; k < 4; k += 1) {
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: sim.x[capUnit] + (k - 1.5) * 0.003,
            y: sim.y[capUnit] + 0.003,
            campaignMap: state.campaignMap,
        });
        squadA.push(u);
    }
    sim._rebuildSpatialHash();
    const moraleBeforeFall = sim.morale[squadA[1]];
    sim.killUnit(squadA[0]);
    assert.ok(
        sim.morale[squadA[1]] < moraleBeforeFall,
        `expected comrade death to shock nearby ally morale (${sim.morale[squadA[1]]} < ${moraleBeforeFall})`,
    );
    // 给剩余 3 名小兵施加高水准压制并令军团长就绪吹哨
    for (let k = 1; k < squadA.length; k += 1) {
        sim.suppression[squadA[k]] = 0.85;
        sim.morale[squadA[k]] = 0.42;
    }
    sim.captainWhistleAge[capUnit] = 10.0;
    for (let s = 0; s < 6; s += 1) {
        sim.advance(0.05, state);
    }
    assert.ok(sim.captainWhistleAge[capUnit] < 2.0, 'expected Captain to blow rally whistle for 3+ suppressed allies');
    assert.ok(
        sim.suppression[squadA[1]] < 0.55,
        `expected Captain whistle to cut ally suppression, got ${sim.suppression[squadA[1]]}`,
    );
    assert.equal(sim.intentKind[capUnit], UNIT_INTENT_KINDS.RALLY_PROMOTE);

    // 4. 步坦协同护翼验证：步兵在坦克旁接敌自动分配左右护翼角色 TANK_ESCORT_L / R
    const escortTank = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.TANK,
        x: cap1.planeX - 0.018,
        y: cap1.planeY - 0.012,
        campaignMap: state.campaignMap,
    });
    const escortInf = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: sim.x[escortTank] + 0.003,
        y: sim.y[escortTank] + 0.002,
        campaignMap: state.campaignMap,
    });
    sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: sim.x[escortTank] + 0.012,
        y: sim.y[escortTank],
        campaignMap: state.campaignMap,
    });
    for (let s = 0; s < 12; s += 1) {
        sim.advance(0.05, state);
    }
    assert.ok(
        sim.squadRole[escortInf] === SQUAD_MICRO_ROLES.TANK_ESCORT_L || sim.squadRole[escortInf] === SQUAD_MICRO_ROLES.TANK_ESCORT_R,
        `expected rifleman beside friendly tank to take escort flank role, got ${sim.squadRole[escortInf]}`,
    );

    // 5. WorldBox 自然踩踏乡间土路磨损累积 + 绝不污染山脉/海域
    const civIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.CIVILIAN,
        x: cap1.planeX + 0.006,
        y: cap1.planeY - 0.006,
        campaignMap: state.campaignMap,
    });
    sim.taskState[civIdx] = SOCIETY_TASK_STATES.SOCIAL_GATHER;
    sim.goalX[civIdx] = sim.x[civIdx];
    sim.goalY[civIdx] = sim.y[civIdx];
    sim.taskTimer[civIdx] = 2.5;
    for (let s = 0; s < 24; s += 1) {
        sim.advance(0.1, state);
    }
    const snap = sim.buildSummarySnapshot();
    assert.ok(snap.footpathRevision >= 1, 'expected moving ground units to accumulate beaten-earth footpath wear');
    let pollutedNonLand = 0;
    for (let idx = 0; idx < sim.footpathWear.length; idx += 1) {
        if (sim.footpathWear[idx] > 0 && (raster.regionGrid[idx] < 0 || raster.mountainMask?.[idx])) {
            pollutedNonLand += 1;
        }
    }
    assert.equal(pollutedNonLand, 0, 'footpathWear must NEVER pollute sea or mountain cells');
});

test('1× 常速节律标定：各兵种/时代/工人群众保持统一微缩沙盘速度梯度，不再高速闪掠', () => {
    const rifle = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN];
    const mg = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.MG_TROOPER];
    const tank = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK];
    const arty = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.ARTILLERY];
    const aa = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.AA_VEHICLE];
    const worker = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.WORKER];
    const civ = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.CIVILIAN];
    const militia = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.MILITIA];

    // 工人与平民保持舒缓稳健步速，绝不快于步兵与坦克
    assert.ok(civ.speed >= 0.0026 && civ.speed <= 0.0038, `civilian speed should be calm & readable, got ${civ.speed}`);
    assert.ok(worker.speed >= 0.0032 && worker.speed <= 0.0044, `worker speed should be calm & readable, got ${worker.speed}`);
    assert.ok(civ.speed < worker.speed && worker.speed < rifle.speed && rifle.speed < tank.speed);

    // 清晰兵种层级：重火力 < 民兵 < 步兵 < 自行火炮 < 防空车 < 主战坦克（且坦克射速下调 50%！）
    assert.ok(mg.speed < rifle.speed && rifle.speed < aa.speed && aa.speed < tank.speed);
    assert.ok(arty.speed < tank.speed && militia.speed <= rifle.speed);
    assert.ok(tank.fireIntervalSec >= 3.0, `Era 3 tank fireIntervalSec should be halved fire rate (>=3.0s), got ${tank.fireIntervalSec}`);

    // 覆盖 Era 0~4 全部时代角色：步兵提速 +20% 后仍严格慢于坦克/防空车，工人与平民保持舒缓可读梯度
    for (let era = 0; era <= 4; era += 1) {
        const eraInf = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, era);
        const eraWrk = getEraRoleSpec(BATTLEFIELD_ROLES.WORKER, era);
        const eraCiv = getEraRoleSpec(BATTLEFIELD_ROLES.CIVILIAN, era);
        assert.ok(eraInf.speed >= 0.0044 && eraInf.speed <= 0.0060, `era ${era} infantry speed (+20%) out of 1x readable range: ${eraInf.speed}`);
        assert.ok(eraWrk.speed >= 0.0032 && eraWrk.speed <= 0.0044, `era ${era} worker speed out of 1x readable range: ${eraWrk.speed}`);
        assert.ok(eraCiv.speed >= 0.0026 && eraCiv.speed <= 0.0038, `era ${era} civilian speed out of 1x readable range: ${eraCiv.speed}`);
        assert.ok(eraInf.hp >= 95 && eraInf.damage >= 22, `era ${era} infantry should be meaningfully combat-capable`);
    }
    const era1Cav = getEraRoleSpec(BATTLEFIELD_ROLES.TANK, 1);
    const era1Inf = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 1);
    const era2Tank = getEraRoleSpec(BATTLEFIELD_ROLES.TANK, 2);
    const era4Tank = getEraRoleSpec(BATTLEFIELD_ROLES.TANK, 4);
    assert.ok(era1Cav.speed > era1Inf.speed && era1Cav.speed <= 0.0085);
    assert.ok(era4Tank.speed > tank.speed && era4Tank.speed <= 0.0088);
    assert.ok(era2Tank.fireIntervalSec >= 3.4, `Era 2 tank fireIntervalSec should be >= 3.4, got ${era2Tank.fireIntervalSec}`);
    assert.ok(era4Tank.fireIntervalSec >= 2.6, `Era 4 tank fireIntervalSec should be >= 2.6, got ${era4Tank.fireIntervalSec}`);
});
