import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { FIELD_COVER_PROFILES } from '../../src/game/battlefield/fieldCoverProfiles.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { BUILDABLE_SITE_MATERIAL_COST_MAP, WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { getAvailableRailMaterials } from '../../src/game/tactical/orders/tacticalConstructionResources.js';

const F1 = 'faction_1';
const F2 = 'faction_2';

function createSandbox(seed, startingEra = ERA_IDS.CLASSICAL) {
    const state = buildProceduralCampaignGameState([
        { name: 'Defender', isHuman: true },
        { name: 'Invader', isHuman: false },
    ], { startingEra, pixelSandbox: true, mapSeed: seed, regionCount: 46 }, {}, {});
    state.factions[F1].money = 5000;
    state.factions[F2].money = 5000;
    assert.equal(escalateHostilitiesToWar(state, F1, F2, { nowMs: 1 }).ok, true);
    const sim = new BattlefieldSimulation({ seed: 901 });
    sim.seeded = true; // 仅生成本用例指定的精确单位
    sim.registerFaction(F1);
    sim.registerFaction(F2);
    return { state, sim };
}

function findOwnedAndForeignBorderPoints(state, ownerFid) {
    const raster = getBaseMapRaster(state.campaignMap);
    const W = raster.width;
    const H = raster.height;
    let bestInside = null;
    let bestOutside = null;
    for (let gy = 8; gy < H - 8; gy += 1) {
        for (let gx = 8; gx < W - 8; gx += 1) {
            const idx = gy * W + gx;
            if (raster.regionGrid[idx] < 0 || raster.mountainDist[idx] < 4 || (raster.hasSea && raster.seaDist[idx] < 4)) continue;
            const px = (gx + 0.5) / W;
            const py = (gy + 0.5) / H;
            const probe = querySovereigntyAtPlane(state, px, py);
            if (probe.ownerFactionId !== ownerFid) continue;
            // 查找 12 格外的非己方开阔陆地（与领土相隔明显缓冲，保证不在 1~2 格边界滞回内）
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (const [dx, dy] of dirs) {
                const inX = (gx - dx * 5 + 0.5) / W;
                const inY = (gy - dy * 5 + 0.5) / H;
                const outX = (gx + dx * 10 + 0.5) / W;
                const outY = (gy + dy * 10 + 0.5) / H;
                if (inX <= 0.05 || inX >= 0.95 || outX <= 0.05 || outX >= 0.95 || inY <= 0.05 || inY >= 0.95 || outY <= 0.05 || outY >= 0.95) continue;
                const pIn = querySovereigntyAtPlane(state, inX, inY);
                const pOut = querySovereigntyAtPlane(state, outX, outY);
                if (pIn.isPassable && pIn.ownerFactionId === ownerFid && pOut.isPassable && pOut.ownerFactionId !== ownerFid) {
                    // 确认外侧点不紧邻己方 2 格边界
                    let touchesOwn = false;
                    const ox = Math.floor(outX * W);
                    const oy = Math.floor(outY * H);
                    for (let ny = oy - 3; ny <= oy + 3 && !touchesOwn; ny += 1) {
                        for (let nx = ox - 3; nx <= ox + 3; nx += 1) {
                            const tp = querySovereigntyAtPlane(state, (nx + 0.5) / W, (ny + 0.5) / H);
                            if (tp.ownerFactionId === ownerFid) {
                                touchesOwn = true;
                                break;
                            }
                        }
                    }
                    if (!touchesOwn) {
                        bestInside = [inX, inY];
                        bestOutside = [outX, outY];
                        return { inside: bestInside, borderInside: [px, py], outside: bestOutside };
                    }
                }
            }
        }
    }
    throw new Error('未找到己方与领土外开阔边界测试点');
}

function normalizeAng(a) {
    let v = a;
    while (v > Math.PI) v -= Math.PI * 2;
    while (v < -Math.PI) v += Math.PI * 2;
    return v;
}

test('1. 民兵默认仅在己方领土内守卫，不越界追击领土外敌人；敌人入侵领土后稳定锁定反击不抽搐打转', () => {
    const { state, sim } = createSandbox('MILITIA-TERR-01', ERA_IDS.CLASSICAL);
    // 禁止转正干扰纯民兵守土行为测试
    state.factions[F1].money = 50;
    const { inside, borderInside, outside } = findOwnedAndForeignBorderPoints(state, F1);

    const militia = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.MILITIA,
        x: inside[0],
        y: inside[1],
        homeX: inside[0],
        homeY: inside[1],
        eraIndex: 1,
        exactPosition: true,
    });
    const foreignEnemy = sim.spawnUnit({
        factionId: F2,
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: outside[0],
        y: outside[1],
        eraIndex: 1,
        orderMode: UNIT_ORDER_MODES.CORPS_HOLD,
        exactPosition: true,
    });
    sim.hp[foreignEnemy] = 1000;
    sim.maxHp[foreignEnemy] = 1000;

    // 阶段 A：敌人在领土外 -> 民兵不锁定领土外敌军，始终停留在己方领土内巡逻
    for (let step = 0; step < 50; step += 1) {
        sim.x[foreignEnemy] = outside[0];
        sim.y[foreignEnemy] = outside[1];
        sim._fixedStep(0.05, state);
        assert.notEqual(sim._militiaTargetIdx[militia], foreignEnemy, '敌人位于领土外时民兵不应越界锁定');
        const curProbe = querySovereigntyAtPlane(state, sim.x[militia], sim.y[militia]);
        assert.equal(curProbe.ownerFactionId, F1, `民兵巡逻坐标必须留在己方领土内，step=${step}`);
    }

    // 阶段 B：敌人入侵至己方领土内 -> 民兵持续锁定、平滑直扑反击，零原地抽搐打转！
    sim.x[foreignEnemy] = borderInside[0];
    sim.y[foreignEnemy] = borderInside[1];
    sim.prevX[foreignEnemy] = borderInside[0];
    sim.prevY[foreignEnemy] = borderInside[1];
    sim.vx[foreignEnemy] = 0;
    sim.vy[foreignEnemy] = 0;
    sim.hp[militia] = 1500;
    sim.maxHp[militia] = 1500;

    const initDist = Math.hypot(sim.x[militia] - borderInside[0], sim.y[militia] - borderInside[1]);
    let lockedSteps = 0;
    let violentYawFlips = 0;
    let prevYaw = sim.yaw[militia];
    let minDist = initDist;

    for (let step = 0; step < 720; step += 1) {
        sim.x[foreignEnemy] = borderInside[0];
        sim.y[foreignEnemy] = borderInside[1];
        sim.vx[foreignEnemy] = 0;
        sim.vy[foreignEnemy] = 0;
        sim._fixedStep(0.05, state);
        if (sim._militiaTargetIdx[militia] === foreignEnemy) {
            lockedSteps += 1;
        }
        const d = Math.hypot(sim.x[militia] - borderInside[0], sim.y[militia] - borderInside[1]);
        if (d < minDist) minDist = d;
        const dyaw = Math.abs(normalizeAng(sim.yaw[militia] - prevYaw));
        if (step >= 5 && dyaw > 1.2) {
            violentYawFlips += 1;
        }
        prevYaw = sim.yaw[militia];
        if (sim.hp[foreignEnemy] < 1000) break;
    }

    assert.ok(lockedSteps >= 10, `敌人入侵领土后民兵应稳定持续锁定反击，lockedSteps=${lockedSteps}`);
    assert.equal(violentYawFlips, 0, `民兵迎敌过程绝不应原地抽搐甩头打转，violentYawFlips=${violentYawFlips}`);
    assert.ok(minDist < initDist * 0.55, `民兵应持续推进逼近入侵者而非原地打转，init=${initDist.toFixed(4)}, min=${minDist.toFixed(4)}`);
    assert.ok(sim.hp[foreignEnemy] < 1000, '民兵应对入侵领土的敌军造成真实反击伤害');
});

test('2. 沙包墙古典时代解锁，原始时代只能木栅；所有单位均可协助修建掩体', () => {
    const { state, sim } = createSandbox('COVER-ALL-UNITS-02', ERA_IDS.PRIMITIVE);
    const city = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === F1 && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(city);

    const wallRes = constructWorldSiteAtPoint(state, {
        factionId: F1,
        kind: WORLD_SITE_KINDS.CITY_WALL,
        planeX: city.planeX,
        planeY: city.planeY,
    });
    assert.equal(wallRes.ok, true, wallRes.error);
    assert.equal(wallRes.site.status, 'constructing');
    assert.ok(FIELD_COVER_PROFILES[WORLD_SITE_KINDS.CITY_WALL].protection >= 0.35);

    // 沙包墙自古典时代起解锁：原始时代只能先用木栅，晋升古典后再修沙包墙。
    const primitiveSandbag = constructWorldSiteAtPoint(state, {
        factionId: F1,
        kind: WORLD_SITE_KINDS.SANDBAG_WALL,
        planeX: city.planeX,
        planeY: city.planeY,
    });
    assert.equal(primitiveSandbag.ok, false, '原始时代不应能建沙包墙');
    state.factions[F1].era = { ...(state.factions[F1].era || {}), index: 1, id: ERA_IDS.CLASSICAL };
    const sandbagRes = constructWorldSiteAtPoint(state, {
        factionId: F1,
        kind: WORLD_SITE_KINDS.SANDBAG_WALL,
        planeX: city.planeX,
        planeY: city.planeY,
    });
    assert.equal(sandbagRes.ok, true, sandbagRes.error);
    assert.equal(sandbagRes.site.status, 'constructing');
    assert.ok(FIELD_COVER_PROFILES[WORLD_SITE_KINDS.SANDBAG_WALL].protection >= 0.28);

    const timberRes = constructWorldSiteAtPoint(state, {
        factionId: F1,
        kind: WORLD_SITE_KINDS.TIMBER_BARRICADE,
        planeX: city.planeX,
        planeY: city.planeY,
    });
    assert.equal(timberRes.ok, true, timberRes.error);

    // 地图上零工人：仅投放 1 名普通步兵在城墙旁、1 名民兵在沙包墙旁、1 名普通群众在木栅旁 -> 验证所有非工人单位都能亲自修好掩体！
    const wall = wallRes.site;
    const sandbag = sandbagRes.site;
    const timber = timberRes.site;
    for (const site of [wall, sandbag, timber]) {
        const { byId, byTerritoryId } = state.totalWarSandbox.settlements;
        const stock = byId[byTerritoryId[site.regionId]].storage;
        for (const [resource, amount] of Object.entries(site.constructionRecipe)) {
            stock[resource] = (stock[resource] ?? 0) + amount * site.materialsRequired;
        }
    }
    const rifle = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: wall.planeX + 0.008,
        y: wall.planeY,
        eraIndex: 0,
        orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
        campaignMap: state.campaignMap,
    });
    const militia = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.MILITIA,
        x: sandbag.planeX + 0.008,
        y: sandbag.planeY,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    const civilian = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.CIVILIAN,
        x: timber.planeX + 0.008,
        y: timber.planeY,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    assert.ok(rifle >= 0 && militia >= 0 && civilian >= 0);

    const constructionStepSec = 0.05;
    const constructionDeadlineSec = 75;
    for (let step = 0; step < constructionDeadlineSec / constructionStepSec; step += 1) {
        sim._fixedStep(constructionStepSec, state);
        if (
            state.worldSites.byId[wall.id].status === 'operational'
            && state.worldSites.byId[sandbag.id].status === 'operational'
            && state.worldSites.byId[timber.id].status === 'operational'
        ) {
            break;
        }
    }

    assert.equal(state.worldSites.byId[wall.id].status, 'operational', '正规军步兵应能独立将城墙掩体修建完工');
    assert.equal(state.worldSites.byId[sandbag.id].status, 'operational', '民兵应能独立将沙包墙掩体修建完工');
    assert.equal(state.worldSites.byId[timber.id].status, 'operational', '普通群众应能独立将木栅掩体修建完工');
});

test('3. 地雷消耗战略物资、仅由工人修建，友军安全通行、敌方踩踏触发范围高伤引爆并消耗销毁', () => {
    const { state, sim } = createSandbox('LANDMINE-WORKER-03', ERA_IDS.MODERN);
    const city = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === F1 && s.kind === WORLD_SITE_KINDS.CITY);
    const matCost = BUILDABLE_SITE_MATERIAL_COST_MAP[WORLD_SITE_KINDS.LANDMINE];
    assert.ok(matCost > 0, '地雷必须配置战略物资消耗');

    const matBefore = getAvailableRailMaterials(state, F1);
    assert.ok(matBefore >= matCost, `测试势力应有足够物资，actual=${matBefore}`);

    const mineRes = constructWorldSiteAtPoint(state, {
        factionId: F1,
        kind: WORLD_SITE_KINDS.LANDMINE,
        planeX: city.planeX,
        planeY: city.planeY,
    });
    assert.equal(mineRes.ok, true, mineRes.error);
    assert.equal(mineRes.site.status, 'constructing');
    assert.equal(mineRes.materialCost, matCost);
    const matAfter = getAvailableRailMaterials(state, F1);
    assert.ok(matAfter <= matBefore - matCost + 1, `埋设地雷必须真实扣减物资，before=${matBefore}, after=${matAfter}, cost=${matCost}`);

    // 1. 仅放普通步兵与工兵在施工地雷旁：非工人单位绝不代建地雷
    const mine = mineRes.site;
    const rifle = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: mine.planeX + 0.004,
        y: mine.planeY,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    const pioneer = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.PIONEER,
        x: mine.planeX - 0.004,
        y: mine.planeY,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    assert.ok(rifle >= 0 && pioneer >= 0);
    for (let step = 0; step < 60; step += 1) {
        sim._fixedStep(0.05, state);
    }
    assert.equal(state.worldSites.byId[mine.id].status, 'constructing', '非工人单位不应修建地雷（仅工人可修建）');

    // 2. 投放工人：工人自动取料并修建完工使地雷进入 operational 待发状态
    const worker = sim.spawnUnit({
        factionId: F1,
        role: BATTLEFIELD_ROLES.WORKER,
        x: city.planeX,
        y: city.planeY,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    assert.ok(worker >= 0);
    for (let step = 0; step < 1250; step += 1) {
        sim._fixedStep(0.05, state);
        if (state.worldSites.byId[mine.id]?.status === 'operational') break;
    }
    assert.equal(state.worldSites.byId[mine.id]?.status, 'operational', '工人应将地雷修建完工并激活');

    // 3. 友军直接踩在地雷上：安全通行不引爆不受伤
    sim.x[rifle] = mine.planeX;
    sim.y[rifle] = mine.planeY;
    const friendlyHpBefore = sim.hp[rifle];
    for (let step = 0; step < 10; step += 1) {
        sim.x[rifle] = mine.planeX;
        sim.y[rifle] = mine.planeY;
        sim._fixedStep(0.05, state);
    }
    assert.equal(sim.hp[rifle], friendlyHpBefore, '友军踩踏己方地雷应完全安全不受伤');
    assert.equal(state.worldSites.byId[mine.id]?.status, 'operational', '友军通过不应引爆己方地雷');

    // 4. 敌方重甲坦克踩踏地雷：立即触发爆炸造成高额反装甲重创并销毁消耗地雷！
    const enemyTank = sim.spawnUnit({
        factionId: F2,
        role: BATTLEFIELD_ROLES.TANK,
        x: mine.planeX,
        y: mine.planeY,
        eraIndex: 3,
        exactPosition: true,
    });
    sim.hp[enemyTank] = 500;
    sim.maxHp[enemyTank] = 500;
    sim._fixedStep(0.05, state);

    assert.equal(state.worldSites.byId[mine.id], undefined, '地雷引爆后应被消耗移除');
    assert.ok(sim.hp[enemyTank] < 320, `敌方坦克踩中地雷应遭受剧烈范围反甲重创，remainingHp=${sim.hp[enemyTank]}`);

    // 5. 清空势力所有物资后再次修建地雷应被拦截提示物资不足
    for (const s of Object.values(state.totalWarSandbox?.settlements?.byId || {})) {
        if (s?.storage) s.storage.industrial_materials = 0;
    }
    for (const t of Object.values(state.territories || {})) {
        if (t && t.owner === F1) t.supply = 10;
    }
    const denied = constructWorldSiteAtPoint(state, {
        factionId: F1,
        kind: WORLD_SITE_KINDS.LANDMINE,
        planeX: city.planeX,
        planeY: city.planeY,
    });
    assert.equal(denied.ok, false);
    assert.match(denied.error, /物资不足/);
});
