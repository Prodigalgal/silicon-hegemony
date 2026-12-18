import { FORMATION_BRANCHES, getFormationProfile, getFormationStance, isFormationEntity } from '../formations/formationCatalog.js';
import { getFormationLiveStrength, getFormationStanceModifiers, getFormationStrengthScale } from '../formations/formationManagement.js';
import { ENTITY_STATES } from '../totalWarSandboxSchema.js';
import { buildPairKey } from '../formations/formationApRules.js';
import { BATTLE_CONSTANTS, getTerrainProfile } from '../constants.js';
import { getTerritoryGeneral, resolveCombatModifiers } from '../unifiedModifiers.js';
import { isAssaultMissionType, resolveTheaterAirNavalCombatModifiers } from '../missions/airNavalMission.js';
import { resolveTerritoryFieldSupplyState } from '../supplyLineRules.js';
import { computeTerritoryShortageEffects } from '../resourceShortageEffects.js';
import { getAdjacentTerritories } from '../mapUtils.js';
import { areFactionsAllied } from '../diplomacySystem.js';

const TERRAIN_RESISTANCE_MULT = Object.freeze({
    PLAINS: 1.0,
    DESERT: 0.92,
    FOREST: 1.24,
    SWAMP: 1.35,
    URBAN: 1.42,
    MOUNTAIN: 1.55,
    MOUNTAINS: 1.55,
});

export const FRONTLINE_SECTOR_COUNT = 5;

const SECTOR_SPREAD_PATTERNS = Object.freeze({
    1: [2],
    2: [1, 3],
    3: [0, 2, 4],
    4: [0, 1, 3, 4],
    5: [0, 1, 2, 3, 4],
});

export function hashSeedUnit(text) {
    let h = 2166136261;
    const str = String(text || '');
    for (let i = 0; i < str.length; i += 1) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 1000) / 1000;
}

function getAttackerSpearheadRank(entity) {
    const branch = entity?.metadata?.formationBranch;
    if (branch === FORMATION_BRANCHES.ARMORED_DIVISION) return 0;
    if (branch === FORMATION_BRANCHES.ARTILLERY_BRIGADE) return 1;
    if (branch === FORMATION_BRANCHES.INFANTRY_DIVISION) return 2;
    if (branch === FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE) return 3;
    return 4;
}

export function collectAllFrontAttackers(sandbox, targetTerritoryId, factionId, currentAttackers = []) {
    const byId = new Map();
    currentAttackers.forEach((e) => {
        if (e?.id && e.state !== ENTITY_STATES.DEAD) byId.set(e.id, e);
    });
    Object.values(sandbox?.missions?.byId || {}).forEach((m) => {
        if (
            !m
            || !isAssaultMissionType(m.type)
            || (m.status !== 'running' && m.status !== 'preparing')
            || m.factionId !== factionId
            || m.targetTerritoryId !== targetTerritoryId
        ) {
            return;
        }
        (m.assignedEntityIds || []).forEach((eid) => {
            const e = sandbox.entities?.byId?.[eid];
            if (e && e.state !== ENTITY_STATES.DEAD) byId.set(e.id, e);
        });
    });
    return [...byId.values()];
}

export function assignEntitiesToFrontSectors(allAttackers = [], liveDefenders = [], prevAssignment = null) {
    const attackerSectorByEntityId = {};
    const defenderSectorByEntityId = {};

    const sortedAttackers = [...allAttackers].sort(
        (a, b) => getAttackerSpearheadRank(a) - getAttackerSpearheadRank(b) || String(a.id).localeCompare(String(b.id)),
    );
    const atkPattern = SECTOR_SPREAD_PATTERNS[Math.min(FRONTLINE_SECTOR_COUNT, Math.max(1, sortedAttackers.length))]
        || SECTOR_SPREAD_PATTERNS[5];
    const prevAtkMap = prevAssignment?.attackerSectorByEntityId || {};
    const usedAtkCounts = new Array(FRONTLINE_SECTOR_COUNT).fill(0);

    // 保留已有战段归属以维持战线突出部连续性，新投入部队自动填补侧翼或尖刀扇区
    sortedAttackers.forEach((entity, idx) => {
        const prevSec = prevAtkMap[entity.id];
        let sectorIdx;
        if (Number.isInteger(prevSec) && prevSec >= 0 && prevSec < FRONTLINE_SECTOR_COUNT && usedAtkCounts[prevSec] === 0) {
            sectorIdx = prevSec;
        } else {
            const preferred = atkPattern[idx % atkPattern.length];
            sectorIdx = usedAtkCounts[preferred] === 0
                ? preferred
                : usedAtkCounts.indexOf(Math.min(...usedAtkCounts));
        }
        attackerSectorByEntityId[entity.id] = sectorIdx;
        usedAtkCounts[sectorIdx] += 1;
    });

    const sortedDefenders = [...liveDefenders].sort(
        (a, b) => ((b.hp ?? b.maxHp ?? 0) - (a.hp ?? a.maxHp ?? 0)) || String(a.id).localeCompare(String(b.id)),
    );
    const defPattern = SECTOR_SPREAD_PATTERNS[Math.min(FRONTLINE_SECTOR_COUNT, Math.max(1, sortedDefenders.length))]
        || SECTOR_SPREAD_PATTERNS[5];
    const prevDefMap = prevAssignment?.defenderSectorByEntityId || {};
    const usedDefCounts = new Array(FRONTLINE_SECTOR_COUNT).fill(0);

    sortedDefenders.forEach((entity, idx) => {
        const prevSec = prevDefMap[entity.id];
        let sectorIdx;
        if (Number.isInteger(prevSec) && prevSec >= 0 && prevSec < FRONTLINE_SECTOR_COUNT && usedDefCounts[prevSec] === 0) {
            sectorIdx = prevSec;
        } else {
            const preferred = defPattern[idx % defPattern.length];
            sectorIdx = usedDefCounts[preferred] === 0
                ? preferred
                : usedDefCounts.indexOf(Math.min(...usedDefCounts));
        }
        defenderSectorByEntityId[entity.id] = sectorIdx;
        usedDefCounts[sectorIdx] += 1;
    });

    return { attackerSectorByEntityId, defenderSectorByEntityId };
}

export function resolveInitialSectorProgress(prevOcc, factionId, baseProgress, territoryId) {
    const existing = prevOcc?.frontSectorsByFactionId?.[factionId];
    if (Array.isArray(existing) && existing.length === FRONTLINE_SECTOR_COUNT) {
        return existing.map((v) => clamp01(v));
    }
    const base = clamp01(baseProgress);
    const sectors = [];
    for (let s = 0; s < FRONTLINE_SECTOR_COUNT; s += 1) {
        // 初始突破带天然地形起伏，避免所有战段像直尺般齐头并进
        const jitter = (hashSeedUnit(`${territoryId}:init:${s}`) - 0.5) * Math.min(0.08, Math.max(0.02, base * 0.35));
        sectors.push(clamp01(Math.max(0.015, Math.min(0.94, base + jitter))));
    }
    return sectors;
}

export function clamp01(v) {
    return Math.max(0, Math.min(1, Number(v) || 0));
}

export const FORMATION_COMBAT_WEIGHTS = Object.freeze({
    [FORMATION_BRANCHES.INFANTRY_DIVISION]: Object.freeze({ attack: 1.05, defense: 1.18 }),
    [FORMATION_BRANCHES.ARMORED_DIVISION]: Object.freeze({ attack: 1.42, defense: 1.24 }),
    [FORMATION_BRANCHES.ARTILLERY_BRIGADE]: Object.freeze({ attack: 1.28, defense: 1.15 }),
    [FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE]: Object.freeze({ attack: 0.82, defense: 1.08 }),
    [FORMATION_BRANCHES.MISSILE_BRIGADE]: Object.freeze({ attack: 0.78, defense: 0.72 }),
    [FORMATION_BRANCHES.LOGISTICS_CORPS]: Object.freeze({ attack: 0.45, defense: 0.55 }),
    [FORMATION_BRANCHES.RECON_WING]: Object.freeze({ attack: 0.72, defense: 0.65 }),
    [FORMATION_BRANCHES.GARRISON_BRIGADE]: Object.freeze({ attack: 0.65, defense: 0.88 }),
});

export function getAttackerSpearheadWeight(entity) {
    const branch = entity?.metadata?.formationBranch;
    const hpRatio = entity?.maxHp > 0 ? Math.max(0.2, (entity.hp ?? entity.maxHp) / entity.maxHp) : 1;
    const strengthScale = getFormationStrengthScale(entity);
    const stanceMods = getFormationStanceModifiers(entity);
    const baseWeight = FORMATION_COMBAT_WEIGHTS[branch]?.attack ?? 0.95;
    return baseWeight * hpRatio * strengthScale * stanceMods.attackMult;
}

export function getDefenderBranchWeight(entity) {
    const branch = entity?.metadata?.formationBranch;
    const hpRatio = entity?.maxHp > 0 ? Math.max(0.15, (entity.hp ?? entity.maxHp) / entity.maxHp) : 1;
    if (!isFormationEntity(entity)) return hpRatio;
    const strengthScale = getFormationStrengthScale(entity);
    const stanceMods = getFormationStanceModifiers(entity);
    const baseWeight = FORMATION_COMBAT_WEIGHTS[branch]?.defense ?? 1.0;
    return baseWeight * hpRatio * strengthScale * stanceMods.defenseMult;
}

/**
 * 统一战力指数评估（供战斗内核与前端战力明细面板共享，保证面板显示与真实交火 100% 同源）：
 * 返回直观的百位制攻击战力指数 / 防御战力指数及明细构成。
 */
export function computeFormationCombatPower(entity, { territory = null, state = null } = {}) {
    if (!entity) {
        return { attackIndex: 0, defenseIndex: 0, hpRatio: 0, strengthScale: 0, supplyMult: 1, resourceMult: 1 };
    }
    const maxHp = Math.max(1, Number(entity.maxHp) || 100);
    const curHp = Math.max(0, Number(entity.hp ?? maxHp));
    const hpRatio = Math.max(0, Math.min(1, curHp / maxHp));
    const strengthScale = getFormationStrengthScale(entity);
    const supplyImpact = territory ? resolveTerritorySupplyCombatImpact(territory) : { combatMult: 1 };
    const resourceEffects = (state && territory) ? computeTerritoryShortageEffects(state, territory, entity) : null;
    const resourceMult = resourceEffects ? resourceEffects.unitCombatResourceMult : 1.0;
    const totalMult = supplyImpact.combatMult * resourceMult;
    const atkRaw = getAttackerSpearheadWeight(entity) * totalMult;
    const defRaw = getDefenderBranchWeight(entity) * totalMult;
    return {
        attackIndex: Math.round(atkRaw * 100),
        defenseIndex: Math.round(defRaw * 100),
        hpRatio,
        strengthScale,
        supplyMult: supplyImpact.combatMult,
        resourceMult,
        stance: getFormationStance(entity),
        branch: entity?.metadata?.formationBranch || entity?.type || '',
        liveStrength: getFormationLiveStrength(entity),
        profile: getFormationProfile(entity?.metadata?.formationBranch || entity?.type),
    };
}

export function buildBattleBreakdown({
    attackerFactionId = null,
    defenderFactionId = null,
    attackerPower = 0,
    defenderPower = 0,
    powerRatio = 1,
    pushRatePerSec = 0,
    targetTerritory = null,
    env = null,
    siege = null,
    attackers = [],
    defenders = [],
    isMultiFaction = false,
} = {}) {
    const factors = [];
    const terrainKey = String(targetTerritory?.terrain || 'PLAINS').toUpperCase();
    const terrainDef = TERRAIN_RESISTANCE_MULT[terrainKey] ?? 1.0;
    if (Math.abs(terrainDef - 1) >= 0.04) {
        factors.push({ side: 'def', label: `地形(${terrainKey})`, mult: Number(terrainDef.toFixed(2)) });
    }
    const fortLv = Math.max(0, Number(targetTerritory?.fort_level) || 0);
    if (fortLv > 0) {
        factors.push({ side: 'def', label: `要塞工事 Lv.${fortLv}`, mult: Number((1 + (1 - Math.exp(-fortLv * 0.42)) * 1.05).toFixed(2)) });
    }
    if (env?.crossesRiver) {
        factors.push({ side: 'atk', label: '强渡江河', mult: 0.78 });
    }
    if (env && Number.isFinite(env.defenderSupplyMult) && env.defenderSupplyMult < 0.96) {
        factors.push({
            side: 'def',
            label: targetTerritory?.is_supplied === false ? '守军断补' : '守军缺补',
            mult: Number(env.defenderSupplyMult.toFixed(2)),
        });
    }
    if (env && Number.isFinite(env.attackerSupplyMult) && env.attackerSupplyMult < 0.96) {
        factors.push({ side: 'atk', label: '攻方缺补', mult: Number(env.attackerSupplyMult.toFixed(2)) });
    }
    if (targetTerritory?.is_blackout) {
        factors.push({ side: 'def', label: '算力断网致盲', mult: 0.76 });
    }
    if (siege?.totalSiegeAxes >= 2) {
        factors.push({
            side: 'atk',
            label: siege.isEncircled ? `四面合围(${siege.totalSiegeAxes}向)` : `${siege.totalSiegeAxes}路包抄`,
            mult: Number((siege.envelopmentMult || 1).toFixed(2)),
        });
    }
    if (siege?.alliedAttackerIds?.length > 0) {
        factors.push({ side: 'atk', label: '同盟联军协同', mult: Number((siege.alliedCoopMult || 1.16).toFixed(2)) });
    }
    const hasArmorAtk = attackers.some((e) => e?.metadata?.formationBranch === FORMATION_BRANCHES.ARMORED_DIVISION || e?.type === 'tank');
    if (hasArmorAtk) {
        const armorTerrainMult = (terrainKey === 'PLAINS' || terrainKey === 'DESERT')
            ? 1.22
            : ((terrainKey === 'MOUNTAINS' || terrainKey === 'MOUNTAIN' || terrainKey === 'SWAMP') ? 0.86 : 1.0);
        if (Math.abs(armorTerrainMult - 1) >= 0.04) {
            factors.push({ side: 'atk', label: armorTerrainMult > 1 ? '装甲开阔突击' : '装甲崎岖受阻', mult: armorTerrainMult });
        }
    }
    if (env && Number.isFinite(env.attackerEnvMult) && Math.abs(env.attackerEnvMult - 1) >= 0.05) {
        factors.push({ side: 'atk', label: '攻方综合环境倍率', mult: Number(env.attackerEnvMult.toFixed(2)) });
    }
    if (env && Number.isFinite(env.defenderEnvMult) && Math.abs(env.defenderEnvMult - 1) >= 0.05) {
        factors.push({ side: 'def', label: '守方综合环境倍率', mult: Number(env.defenderEnvMult.toFixed(2)) });
    }

    const mapUnit = (e, role) => {
        const maxHp = Math.max(1, Number(e.maxHp) || 100);
        const curHp = Math.max(0, Number(e.hp ?? maxHp));
        const power = role === 'attacker' ? getAttackerSpearheadWeight(e) : getDefenderBranchWeight(e);
        return {
            id: e.id,
            name: e.metadata?.formationName || getFormationProfile(e.metadata?.formationBranch || e.type)?.zhTitle || e.id,
            factionId: e.factionId ?? null,
            branch: e.metadata?.formationBranch || e.type || '',
            strength: getFormationLiveStrength(e),
            hpPct: Math.round((curHp / maxHp) * 100),
            stance: getFormationStance(e),
            role,
            powerIndex: Math.round(power * 100),
        };
    };

    return {
        attackerFactionId,
        defenderFactionId,
        attackerPower: Math.round(attackerPower * 100),
        defenderPower: Math.round(defenderPower * 100),
        powerRatio: Number((Number.isFinite(powerRatio) ? powerRatio : 1).toFixed(2)),
        pushRatePctPerSec: Number((pushRatePerSec * 100).toFixed(2)),
        terrain: terrainKey,
        isMultiFaction,
        factors,
        units: [
            ...attackers.slice(0, 8).map((e) => mapUnit(e, 'attacker')),
            ...defenders.slice(0, 8).map((e) => mapUnit(e, 'defender')),
        ],
    };
}

export function countActiveAttackAxes(sandbox, targetTerritoryId, attackerFactionId, currentSourceId) {
    const missions = Object.values(sandbox?.missions?.byId || {});
    const axes = new Set(currentSourceId ? [currentSourceId] : []);
    missions.forEach((m) => {
        if (!m || !isAssaultMissionType(m.type)) return;
        if (m.status !== 'running' && m.status !== 'preparing') return;
        if (m.targetTerritoryId !== targetTerritoryId || m.factionId !== attackerFactionId) return;
        (m.sourceTerritoryIds || []).forEach((s) => axes.add(s));
    });
    return Math.max(1, axes.size);
}

/**
 * 综合解析目标领土的四面八方围攻、多阵营围殴与同盟协防/联合进攻几何态势：
 * - ownSourceIds / ownAxisCount：当前主攻势力的全部进攻出发省与多向钳形轴数；
 * - totalSiegeAxes / attackingFactionIds：全战区所有正在围攻该省的不同方向与势力集合；
 * - isEncircled：目标省陆地邻省全部无领主及领主盟友控制（彻底四面合围断退路）；
 * - alliedAttackFactions：与当前攻方结盟且同步联合进攻该省的友军势力；
 * - envelopmentMult / encirclementCohesionMult：围攻破防与防线崩解加速倍率。
 */
export function analyzeSiegeGeometry(state, sandbox, targetTerritoryId, attackerFactionId, currentSourceId = null) {
    const missions = Object.values(sandbox?.missions?.byId || {});
    const ownSources = new Set(currentSourceId ? [currentSourceId] : []);
    const allSiegeSources = new Set(currentSourceId ? [currentSourceId] : []);
    const attackingFactions = new Set(attackerFactionId ? [attackerFactionId] : []);
    const alliedAttackers = new Set();

    missions.forEach((m) => {
        if (!m || !isAssaultMissionType(m.type)) return;
        if (m.status !== 'running' && m.status !== 'preparing') return;
        if (m.targetTerritoryId !== targetTerritoryId) return;
        if (m.factionId) attackingFactions.add(m.factionId);
        (m.sourceTerritoryIds || []).forEach((s) => {
            if (!s) return;
            allSiegeSources.add(s);
            if (m.factionId === attackerFactionId) {
                ownSources.add(s);
            }
        });
        if (m.factionId && attackerFactionId && m.factionId !== attackerFactionId && areFactionsAllied(state, attackerFactionId, m.factionId)) {
            alliedAttackers.add(m.factionId);
        }
    });

    const targetOwnerId = state?.territories?.[targetTerritoryId]?.owner ?? null;
    const adjIds = state?.campaignMap?.adjacencyById?.[targetTerritoryId] || getAdjacentTerritories(targetTerritoryId);
    let friendlyEscapeCount = 0;
    let hostileNeighborCount = 0;
    adjIds.forEach((nbId) => {
        const nb = state?.territories?.[nbId];
        if (!nb) return;
        const isFriendlyEscape = Boolean(
            targetOwnerId
            && (nb.owner === targetOwnerId || (nb.owner && areFactionsAllied(state, targetOwnerId, nb.owner))),
        );
        if (isFriendlyEscape) {
            friendlyEscapeCount += 1;
        } else if (nb.owner && nb.owner !== targetOwnerId) {
            hostileNeighborCount += 1;
        }
    });
    const isEncircled = Boolean(
        targetOwnerId
        && adjIds.length > 0
        && friendlyEscapeCount === 0
        && hostileNeighborCount >= Math.max(2, Math.ceil(adjIds.length * 0.6)),
    );
    const siegeCoverage = adjIds.length > 0 ? hostileNeighborCount / adjIds.length : 0;

    const ownAxisCount = Math.max(1, ownSources.size);
    const totalSiegeAxes = Math.max(ownAxisCount, allSiegeSources.size);
    const extraAxes = Math.max(0, totalSiegeAxes - 1);
    const envelopmentMult = (1 + Math.min(4, extraAxes) * 0.36)
        * (isEncircled ? 1.32 : (siegeCoverage >= 0.75 && totalSiegeAxes >= 2 ? 1.14 : 1.0));
    const alliedCoopMult = alliedAttackers.size > 0 ? (1 + Math.min(2, alliedAttackers.size) * 0.16) : 1.0;
    const encirclementCohesionMult = (1 + Math.min(4, extraAxes) * 0.22 + Math.max(0, attackingFactions.size - 1) * 0.25)
        * (isEncircled ? 1.42 : 1.0);

    return {
        ownSourceIds: [...ownSources],
        allSiegeSourceIds: [...allSiegeSources],
        ownAxisCount,
        totalSiegeAxes,
        attackingFactionIds: [...attackingFactions],
        alliedAttackerIds: [...alliedAttackers],
        isEncircled,
        siegeCoverage,
        envelopmentMult,
        alliedCoopMult,
        encirclementCohesionMult,
    };
}

export function resolveTerritorySupplyCombatImpact(territory) {
    if (!territory) {
        return { combatMult: 1.0, cohesionStressMult: 1.0 };
    }
    const evaluatedSupply = Boolean(territory.has_supply_shortage || Number.isFinite(Number(territory.supply_capacity)));
    const fieldState = resolveTerritoryFieldSupplyState(territory);
    const isUnsupplied = evaluatedSupply && fieldState.isCutOff;
    const severity = Math.max(
        0,
        Math.min(1, Number(territory.supply_shortage_severity) || (territory.has_supply_shortage ? 0.55 : 0)),
    );
    if (!isUnsupplied && !territory.has_supply_shortage && severity <= 0) {
        if (fieldState.isLowFieldSupply) {
            return { combatMult: 0.85, cohesionStressMult: 1.15 };
        }
        return { combatMult: 1.0, cohesionStressMult: 1.0 };
    }
    const baseCombatMult = isUnsupplied ? 0.54 : Math.max(0.58, 1 - severity * 0.40);
    const baseCohesionStressMult = isUnsupplied ? 1.72 : (1 + severity * 0.55);
    if (fieldState.isLowFieldSupply) {
        return {
            combatMult: Math.min(baseCombatMult, 0.85),
            cohesionStressMult: Math.max(baseCohesionStressMult, 1.15),
        };
    }
    return {
        combatMult: baseCombatMult,
        cohesionStressMult: baseCohesionStressMult,
    };
}

function computeMilitiaShare(entities = []) {
    if (!Array.isArray(entities) || entities.length === 0) return null;
    let total = 0;
    let militia = 0;
    entities.forEach((e) => {
        if (!e || e.state === ENTITY_STATES.DEAD) return;
        const w = Math.max(1, Number(e.hp ?? e.maxHp ?? 100));
        total += w;
        if (e.metadata?.formationBranch === FORMATION_BRANCHES.GARRISON_BRIGADE || e.type === 'militia') {
            militia += w;
        }
    });
    return total > 0 ? militia / total : null;
}

export function resolveEnvironmentalModifiers(state, mission, targetTerritory, attackers = [], defenders = []) {
    const sourceId = mission.sourceTerritoryIds?.[0] || null;
    const campaignMap = state?.campaignMap;
    const pairKey = sourceId && targetTerritory?.id ? buildPairKey(sourceId, targetTerritory.id) : '';
    const crossesRiver = Boolean(pairKey && campaignMap?.riverEdgeKeys?.includes(pairKey));
    const hasArmoredEngineer = attackers.some((e) => (
        e?.metadata?.formationBranch === FORMATION_BRANCHES.ARMORED_DIVISION
        || e?.metadata?.formationBranch === FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE
    ));

    const terrainKey = String(targetTerritory?.terrain || 'PLAINS').toUpperCase();
    const terrainProfile = getTerrainProfile(terrainKey);
    const terrainDefense = TERRAIN_RESISTANCE_MULT[terrainKey] ?? terrainProfile.defend_mod ?? 1.0;
    const cm = resolveCombatModifiers(state, {
        attackerFactionId: mission?.factionId,
        defenderFactionId: targetTerritory?.owner,
        sourceTerritoryId: sourceId,
        targetTerritoryId: targetTerritory?.id,
        terrain: terrainKey,
        attackerMilitiaShare: computeMilitiaShare(attackers),
        defenderMilitiaShare: computeMilitiaShare(defenders),
    });
    const theaterMods = resolveTheaterAirNavalCombatModifiers(state, {
        attackerFactionId: mission?.factionId,
        defenderFactionId: targetTerritory?.owner,
        targetTerritoryId: targetTerritory?.id,
        sourceTerritoryIds: mission?.sourceTerritoryIds || [],
        isAmphibious: mission?.type === 'AMPHIBIOUS_ASSAULT',
        now: state?.simulationTimeMs ?? 0,
    });
    const rawFortLevel = Math.max(0, Number(targetTerritory?.fort_level) || 0);
    // 断补或弹药短缺削弱防御工事火力压制效能
    const sourceTerritory = sourceId ? state?.territories?.[sourceId] : null;
    const sourceResEffects = computeTerritoryShortageEffects(state, sourceTerritory, attackers[0] || null);
    const targetResEffects = computeTerritoryShortageEffects(state, targetTerritory, defenders[0] || null);
    const unsuppliedFortDebuff = (targetTerritory?.is_supplied === false || (targetTerritory?.supply_shortage_severity ?? 0) >= 0.4)
        ? BATTLE_CONSTANTS.UNSUPPLIED_FORT_EFFICIENCY_DEBUFF
        : 1.0;
    const effectiveFortLevel = rawFortLevel
        * unsuppliedFortDebuff
        * targetResEffects.ammoFortMult
        * Math.max(0.15, 1 - (cm.fortBypassRatio || 0) - (theaterMods.fortBypassBonus || 0));
    const fortMult = 1 + (1 - Math.exp(-effectiveFortLevel * 0.42)) * 1.05;
    const riverDefenseMult = crossesRiver ? 1.24 : 1.0;
    const riverAttackerMult = crossesRiver ? (hasArmoredEngineer ? 0.88 : 0.74) : 1.0;

    // 接入 TERRAIN_TYPES.attack_mod 与 attrition_mod（山地之王免除山地进攻减益，沙漠之狐免除荒漠损耗倍增）
    const atkGeneral = getTerritoryGeneral(state, mission?.factionId, sourceId);
    const isMountain = terrainKey === 'MOUNTAIN' || terrainKey === 'MOUNTAINS';
    const rawAttackMod = Number(terrainProfile.attack_mod) || 1.0;
    const terrainAttackMult = (isMountain && atkGeneral?.trait === 'MOUNTAIN_KING')
        ? 1.0
        : (1 - (1 - rawAttackMod) * 0.45);
    const rawTerrainAttrMod = Number(terrainProfile.attrition_mod) || 1.0;
    const terrainAttrAdjusted = (terrainKey === 'DESERT' && atkGeneral?.trait === 'DESERT_FOX')
        ? 1.0
        : (isMountain && atkGeneral?.trait === 'MOUNTAIN_KING'
            ? 1 + (rawTerrainAttrMod - 1) * 0.22
            : 1 + (rawTerrainAttrMod - 1) * 0.45);

    // 接入科技 unlocks: fire_mission_bonus (精确制导火力) & drone_doctrine (无人机协同)
    const atkUnlocks = state?.factions?.[mission?.factionId]?.technology?.unlocked || [];
    const defUnlocks = targetTerritory?.owner ? (state?.factions?.[targetTerritory.owner]?.technology?.unlocked || []) : [];
    const atkHasArty = attackers.some((e) => e?.metadata?.formationBranch === FORMATION_BRANCHES.ARTILLERY_BRIGADE);
    const atkHasDroneRecon = attackers.some((e) => e?.metadata?.formationBranch === FORMATION_BRANCHES.RECON_WING || e?.type === 'drone');
    const atkTechUnlockMult = (atkUnlocks.includes('fire_mission_bonus') && atkHasArty ? 1.12 : 1.0)
        * (atkUnlocks.includes('drone_doctrine') && atkHasDroneRecon ? 1.15 : 1.0);
    const defHasArty = defenders.some((e) => e?.metadata?.formationBranch === FORMATION_BRANCHES.ARTILLERY_BRIGADE);
    const defHasDroneRecon = defenders.some((e) => e?.metadata?.formationBranch === FORMATION_BRANCHES.RECON_WING || e?.type === 'drone');
    const defTechUnlockMult = (defUnlocks.includes('fire_mission_bonus') && defHasArty ? 1.10 : 1.0)
        * (defUnlocks.includes('drone_doctrine') && defHasDroneRecon ? 1.12 : 1.0);

    const sourceSupply = resolveTerritorySupplyCombatImpact(sourceTerritory);
    const targetSupply = resolveTerritorySupplyCombatImpact(targetTerritory);
    const blackoutPenalty = targetTerritory?.is_blackout ? 0.76 : 1.0;

    // 差异化物资战斗修正：弹药影响火力、燃料影响机械化/装甲、芯片影响高科技精确编队、医疗影响战损率、电力影响防空指挥
    const avgAtkResourceMult = attackers.length > 0
        ? attackers.reduce((s, e) => s + computeTerritoryShortageEffects(state, sourceTerritory, e).unitCombatResourceMult, 0) / attackers.length
        : sourceResEffects.unitCombatResourceMult;
    const avgDefResourceMult = defenders.length > 0
        ? defenders.reduce((s, e) => s + computeTerritoryShortageEffects(state, targetTerritory, e).unitCombatResourceMult, 0) / defenders.length
        : targetResEffects.unitCombatResourceMult;
    const defPowerCmdMult = targetResEffects.powerRadarMult < 0.99 && !targetTerritory?.is_blackout
        ? (0.90 + targetResEffects.powerRadarMult * 0.10)
        : 1.0;

    // 军工厂前线支援与领地民心士气增幅/衰减 + 统一数值平衡引擎（科技/战略/将领/战争厌倦/季节） + 攻防双向补给与分类物资惩罚
    const sourceFactoryBonus = 1 + Math.min(0.16, (Number(sourceTerritory?.factories) || 0) * 0.04);
    const sourceSatisfaction = Number.isFinite(Number(sourceTerritory?.satisfaction)) ? Number(sourceTerritory.satisfaction) : 72;
    const atkMoraleMult = 0.85 + Math.max(0, Math.min(1, sourceSatisfaction / 100)) * 0.25;

    const defFactoryBonus = 1 + Math.min(0.12, (Number(targetTerritory?.factories) || 0) * 0.03);
    const defSatisfaction = Number.isFinite(Number(targetTerritory?.satisfaction)) ? Number(targetTerritory.satisfaction) : 70;
    const defMoraleMult = 0.82 + Math.max(0, Math.min(1, defSatisfaction / 100)) * 0.28;

    return {
        sourceId,
        crossesRiver,
        attackerEnvMult: riverAttackerMult * terrainAttackMult * cm.attackerMult * theaterMods.attackerMult * atkTechUnlockMult * sourceFactoryBonus * atkMoraleMult * sourceSupply.combatMult * avgAtkResourceMult,
        defenderEnvMult: terrainDefense * fortMult * riverDefenseMult * targetSupply.combatMult * avgDefResourceMult * blackoutPenalty * defPowerCmdMult * cm.defenderMult * theaterMods.defenderMult * defTechUnlockMult * defFactoryBonus * defMoraleMult,
        cohesionStressBonus: targetSupply.cohesionStressMult * targetResEffects.foodCohesionStressMult * (targetTerritory?.is_blackout ? 1.28 : 1.0),
        attackerSupplyMult: sourceSupply.combatMult * avgAtkResourceMult,
        defenderSupplyMult: targetSupply.combatMult * avgDefResourceMult,
        attritionToAttackerMult: cm.attritionToAttackerMult * theaterMods.attritionToAttackerMult * terrainAttrAdjusted * sourceResEffects.combatAttritionTakenMult * (sourceSupply.cohesionStressMult > 1 ? 1 + (sourceSupply.cohesionStressMult - 1) * 0.5 : 1),
        attritionToDefenderMult: cm.attritionToDefenderMult * targetResEffects.combatAttritionTakenMult,
        activeModifierTags: [...(cm.activeTags || []), ...(theaterMods.activeTags || [])],
    };
}
