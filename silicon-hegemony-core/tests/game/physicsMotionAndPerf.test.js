import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { integrateRegularUnitMotion } from '../../src/game/battlefield/simulation/battlefieldUnitMovement.js';
import { resolveSolidCollisions } from '../../src/game/battlefield/simulation/battlefieldTerrainMotion.js';
import { HASH_H, HASH_W, ROLE_WORLD_RADIUS_LUT } from '../../src/game/battlefield/simulation/battlefieldSpatialIndex.js';
import { damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { findContinuousLandPath, lineCrossesMountain } from '../../src/game/battlefield/continuousPathfinding.js';
import { scanRegularUnitHostiles } from '../../src/game/battlefield/simulation/battlefieldTargeting.js';
import { steerUnitToward } from '../../src/game/battlefield/society/societyLocalMovement.js';
import { getPerimeterWorkPoint } from '../../src/game/battlefield/society/societySiteJobs.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { FOOT_SPEED, movementSpeedMetres } from '../../src/game/battlefield/unitLocomotion.js';

function createFlatRaster(width = 64, height = 64, elevFn = () => 0.2) {
    const len = width * height;
    const regionGrid = new Int16Array(len);
    const mountainMask = new Uint8Array(len);
    const terrainCost = new Float32Array(len).fill(1.0);
    const elevationGrid = new Float32Array(len);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            elevationGrid[y * width + x] = elevFn(x, y, width, height);
        }
    }
    return {
        width,
        height,
        regionGrid,
        mountainMask,
        terrainCost,
        elevationGrid,
        hasSea: false,
    };
}

function createSandbox(seed = 'PHYS-PERF-01') {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '蓝穹联邦', isHuman: true },
            { name: '赤铁帝国', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 36,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra: ERA_IDS.MODERN,
        },
    );
    const state = engine.initializeState(raw);
    const sim = new BattlefieldSimulation({ seed: 2026 });
    sim.seedInitialArmies(state);
    return { engine, state, sim };
}

test('物理惯性：重型坦克加速与转向惯性显著大于轻装步兵，不瞬移到满速', () => {
    const sim = new BattlefieldSimulation({ seed: 101 });
    const raster = createFlatRaster(64, 64, () => 0.2);
    const passable = () => true;
    const rifleIdx = sim.spawnUnit({ factionId: 'f1', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, x: 0.4, y: 0.4 });
    const tankIdx = sim.spawnUnit({ factionId: 'f1', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.4, y: 0.5 });
    const rifleSpec = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN];
    const tankSpec = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK];

    sim.vx[rifleIdx] = 0;
    sim.vy[rifleIdx] = 0;
    sim.vx[tankIdx] = 0;
    sim.vy[tankIdx] = 0;

    // 从静止启动 2 步 (dt = 0.05s)，期望向正东满速行驶
    for (let s = 0; s < 2; s += 1) {
        integrateRegularUnitMotion(
            sim, rifleIdx, rifleSpec, UNIT_ORDER_MODES.ASSAULT,
            sim.x[rifleIdx], sim.y[rifleIdx], 0.05, raster, passable,
            rifleSpec.speed, 0, 0, 0, false, false, false,
        );
        integrateRegularUnitMotion(
            sim, tankIdx, tankSpec, UNIT_ORDER_MODES.ASSAULT,
            sim.x[tankIdx], sim.y[tankIdx], 0.05, raster, passable,
            tankSpec.speed, 0, 0, 0, false, false, true,
        );
    }

    const rifleRatio = movementSpeedMetres(sim.vx[rifleIdx], sim.vy[rifleIdx]) / FOOT_SPEED.WALK;
    const tankRatio = movementSpeedMetres(sim.vx[tankIdx], sim.vy[tankIdx]) / 8.3;
    assert.ok(rifleRatio > 0.25 && rifleRatio < 0.98, `步兵两步后应平滑提速而非瞬移满速，当前=${rifleRatio.toFixed(3)}`);
    assert.ok(tankRatio > 0 && tankRatio < rifleRatio * 0.72, `重型坦克提速比(${tankRatio.toFixed(3)})应显著低于步兵(${rifleRatio.toFixed(3)})`);
});

test('地形坡度阻力：上坡速度明显低于平地，下坡获得温和重力助推', () => {
    const flatRaster = createFlatRaster(64, 64, () => 0.3);
    const uphillRaster = createFlatRaster(64, 64, (x, _y, w) => 0.1 + (x / (w - 1)) * 0.85);
    const downhillRaster = createFlatRaster(64, 64, (x, _y, w) => 0.95 - (x / (w - 1)) * 0.85);
    const passable = () => true;
    const tankSpec = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK];

    const measureSteadySpeed = (raster) => {
        const sim = new BattlefieldSimulation({ seed: 202 });
        const idx = sim.spawnUnit({ factionId: 'f1', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.35, y: 0.5 });
        sim.vx[idx] = 0;
        sim.vy[idx] = 0;
        for (let s = 0; s < 30; s += 1) {
            integrateRegularUnitMotion(
                sim, idx, tankSpec, UNIT_ORDER_MODES.ASSAULT,
                sim.x[idx], sim.y[idx], 0.05, raster, passable,
                tankSpec.speed, 0, 0, 0, false, false, true,
            );
        }
        return sim.vx[idx];
    };

    const vUp = measureSteadySpeed(uphillRaster);
    const vFlat = measureSteadySpeed(flatRaster);
    const vDown = measureSteadySpeed(downhillRaster);

    assert.ok(vUp < vFlat * 0.985, `坦克上坡稳态速度(${vUp.toFixed(6)})应低于平地(${vFlat.toFixed(6)})`);
    assert.ok(vDown > vFlat * 1.005, `坦克下坡稳态速度(${vDown.toFixed(6)})应略高于平地(${vFlat.toFixed(6)})`);
});

test('质量加权弹性阻尼碰撞：重坦撞击轻步兵按质量反比传递动量且无人工弹弓能量增益', () => {
    const sim = new BattlefieldSimulation({ seed: 303 });
    const raster = createFlatRaster(64, 64, () => 0.25);
    const state = { campaignMap: null, worldSites: { byId: {}, revision: 0 } };

    const rSumW = ROLE_WORLD_RADIUS_LUT[BATTLEFIELD_ROLES.TANK] + ROLE_WORLD_RADIUS_LUT[BATTLEFIELD_ROLES.RIFLEMAN];
    const tankIdx = sim.spawnUnit({ factionId: 'f1', role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, x: 0.5000, y: 0.5000 });
    const rifleIdx = sim.spawnUnit({
        factionId: 'f1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        eraIndex: 3,
        x: 0.5000 + (rSumW * 0.55) / SANDTABLE_WORLD_W,
        y: 0.5000,
    });
    sim.vx[tankIdx] = 0.012;
    sim.vy[tankIdx] = 0;
    sim.vx[rifleIdx] = 0;
    sim.vy[rifleIdx] = 0;
    sim._rebuildSpatialHash(true);

    const xTank0 = sim.x[tankIdx];
    const xRifle0 = sim.x[rifleIdx];
    const keBefore = 0.5 * ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK].mass * sim.vx[tankIdx] ** 2;

    resolveSolidCollisions(sim, state, raster);

    const tankShift = Math.abs(sim.x[tankIdx] - xTank0);
    const rifleShift = Math.abs(sim.x[rifleIdx] - xRifle0);
    const keAfter = 0.5 * ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.TANK].mass * (sim.vx[tankIdx] ** 2 + sim.vy[tankIdx] ** 2)
        + 0.5 * ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN].mass * (sim.vx[rifleIdx] ** 2 + sim.vy[rifleIdx] ** 2);

    assert.ok(rifleShift > tankShift * 2.0, `轻步兵推离位移(${rifleShift.toFixed(5)})应远大于重坦(${tankShift.toFixed(5)})`);
    assert.ok(sim.vx[rifleIdx] > 0.005, `静止步兵应获得正向动量传递，当前 vx=${sim.vx[rifleIdx].toFixed(5)}`);
    assert.ok(keAfter <= keBefore * 1.001, `非完全弹性碰撞(e=0.08)不应凭空增加系统总动能: before=${keBefore}, after=${keAfter}`);
});

test('性能契约：建筑纯掉血不递增 structureRevision，半血/摧毁必递增，且空间哈希阵营位图精确同步', () => {
    const { state, sim } = createSandbox('PERF-REV-MASK-01');
    const city = Object.values(state.worldSites.byId).find((s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId);
    assert.ok(city, '应存在可测试的城市据点');
    const enemyFid = Object.keys(state.factions).find((id) => id !== city.ownerFactionId);

    // 先触发一次首次受擦伤（满血 -> 非满血可能涉及施工修理索引变更）
    damageWorldSite(state, city.id, 10, { attackerFactionId: enemyFid });
    const structRevAfterScratch = state.worldSites.structureRevision;
    const hpRevAfterScratch = state.worldSites.hpRevision;
    const revAfterScratch = state.worldSites.revision;

    // 连续 8 次小额擦伤（保持在 50% 血量以上）：hpRevision/revision 递增，structureRevision 绝对不变！
    for (let k = 0; k < 8; k += 1) {
        damageWorldSite(state, city.id, 2, { attackerFactionId: enemyFid });
    }
    assert.equal(state.worldSites.structureRevision, structRevAfterScratch, '小额纯掉血绝不应触发结构版本号递增');
    assert.equal(state.worldSites.hpRevision, hpRevAfterScratch + 8, '纯掉血应准确递增 hpRevision');
    assert.equal(state.worldSites.revision, revAfterScratch + 8, '向后兼容的总 revision 应继续递增');

    // 跨过 50% 领土投影阈值或彻底摧毁时，必须递增 structureRevision
    damageWorldSite(state, city.id, Math.ceil(city.maxHp * 0.6), { attackerFactionId: enemyFid });
    assert.ok(state.worldSites.structureRevision > structRevAfterScratch, '跌破 50% 耐久阈值必须递增 structureRevision');
    const revAtHalf = state.worldSites.structureRevision;
    damageWorldSite(state, city.id, city.maxHp * 2, { attackerFactionId: enemyFid });
    assert.ok(state.worldSites.structureRevision > revAtHalf, '建筑彻底摧毁必须递增 structureRevision');

    // 验证空间哈希阵营位图与存活单位一致
    sim._rebuildSpatialHash(true);
    let checked = 0;
    for (let ai = 0; ai < sim.aliveListLen; ai += 1) {
        const i = sim.aliveIndices[ai];
        const bit = 1 << (sim.factionIdx[i] & 31);
        const cx = Math.max(0, Math.min(HASH_W - 1, (sim.x[i] * HASH_W) | 0));
        const cy = Math.max(0, Math.min(HASH_H - 1, (sim.y[i] * HASH_H) | 0));
        assert.notEqual(sim._rowFactionMask[cy] & bit, 0, '行阵营位图必须包含存活单位所属阵营位');
        assert.notEqual(sim._cellFactionMask[cy * HASH_W + cx] & bit, 0, '单元格阵营位图必须包含存活单位所属阵营位');
        checked += 1;
    }
    assert.ok(checked > 0, '应校验至少一个存活单位');
});

test('高地形避障与防卡死：可通行山麓严禁出现绝壁高程，且直瞄兵种不隔实心山脊锁敌', () => {
    const { state } = createSandbox('MTN-AUDIT-01');
    const raster = getBaseMapRaster(state.campaignMap);
    assert.ok(raster && raster.mountainCellCount > 20);

    // 1. 所有非 mountainMask 的可通行陆地格高程必须平滑压低至 <= 1.50（杜绝城旁或山腰出现 60° 陡崖被标为可通行！）
    let maxPassableElev = 0;
    for (let i = 0; i < raster.elevationGrid.length; i += 1) {
        if (raster.regionGrid[i] < 0 || raster.mountainMask[i]) continue;
        if (raster.elevationGrid[i] > maxPassableElev) maxPassableElev = raster.elevationGrid[i];
    }
    assert.ok(maxPassableElev <= 1.50, `可通行格最高海拔应 <= 1.50，当前=${maxPassableElev.toFixed(2)}`);

    // 2. 找到一对跨实心山脊的可通行点
    let pair = null;
    for (let gy = 15; gy < raster.height - 15 && !pair; gy += 1) {
        for (let gx = 15; gx < raster.width - 15 && !pair; gx += 1) {
            if (!raster.mountainMask[gy * raster.width + gx]) continue;
            let lx = -1;
            let rx = -1;
            for (let d = 3; d <= 10; d += 1) {
                if (lx < 0 && raster.regionGrid[gy * raster.width + gx - d] >= 0 && raster.mountainDist[gy * raster.width + gx - d] >= 3) lx = gx - d;
                if (rx < 0 && raster.regionGrid[gy * raster.width + gx + d] >= 0 && raster.mountainDist[gy * raster.width + gx + d] >= 3) rx = gx + d;
            }
            if (lx >= 0 && rx >= 0) {
                const ax = (lx + 0.5) / raster.width;
                const ay = (gy + 0.5) / raster.height;
                const bx = (rx + 0.5) / raster.width;
                const by = (gy + 0.5) / raster.height;
                if (lineCrossesMountain(raster, ax, ay, bx, by) && findContinuousLandPath(state.campaignMap, ax, ay, bx, by).ok) {
                    pair = { ax, ay, bx, by, mtnGx: gx, mtnGy: gy };
                }
            }
        }
    }
    assert.ok(pair, '应存在可绕行的实心山脊测试对');

    // 3. 验证直瞄步枪兵绝不隔着实心山脊锁敌（避免贴着山壁原地空射卡死）
    const sim = new BattlefieldSimulation({ seed: 515 });
    sim.seeded = true;
    const fids = Object.keys(state.factions);
    escalateHostilitiesToWar(state, fids[0], fids[1], { reason: 'los-test' });
    const rifle = sim.spawnUnit({ factionId: fids[0], role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, exactPosition: true, x: pair.ax, y: pair.ay });
    sim.spawnUnit({ factionId: fids[1], role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, exactPosition: true, x: pair.bx, y: pair.by });
    sim._rebuildSpatialHash(true);
    sim._refreshWarMask(state);
    const hx = Math.min(HASH_W - 1, Math.max(0, (sim.x[rifle] * HASH_W) | 0));
    const hy = Math.min(HASH_H - 1, Math.max(0, (sim.y[rifle] * HASH_H) | 0));
    const scanOut = { sepX: 0, sepY: 0, nearestHostile: -1, nearestHostileD2: 0, targetSiteX: 0, targetSiteY: 0, targetSiteIdx: -1, targetSiteEdgeDist: Infinity, hasTargetSite: false, assaultSiteIdx: -1, assaultSiteX: 0, assaultSiteY: 0, assaultSiteEdgeDist: Infinity, effRange: 0 };
    scanRegularUnitHostiles(sim, rifle, BATTLEFIELD_ROLES.RIFLEMAN, 3, ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.RIFLEMAN], sim.factionIdx[rifle], sim.warMask[sim.factionIdx[rifle]], sim.x[rifle], sim.y[rifle], hx, hy, 0.05, scanOut, raster);
    assert.equal(scanOut.nearestHostile, -1, '步枪兵绝不应隔着实心山脊锁定山另一侧敌军');

    // 4. 验证临山建筑周边作业点不会把工人/平民派到山体内部或悬崖死角
    const cliffSite = {
        id: 'site:test_cliff',
        kind: WORLD_SITE_KINDS.GRANARY,
        planeX: (pair.mtnGx - 2 + 0.5) / raster.width,
        planeY: (pair.mtnGy + 0.5) / raster.height,
    };
    const [workX, workY] = getPerimeterWorkPoint(cliffSite, null, pair.bx, pair.by, 1, 0.08, 0.04, raster);
    const wgx = Math.min(raster.width - 1, Math.max(0, (workX * raster.width) | 0));
    const wgy = Math.min(raster.height - 1, Math.max(0, (workY * raster.height) | 0));
    const wIdx = wgy * raster.width + wgx;
    assert.equal(raster.mountainMask[wIdx], 0, '临山建筑分配的作业点不得落入山体不可通行格');
});

test('跨山脊自动绕行：正规军与平民面对山脉阻挡均沿 A* 路径绕山抵达，绝不撞山卡死', () => {
    const { state } = createSandbox('MTN-AUDIT-01');
    const raster = getBaseMapRaster(state.campaignMap);
    const fids = Object.keys(state.factions);

    let pair = null;
    for (let gy = 15; gy < raster.height - 15 && !pair; gy += 1) {
        for (let gx = 15; gx < raster.width - 15 && !pair; gx += 1) {
            if (!raster.mountainMask[gy * raster.width + gx]) continue;
            let lx = -1;
            let rx = -1;
            for (let d = 3; d <= 10; d += 1) {
                if (lx < 0 && raster.regionGrid[gy * raster.width + gx - d] >= 0 && raster.mountainDist[gy * raster.width + gx - d] >= 3) lx = gx - d;
                if (rx < 0 && raster.regionGrid[gy * raster.width + gx + d] >= 0 && raster.mountainDist[gy * raster.width + gx + d] >= 3) rx = gx + d;
            }
            if (lx >= 0 && rx >= 0) {
                const ax = (lx + 0.5) / raster.width;
                const ay = (gy + 0.5) / raster.height;
                const bx = (rx + 0.5) / raster.width;
                const by = (gy + 0.5) / raster.height;
                const pathRes = findContinuousLandPath(state.campaignMap, ax, ay, bx, by);
                if (lineCrossesMountain(raster, ax, ay, bx, by) && pathRes.ok && pathRes.length < 0.085) {
                    pair = { ax, ay, bx, by };
                }
            }
        }
    }
    assert.ok(pair, '应找到存在绕山走廊的山脊测试点');

    // A. 正规军跨山行进（验证 stepLoosePatrolVelocity 不再丢弃 _unitPatrolPath 导致撞山）
    const sim = new BattlefieldSimulation({ seed: 808 });
    sim.seeded = true;
    const units = [];
    for (let k = 0; k < 8; k += 1) {
        const u = sim.spawnUnit({
            factionId: fids[0],
            role: k % 2 === 0 ? BATTLEFIELD_ROLES.RIFLEMAN : BATTLEFIELD_ROLES.VANGUARD,
            eraIndex: 1,
            x: pair.ax,
            y: pair.ay + (k % 3 - 1) * 0.0025,
            campaignMap: state.campaignMap,
        });
        sim.goalX[u] = pair.bx;
        sim.goalY[u] = pair.by;
        sim.homeX[u] = pair.bx;
        sim.homeY[u] = pair.by;
        sim.wanderTimer[u] = 99;
        units.push(u);
    }
    const reachedSet = new Set();
    for (let s = 0; s < 4900 && reachedSet.size < units.length; s += 1) {
        sim._fixedStep(0.05, state);
        for (const u of units) {
            const gx = Math.min(raster.width - 1, Math.max(0, (sim.x[u] * raster.width) | 0));
            const gy = Math.min(raster.height - 1, Math.max(0, (sim.y[u] * raster.height) | 0));
            assert.equal(raster.mountainMask[gy * raster.width + gx], 0, '绕山全程任何单位不得落入山脉格');
            if (Math.hypot(sim.x[u] - pair.bx, sim.y[u] - pair.by) < 0.018) {
                reachedSet.add(u);
            }
        }
    }
    assert.ok(reachedSet.size >= 6, `8 名跨山行进单位应有至少 6 名成功绕山抵达，实际=${reachedSet.size}`);

    // B. 平民通过 steerUnitToward 跨山行进（含首拍 A* 预算为 0 的极限情况，绝不永久缓存失败并直撞山壁！）
    const civ = sim.spawnUnit({
        factionId: fids[0],
        role: BATTLEFIELD_ROLES.CIVILIAN,
        eraIndex: 1,
        x: pair.ax,
        y: pair.ay,
        campaignMap: state.campaignMap,
    });
    const isCellPassable = sim._getPassableFn(raster);
    const civSpec = ROLE_SPEC_BY_CODE[BATTLEFIELD_ROLES.CIVILIAN];
    for (let s = 0; s < 5200 && Math.hypot(sim.x[civ] - pair.bx, sim.y[civ] - pair.by) >= 0.018; s += 1) {
        // 前 5 拍故意将预算置 0 验证无假失败锁死，后续恢复预算
        sim._stepAstarBudget = s < 5 ? 0 : 4;
        sim.simTimeSec += 0.05;
        steerUnitToward(sim, civ, pair.bx, pair.by, civSpec.speed, 0.05, isCellPassable, raster.terrainCost, raster.width, raster.height, state.campaignMap);
    }
    const civDist = Math.hypot(sim.x[civ] - pair.bx, sim.y[civ] - pair.by);
    assert.ok(civDist < 0.018, `平民应绕开山脉顺利抵达对岸目标(<0.018)，实际剩余距离=${civDist.toFixed(4)}`);
});
