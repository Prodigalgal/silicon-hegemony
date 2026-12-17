import { pickAirStrikeTarget } from './airSortieDispatch.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { recordSiteTurretAim } from './siteTurretAim.js';

export const SILO_MISSILE_COOLDOWN_SEC = 18.0;

/**
 * 为导弹发射井挑选全战场远程高价值敌方战略目标（优先敌方主城/导弹井/军工厂/空军基地/防空阵地/兵营，其次重兵集群）。
 */
function pickMissileSiloTarget(sim, state, factionId, siloX, siloY, maxRange = 0.78) {
    const fIdx = sim.factionIdxById.get(factionId);
    if (fIdx === undefined || !sim.warMask || sim.warMask[fIdx] === 0) return null;
    const wMask = sim.warMask[fIdx];
    const byId = state.worldSites?.byId;
    let best = null;
    let bestScore = -Infinity;
    if (byId) {
        for (const sid in byId) {
            if (!Object.hasOwn(byId, sid)) continue;
            const s = byId[sid];
            if (!s || !s.ownerFactionId || s.ownerFactionId === factionId || s.status === 'ruined') continue;
            if (s.kind === WORLD_SITE_KINDS.FARMLAND || s.kind === WORLD_SITE_KINDS.LANDMINE) continue;
            const oIdx = sim.factionIdxById.get(s.ownerFactionId);
            if (oIdx === undefined || ((wMask >>> oIdx) & 1) === 0) continue;
            const d = Math.hypot(s.planeX - siloX, s.planeY - siloY);
            if (d < 0.035 || d > maxRange) continue;
            let weight = 0.65;
            if (s.kind === WORLD_SITE_KINDS.MISSILE_SILO) weight = 1.65;
            else if (s.kind === WORLD_SITE_KINDS.CITY) weight = s.isCapital ? 1.55 : 1.38;
            else if (s.kind === WORLD_SITE_KINDS.AIRBASE) weight = 1.42;
            else if (s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY) weight = 1.36;
            else if (s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE || s.kind === WORLD_SITE_KINDS.AA_MG_TURRET) weight = 1.30;
            else if (s.kind === WORLD_SITE_KINDS.BARRACKS || s.kind === WORLD_SITE_KINDS.AMMO_DEPOT) weight = 1.20;
            else if (s.kind === WORLD_SITE_KINDS.NAVAL_BASE || s.kind === WORLD_SITE_KINDS.FORTIFICATION) weight = 1.12;
            const score = weight * 100 - d * 38;
            if (score > bestScore) {
                bestScore = score;
                best = { x: s.planeX, y: s.planeY, siteId: s.id, name: s.name || s.kind };
            }
        }
    }
    if (best) return best;
    const airTgt = pickAirStrikeTarget(sim, state, factionId, siloX, siloY);
    if (airTgt) return { x: airTgt.x, y: airTgt.y, siteId: airTgt.siteId || null, name: '敌方主力集群' };
    return null;
}

/**
 * 从已完工导弹发射井（MISSILE_SILO）发射一枚远程高抛弹道导弹，并同步更新发射井 3D 发射架偏航/仰角遥测。
 */
export function launchMissileFromSilo(sim, state, siloSite, targetX, targetY, {
    force = false,
    damage = 96,
} = {}) {
    if (!sim || !state || !siloSite || siloSite.kind !== WORLD_SITE_KINDS.MISSILE_SILO) {
        return { ok: false, error: '无效的导弹发射井' };
    }
    if (!siloSite.ownerFactionId || siloSite.status === 'constructing' || siloSite.status === 'ruined') {
        return { ok: false, error: '导弹发射井尚未完工或已被摧毁' };
    }
    const tx = Number(targetX);
    const ty = Number(targetY);
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
        return { ok: false, error: '导弹打击缺少有效目标坐标' };
    }
    if (!sim._missileSiloCooldownBySiteId) sim._missileSiloCooldownBySiteId = new Map();
    const nextReady = sim._missileSiloCooldownBySiteId.get(siloSite.id) || 0;
    if (!force && sim.simTimeSec < nextReady) {
        return { ok: false, error: '导弹发射井正在装填冷却中', cooldownRemainingSec: Number((nextReady - sim.simTimeSec).toFixed(1)) };
    }
    const fIdx = sim.registerFaction(siloSite.ownerFactionId);
    const fEra = getFactionEraIndex(state.factions?.[siloSite.ownerFactionId], 3);
    const isSilicon = fEra >= 4;
    const pIdx = sim.projectiles?.fireSiloBallisticMissile({
        siteId: siloSite.id,
        factionIdx: fIdx,
        startX: siloSite.planeX,
        startY: siloSite.planeY,
        startZ: 0.011,
        targetX: tx,
        targetY: ty,
        damage,
        isSilicon,
    });
    if (pIdx === undefined || pIdx < 0) {
        return { ok: false, error: '弹道池已满，暂时无法发射导弹' };
    }
    const dist = Math.max(0.02, Math.hypot(tx - siloSite.planeX, ty - siloSite.planeY));
    // 发射架水平对准目标方位，并按真实冷点火弹道发射初速仰角（~55°..66°）高昂起竖，与导弹离架轨迹完全一致！
    const launchPitch = Math.max(0.94, Math.min(1.16, 1.16 - dist * 0.28));
    recordSiteTurretAim(sim, siloSite.id, siloSite.planeX, siloSite.planeY, 0.011, tx, ty, 0.06, {
        targetKind: 'ballistic',
        pitchOverride: launchPitch,
    });
    const cooldownSec = isSilicon ? 13.5 : SILO_MISSILE_COOLDOWN_SEC;
    sim._missileSiloCooldownBySiteId.set(siloSite.id, sim.simTimeSec + cooldownSec);
    sim.summaryRevision += 1;
    return {
        ok: true,
        projectileIdx: pIdx,
        siloSiteId: siloSite.id,
        targetX: tx,
        targetY: ty,
        cooldownSec,
    };
}

export function stepMissileSiloOperations(sim, state, siteIdxValid) {
    const byId = state.worldSites.byId;
    // ==================== 1b. 战时自动从各势力导弹发射井（MISSILE_SILO）发射远程高抛弹道导弹 ====================
    if (sim.simTimeSec - (sim._lastMissileSiloScanSec || 0) >= 3.2) {
        sim._lastMissileSiloScanSec = sim.simTimeSec;
        if (!sim._missileSiloCooldownBySiteId) sim._missileSiloCooldownBySiteId = new Map();
        const tryFireSilo = (silo) => {
            if (!silo || silo.kind !== WORLD_SITE_KINDS.MISSILE_SILO || !silo.ownerFactionId) return;
            if (silo.status === 'constructing' || silo.status === 'ruined') return;
            const fid = silo.ownerFactionId;
            const fIdx = sim.factionIdxById.get(fid);
            if (fIdx === undefined || !sim.warMask || sim.warMask[fIdx] === 0) return;
            const nextAllowed = sim._missileSiloCooldownBySiteId.get(silo.id) || 0;
            if (sim.simTimeSec < nextAllowed) return;
            const target = pickMissileSiloTarget(sim, state, fid, silo.planeX, silo.planeY);
            if (!target) return;
            launchMissileFromSilo(sim, state, silo, target.x, target.y);
        };
        if (siteIdxValid && Array.isArray(sim._siteIndex.missileSilos)) {
            const silos = sim._siteIndex.missileSilos;
            for (let m = 0; m < silos.length; m += 1) {
                tryFireSilo(silos[m]);
            }
        } else {
            for (const sid in byId) {
                if (!Object.hasOwn(byId, sid)) continue;
                tryFireSilo(byId[sid]);
            }
        }
    }
}
