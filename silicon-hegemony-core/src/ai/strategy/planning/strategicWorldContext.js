import { getAiPersonalityProfile, resolveFactionPersonality } from '../../policy/aiPersonalityProfiles.js';
import { WORLD_SITE_KINDS } from '../../../game/sovereignty/worldSiteCatalog.js';
import { getFactionEraIndex } from '../../../game/eraCatalog.js';

const FALLBACK_ARCHETYPES = Object.freeze([
    'Aggressive Warlord',
    'Economic Industrialist',
    'Defensive Schemer',
    'Populist Leader',
]);

const ARCHETYPE_LABEL_ZH = Object.freeze({
    'Aggressive Warlord': '铁血军阀',
    'Economic Industrialist': '工业霸主',
    'Populist Leader': '民生领袖',
    'Defensive Schemer': '筑垒谋士',
    Custom: '均衡统帅',
});

/**
 * 兵种加权综合战斗力评分（区分重装火力与非战斗群众/工人）。
 */
const ERA_POWER_MULT = Object.freeze([0.56, 0.76, 0.90, 1.0, 1.24]);

export function computeFactionForcePower(totals, eraIndex = 3) {
    if (!totals) return 0;
    const rifle = Number(totals.rifleman) || 0;
    const archer = Number(totals.archer) || 0;
    const chariot = Number(totals.chariot) || 0;
    const rocket = Number(totals.rocket_trooper) || 0;
    const vanguard = Number(totals.vanguard) || 0;
    const mg = Number(totals.mg_trooper) || 0;
    const tank = Number(totals.tank) || 0;
    const art = Number(totals.artillery) || 0;
    const aa = Number(totals.aa_vehicle) || 0;
    const sam = Number(totals.sam_vehicle) || 0;
    const militia = Number(totals.militia) || 0;
    const captain = Number(totals.captain) || 0;
    const encircled = Number(totals.encircled) || 0;
    const raw = rifle * 1.0 + archer * 1.35 + chariot * 2.85 + rocket * 1.85 + vanguard * 1.55
        + mg * 1.65 + tank * 4.4 + art * 4.8 + aa * 2.1 + sam * 2.6 + militia * 0.72 + captain * 1.4;
    const encircledPenalty = Math.max(0.62, 1 - (encircled / Math.max(12, rifle + archer + vanguard + mg + tank + chariot + art + 1)) * 0.35);
    const eraMult = ERA_POWER_MULT[Math.max(0, Math.min(4, Math.floor(eraIndex ?? 3)))] ?? 1.0;
    return Number((raw * encircledPenalty * eraMult).toFixed(1));
}

/**
 * 解析势力在像素沙盒中的性格原型（未显式配置时按势力序稳定映射四种差异化性格）。
 */
export function resolveSandboxFactionPersonality(state, factionId) {
    const faction = state?.factions?.[factionId];
    const explicitConfig = state?.aiConfig?.[factionId]
        || faction?.aiConfig
        || (faction?.commanderName ? { commanderName: faction.commanderName } : null);
    if (explicitConfig?.commanderName && ARCHETYPE_LABEL_ZH[explicitConfig.commanderName]) {
        return {
            archetype: explicitConfig.commanderName,
            labelZh: ARCHETYPE_LABEL_ZH[explicitConfig.commanderName],
            profile: resolveFactionPersonality(explicitConfig),
        };
    }
    const keys = Object.keys(state?.factions || {});
    const idx = Math.max(0, keys.indexOf(factionId));
    const archetype = faction?.isRebelFaction
        ? 'Aggressive Warlord'
        : FALLBACK_ARCHETYPES[idx % FALLBACK_ARCHETYPES.length];
    return {
        archetype,
        labelZh: ARCHETYPE_LABEL_ZH[archetype] || '均衡统帅',
        profile: getAiPersonalityProfile(archetype),
    };
}

// 把其他战线达到休整阈值所需的战力换算成预备队人数；已在相应方向值守的军团计入守备。
export function assessWarFrontReserves(warEnemies, ownCorps, primaryAnchor, ownPower, ownTotals, recoveryThreshold, offensiveThreshold) {
    const powerPerRegular = ownPower / Math.max(1, ownTotals.regulars || 0);
    const unitsPerPower = 1 / Math.max(0.01, powerPerRegular);
    const guardsByEnemy = new Map();
    for (const corps of ownCorps) {
        if (corps.orderType !== 'garrison' && corps.orderType !== 'patrol') continue;
        if (corps.state !== 'holding') continue;
        const dx = corps.captainX - primaryAnchor[0];
        const dy = corps.captainY - primaryAnchor[1];
        const offset = Math.hypot(dx, dy);
        if (offset < 0.005) continue;
        let covered = null;
        let bestAlignment = 0.5;
        for (const enemy of warEnemies) {
            if (!enemy.nearestCityPos) continue;
            const ex = enemy.nearestCityPos[0] - primaryAnchor[0];
            const ey = enemy.nearestCityPos[1] - primaryAnchor[1];
            const alignment = (ex * dx + ey * dy) / Math.max(1e-8, offset * Math.hypot(ex, ey));
            if (alignment > bestAlignment) {
                covered = enemy.factionId;
                bestAlignment = alignment;
            }
        }
        if (covered) {
            const guardPower = corps.countsByRole
                ? computeFactionForcePower(corps.countsByRole, corps.eraIndex)
                : (corps.unitCount || 0) * powerPerRegular;
            guardsByEnemy.set(covered, (guardsByEnemy.get(covered) || 0) + guardPower);
        }
    }
    const neededByEnemy = new Map();
    let totalNeeded = 0;
    for (const enemy of warEnemies) {
        const needPower = Math.max(0, enemy.power * recoveryThreshold - (guardsByEnemy.get(enemy.factionId) || 0));
        const needed = Math.ceil(needPower * unitsPerPower);
        neededByEnemy.set(enemy.factionId, needed);
        totalNeeded += needed;
    }

    const budgetByEnemy = new Map();
    for (const enemy of warEnemies) {
        budgetByEnemy.set(enemy.factionId, {
            reserveLooseUnits: totalNeeded - neededByEnemy.get(enemy.factionId),
            minimumAssaultUnits: Math.max(8, Math.ceil(enemy.power * offensiveThreshold * unitsPerPower)),
        });
    }
    // 争夺中立废墟时仍给所有敌对战线预留守备。
    budgetByEnemy.set(null, { reserveLooseUnits: totalNeeded, minimumAssaultUnits: 8 });
    return budgetByEnemy;
}

/**
 * 共享战略世界上下文：在 1.5s 协调器主循环中仅构建 1 次（单遍 O(S + C + F)），消除多国重复 O(F × S) 扫描与过滤！
 */
export function buildStrategicWorldContext(state, summary) {
    const sitesById = state?.worldSites?.byId || {};
    const allSites = [];
    const ownSitesByFaction = new Map();
    const citiesByFaction = new Map();
    const allCities = [];
    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const s = sitesById[id];
        if (!s) continue;
        allSites.push(s);
        if (s.kind === WORLD_SITE_KINDS.CITY) {
            allCities.push(s);
        }
        if (s.ownerFactionId && s.status !== 'ruined') {
            let fSites = ownSitesByFaction.get(s.ownerFactionId);
            if (!fSites) {
                fSites = [];
                ownSitesByFaction.set(s.ownerFactionId, fSites);
            }
            fSites.push(s);
            if (s.kind === WORLD_SITE_KINDS.CITY) {
                let fCities = citiesByFaction.get(s.ownerFactionId);
                if (!fCities) {
                    fCities = [];
                    citiesByFaction.set(s.ownerFactionId, fCities);
                }
                fCities.push(s);
            }
        }
    }

    const allCorps = summary?.corps || [];
    const corpsByFaction = new Map();
    for (let i = 0; i < allCorps.length; i += 1) {
        const c = allCorps[i];
        if (!c || !c.factionId) continue;
        let list = corpsByFaction.get(c.factionId);
        if (!list) {
            list = [];
            corpsByFaction.set(c.factionId, list);
        }
        list.push(c);
    }

    const aliveFactionIds = [];
    const powerByFaction = new Map();
    const eraByFaction = new Map();
    const factions = state?.factions || {};
    for (const fid in factions) {
        if (!Object.hasOwn(factions, fid)) continue;
        const f = factions[fid];
        if (!f || f.isDefeated) continue;
        aliveFactionIds.push(fid);
        const eraIdx = getFactionEraIndex(f, 3);
        eraByFaction.set(fid, eraIdx);
        powerByFaction.set(fid, computeFactionForcePower(summary?.factionTotals?.[fid] || null, eraIdx));
    }

    return {
        allSites,
        allCities,
        ownSitesByFaction,
        citiesByFaction,
        allCorps,
        corpsByFaction,
        aliveFactionIds,
        powerByFaction,
        eraByFaction,
    };
}
