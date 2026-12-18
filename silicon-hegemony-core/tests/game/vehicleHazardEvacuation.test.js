import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { IMPACT_KINDS, PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../src/game/physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_H, SOVEREIGNTY_W, withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { staffStartingEquipment } from '../../src/game/battlefield/simulation/equipmentCrew.js';
import { selectVehicleExitAnchor, VEHICLE_EXIT_KINDS } from '../../src/game/battlefield/simulation/crewAccess.js';
import {
    canVehicleCookOff,
    classifyVehicleFailure,
    nextVehicleHazardStage,
    resolveVehicleCookOffProfile,
    VEHICLE_FAILURE,
    VEHICLE_HAZARD_STAGES,
} from '../../src/game/battlefield/simulation/vehicleDamageSeverity.js';
import {
    beginGroundCrewEvacuation,
    crewEvacuationSpeedFactor,
    escalateVehicleHazard,
    getVehicleHazard,
    stepGroundCrewEvacuations,
} from '../../src/game/battlefield/simulation/vehicleOccupantSurvival.js';
import { applyHitDamage, detonateSplash } from '../../src/game/battlefield/projectiles/projectileDamage.js';
import {
    getMedicalWound,
    LIMB_INJURY,
    medicalCarePhase,
    recordMedicalTrauma,
    TRAUMA_SOURCES,
} from '../../src/game/battlefield/simulation/medicalWounds.js';
import { stepMedicalService } from '../../src/game/battlefield/simulation/medicalService.js';

const DT = 0.05;

function createFlatLandArena({ seed = 9001 } = {}) {
    const home = {
        id: 'arena_land',
        planeX: 0.5,
        planeY: 0.5,
        polygon: [[0.35, 0.35], [0.65, 0.35], [0.65, 0.65], [0.35, 0.65]],
    };
    const state = {
        pixelSandboxEnabled: true,
        campaignMap: { regionsById: { arena_land: home }, adjacencyById: {} },
        worldSites: { byId: {} },
        territories: { arena_land: { id: 'arena_land', owner: 'blue' } },
        factions: {
            blue: { id: 'blue', era: { index: 3 } },
            red: { id: 'red', era: { index: 3 } },
        },
        totalWarSandbox: {
            settlements: {
                byId: {
                    'settlement:arena_land': {
                        id: 'settlement:arena_land',
                        factionId: 'blue',
                        storage: { medicine: 20, food: 20, wood: 20 },
                    },
                },
            },
        },
    };
    const sim = new BattlefieldSimulation({ capacity: 96, seed });
    sim.seeded = true;
    sim._lastStateRef = state;
    const blue = sim.registerFaction('blue');
    const red = sim.registerFaction('red');
    sim.warMask[blue] = 1 << red;
    sim.warMask[red] = 1 << blue;
    return { sim, state, blue, red };
}

function offsetMetres(x, y, eastMetres, southMetres) {
    return [
        x + metresToWorld(eastMetres) / SANDTABLE_WORLD_W,
        y + metresToWorld(southMetres) / SANDTABLE_WORLD_H,
    ];
}

function distMetres(ax, ay, bx, by) {
    return Math.hypot((bx - ax) * SANDTABLE_WORLD_W, (by - ay) * SANDTABLE_WORLD_H) * METRES_PER_WORLD_UNIT;
}

function countBlastImpactsNear(sim, x, y, maxDistMetres = 1.5) {
    let count = 0;
    const pool = sim.projectiles;
    for (let i = 0; i < pool.maxImpacts; i += 1) {
        if (!pool.impAlive[i]) continue;
        if (pool.impKind[i] !== IMPACT_KINDS.ARTILLERY_BLAST) continue;
        if (distMetres(x, y, pool.impX[i], pool.impY[i]) <= maxDistMetres) count += 1;
    }
    return count;
}

function spawnTankWithCrew(sim, state, { factionId = 'blue', era = 3, x = 0.5, y = 0.5, yaw = 0, ammo = null } = {}) {
    const tank = sim.spawnUnit({ factionId, role: ROLE.TANK, eraIndex: era, x, y, exactPosition: true });
    assert.ok(tank >= 0);
    sim.yaw[tank] = sim.prevYaw[tank] = yaw;
    if (ammo != null) sim.ammo[tank] = ammo;
    const crewCount = staffStartingEquipment(sim, state, tank);
    assert.equal(crewCount, 3);
    const crew = sim.equipmentCrews.get(tank);
    const crewIndices = crew.members.map((m) => m.index);
    const crewUids = crew.members.map((m) => m.uid);
    const tankUid = sim.unitUid[tank];
    sim._rebuildSpatialHash();
    return { tank, tankUid, crew, crewIndices, crewUids };
}

test('V1: 同型坦克复现 disabled -> burning -> destroyed 演进、一次性弹药殉爆与周边伤情', () => {
    const { sim, state, red } = createFlatLandArena({ seed: 101 });
    assert.equal(nextVehicleHazardStage(VEHICLE_HAZARD_STAGES.DISABLED, 'burning'), VEHICLE_HAZARD_STAGES.BURNING);
    assert.equal(nextVehicleHazardStage(VEHICLE_HAZARD_STAGES.BURNING, 'deadline'), VEHICLE_HAZARD_STAGES.DESTROYED);
    assert.equal(nextVehicleHazardStage(VEHICLE_HAZARD_STAGES.DESTROYED, 'burning'), VEHICLE_HAZARD_STAGES.DESTROYED);

    // 1. 轻击失能（DISABLED）后被敌方炮弹溅射引燃（BURNING），到点触发唯一一次弹药殉爆（DESTROYED）
    const { tank, tankUid } = spawnTankWithCrew(sim, state, { x: 0.5, y: 0.5, yaw: 0 });
    const [bx, by] = offsetMetres(0.5, 0.5, 6.2, 0);
    const bystander = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, x: bx, y: by, exactPosition: true });
    const bystanderHp0 = sim.hp[bystander];
    const [nx, ny] = offsetMetres(0.5, 0.5, 0, 7.0);
    const neighborTank = sim.spawnUnit({ factionId: 'blue', role: ROLE.TANK, eraIndex: 3, x: nx, y: ny, exactPosition: true });
    const neighborHp0 = sim.hp[neighborTank];

    // 轻伤终结仅失能，不立即殉爆
    const disabledFailure = classifyVehicleFailure({
        damage: sim.maxHp[tank] * 0.14,
        hpBefore: sim.maxHp[tank] * 0.10,
        maxHp: sim.maxHp[tank],
        explosive: false,
        role: ROLE.TANK,
        era: 3,
        ammo: sim.ammo[tank],
        maxAmmo: sim.maxAmmo[tank],
    });
    assert.equal(disabledFailure, VEHICLE_FAILURE.DISABLED);
    sim.hp[tank] = 0;
    sim.killUnit(tank, -1, { vehicleFailure: disabledFailure });

    const hazard = getVehicleHazard(sim, tankUid);
    assert.ok(hazard);
    assert.equal(hazard.hazardStage, VEHICLE_HAZARD_STAGES.DISABLED);
    assert.equal(hazard.canCookOff, true);
    assert.equal(hazard.cookOffTriggered, false);
    assert.equal(hazard.cookOffCount, 0);
    assert.deepEqual(hazard.stageHistory, [VEHICLE_HAZARD_STAGES.DISABLED]);

    // 炮弹溅射命中失能坦克 -> 明确演进为 burning 并开启确定性撤离窗口
    const shell = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.ARTILLERY_SHELL,
        factionIdx: red,
        x: 0.5,
        y: 0.5,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        damage: 30,
        armorPiercing: 0.85,
        penetrationTier: 3,
        splashRadius: 0.0074,
        maxLifeSec: 1,
    });
    detonateSplash(sim.projectiles, shell, sim, state);
    assert.equal(hazard.hazardStage, VEHICLE_HAZARD_STAGES.BURNING);
    assert.ok(hazard.deadline > sim.simTimeSec);
    assert.deepEqual(hazard.stageHistory, [VEHICLE_HAZARD_STAGES.DISABLED, VEHICLE_HAZARD_STAGES.BURNING]);

    // 燃烧窗口内尚未殉爆
    sim.simTimeSec = hazard.deadline - 0.15;
    stepGroundCrewEvacuations(sim, state);
    assert.equal(hazard.cookOffTriggered, false);
    assert.equal(sim.hp[bystander], bystanderHp0);

    // 越过截止时间 -> 进入 destroyed，触发一次坦克弹药殉爆冲击周边步兵与载具
    sim.simTimeSec = hazard.deadline + 0.05;
    stepGroundCrewEvacuations(sim, state);
    assert.equal(hazard.hazardStage, VEHICLE_HAZARD_STAGES.DESTROYED);
    assert.equal(hazard.cookOffTriggered, true);
    assert.equal(hazard.cookOffCount, 1);
    assert.deepEqual(hazard.stageHistory, [
        VEHICLE_HAZARD_STAGES.DISABLED,
        VEHICLE_HAZARD_STAGES.BURNING,
        VEHICLE_HAZARD_STAGES.DESTROYED,
    ]);
    assert.ok(sim.hp[bystander] < bystanderHp0, '坦克殉爆二次破片必须伤及 6.2m 外步兵');
    assert.ok(sim.hp[neighborTank] < neighborHp0, '坦克殉爆冲击波必须波及邻近载具');
    if (sim.alive[bystander]) {
        const wound = getMedicalWound(sim, bystander);
        assert.equal(wound?.source, TRAUMA_SOURCES.VEHICLE_SHOCK);
    }

    // 重复上报故障或继续步进 -> 严格零二次殉爆
    const impactsAfterCookOff = countBlastImpactsNear(sim, 0.5, 0.5);
    beginGroundCrewEvacuation(sim, state, tank, {
        equipment: tank,
        vehicleUid: tankUid,
        role: ROLE.TANK,
        era: 3,
        ammo: 12,
        maxAmmo: 16,
        x: 0.5,
        y: 0.5,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.CATASTROPHIC,
    }, []);
    escalateVehicleHazard(sim, state, tankUid, VEHICLE_FAILURE.CATASTROPHIC);
    sim.simTimeSec += 1.0;
    stepGroundCrewEvacuations(sim, state);
    assert.equal(hazard.cookOffCount, 1);
    assert.equal(countBlastImpactsNear(sim, 0.5, 0.5), impactsAfterCookOff);
});

test('V1: 非坦克软载具与无弹坦克绝不触发弹药殉爆；灾难性损毁与燃烧中途冷读档仅触发一次殉爆', () => {
    const { sim, state, red } = createFlatLandArena({ seed: 202 });

    // 1. 能力判定：仅 era>=2 且有弹药的坦克可殉爆；软车、IFV、防空车、骑兵、无弹坦克均不可殉爆
    assert.equal(canVehicleCookOff({ role: ROLE.TANK, era: 3, ammo: 10, maxAmmo: 16 }), true);
    assert.equal(canVehicleCookOff({ role: ROLE.TANK, era: 3, ammo: 0, maxAmmo: 16 }), false);
    assert.equal(canVehicleCookOff({ role: ROLE.TANK, era: 1, ammo: 0, maxAmmo: 0 }), false);
    assert.equal(canVehicleCookOff({ role: ROLE.CHARIOT, era: 3, ammo: 20, maxAmmo: 30 }), false);
    assert.equal(canVehicleCookOff({ role: ROLE.AA_VEHICLE, era: 3, ammo: 20, maxAmmo: 30 }), false);
    assert.equal(canVehicleCookOff({ role: ROLE.TANK, era: 3, ammo: 10, maxAmmo: 16, convoyId: 'road-truck-1' }), false);

    // 2. 燃烧的软载具（步兵战车 IFV）与空弹坦克到期后只完成损毁，不对 6m 外旁观步兵产生弹药殉爆破片
    const [ifvX, ifvY] = [0.46, 0.50];
    const ifv = sim.spawnUnit({ factionId: 'blue', role: ROLE.CHARIOT, eraIndex: 3, x: ifvX, y: ifvY, exactPosition: true });
    const ifvUid = sim.unitUid[ifv];
    const [nearIfvX, nearIfvY] = offsetMetres(ifvX, ifvY, 6.0, 0);
    const ifvBystander = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, x: nearIfvX, y: nearIfvY, exactPosition: true });
    const ifvBystanderHp0 = sim.hp[ifvBystander];
    sim.hp[ifv] = 0;
    sim.killUnit(ifv, -1, { vehicleFailure: VEHICLE_FAILURE.BURNING });
    const ifvHazard = getVehicleHazard(sim, ifvUid);
    assert.equal(ifvHazard.canCookOff, false);

    const [dryX, dryY] = [0.54, 0.50];
    const dryTank = sim.spawnUnit({ factionId: 'blue', role: ROLE.TANK, eraIndex: 3, x: dryX, y: dryY, exactPosition: true });
    const dryUid = sim.unitUid[dryTank];
    sim.ammo[dryTank] = 0;
    const [nearDryX, nearDryY] = offsetMetres(dryX, dryY, 6.0, 0);
    const dryBystander = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, x: nearDryX, y: nearDryY, exactPosition: true });
    const dryBystanderHp0 = sim.hp[dryBystander];
    sim.hp[dryTank] = 0;
    sim.killUnit(dryTank, -1, { vehicleFailure: VEHICLE_FAILURE.BURNING });
    const dryHazard = getVehicleHazard(sim, dryUid);
    assert.equal(dryHazard.canCookOff, false);

    sim.simTimeSec += 4.0;
    stepGroundCrewEvacuations(sim, state);
    assert.equal(ifvHazard.hazardStage, VEHICLE_HAZARD_STAGES.DESTROYED);
    assert.equal(ifvHazard.cookOffTriggered, false);
    assert.equal(ifvHazard.cookOffCount, 0);
    assert.equal(sim.hp[ifvBystander], ifvBystanderHp0, '非坦克载具燃尽不得引发坦克弹药殉爆');
    assert.equal(dryHazard.hazardStage, VEHICLE_HAZARD_STAGES.DESTROYED);
    assert.equal(dryHazard.cookOffTriggered, false);
    assert.equal(sim.hp[dryBystander], dryBystanderHp0, '空弹坦克燃尽不得引发弹药殉爆');

    // 3. 满弹坦克燃烧中途冷存读档 -> 恢复原撤离窗口并在读档后仅触发一次殉爆
    const { tank, tankUid } = spawnTankWithCrew(sim, state, { x: 0.50, y: 0.55, yaw: 0, ammo: 14 });
    const [watchX, watchY] = offsetMetres(0.50, 0.55, 6.5, 0);
    const watcher = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, x: watchX, y: watchY, exactPosition: true });
    const watcherUid = sim.unitUid[watcher];
    const watcherHp0 = sim.hp[watcher];

    // 用穿甲弹把血量压至 0 触发 BURNING
    sim.hp[tank] = sim.maxHp[tank] * 0.25;
    const ap = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.TANK_AP,
        factionIdx: red,
        x: 0.50,
        y: 0.55,
        z: 0.001,
        vx: 0.04,
        vy: 0,
        vz: 0,
        damage: sim.maxHp[tank] * 0.34,
        armorPiercing: 1.0,
        penetrationTier: 3,
        splashRadius: 0,
        maxLifeSec: 1,
    });
    applyHitDamage(sim.projectiles, ap, tank, sim, 1.0, true);
    const burning = getVehicleHazard(sim, tankUid);
    assert.equal(burning?.hazardStage, VEHICLE_HAZARD_STAGES.BURNING);
    assert.equal(burning.canCookOff, true);
    assert.equal(burning.cookOffTriggered, false);

    // 燃烧推进至中途（1.2s）执行 JSON 冷存档与全新实例读档
    for (let s = 0; s < 24; s += 1) {
        sim.simTimeSec += DT;
        stepGroundCrewEvacuations(sim, state);
    }
    assert.equal(burning.hazardStage, VEHICLE_HAZARD_STAGES.BURNING);
    assert.equal(burning.cookOffTriggered, false);
    const expectedDeadline = burning.deadline;

    const restored = new BattlefieldSimulation({ capacity: sim.capacity, seed: 202 });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    restored._lastStateRef = state;
    const restoredHazard = getVehicleHazard(restored, tankUid);
    assert.ok(restoredHazard);
    assert.equal(restoredHazard.hazardStage, VEHICLE_HAZARD_STAGES.BURNING);
    assert.equal(restoredHazard.deadline, expectedDeadline);
    assert.equal(restoredHazard.canCookOff, true);
    assert.equal(restoredHazard.cookOffTriggered, false);

    while (restored.simTimeSec < expectedDeadline + 0.2) {
        restored.simTimeSec += DT;
        stepGroundCrewEvacuations(restored, state);
    }
    assert.equal(restoredHazard.hazardStage, VEHICLE_HAZARD_STAGES.DESTROYED);
    assert.equal(restoredHazard.cookOffTriggered, true);
    assert.equal(restoredHazard.cookOffCount, 1);
    const restoredWatcher = restored.findUnitIdxByUid(watcherUid);
    assert.ok(restored.hp[restoredWatcher] < watcherHp0, '读档后到点殉爆应伤及车旁 6.5m 处人员');
});

test('V2: 满员载具按舱口/坡道/甲板/车门锚点逐人离座撤离、延迟释放座位，并复现及时跑离/车旁/舱口/车内四种结果', () => {
    const { sim, state } = createFlatLandArena({ seed: 303 });

    // 验证多车型出口锚点类型覆盖（舱口、坡道、露天甲板、驾驶室车门）
    assert.equal(selectVehicleExitAnchor(state, { anchor: { x: 0.5, y: 0.5, yaw: 0 }, role: ROLE.TANK, era: 3 }).anchor.kind, VEHICLE_EXIT_KINDS.HATCH);
    assert.equal(selectVehicleExitAnchor(state, { anchor: { x: 0.5, y: 0.5, yaw: 0 }, role: ROLE.CHARIOT, era: 3, rearEntry: true }).anchor.kind, VEHICLE_EXIT_KINDS.RAMP);
    assert.equal(selectVehicleExitAnchor(state, { anchor: { x: 0.5, y: 0.5, yaw: 0 }, role: ROLE.CHARIOT, era: 1, openPlatform: true }).anchor.kind, VEHICLE_EXIT_KINDS.DECK);
    assert.equal(selectVehicleExitAnchor(state, { anchor: { x: 0.5, y: 0.5, yaw: 0 }, cabScale: 0.05, convoyId: 'truck-1' }).anchor.kind, VEHICLE_EXIT_KINDS.DOOR);

    // 构造 4 名满员坦克乘员进入起火撤离窗口（含 3 名车组 + 1 名车内随行成员）以在同一窗口内覆盖全部四种乘员状态
    const { tank, tankUid, crewIndices, crewUids } = spawnTankWithCrew(sim, state, { x: 0.5, y: 0.5, yaw: 0, ammo: 12 });
    const fourth = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, x: 0.5, y: 0.5, exactPosition: true });
    const fourthUid = sim.unitUid[fourth];
    const crewObj = sim.equipmentCrews.get(tank);
    crewObj.members.push({ index: fourth, uid: fourthUid, equipment: tank, seat: 3, phase: 'seated' });
    sim.embarkedFerryId[fourth] = crewObj.cabinId;
    const allUnits = [...crewIndices, fourth];

    // 固定 2.8s 起火窗口，确保四名乘员顺序落在：逃离安全区 / 车旁 / 舱口 / 车内
    const profile = resolveVehicleCookOffProfile({ role: ROLE.TANK, era: 3, ammo: 12, maxAmmo: 16, vehicleUid: tankUid, failure: VEHICLE_FAILURE.BURNING });
    assert.ok(profile.evacuationWindowSec >= 2.45 && profile.evacuationWindowSec <= 3.25);

    const hazard = beginGroundCrewEvacuation(sim, state, tank, {
        equipment: tank,
        vehicleUid: tankUid,
        role: ROLE.TANK,
        era: 3,
        ammo: 12,
        maxAmmo: 16,
        x: 0.5,
        y: 0.5,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.BURNING,
    });
    hazard.deadline = hazard.startedAt + 2.80;

    // 刚进入撤离时全员仍在车内占位，未提前释放座位
    for (const u of allUnits) {
        assert.equal(sim.embarkedFerryId[u], hazard.cabinId, '离座前必须继续占用载具席位');
    }

    let sawSeat0ReleasedWhileOthersSeated = false;
    let sawSeat2InHatchBeforeDetonation = false;
    let sawSeat3QueuedBeforeDetonation = false;

    while (!hazard.resolved) {
        sim.simTimeSec += DT;
        stepGroundCrewEvacuations(sim, state);
        if (!hazard.resolved) {
            const [m0, m1, m2, m3] = hazard.occupants;
            if (m0.seatReleased && !m1.seatReleased && sim.embarkedFerryId[m1.index] === hazard.cabinId) {
                sawSeat0ReleasedWhileOthersSeated = true;
            }
            if (sim.simTimeSec >= hazard.deadline - 0.12) {
                if (m2.phase === 'exiting' && sim.embarkedFerryId[m2.index] === hazard.cabinId) {
                    sawSeat2InHatchBeforeDetonation = true;
                }
                if (m3.phase === 'queued' && sim.embarkedFerryId[m3.index] === hazard.cabinId) {
                    sawSeat3QueuedBeforeDetonation = true;
                }
            }
        }
    }

    const [m0, m1, m2, m3] = hazard.occupants;
    assert.equal(sawSeat0ReleasedWhileOthersSeated, true, '必须按序释放座位：先出舱者释放后，车内乘员仍占位');
    assert.equal(sawSeat2InHatchBeforeDetonation, true, '3 号乘员应在殉爆前处于舱口攀出阶段');
    assert.equal(sawSeat3QueuedBeforeDetonation, true, '4 号乘员应在殉爆前仍在车内排队');

    // 验证四类结果全部出现且顺序严格递增
    assert.ok(m0.seatReleasedAtSec < m1.seatReleasedAtSec, '乘员出舱释放座位时间必须严格递增');
    assert.equal(m0.blastExposure, 'clear_safe', '1 号乘员及时跑离至安全区');
    assert.equal(m0.result, 'escaped');
    assert.equal(sim.alive[m0.index], 1);

    assert.equal(m1.blastExposure, 'beside_hull', '2 号乘员已下车但仍在车旁，受殉爆冲击');
    assert.ok(m1.result === 'wounded' || m1.result === 'killed');
    if (sim.alive[m1.index]) {
        assert.equal(getMedicalWound(sim, m1.index)?.source, TRAUMA_SOURCES.VEHICLE_SHOCK);
    }

    assert.equal(m2.blastExposure, 'in_hatch', '3 号乘员殉爆时正在舱口');
    assert.equal(sim.embarkedFerryId[m2.index], -1);
    if (sim.alive[m2.index]) {
        assert.equal(getMedicalWound(sim, m2.index)?.source, TRAUMA_SOURCES.VEHICLE_SHOCK);
    }

    assert.equal(m3.blastExposure, 'inside_hull', '4 号乘员仍在车内承受致命殉爆');
    assert.equal(m3.result, 'killed');
    assert.equal(sim.alive[m3.index], 0);
});

test('V2: 主出口被水域阻挡时自动切换备用舱口；全出口被封时留在车内不穿水', () => {
    const { sim, state } = createFlatLandArena({ seed: 404 });
    const tankX = 0.50;
    const tankY = 0.50;
    const primary = selectVehicleExitAnchor(state, { anchor: { x: tankX, y: tankY, yaw: 0 }, role: ROLE.TANK, era: 3 }, 0);
    assert.equal(primary.anchor.id, 'hatch_turret_left');

    // 把坦克左侧（主出口 hatch_turret_left 一侧）涂成水域，仅保留右侧备用舱口陆地
    const cx = Math.floor(tankX * SOVEREIGNTY_W);
    const cy = Math.floor(tankY * SOVEREIGNTY_H);
    const leftBlockedEdits = {};
    for (let dy = -3; dy <= 3; dy += 1) {
        for (let dx = -3; dx <= -1; dx += 1) {
            leftBlockedEdits[(cy + dy) * SOVEREIGNTY_W + (cx + dx)] = { kind: 'water' };
        }
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, leftBlockedEdits);

    const { tank, tankUid } = spawnTankWithCrew(sim, state, { x: tankX, y: tankY, yaw: 0 });
    const hazard = beginGroundCrewEvacuation(sim, state, tank, {
        equipment: tank,
        vehicleUid: tankUid,
        role: ROLE.TANK,
        era: 3,
        ammo: 10,
        maxAmmo: 16,
        x: tankX,
        y: tankY,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.DISABLED,
    });

    for (const member of hazard.occupants) {
        assert.equal(member.blockedPrimary, true, '主舱口受阻应被识别');
        assert.equal(member.fallbackUsed, true, '应自动改走备用舱口');
        assert.equal(member.anchorId, 'hatch_turret_right');
    }

    for (let s = 0; s < 160 && !hazard.evacuationComplete; s += 1) {
        sim.simTimeSec += DT;
        stepGroundCrewEvacuations(sim, state);
    }
    assert.equal(hazard.evacuationComplete, true);
    for (const member of hazard.occupants) {
        assert.equal(member.result, 'escaped');
        assert.equal(sim.embarkedFerryId[member.index], -1);
        assert.equal(isPassablePlanePoint(state.campaignMap, sim.x[member.index], sim.y[member.index]), true, '备用出口落点必须位于可通行陆地');
    }

    // 全部四周水域封锁 -> 找不到可用出口，乘员留在车内不强行下水
    const allSealedEdits = {};
    for (let dy = -3; dy <= 3; dy += 1) {
        for (let dx = -3; dx <= 3; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            allSealedEdits[(cy + dy) * SOVEREIGNTY_W + (cx + dx)] = { kind: 'water' };
        }
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, allSealedEdits);
    const { tank: sealedTank, tankUid: sealedUid } = spawnTankWithCrew(sim, state, { x: tankX, y: tankY, yaw: 0 });
    const sealedHazard = beginGroundCrewEvacuation(sim, state, sealedTank, {
        equipment: sealedTank,
        vehicleUid: sealedUid,
        role: ROLE.TANK,
        era: 3,
        x: tankX,
        y: tankY,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.DISABLED,
    });
    for (let s = 0; s < 40; s += 1) {
        sim.simTimeSec += DT;
        stepGroundCrewEvacuations(sim, state);
    }
    for (const member of sealedHazard.occupants) {
        assert.equal(member.phase, 'queued');
        assert.equal(member.seatReleased, false);
        assert.equal(sim.embarkedFerryId[member.index], sealedHazard.cabinId);
    }
});

test('V2 -> H1/H2: 负伤乘员出舱显著变慢；迟出舱/车旁受冲击伤员直接进入 H1/H2 求援与医护处置链', () => {
    const { sim, state } = createFlatLandArena({ seed: 505 });

    // 1. 对比健康乘员与断腿流血乘员的出舱用时
    const healthyFixture = spawnTankWithCrew(sim, state, { x: 0.47, y: 0.50, yaw: 0 });
    const woundedFixture = spawnTankWithCrew(sim, state, { x: 0.53, y: 0.50, yaw: 0 });
    const woundedDriver = woundedFixture.crewIndices[0];
    sim.hp[woundedDriver] = sim.maxHp[woundedDriver] * 0.48;
    const preWound = recordMedicalTrauma(sim, woundedDriver, sim.maxHp[woundedDriver] * 0.52, {
        weaponKind: 'melee_blade',
        hitZone: 'left_leg',
        forceAmputation: true,
    });
    assert.ok(preWound?.missingLimbs & LIMB_INJURY.LEFT_LEG);
    assert.ok(crewEvacuationSpeedFactor(sim, woundedDriver) < crewEvacuationSpeedFactor(sim, healthyFixture.crewIndices[0]) * 0.5);

    const healthyHazard = beginGroundCrewEvacuation(sim, state, healthyFixture.tank, {
        equipment: healthyFixture.tank,
        vehicleUid: healthyFixture.tankUid,
        role: ROLE.TANK,
        era: 3,
        x: 0.47,
        y: 0.50,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.DISABLED,
    });
    const woundedHazard = beginGroundCrewEvacuation(sim, state, woundedFixture.tank, {
        equipment: woundedFixture.tank,
        vehicleUid: woundedFixture.tankUid,
        role: ROLE.TANK,
        era: 3,
        x: 0.53,
        y: 0.50,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.DISABLED,
    });

    for (let s = 0; s < 120; s += 1) {
        sim.simTimeSec += DT;
        stepGroundCrewEvacuations(sim, state);
        if (healthyHazard.occupants[0].seatReleased && woundedHazard.occupants[0].seatReleased) break;
    }
    assert.ok(healthyHazard.occupants[0].seatReleased);
    assert.ok(woundedHazard.occupants[0].seatReleased);
    assert.ok(
        woundedHazard.occupants[0].seatReleasedAtSec > healthyHazard.occupants[0].seatReleasedAtSec + 0.8,
        `负伤乘员出舱释放时间(${woundedHazard.occupants[0].seatReleasedAtSec.toFixed(2)}s)应明显慢于健康乘员(${healthyHazard.occupants[0].seatReleasedAtSec.toFixed(2)}s)`,
    );

    // 2. 燃烧坦克迟出舱伤员落地进入 H1 创伤并在无敷料时主动向附近医护求援完成 H2 现场止血
    const hospital = {
        id: 'v2-field-hospital',
        kind: WORLD_SITE_KINDS.HOSPITAL,
        ownerFactionId: 'blue',
        regionId: 'arena_land',
        planeX: 0.50 + 0.015,
        planeY: 0.54,
        level: 1,
        hp: 325,
        maxHp: 325,
        status: 'operational',
    };
    state.worldSites.byId[hospital.id] = hospital;

    const burnFixture = spawnTankWithCrew(sim, state, { x: 0.50, y: 0.54, yaw: 0, ammo: 12 });
    const burnHazard = beginGroundCrewEvacuation(sim, state, burnFixture.tank, {
        equipment: burnFixture.tank,
        vehicleUid: burnFixture.tankUid,
        role: ROLE.TANK,
        era: 3,
        ammo: 12,
        maxAmmo: 16,
        x: 0.50,
        y: 0.54,
        yaw: 0,
        factionIdx: 0,
        failure: VEHICLE_FAILURE.BURNING,
    });
    burnHazard.deadline = burnHazard.startedAt + 2.80;

    while (!burnHazard.resolved) {
        sim.simTimeSec += DT;
        stepGroundCrewEvacuations(sim, state);
    }

    // 找到在殉爆或迟出舱中负伤存活的乘员（2 号车旁或 3 号舱口乘员）
    const injuredMember = burnHazard.occupants.find((m) => sim.alive[m.index] && getMedicalWound(sim, m.index));
    assert.ok(injuredMember, '燃烧坦克迟出舱/车旁乘员应有负伤存活者进入 H1 伤情体系');
    const survivor = injuredMember.index;
    const survivorWound = getMedicalWound(sim, survivor);
    assert.equal(survivorWound.source, TRAUMA_SOURCES.VEHICLE_SHOCK);
    assert.ok(survivorWound.bleedPerSec > 0);
    survivorWound.fieldKit = 0;

    // 放置一名己方医护在伤员附近，推进医疗服务直到自主求援并完成现场止血
    const [mx, my] = offsetMetres(sim.x[survivor], sim.y[survivor], 2.5, 0);
    const medic = sim.spawnUnit({ factionId: 'blue', role: ROLE.MEDIC, eraIndex: 3, x: mx, y: my, exactPosition: true });
    sim._rebuildSpatialHash();

    let sawAidRequest = false;
    let sawMedicApproach = false;
    for (let s = 0; s < 260; s += 1) {
        sim.simTimeSec += 0.1;
        stepMedicalService(sim, state, 0.1, true);
        const phase = medicalCarePhase(sim, survivor, getMedicalWound(sim, survivor));
        if (getMedicalWound(sim, survivor)?.aidRequest) sawAidRequest = true;
        if (phase === 'medic_approaching' || phase === 'field_aid') sawMedicApproach = true;
        if (getMedicalWound(sim, survivor)?.stabilized) break;
    }

    assert.equal(sawAidRequest, true, '撤离受伤的存活乘员必须进入 H1 求援流程');
    assert.equal(sawMedicApproach, true, '己方医护应响应撤离伤员并抵近救治');
    assert.equal(getMedicalWound(sim, survivor)?.stabilized, true, '撤离伤员最终应经 H2 医护现场止血稳定');
    assert.ok(sim.alive[medic]);
});
