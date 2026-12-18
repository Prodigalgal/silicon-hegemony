import { WORLD_SITE_KINDS } from '../../sovereignty/worldSites.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint } from '../continuousPathfinding.js';

export const REBELLION_TYPES = Object.freeze({
    REGIONAL_SECESSION: 'regional_secession',
    MILITARY_MUTINY: 'military_mutiny',
    CIVIL_UPRISING: 'civil_uprising',
});

export const MAX_TOTAL_ALIVE_FACTIONS = 12;

export const MAX_REBEL_CHILDREN_PER_PARENT = 1;

export const AUTO_REBELLION_GRACE_MS = 180_000;

export const REBELLION_COOLDOWN_MS = 240_000;

export const MIN_PARENT_UNITS_FOR_AUTO_REBELLION = 32;

export const AUTO_REBELLION_MIN_UNREST = 92;

export const AUTO_REBELLION_MAX_STABILITY = 16;

export const AUTO_REBELLION_MIN_SEVERE_FACTORS = 2;

export function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}

export function countAliveFactions(state) {
    return Object.values(state?.factions || {}).filter((f) => f && !f.isDefeated).length;
}

export function countActiveChildrenOf(state, parentFactionId) {
    return Object.values(state?.factions || {}).filter(
        (f) => f && !f.isDefeated && f.parentFactionId === parentFactionId,
    ).length;
}

/**
 * 评估某个势力当前爆发叛变/分裂的压力，并更新其 stability / unrest 指标。
 */
export function evaluateFactionRebellionRisk(state, sim, factionId) {
    const faction = state?.factions?.[factionId];
    if (!faction || faction.isDefeated) {
        return { stability: 100, unrest: 0, pressurePerSec: 0, recommendedType: null, reason: '' };
    }

    const stability = Number.isFinite(Number(faction.stability)) ? Number(faction.stability) : 82;
    const unrest = Number.isFinite(Number(faction.unrest)) ? Number(faction.unrest) : 0;

    const sites = Object.values(state?.worldSites?.byId || {}).filter((s) => s && s.ownerFactionId === factionId);
    const cities = sites.filter((s) => s.kind === WORLD_SITE_KINDS.CITY);
    const damagedSites = sites.filter(
        (s) => s.status !== 'constructing' && Number.isFinite(s.hp) && Number.isFinite(s.maxHp) && s.hp < s.maxHp * 0.72,
    );
    const hasFarmOrGranary = sites.some(
        (s) => (s.kind === WORLD_SITE_KINDS.FARMSTEAD || s.kind === WORLD_SITE_KINDS.GRANARY) && s.status !== 'constructing',
    );

    let totalUnits = 0;
    let encircledUnits = 0;
    let lowMoraleUnits = 0;
    let militiaCount = 0;
    if (sim) {
        const fIdx = sim.factionIdxById?.get(factionId);
        if (fIdx !== undefined) {
            for (let i = 0; i < sim.capacity; i += 1) {
                if (!sim.alive[i] || sim.factionIdx[i] !== fIdx) continue;
                totalUnits += 1;
                if (sim.encircled[i]) encircledUnits += 1;
                if (sim.morale[i] < 0.35) lowMoraleUnits += 1;
                if (sim.role[i] === BATTLEFIELD_ROLES.MILITIA) militiaCount += 1;
            }
        }
    }

    const encircledRatio = totalUnits > 0 ? encircledUnits / totalUnits : 0;
    const lowMoraleRatio = totalUnits > 0 ? lowMoraleUnits / totalUnits : 0;
    const warExhaustion = Math.max(0, Number(faction.warExhaustion) || 0);
    const money = Number(faction.money) || 0;
    const taxRate = String(faction.tax_rate || 'MEDIUM').toUpperCase();
    const avgSatisfaction = Number.isFinite(Number(faction.avgSatisfaction)) ? Number(faction.avgSatisfaction) : 72;
    const ruinedSites = Object.values(state?.worldSites?.byId || {}).filter(
        (s) => s && s.status === 'ruined' && s.formerOwnerFactionId === factionId,
    );

    // 极端危机判定：普通拉锯战、暂时缺钱或领土扩张绝不会动辄引发叛变；唯有全面崩盘才持续累积高动荡！
    let unrestDeltaPerSec = 0;
    let severeCrisisCount = 0;
    const factors = [];

    if (warExhaustion >= 68) {
        unrestDeltaPerSec += Math.min(1.5, (warExhaustion - 65) * 0.045);
        severeCrisisCount += 1;
        factors.push('长期惨烈战火致彻底厌战');
    }
    if (encircledRatio >= 0.45 && totalUnits >= 18) {
        unrestDeltaPerSec += Math.min(1.9, (encircledRatio - 0.35) * 3.2);
        severeCrisisCount += 1;
        factors.push('主力大军陷入全面合围断补');
    }
    if (lowMoraleRatio >= 0.50 && totalUnits >= 18) {
        unrestDeltaPerSec += Math.min(1.6, (lowMoraleRatio - 0.40) * 2.8);
        severeCrisisCount += 1;
        factors.push('全军士气彻底崩盘');
    }
    if (money <= 20) {
        unrestDeltaPerSec += 0.95;
        severeCrisisCount += 1;
        factors.push('财政破产彻底欠饷');
    }
    if (taxRate === 'HIGH' && avgSatisfaction < 32) {
        unrestDeltaPerSec += 0.75;
        factors.push('横征暴敛激化民变');
    }
    if (avgSatisfaction < 26) {
        unrestDeltaPerSec += Math.min(1.6, (26 - avgSatisfaction) * 0.085);
        severeCrisisCount += 1;
        factors.push('民生凋敝民怨沸腾');
    }
    if (damagedSites.length + ruinedSites.length >= 4) {
        unrestDeltaPerSec += Math.min(1.25, (damagedSites.length + ruinedSites.length - 3) * 0.35);
        severeCrisisCount += 1;
        factors.push('本土重镇设施连片化为废墟');
    }

    // 强力日常稳态恢复：和平期、正常税收与温饱社会迅速平息动荡，杜绝无故叛变
    let reliefPerSec = 1.25;
    if (money >= 260) reliefPerSec += 0.55;
    if (hasFarmOrGranary) reliefPerSec += 0.45;
    if (taxRate === 'LOW') reliefPerSec += 0.70;
    if (avgSatisfaction >= 55) reliefPerSec += 0.50;

    const netUnrestRate = unrestDeltaPerSec - reliefPerSec;

    let recommendedType = REBELLION_TYPES.MILITARY_MUTINY;
    if (cities.length >= 2 && (warExhaustion >= 68 || damagedSites.length + ruinedSites.length >= 4)) {
        recommendedType = REBELLION_TYPES.REGIONAL_SECESSION;
    } else if ((encircledRatio >= 0.42 || lowMoraleRatio >= 0.46) && totalUnits >= 18) {
        recommendedType = REBELLION_TYPES.MILITARY_MUTINY;
    } else if (avgSatisfaction < 26 || money <= 20 || (taxRate === 'HIGH' && militiaCount >= 6)) {
        recommendedType = REBELLION_TYPES.CIVIL_UPRISING;
    }

    return {
        stability,
        unrest,
        pressurePerSec: netUnrestRate,
        severeCrisisCount,
        totalUnits,
        cityCount: cities.length,
        recommendedType,
        reason: factors.length > 0 ? factors.slice(0, 2).join('与') : '极端统治危机引发分裂',
    };
}

/**
 * 为叛变/分裂挑选最具戏剧性的爆发起点坐标与分离类型。
 */
export function resolveRebellionEpicenter(state, sim, parentFactionId, requestedType = null) {
    const sites = Object.values(state?.worldSites?.byId || {}).filter((s) => s && s.ownerFactionId === parentFactionId);
    const capitalCity = sites.find((s) => s.kind === WORLD_SITE_KINDS.CITY && s.isCapital)
        || sites.find((s) => s.kind === WORLD_SITE_KINDS.CITY)
        || null;
    const secondaryCities = sites.filter((s) => s.kind === WORLD_SITE_KINDS.CITY && s.id !== capitalCity?.id);

    // 1. 优先处理外城分裂独立（存在非首都主城时，挑距首都最远的一座副城！）
    if (
        (requestedType === REBELLION_TYPES.REGIONAL_SECESSION || (!requestedType && secondaryCities.length > 0))
        && secondaryCities.length > 0
    ) {
        secondaryCities.sort((a, b) => {
            const da = capitalCity ? Math.hypot(a.planeX - capitalCity.planeX, a.planeY - capitalCity.planeY) : 0;
            const db = capitalCity ? Math.hypot(b.planeX - capitalCity.planeX, b.planeY - capitalCity.planeY) : 0;
            return db - da;
        });
        const targetCity = secondaryCities[0];
        return {
            type: REBELLION_TYPES.REGIONAL_SECESSION,
            x: targetCity.planeX,
            y: targetCity.planeY,
            anchorSite: targetCity,
            mutinyCorpsId: null,
        };
    }

    // 2. 军团哗变叛变（挑选离首都较远或士气/弹药偏低的现役军团，否则挑选外围作战兵群中心）
    if (sim && (requestedType === REBELLION_TYPES.MILITARY_MUTINY || !requestedType)) {
        const ownCorps = [];
        sim.corpsById?.forEach((c) => {
            if (c && c.factionId === parentFactionId && c.captainIdx >= 0 && sim.alive[c.captainIdx] && c.unitCount >= 6) {
                ownCorps.push(c);
            }
        });
        if (ownCorps.length > 0) {
            ownCorps.sort((a, b) => {
                const scoreA = (a.encircledRatio || 0) * 2 + (1 - (a.ammoRatio ?? 1));
                const scoreB = (b.encircledRatio || 0) * 2 + (1 - (b.ammoRatio ?? 1));
                return scoreB - scoreA;
            });
            const picked = ownCorps[0];
            return {
                type: REBELLION_TYPES.MILITARY_MUTINY,
                x: sim.x[picked.captainIdx],
                y: sim.y[picked.captainIdx],
                anchorSite: null,
                mutinyCorpsId: picked.id,
            };
        }
    }

    // 3. 民众/民兵起义或单城边缘裂变：挑选距首都稍远的外围设施或边缘实控点
    const peripheralSites = sites
        .filter((s) => s.id !== capitalCity?.id)
        .sort((a, b) => {
            const da = capitalCity ? Math.hypot(a.planeX - capitalCity.planeX, a.planeY - capitalCity.planeY) : 0;
            const db = capitalCity ? Math.hypot(b.planeX - capitalCity.planeX, b.planeY - capitalCity.planeY) : 0;
            return db - da;
        });
    if (peripheralSites.length > 0) {
        const p = peripheralSites[0];
        // 稍微向远离首都方向微推，让叛军据点与旧都保持清晰可读间距
        let rx = p.planeX;
        let ry = p.planeY;
        if (capitalCity) {
            const dx = p.planeX - capitalCity.planeX;
            const dy = p.planeY - capitalCity.planeY;
            const d = Math.hypot(dx, dy);
            if (d > 0.001 && d < 0.036) {
                const push = 0.038 - d;
                const [cx, cy] = clampToPassablePlanePoint(
                    state.campaignMap,
                    p.planeX + (dx / d) * push,
                    p.planeY + (dy / d) * push,
                );
                rx = cx;
                ry = cy;
            }
        }
        return {
            type: requestedType || REBELLION_TYPES.CIVIL_UPRISING,
            x: rx,
            y: ry,
            anchorSite: p,
            mutinyCorpsId: null,
        };
    }

    // 4. 兜底：围绕首都外圈挑选一处合法可通行点作为起义根据地
    const baseX = capitalCity?.planeX ?? 0.5;
    const baseY = capitalCity?.planeY ?? 0.5;
    const [fx, fy] = clampToPassablePlanePoint(state.campaignMap, baseX + 0.042, baseY - 0.028);
    return {
        type: requestedType || REBELLION_TYPES.CIVIL_UPRISING,
        x: fx,
        y: fy,
        anchorSite: null,
        mutinyCorpsId: null,
    };
}
