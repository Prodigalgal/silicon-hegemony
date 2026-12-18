import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectilePool.js';
import { recordTransportVehicleDestroyed } from '../transportFleet.js';

/**
 * 接收防空导弹 / 高炮弹幕 / 硅基定向能防空激光对空中目标造成的真实伤害（可击落无人机与敌方空运运输机！）。
 */
export function applyAntiAirDamage(sim, targetAirType, targetAirId, damage, {
    impactKind = IMPACT_KINDS.SAM_AIRBURST,
    projectileKind = -1,
    isEnergy = false,
    yaw = 0,
    attackerFactionIdx = 0,
    attackerIdx = -1,
    bodyContact = false,
    x = 0.5,
    y = 0.5,
    z = 0.032,
} = {}) {
    if (!sim || damage <= 0) return false;
    const impactMetadata = { projectileKind, isEnergy, yaw, surface: IMPACT_SURFACES.AIR };
    if (targetAirType === 1 && Array.isArray(sim.airSorties)) {
        const s = sim.airSorties.find((it) => it.id === targetAirId);
        if (!s || s.state === 'crashing') return false;
        s.hp = Math.max(0, s.hp - damage);
        sim.projectiles?.spawnImpact({
            ...impactMetadata,
            kind: impactKind,
            factionIdx: attackerFactionIdx,
            x: bodyContact ? x : s.x,
            y: bodyContact ? y : s.y,
            z: bodyContact ? z : s.z,
            duration: impactKind === IMPACT_KINDS.AA_LASER_HIT ? 0.34 : 0.65,
            radius: impactKind === IMPACT_KINDS.FLAK_BURST ? 0.011 : 0.013,
        });
        if (s.hp <= 0) {
            s.state = 'crashing';
            s.stateAgeSec = 0;
            s.vz = -0.012;
            if (attackerIdx >= 0 && typeof sim.awardUnitKill === 'function') {
                sim.awardUnitKill(attackerIdx, -1);
            }
            sim.summaryRevision += 1;
        }
        return true;
    }
    if (targetAirType === 2 && Array.isArray(sim.convoys)) {
        const c = sim.convoys.find((cv) => cv.id === targetAirId && cv.mode === 'air');
        if (!c || c.status === 'boarding' || c.status === 'crashing' || c.status === 'unloading') return false;
        c.hp = Math.max(0, (Number(c.hp) || 140) - damage);
        const minKeep = Math.round(35 * (c.cargoScale || 1));
        c.ammoPayload = Math.max(minKeep, Math.round((c.ammoPayload || 100) * 0.85));
        const curZ = Number.isFinite(c.z) ? c.z : z;
        sim.projectiles?.spawnImpact({
            ...impactMetadata,
            kind: impactKind,
            factionIdx: attackerFactionIdx,
            x: bodyContact ? x : c.x,
            y: bodyContact ? y : c.y,
            z: bodyContact ? z : curZ,
            duration: 0.62,
            radius: 0.012,
        });
        if (c.hp <= 0) {
            // 敌方运输机/空降机被防空火力击中坠毁：永久核销 1 架实体运输机库存！
            // 若机舱内仍载有尚未空投的空降士兵，全部乘员随飞机一同阵亡！
            recordTransportVehicleDestroyed(sim, c);
            if (Array.isArray(c.carriedUnitIndices) && c.carriedUnitIndices.length > 0) {
                let lostCount = 0;
                for (let ku = 0; ku < c.carriedUnitIndices.length; ku += 1) {
                    const u = c.carriedUnitIndices[ku];
                    if (u >= 0 && u < sim.capacity && sim.alive[u]) {
                        if (sim.embarkedFerryId) sim.embarkedFerryId[u] = -1;
                        if (typeof sim.killUnit === 'function') {
                            sim.killUnit(u, attackerIdx);
                        } else {
                            sim.hp[u] = 0;
                            sim.alive[u] = 0;
                            sim.activeCount = Math.max(0, (sim.activeCount || 1) - 1);
                        }
                        lostCount += 1;
                    }
                }
                c.carriedUnitIndices = [];
                c.carriedUnitCount = 0;
                if (lostCount > 0 && sim.societyStats && c.factionId) {
                    if (!sim.societyStats[c.factionId]) sim.societyStats[c.factionId] = {};
                    sim.societyStats[c.factionId].paratroopersLostInCrash = (sim.societyStats[c.factionId].paratroopersLostInCrash || 0) + lostCount;
                }
            }
            if (attackerIdx >= 0 && typeof sim.awardUnitKill === 'function') {
                sim.awardUnitKill(attackerIdx, -1);
            }
            c.status = 'crashing';
            c.crashAgeSec = 0;
            c.z = Math.max(0.010, curZ);
            c.prevZ = c.z;
            c.vx = Math.sin(c.yaw || 0) * (c.speed || 0.075) * 0.72;
            c.vy = Math.cos(c.yaw || 0) * (c.speed || 0.075) * 0.72;
            c.vz = -0.013;
            c.pitch = 0.56;
            sim.projectiles?.spawnImpact({
                kind: IMPACT_KINDS.SAM_AIRBURST,
                factionIdx: attackerFactionIdx,
                x: c.x,
                y: c.y,
                z: c.z,
                duration: 0.85,
                radius: 0.015,
            });
            sim.summaryRevision += 1;
        }
        return true;
    }
    // targetAirType === 3：防空速射机枪 / 高炮 / 地空导弹 / 定向能激光在空中拦截击毁敌方来袭导弹！
    if (targetAirType === 3 && sim.projectiles) {
        const pool = sim.projectiles;
        let slot = -1;
        if (pool.activeMissileSlots && pool.activeMissileCount !== undefined) {
            const mCnt = pool.activeMissileCount;
            const mSlots = pool.activeMissileSlots;
            for (let m = 0; m < mCnt; m += 1) {
                const p = mSlots[m];
                if (pool.alive[p] && pool.projId[p] === targetAirId) {
                    slot = p;
                    break;
                }
            }
        } else {
            for (let p = 0; p < pool.maxProjectiles; p += 1) {
                if (pool.alive[p] && pool.projId[p] === targetAirId && pool.isMissile[p]) {
                    slot = p;
                    break;
                }
            }
        }
        if (slot < 0) return false;
        const mx = pool.x[slot];
        const my = pool.y[slot];
        const mz = Math.max(0.004, pool.z[slot]);
        pool.projHp[slot] = Math.max(0, (pool.projHp[slot] || 20) - damage);
        if (pool.projHp[slot] <= 0) {
            // 来袭导弹在空中被成功击落：触发剧烈空中拦截爆裂并彻底摧毁该导弹，使其无法落地毁伤！
            pool.spawnImpact({
                kind: IMPACT_KINDS.MISSILE_INTERCEPT,
                surface: IMPACT_SURFACES.AIR,
                factionIdx: attackerFactionIdx,
                x: mx,
                y: my,
                z: mz,
                duration: 0.95,
                radius: 0.0155,
            });
            pool._killProjectile(slot);
            if (attackerIdx >= 0 && typeof sim.awardUnitKill === 'function') {
                sim.awardUnitKill(attackerIdx, -1);
            }
            const attackerFid = sim.factionIds?.[attackerFactionIdx];
            if (attackerFid && sim.societyStats) {
                if (!sim.societyStats[attackerFid]) sim.societyStats[attackerFid] = {};
                sim.societyStats[attackerFid].missilesIntercepted = (sim.societyStats[attackerFid].missilesIntercepted || 0) + 1;
            }
            sim.summaryRevision += 1;
        } else {
            pool.spawnImpact({
                ...impactMetadata,
                kind: impactKind,
                factionIdx: attackerFactionIdx,
                x: mx,
                y: my,
                z: mz,
                duration: 0.36,
                radius: 0.0085,
            });
        }
        return true;
    }
    // 未锁中特定目标的高炮近炸爆烟
    sim.projectiles?.spawnImpact({
        kind: impactKind,
        factionIdx: attackerFactionIdx,
        x,
        y,
        z,
        duration: 0.55,
        radius: 0.010,
    });
    return false;
}
