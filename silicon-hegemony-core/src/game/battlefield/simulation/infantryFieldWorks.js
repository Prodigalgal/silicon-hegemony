import { getEraRoleSpec, getFactionEraIndex, isSiteKindUnlockedForEra } from '../../eraCatalog.js';
import { movementSpeedMetres } from '../unitLocomotion.js';
import { BATTLEFIELD_ROLES as ROLE, UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { queueOrApplyMutation } from '../society/societyMutations.js';

const FIELD_WORK_ROLES = new Set([
    ROLE.RIFLEMAN, ROLE.MG_TROOPER, ROLE.ARCHER, ROLE.ROCKET_TROOPER, ROLE.VANGUARD,
    ROLE.MILITIA, ROLE.PIONEER,
]);
const PIONEER_WORK_SEC = 6;
const LINE_WORK_SEC = 10;
const MELEE_WORK_SEC = 12;
const DECAY_SEC = 4;
const FRONT_OFFSET_WORLD = 0.75;
// 每 4 个 20Hz 仿真步结算一次工事进度（0.2 秒一档），避免逐单位逐拍扫描建筑表。
const WORK_TICK_STEPS = 4;

function coverCapacityForEra(eraIndex) {
    // 原始时代只能趴在土坑里（散兵坑），古典起有沙包胸墙，蒸汽时代起才有真正的战壕。
    if (eraIndex <= 0) return 0.18;
    return eraIndex >= 2 ? 0.34 : 0.26;
}

/**
 * 请求在阵地前留下可见沙包墙/掩体：只入队 mutation，由可变 state 阶段落成并扣材料。
 * 原始时代没有成体系野战工事，只保留散兵坑个人掩体；战壕需蒸汽时代科技解锁。
 */
function requestVisibleFieldWorks(sim, state, i, deferStateWrites) {
    const factionId = sim.factionIds[sim.factionIdx[i]];
    // 野战工事种类跟随势力文明时代（而非单位训练时代）。
    const era = getFactionEraIndex(state.factions?.[factionId], sim.unitEra[i] || 0);
    if (!factionId || !state?.sovereigntyField || era < 1) return;
    const kind = era >= 2 ? WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT : WORLD_SITE_KINDS.SANDBAG_WALL;
    if (!isSiteKindUnlockedForEra(kind, era)) return;
    const yaw = sim.yaw[i] || 0;
    const planeX = sim.x[i] + (Math.sin(yaw) * FRONT_OFFSET_WORLD) / SANDTABLE_WORLD_W;
    const planeY = sim.y[i] + (Math.cos(yaw) * FRONT_OFFSET_WORLD) / SANDTABLE_WORLD_H;
    queueOrApplyMutation(sim, state, {
        type: 'infantry_field_works',
        factionId,
        kind,
        planeX,
        planeY,
        modelYaw: yaw,
        unitIndex: i,
        unitUid: sim.unitUid[i],
    }, deferStateWrites);
}

// Shared predicate: a partially abandoned site loses progress but no
// longer owns the actor's hands. Both simulation and presentation use it.
export function isDoingFieldWork(sim, i) {
    const mode = sim.orderMode[i];
    const holdingLine = mode === UNIT_ORDER_MODES.CORPS_HOLD || mode === UNIT_ORDER_MODES.GARRISON_LINE;
    const threatNear = (sim.lastThreatAge[i] || 99) < 8 || (sim.suppression[i] || 0) > 0.05
        || (sim.entrenchment[i] || 0) > 0;
    return FIELD_WORK_ROLES.has(sim.role[i]) && movementSpeedMetres(sim.vx[i], sim.vy[i]) <= 0.35
        && (holdingLine || (mode === UNIT_ORDER_MODES.LOOSE_PATROL && threatNear));
}

/**
 * 步兵就地构筑野战工事：固守/停步并与敌接触时逐步挖出散兵坑与沙包，
 * 提供真实掩体加成；离开岗位后工事迅速废弃。满进度时会请求留下一段可见工事。
 */
export function stepInfantryFieldWorks(sim, state, dt, deferStateWrites = false) {
    if (!sim || !state || sim.stepCount % WORK_TICK_STEPS !== 0) return;
    const stepDt = dt * WORK_TICK_STEPS;
    const alive = sim.alive;
    const emb = sim.embarkedFerryId;
    // 优先遍历紧凑活跃索引（通常在数千容量里只有百余活跃单位），避免每帧扫满 1800 槽。
    const compact = sim.aliveListLen > 0 && sim.aliveListLen === sim.activeCount;
    const count = compact ? sim.aliveListLen : (sim.capacity || 0);
    for (let ai = 0; ai < count; ai += 1) {
        const i = compact ? sim.aliveIndices[ai] : ai;
        if (!alive[i] || emb[i] >= 0) continue;
        const role = sim.role[i];
        if (!FIELD_WORK_ROLES.has(role)) continue;
        const spec = getEraRoleSpec(role, sim.unitEra[i]);
        if (spec.isVehicle || spec.isMounted) continue;
        const factionId = sim.factionIds[sim.factionIdx[i]];
        const maxCover = coverCapacityForEra(getFactionEraIndex(state.factions?.[factionId], sim.unitEra[i]));
        if (!isDoingFieldWork(sim, i)) {
            if (sim.entrenchment[i] > 0) {
                sim.entrenchment[i] = Math.max(0, sim.entrenchment[i] - stepDt / DECAY_SEC);
                sim.entrenchCover[i] = sim.entrenchment[i] * maxCover;
            }
            continue;
        }
        const workSec = role === ROLE.PIONEER ? PIONEER_WORK_SEC : (spec.isMelee ? MELEE_WORK_SEC : LINE_WORK_SEC);
        sim.entrenchment[i] = Math.min(1, (sim.entrenchment[i] || 0) + stepDt / workSec);
        sim.entrenchCover[i] = sim.entrenchment[i] * maxCover;
        if (sim.entrenchment[i] >= 1 && !sim.entrenchBuilt[i]) {
            sim.entrenchBuilt[i] = 1;
            requestVisibleFieldWorks(sim, state, i, deferStateWrites);
        }
    }
}

export const INFANTRY_FIELD_WORK_KINDS = Object.freeze({
    TRENCH: WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT,
    SANDBAG: WORLD_SITE_KINDS.SANDBAG_WALL,
});

