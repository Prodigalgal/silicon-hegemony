import { metresToWorld } from '../../src/game/physicalScale.js';
import test from 'node:test';
import { createFourFactionSandboxState, setWarBetween } from './battlefieldSandboxFixtures.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import assert from 'node:assert/strict';
import {
    computeWorldDistBetweenPlane,
    findHoveredWorldSite,
    getMinSiteSpacingWorld,
    hasPhysicalWorldSiteBuilding,
    SANDTABLE_WORLD_H,
    SANDTABLE_WORLD_W,
    WORLD_SITE_KINDS,
} from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster, querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { applyWorkerProgressToSite, constructWorldSiteAtPoint, damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, ROLE_SPEC_BY_CODE, SOCIETY_TASK_STATES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { findContinuousLandPath, hasClearLandLine, isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { computeFactionCivilianGrowthRate } from '../../src/game/battlefield/societyLifecycleSim.js';
import { constructTacticalTileRailway } from '../../src/game/tactical/tacticalTileOrders.js';
import { advanceTacticalRailLogistics } from '../../src/game/tactical/tacticalRailLogistics.js';

test('工人遭遇威胁时保留在建工地，险情解除后绕过建筑并回到原工地施工', () => {
    const state = createFourFactionSandboxState('LIVING-SOCIETY-04');
    const factionId = 'faction_1';
    const sim = new BattlefieldSimulation({ seed: 202644 });
    const built = constructWorldSiteAtPoint(state, {
        factionId, kind: WORLD_SITE_KINDS.AMMO_DEPOT, planeX: 0.35502, planeY: 0.29765, chargeCost: false,
    });
    assert.equal(built.ok, true, built.error);
    const { site } = built;
    assert.equal(applyWorkerProgressToSite(state, site.id, { workerFactionId: factionId }).ok, true);
    assert.ok(applyWorkerProgressToSite(state, site.id, { mode: 'build_labor', power: 0.8, nowSec: 0, workerFactionId: factionId }).ok);
    const workProgress = site.buildProgress;
    assert.ok(workProgress > 0 && workProgress < 1);
    const worker = sim.spawnUnit({
        factionId, role: BATTLEFIELD_ROLES.WORKER, x: 0.35058, y: 0.29996, campaignMap: state.campaignMap,
    });
    const threatX = site.planeX + 0.00976;
    const threatY = site.planeY - 0.00508;
    const threat = sim.spawnUnit({
        factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN, x: threatX, y: threatY, campaignMap: state.campaignMap,
    });
    assert.ok(worker >= 0 && threat >= 0);
    setWarBetween(state, factionId, 'faction_2');
    sim.attackCooldown[threat] = 90;
    sim.taskState[worker] = SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR;
    sim.taskTargetSiteId[worker] = site.id;
    sim.taskTimer[worker] = 0.55;
    sim.goalX[worker] = sim.x[worker];
    sim.goalY[worker] = sim.y[worker];
    const distanceToSite = () => Math.hypot(sim.x[worker] - site.planeX, sim.y[worker] - site.planeY);
    const beforeDistance = distanceToSite();
    const beforeTimer = sim.taskTimer[worker];

    for (let i = 0; i < 60; i += 1) {
        sim.moveUnitForSandbox(threat, threatX, threatY);
        sim._fixedStep(0.05, state);
    }
    assert.equal(sim.alive[worker], 1);
    assert.equal(sim.taskTargetSiteId[worker], site.id);
    assert.equal(sim.taskTimer[worker], beforeTimer);
    assert.equal(state.worldSites.byId[site.id].buildProgress, workProgress);
    assert.ok(distanceToSite() > beforeDistance + 0.001);

    sim.killUnit(threat, -1);
    assert.ok(distanceToSite() > beforeDistance);
    for (let i = 0; i < 8; i += 1) sim._fixedStep(0.05, state);
    assert.equal(state.worldSites.byId[site.id].buildProgress, workProgress);
    for (let i = 0; i < 6000 && state.worldSites.byId[site.id].status !== 'operational'; i += 1) {
        sim._fixedStep(0.05, state);
    }
    assert.equal(state.worldSites.byId[site.id].status, 'operational');
    assert.equal(state.worldSites.byId[site.id].buildProgress, 1);
});

test('Living Society: workers fetch warehouse materials to construct & repair buildings, civilians farm GDP & enlist as militias, militias defend autonomously without corps control & promote to regulars', () => {
    const state = createFourFactionSandboxState('LIVING-SOCIETY-04');
    state.factions.faction_1.money = 1600;
    const sim = new BattlefieldSimulation({ seed: 202644 });
    sim.seedInitialArmies(state);

    // 0. Verify initial society composition (workers, civilians, militias) & starter warehouses/farmstead
    const initSummary = sim.buildSummarySnapshot().factionTotals.faction_1;
    assert.ok(initSummary.worker >= 6, `expected starter workers, got ${initSummary.worker}`);
    assert.ok(initSummary.civilian >= 10, `expected starter civilians, got ${initSummary.civilian}`);
    assert.ok(initSummary.militia >= 6, `expected starter militias, got ${initSummary.militia}`);

    const f1SitesInit = Object.values(state.worldSites.byId).filter((s) => s.ownerFactionId === 'faction_1');
    assert.ok(f1SitesInit.some((s) => s.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE), 'expected starter material_warehouse');
    assert.ok(f1SitesInit.some((s) => s.kind === WORLD_SITE_KINDS.FARMSTEAD), 'expected starter farmstead');
    assert.ok(f1SitesInit.some((s) => s.kind === WORLD_SITE_KINDS.GRANARY), 'expected starter granary');

    // 1. Place a new ammo_depot construction site -> starts as constructing, workers fetch from warehouse, carry crate & complete build!
    const capCity = f1SitesInit.find((s) => s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(capCity);
    let buildSpot = null;
    for (let a = 0; a < 16 && !buildSpot; a += 1) {
        const ang = (a / 16) * Math.PI * 2;
        const px = capCity.planeX + Math.cos(ang) * 0.022;
        const py = capCity.planeY + Math.sin(ang) * 0.022;
        const pr = querySovereigntyAtPlane(state, px, py);
        if (pr.isPassable && pr.ownerFactionId === 'faction_1') {
            buildSpot = [px, py];
        }
    }
    assert.ok(buildSpot);

    const buildRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.AMMO_DEPOT,
        planeX: buildSpot[0],
        planeY: buildSpot[1],
        nowMs: 1000,
    });
    assert.equal(buildRes.ok, true);
    assert.equal(buildRes.site.status, 'constructing');
    const siteId = buildRes.site.id;
    // This scenario exercises work and repair. Supply the project recipe;
    // shortage and replenishment are covered by the logistics scenarios.
    for (const settlementId of state.totalWarSandbox.settlements.byFactionId.faction_1) {
        const stock = state.totalWarSandbox.settlements.byId[settlementId].storage;
        for (const [resource, amount] of Object.entries(buildRes.site.constructionRecipe)) {
            stock[resource] = Math.max(stock[resource] ?? 0, (buildRes.site.materialsRequired + 4) * amount);
        }
    }

    let sawWorkerCarryingMat = false;
    let sawCivCarryingGrain = false;
    const moneyBeforeSim = state.factions.faction_1.money;

    // Step simulation to let workers haul materials & finish building, and civilians farm & deliver harvests for GDP
    for (let s = 0; s < 2800; s += 1) {
        sim.advance(0.15, state);
        for (let i = 0; i < sim.capacity; i += 1) {
            if (!sim.alive[i]) continue;
            if (sim.role[i] === BATTLEFIELD_ROLES.WORKER && sim.carryKind[i] === CARRY_KINDS.MATERIALS) {
                sawWorkerCarryingMat = true;
            }
            if (sim.role[i] === BATTLEFIELD_ROLES.CIVILIAN && sim.carryKind[i] === CARRY_KINDS.GRAIN) {
                sawCivCarryingGrain = true;
            }
        }
        if (
            state.worldSites.byId[siteId].status === 'operational'
            && sawWorkerCarryingMat
            && sawCivCarryingGrain
            && (sim.societyStats.faction_1?.gdpGenerated || 0) > 0
        ) {
            break;
        }
    }
    assert.equal(sawWorkerCarryingMat, true, 'expected workers to pick up & carry material crates from warehouse');
    assert.equal(sawCivCarryingGrain, true, 'expected civilians to farm & haul grain sacks');
    assert.equal(state.worldSites.byId[siteId].status, 'operational', 'expected workers to complete building construction');
    assert.ok(sim.societyStats.faction_1.gdpGenerated > 0, 'expected civilians farming to produce real GDP');
    assert.ok(sim.societyStats.faction_1.sitesBuilt >= 1);

    // 2. Damage the completed ammo_depot -> workers automatically fetch materials & repair it back to full HP!
    const dmgRes = damageWorldSite(state, siteId, 140);
    assert.equal(dmgRes.ok, true);
    assert.ok(state.worldSites.byId[siteId].hp < state.worldSites.byId[siteId].maxHp);
    for (let s = 0; s < 3500 && state.worldSites.byId[siteId].hp < state.worldSites.byId[siteId].maxHp; s += 1) {
        sim.advance(0.15, state);
    }
    assert.equal(state.worldSites.byId[siteId].hp, state.worldSites.byId[siteId].maxHp, 'expected workers to repair damaged building');
    assert.ok(sim.societyStats.faction_1.sitesRepaired >= 1);

    // 3. Autonomous Militia is NEVER directly controlled by corps orders!
    const assaultRes = sim.issueAssaultOrder(state, 'faction_1', buildSpot[0] + 0.04, buildSpot[1], { forceRatio: 0.95 });
    assert.equal(assaultRes.ok, true);
    for (let i = 0; i < sim.capacity; i += 1) {
        if (!sim.alive[i]) continue;
        if (sim.role[i] === BATTLEFIELD_ROLES.MILITIA || sim.role[i] === BATTLEFIELD_ROLES.WORKER || sim.role[i] === BATTLEFIELD_ROLES.CIVILIAN) {
            assert.equal(sim.corpsId[i], -1, `role ${sim.role[i]} must NEVER be conscripted into corps`);
        }
    }

    // 4. Civilians convert to militias & militias promote to regulars when supplies/money are sufficient
    state.factions.faction_1.industryResearchIds = ['mod_unit_militia', 'mod_unit_rifleman'];
    state.factions.faction_1.money = Math.max(moneyBeforeSim, 1800);
    for (let s = 0; s < 100; s += 1) {
        sim.advance(0.2, state);
    }
    assert.ok(
        sim.societyStats.faction_1.militiaEnlisted >= 1 || sim.societyStats.faction_1.regularsPromoted >= 1,
        `expected mobilization conversions, stats=${JSON.stringify(sim.societyStats.faction_1)}`,
    );

    // 5. Autonomous militia automatically engages at-war enemy intruders near homeland!
    setWarBetween(state, 'faction_1', 'faction_2');
    const militiaIdx = (() => {
        for (let i = 0; i < sim.capacity; i += 1) {
            if (sim.alive[i] && sim.factionIds[sim.factionIdx[i]] === 'faction_1' && sim.role[i] === BATTLEFIELD_ROLES.MILITIA) {
                return i;
            }
        }
        return sim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.MILITIA, x: capCity.planeX, y: capCity.planeY, campaignMap: state.campaignMap });
    })();
    const intruderIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: sim.x[militiaIdx] + 0.011,
        y: sim.y[militiaIdx],
        campaignMap: state.campaignMap,
    });
    const intruderHpBefore = sim.hp[intruderIdx];
    const militiaAmmoBefore = sim.ammo[militiaIdx];
    for (let s = 0; s < 28; s += 1) {
        sim.advance(0.1, state);
    }
    assert.ok(
        sim.ammo[militiaIdx] < militiaAmmoBefore || !sim.alive[intruderIdx] || sim.hp[intruderIdx] < intruderHpBefore,
        'expected autonomous militia to automatically fire on & fight enemy intruders',
    );
});

test('Sandbox Polish: worker builds advance under frozen Redux ticks, units keep solid collision spacing, and permanent buildings never stack', () => {
    const engine = new RealtimeSimulationEngine();
    const initial = createFourFactionSandboxState('SOLID-COLLISION-NOSTACK-01');
    initial.battlefieldSessionId = 'test-solid-build-clearance';
    let state = engine.initializeState(initial);
    state.factions.faction_1.money = 2400;

    // 1. 校验开局所有实体永久建筑两两之间严格不堆叠（跳过未开拓中立荒野地名锚点）
    const initialPermanent = Object.values(state.worldSites.byId).filter(
        (s) => s && hasPhysicalWorldSiteBuilding(s) && s.kind !== WORLD_SITE_KINDS.FARMLAND,
    );
    for (let i = 0; i < initialPermanent.length; i += 1) {
        for (let j = i + 1; j < initialPermanent.length; j += 1) {
            const a = initialPermanent[i];
            const b = initialPermanent[j];
            const distW = computeWorldDistBetweenPlane(a.planeX, a.planeY, b.planeX, b.planeY);
            const minGap = getMinSiteSpacingWorld(a.kind, b.kind);
            assert.ok(
                distW >= minGap - 0.12,
                `initial buildings stacked: ${a.id}(${a.kind}) vs ${b.id}(${b.kind}) dist=${distW.toFixed(2)} < min=${minGap.toFixed(2)}`,
            );
        }
    }

    // 2. 通过严格冻结态的 RealtimeSimulationEngine：
    //    - 一座兵营建在己方边境前沿（用于验证完工后立即向外投影扩大领土！）
    //    - 一座居民楼直接点在主城正中心（用于验证防堆叠算法自动为其找无重叠洁净空地，绝不堆叠！）
    const cap = initialPermanent.find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY && s.isCapital)
        || initialPermanent.find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap);
    const raster = getBaseMapRaster(state.campaignMap);
    const f1Cities = initialPermanent.filter((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    let frontierSpot = null;
    for (let ci = 0; ci < f1Cities.length && !frontierSpot; ci += 1) {
        const c = f1Cities[ci];
        for (let r = 16; r >= 6 && !frontierSpot; r -= 1) {
            for (let a = 0; a < 32 && !frontierSpot; a += 1) {
                const ang = (a / 32) * Math.PI * 2;
                const px = c.planeX + (Math.cos(ang) * r) / raster.width;
                const py = c.planeY + (Math.sin(ang) * r) / raster.height;
                const outPx = c.planeX + (Math.cos(ang) * (r + 6)) / raster.width;
                const outPy = c.planeY + (Math.sin(ang) * (r + 6)) / raster.height;
                const prIn = querySovereigntyAtPlane(state, px, py);
                const prOut = querySovereigntyAtPlane(state, outPx, outPy);
                if (prIn.isPassable && prIn.ownerFactionId === 'faction_1' && prOut.isPassable && prOut.ownerFactionId === null) {
                    frontierSpot = [px, py];
                }
            }
        }
    }
    assert.ok(frontierSpot, 'expected an outer frontier spot bordering unclaimed wilderness');
    state = engine.submitPlayerOperations(state, 'faction_1', [
        {
            type: ACTION_TYPES.BUILD_AT_POINT,
            kind: WORLD_SITE_KINDS.BARRACKS,
            plane_x: frontierSpot[0],
            plane_y: frontierSpot[1],
        },
        {
            type: ACTION_TYPES.BUILD_AT_POINT,
            kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
            plane_x: cap.planeX,
            plane_y: cap.planeY,
        },
    ]);
    assert.equal(state.playerOperationFeedback.accepted, 0);
    for (const [kind, planeX, planeY] of [
        [WORLD_SITE_KINDS.BARRACKS, ...frontierSpot],
        [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, cap.planeX, cap.planeY],
    ]) {
        const result = constructWorldSiteAtPoint(state, { factionId: 'faction_1', kind, planeX, planeY });
        assert.ok(result.ok, result.error);
    }

    const constructingIds = Object.values(state.worldSites.byId)
        .filter((s) => s && s.ownerFactionId === 'faction_1' && s.status === 'constructing')
        .map((s) => s.id);
    assert.equal(constructingIds.length, 2, 'expected both newly ordered sites to start as constructing');

    // 验证即使把坐标点死在主城正中心，防堆叠算法依然自动为两座新建筑分配无重叠的洁净空地！
    const allAfterPlace = Object.values(state.worldSites.byId).filter(
        (s) => s && hasPhysicalWorldSiteBuilding(s) && s.kind !== WORLD_SITE_KINDS.FARMLAND,
    );
    for (let i = 0; i < allAfterPlace.length; i += 1) {
        for (let j = i + 1; j < allAfterPlace.length; j += 1) {
            const a = allAfterPlace[i];
            const b = allAfterPlace[j];
            const distW = computeWorldDistBetweenPlane(a.planeX, a.planeY, b.planeX, b.planeY);
            const minGap = getMinSiteSpacingWorld(a.kind, b.kind);
            assert.ok(distW >= minGap - 0.12, `placed buildings stacked: ${a.id} vs ${b.id} dist=${distW.toFixed(2)} < ${minGap.toFixed(2)}`);
        }
    }

    // 模拟 Redux Toolkit 深冻结每帧 tick：验证工人搬运修建不会再因冻结态静默失败而卡死在 8%！
    const revBeforeComplete = state.sovereigntyField.revision;
    const advancedSites = new Set();
    for (let t = 0; t < 3750; t += 1) {
        Object.freeze(state.worldSites);
        Object.freeze(state.worldSites.byId);
        state = engine.advanceSimulation(state, 200);
        const sitesNow = constructingIds.map((id) => state.worldSites.byId[id]);
        for (const s of sitesNow) {
            if ((s?.buildProgress || 0) > 0.15) advancedSites.add(s.id);
        }
        if (sitesNow.every((s) => s?.status === 'operational')) {
            break;
        }
    }
    constructingIds.forEach((id) => {
        assert.ok(advancedSites.has(id), `expected workers to advance ${id} under frozen ticks`);
        assert.equal(state.worldSites.byId[id].status, 'operational', `expected site ${id} to reach operational`);
    });
    assert.ok(state.sovereigntyField.revision > revBeforeComplete, 'expected completed buildings to expand sovereignty');

    // 3. 验证所有单位间真实实体碰撞体积：在同一坐标重叠投放 10 种角色单位，推进 1.5s 后全部弹开不穿模！
    const sim = new BattlefieldSimulation({ seed: 202699 });
    const stackRoles = [
        BATTLEFIELD_ROLES.TANK,
        BATTLEFIELD_ROLES.TANK,
        BATTLEFIELD_ROLES.ARTILLERY,
        BATTLEFIELD_ROLES.RIFLEMAN,
        BATTLEFIELD_ROLES.RIFLEMAN,
        BATTLEFIELD_ROLES.MG_TROOPER,
        BATTLEFIELD_ROLES.WORKER,
        BATTLEFIELD_ROLES.CIVILIAN,
        BATTLEFIELD_ROLES.MILITIA,
        BATTLEFIELD_ROLES.PIONEER,
    ];
    // 找一块远离建筑的开阔平原做碰撞检验
    let openX = cap.planeX;
    let openY = cap.planeY;
    for (let r = 0.035; r <= 0.065; r += 0.01) {
        for (let a = 0; a < 16; a += 1) {
            const ang = (a / 16) * Math.PI * 2;
            const cx = cap.planeX + Math.cos(ang) * r;
            const cy = cap.planeY + Math.sin(ang) * r;
            if (!isPassablePlanePoint(state.campaignMap, cx, cy)) continue;
            const clearOfSites = allAfterPlace.every((s) => computeWorldDistBetweenPlane(s.planeX, s.planeY, cx, cy) > 3.2);
            if (clearOfSites) {
                openX = cx;
                openY = cy;
                break;
            }
        }
    }
    const spawnedIdx = stackRoles.map((role, k) => sim.spawnUnit({
        factionId: 'faction_1',
        role,
        x: openX + (k % 3) * 0.0001,
        y: openY + Math.floor(k / 3) * 0.0001,
        campaignMap: state.campaignMap,
    }));
    for (let s = 0; s < 30; s += 1) {
        sim.advance(0.05, state);
    }
    for (let a = 0; a < spawnedIdx.length; a += 1) {
        for (let b = a + 1; b < spawnedIdx.length; b += 1) {
            const ia = spawnedIdx[a];
            const ib = spawnedIdx[b];
            const distW = Math.hypot((sim.x[ia] - sim.x[ib]) * SANDTABLE_WORLD_W, (sim.y[ia] - sim.y[ib]) * SANDTABLE_WORLD_H);
            const rA = ROLE_SPEC_BY_CODE[sim.role[ia]]?.worldRadius || 0.25;
            const rB = ROLE_SPEC_BY_CODE[sim.role[ib]]?.worldRadius || 0.25;
            assert.ok(
                distW >= (rA + rB) * 0.85,
                `solid collision failed between roles ${sim.role[ia]} & ${sim.role[ib]}: dist=${distW.toFixed(3)} < ${(rA + rB).toFixed(3)}`,
            );
        }
    }
});

test('Living Society V2: Residential Block boosts civilian natural growth, civilians reclaim farmland replaceable by buildings, and territory expands ONLY via building or destroying & repairing enemy ruins', () => {
    const state = createFourFactionSandboxState('RESIDENTIAL-FARMLAND-RUINS-02');
    state.factions.faction_1.money = 2500;
    const sim = new BattlefieldSimulation({ seed: 202677 });
    sim.seedInitialArmies(state);

    // 1. 居民楼显著提升群众自然增长率并促成群众自然增长
    const baseGrowth = computeFactionCivilianGrowthRate(state, 'faction_1');
    assert.ok(baseGrowth.residentialLevels >= 1, 'expected starter residential_block');
    const cap1 = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY && s.isCapital)
        || Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap1);

    const resBuild = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
        planeX: cap1.planeX + 0.025,
        planeY: cap1.planeY - 0.015,
        nowMs: 1000,
    });
    assert.equal(resBuild.ok, true);
    // 让工人修完新居民楼，同时让群众自然开垦耕地与自然繁衍增长！
    for (let s = 0; s < 2100 && state.worldSites.byId[resBuild.site.id].status === 'constructing'; s += 1) {
        sim.advance(0.15, state);
    }
    assert.equal(state.worldSites.byId[resBuild.site.id].status, 'operational');
    const boostedGrowth = computeFactionCivilianGrowthRate(state, 'faction_1');
    assert.ok(
        boostedGrowth.growthRatePerSec > baseGrowth.growthRatePerSec,
        `expected residential_block to boost civilian growth rate: ${boostedGrowth.growthRatePerSec} > ${baseGrowth.growthRatePerSec}`,
    );
    assert.ok(boostedGrowth.housingCap > baseGrowth.housingCap);
    assert.ok(sim.societyStats.faction_1.civiliansBorn >= 1, `expected natural civilian births, got ${sim.societyStats.faction_1.civiliansBorn}`);

    // 2. 群众自然开垦耕地，且耕地可被新建建筑直接占用替换！
    const reclaimedFarms = Object.values(state.worldSites.byId).filter(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.FARMLAND,
    );
    assert.ok(reclaimedFarms.length >= 1, 'expected civilians to naturally reclaim at least 1 farmland plot');
    const targetFarm = reclaimedFarms[0];
    state.factions.faction_1.money = Math.max(state.factions.faction_1.money, 600);
    const occupyRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.AMMO_DEPOT,
        planeX: targetFarm.planeX,
        planeY: targetFarm.planeY,
        nowMs: 2000,
    });
    assert.equal(occupyRes.ok, true, `expected building to occupy farmland cleanly: ${occupyRes.error}`);
    assert.ok(occupyRes.displacedFarmlandIds.includes(targetFarm.id), 'expected occupied farmland to be displaced');
    assert.equal(state.worldSites.byId[targetFarm.id], undefined, 'displaced farmland should be removed from worldSites');

    // 在己方可供料范围内布置敌军前哨。摧毁后由实际能取到材料的工人抢修。
    const outpost = constructWorldSiteAtPoint(state, {
        factionId: 'faction_2',
        kind: WORLD_SITE_KINDS.SUPPLY_DEPOT,
        planeX: cap1.planeX + 0.028,
        planeY: cap1.planeY + 0.018,
        chargeCost: false,
        ignoreOwnership: true,
        immediateOperational: true,
    });
    assert.equal(outpost.ok, true, outpost.error);
    const enemyTarget = outpost.site;
    const revBeforeDestroy = state.sovereigntyField.revision;

    const killRes = damageWorldSite(state, enemyTarget.id, (enemyTarget.maxHp || 300) + 200, { attackerFactionId: 'faction_1' });
    assert.equal(killRes.ok, true);
    assert.equal(killRes.destroyed, true);
    assert.equal(state.worldSites.byId[enemyTarget.id].status, 'ruined');
    assert.equal(state.worldSites.byId[enemyTarget.id].ownerFactionId, null);
    assert.ok(state.sovereigntyField.revision >= revBeforeDestroy);

    for (let w = 0; w < 4; w += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.WORKER,
            x: cap1.planeX + (w - 1.5) * 0.002,
            y: cap1.planeY,
            campaignMap: state.campaignMap,
        });
    }
    // 将 enemyTarget 以外的 faction_2 工人与待转职平民暂时清离，以确保 faction_1 工人主导本次废墟修复占领验证
    const f2Idx = sim.factionIdxById.get('faction_2');
    for (let i = 0; i < sim.capacity; i += 1) {
        if (
            sim.alive[i]
            && sim.factionIdx[i] === f2Idx
            && (sim.role[i] === BATTLEFIELD_ROLES.WORKER || sim.role[i] === BATTLEFIELD_ROLES.CIVILIAN)
        ) {
            sim.alive[i] = 0;
        }
    }

    for (let s = 0; s < 1100 && state.worldSites.byId[enemyTarget.id].status === 'ruined'; s += 1) {
        sim.advance(0.15, state);
    }
    const capturedSite = state.worldSites.byId[enemyTarget.id];
    assert.equal(capturedSite.status, 'operational', 'expected faction_1 workers to repair & restore enemy ruin');
    assert.equal(capturedSite.ownerFactionId, 'faction_1', 'expected repaired ruin to flip ownership to capturing faction');
    assert.ok(sim.societyStats.faction_1.ruinsCaptured >= 1, 'expected ruinsCaptured metric to increment');
    const capturedProbe = querySovereigntyAtPlane(state, capturedSite.planeX, capturedSite.planeY);
    assert.equal(capturedProbe.ownerFactionId, 'faction_1', 'expected repaired enemy building to immediately project captor territory!');
});

test('Visual/Physics Parity & Combat Feel: unbuilt wilderness cities have zero phantom collision, hovered buildings hit cleanly, soldier speed halved, and projectiles have wider dispersion & smaller blasts', () => {
    const state = createFourFactionSandboxState('PARITY-HOVER-COMBAT-03');
    const sim = new BattlefieldSimulation({ seed: 202688 });

    // 1. 未开拓中立城池地名锚点（如锦庄）没有实体建筑，因此绝不能产生“空气墙”碰撞体积，也不触发建筑悬停卡片！
    const neutralCity = Object.values(state.worldSites.byId).find(
        (s) => s && s.kind === WORLD_SITE_KINDS.CITY && !s.ownerFactionId && !s.isMainCity,
    );
    const ownedCity = Object.values(state.worldSites.byId).find(
        (s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === 'faction_1',
    );
    assert.ok(neutralCity, 'expected a neutral unbuilt city placeholder');
    assert.ok(ownedCity, 'expected an owned physical city');
    assert.equal(hasPhysicalWorldSiteBuilding(neutralCity), false);
    assert.equal(hasPhysicalWorldSiteBuilding(ownedCity), true);

    assert.equal(findHoveredWorldSite(state.worldSites, neutralCity.planeX, neutralCity.planeY), null);
    assert.equal(findHoveredWorldSite(state.worldSites, ownedCity.planeX, ownedCity.planeY)?.id, ownedCity.id);

    // 将一名步兵直接放到中立未建城地名中心点上并推进一步，验证不会被任何隐形空气墙弹开！
    const walkerIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: neutralCity.planeX,
        y: neutralCity.planeY,
        campaignMap: state.campaignMap,
    });
    sim._resolveSolidCollisions(state, () => true);
    const driftW = computeWorldDistBetweenPlane(sim.x[walkerIdx], sim.y[walkerIdx], neutralCity.planeX, neutralCity.planeY);
    assert.ok(driftW < 0.05, `expected zero phantom collision at unbuilt neutral city, got drift=${driftW}`);

    // 2. 验证士兵移速降低一半
    assert.ok(ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN].speed <= 0.009);
    assert.ok(ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.MILITIA].speed <= 0.0095);
    assert.ok(ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.MG_TROOPER].speed <= 0.008);

    // 3. 验证子弹与火炮散布更宽（准度更低）且爆炸溅射范围更小
    const rifleAngles = [];
    for (let k = 0; k < 16; k += 1) {
        const pIdx = sim.projectiles.fireForUnit({
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            factionIdx: 0,
            startX: 0.4,
            startY: 0.4,
            targetX: 0.42,
            targetY: 0.4,
            jitterSeed: k * 3.7 + 1,
        });
        rifleAngles.push(Math.atan2(sim.projectiles.vy[pIdx], sim.projectiles.vx[pIdx]));
    }
    const spreadSpan = Math.max(...rifleAngles) - Math.min(...rifleAngles);
    assert.ok(spreadSpan >= 0.14, `expected realistic lower rifle accuracy spread >= 0.14 rad, got ${spreadSpan.toFixed(3)}`);

    const artIdx = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        factionIdx: 0,
        startX: 0.4,
        startY: 0.4,
        targetX: 0.45,
        targetY: 0.4,
        jitterSeed: 42,
    });
    assert.ok(sim.projectiles.splashRadius[artIdx] <= 0.011, `expected smaller artillery blast radius <= 0.011, got ${sim.projectiles.splashRadius[artIdx]}`);
});

test('1:1 Footprints, Territory Patrol, Zero-Mountain Pathfinding, Sovereignty Sync & Mountain Rail Block', () => {
    const state = createFourFactionSandboxState('REGRESSION-ALL-FIVE-09');
    const sim = new BattlefieldSimulation({ seed: 202699 });
    sim.seedInitialArmies(state);

    // 1. 建筑与单位 1:1 精确碰撞半径：粮仓/工人实体半径大幅收紧，杜绝“隔老远撞空气墙”
    assert.ok(ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.WORKER].worldRadius <= 0.10);
    assert.ok(ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN].worldRadius <= 0.10);
    assert.equal(ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK].worldRadius, metresToWorld(4.33));

    // 2. 无任务正规军自动分散在领地范围内巡逻，绝不扎堆堵在主城正中心！
    const f1Cap = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY && s.isCapital,
    );
    assert.ok(f1Cap);
    for (let s = 0; s < 30; s += 1) {
        sim.advance(0.15, state);
    }
    const f1Idx = sim.factionIdxById.get('faction_1');
    let regularTotal = 0;
    let regularAwayFromCap = 0;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (!sim.alive[i] || sim.factionIdx[i] !== f1Idx) continue;
        if (sim.role[i] === BATTLEFIELD_ROLES.RIFLEMAN || sim.role[i] === BATTLEFIELD_ROLES.TANK || sim.role[i] === BATTLEFIELD_ROLES.MG_TROOPER) {
            regularTotal += 1;
            const dW = computeWorldDistBetweenPlane(sim.x[i], sim.y[i], f1Cap.planeX, f1Cap.planeY);
            if (dW >= 1.8) regularAwayFromCap += 1;
        }
    }
    assert.ok(regularTotal >= 15);
    assert.ok(
        regularAwayFromCap / regularTotal >= 0.75,
        `expected >=75% idle regulars patrolling territory away from capital, got ${regularAwayFromCap}/${regularTotal}`,
    );

    // 3. 领土主权场边界一致性：无建筑覆盖的荒野与山脉严格归属中立/山脉槽位，绝不误判为任意势力
    const neutralRegions = Object.values(state.campaignMap.regionsById).filter((reg) => {
        const pr = querySovereigntyAtPlane(state, reg.planeX, reg.planeY);
        return pr.isLand && !pr.isMountain && pr.ownerFactionId === null;
    });
    assert.ok(neutralRegions.length >= 5);
    const hasBuildingNearNeutral = neutralRegions.some((reg) => {
        const citySite = state.worldSites.byId[`site:city:${reg.id}`];
        return Boolean(citySite?.ownerFactionId);
    });
    assert.equal(hasBuildingNearNeutral, false, 'neutral sovereignty regions must not have owned operational city sites');

    // 4. 自动寻路全航段严格零穿山校验：跨山脊起止点生成的每条航段均不得触碰 mountainMask！
    const raster = getBaseMapRaster(state.campaignMap);
    let testedCrossMountainPairs = 0;
    for (let gy = 14; gy < raster.height - 14 && testedCrossMountainPairs < 6; gy += 9) {
        for (let gx = 14; gx < raster.width - 14 && testedCrossMountainPairs < 6; gx += 11) {
            if (!raster.mountainMask[gy * raster.width + gx]) continue;
            const ax = (gx - 12 + 0.5) / raster.width;
            const ay = (gy + 0.5) / raster.height;
            const bx = (gx + 12 + 0.5) / raster.width;
            const by = (gy + 0.5) / raster.height;
            if (!isPassablePlanePoint(state.campaignMap, ax, ay) || !isPassablePlanePoint(state.campaignMap, bx, by)) continue;
            const res = findContinuousLandPath(state.campaignMap, ax, ay, bx, by);
            if (!res.ok) continue;
            testedCrossMountainPairs += 1;
            assert.equal(res.detouredMountain, true);
            for (let k = 1; k < res.waypoints.length; k += 1) {
                const segClear = hasClearLandLine(
                    state.campaignMap,
                    res.waypoints[k - 1][0],
                    res.waypoints[k - 1][1],
                    res.waypoints[k][0],
                    res.waypoints[k][1],
                    { clearanceCells: 0.15 },
                );
                assert.equal(segClear, true, `segment ${k - 1}->${k} cut through mountain or sea!`);
            }
        }
    }
    assert.ok(testedCrossMountainPairs >= 2, `expected >=2 cross-mountain path checks, got ${testedCrossMountainPairs}`);

    // 5. 山脉地块严禁修建铁路，且像素沙盒模式下旧六角格铁路 AI 不得在后台越山自动铺轨！
    const mountainTile = Object.values(state.campaignMap.tilesById || {}).find((tile) => {
        if (!tile) return false;
        const pr = querySovereigntyAtPlane(state, tile.planeX, tile.planeY);
        return pr.isMountain;
    });
    if (mountainTile) {
        state.factions.faction_1.money = 3000;
        const railRes = constructTacticalTileRailway(state, {
            factionId: 'faction_1',
            tileId: mountainTile.id,
        });
        assert.equal(railRes.ok, false, 'building railway on mountain tile must be rejected');
        assert.match(railRes.error, /山脉/);
    }
    const railCountBefore = Object.keys(state.tacticalTiles?.railByTileId || {}).length;
    state.factions.faction_1.money = 5000;
    state.factions.faction_2.money = 5000;
    advanceTacticalRailLogistics(state, 15000, 30000);
    const railCountAfter = Object.keys(state.tacticalTiles?.railByTileId || {}).length;
    assert.equal(railCountAfter, railCountBefore, 'pixel sandbox must not auto-expand legacy hex railways');
});
