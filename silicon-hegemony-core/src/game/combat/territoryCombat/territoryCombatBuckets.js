import { ENTITY_CATEGORIES, ENTITY_STATES, MISSION_STATUSES, MISSION_TYPES } from '../../totalWarSandboxSchema.js';
import { isAirFormation, isNavalFormation } from '../../formations/formationCatalog.js';
import {
    getAlliedFactionIds,
    getTerritoryControllerIds,
    hasTerritoryControlShare,
    isTerritoryPartitioned,
    summarizeDiplomacy,
} from '../../diplomacySystem.js';
import { isAssaultMissionType } from '../../missions/airNavalMission.js';
import { findFriendlyEscapeTerritory } from '../frontlineAttrition.js';

export const NEUTRAL_FACTION_KEY = '__neutral__';

export function isLiveCombatant(entity) {
    return Boolean(
        entity
        && entity.state !== ENTITY_STATES.DEAD
        && (entity.hp ?? 1) > 0
        && !isAirFormation(entity)
        && !isNavalFormation(entity)
        && (entity.category === ENTITY_CATEGORIES.UNIT || entity.category === ENTITY_CATEGORIES.VEHICLE),
    );
}

export function isAlliedPair(alliedMap, f1, f2) {
    if (!alliedMap || !f1 || !f2 || f1 === f2 || f1 === NEUTRAL_FACTION_KEY || f2 === NEUTRAL_FACTION_KEY) return false;
    return Boolean(alliedMap.get(f1)?.has(f2) || alliedMap.get(f2)?.has(f1));
}

export function areFactionsHostileInTerritory(f1, f2, ownerKey, atWarMap, activeAssaultFactions, alliedMap = null) {
    if (!f1 || !f2 || f1 === f2) return false;
    // 同联盟成员绝不互相开火（无论是联军协同进攻，还是派兵进驻盟友领土协防）
    if (isAlliedPair(alliedMap, f1, f2)) return false;

    const f1DefendsOwner = f1 === ownerKey || (ownerKey !== NEUTRAL_FACTION_KEY && isAlliedPair(alliedMap, f1, ownerKey));
    const f2DefendsOwner = f2 === ownerKey || (ownerKey !== NEUTRAL_FACTION_KEY && isAlliedPair(alliedMap, f2, ownerKey));

    // 领主及领主盟友协防部队 vs 任何主动入侵该地块的敌方势力
    if (f1DefendsOwner && activeAssaultFactions.has(f2)) return true;
    if (f2DefendsOwner && activeAssaultFactions.has(f1)) return true;
    // 领主盟友协防部队 vs 与领主正处于战争状态的滞留敌军
    if (f1DefendsOwner && ownerKey !== NEUTRAL_FACTION_KEY && (atWarMap.get(ownerKey)?.has(f2) || atWarMap.get(f2)?.has(ownerKey))) return true;
    if (f2DefendsOwner && ownerKey !== NEUTRAL_FACTION_KEY && (atWarMap.get(ownerKey)?.has(f1) || atWarMap.get(f1)?.has(ownerKey))) return true;

    // 两个正式外交处于 WAR 状态的势力（含不同阵营围殴同一省后互相厮杀、或敌对双雄同抢中立省）直接互相交火；
    // 非敌对势力同抢同一中立地块时不互相开火、也不强制自动宣战！
    if (f1 !== NEUTRAL_FACTION_KEY && f2 !== NEUTRAL_FACTION_KEY) {
        if (atWarMap.get(f1)?.has(f2) || atWarMap.get(f2)?.has(f1)) return true;
    }
    return false;
}

export function buildAtWarLookup(state) {
    const map = new Map();
    Object.keys(state?.factions || {}).forEach((fid) => {
        const atWar = summarizeDiplomacy(state, fid)?.atWarWith ?? [];
        map.set(fid, new Set(atWar));
    });
    return map;
}

export function buildAlliedLookup(state) {
    const map = new Map();
    Object.keys(state?.factions || {}).forEach((fid) => {
        map.set(fid, new Set(getAlliedFactionIds(state, fid)));
    });
    return map;
}

export function buildTerritoryCombatBuckets(state) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox?.entities?.byId) return new Map();
    const isCampaign = Boolean(state?.campaignMap);

    const activeAssaultsByTarget = new Map();
    const assignedToOtherAssault = new Map();
    Object.values(sandbox.missions?.byId || {}).forEach((m) => {
        if (
            !m
            || !isAssaultMissionType(m.type)
            || (m.status !== MISSION_STATUSES.RUNNING && m.status !== MISSION_STATUSES.PREPARING)
        ) {
            return;
        }
        const engageThreshold = state?.campaignMap
            ? (m.type === MISSION_TYPES.AMPHIBIOUS_ASSAULT ? 0.42 : 0.08)
            : 0.55;
        if (m.status === MISSION_STATUSES.RUNNING && (m.progress ?? 0) >= engageThreshold && m.targetTerritoryId) {
            if (!activeAssaultsByTarget.has(m.targetTerritoryId)) {
                activeAssaultsByTarget.set(m.targetTerritoryId, []);
            }
            activeAssaultsByTarget.get(m.targetTerritoryId).push(m);
        }
        (m.assignedEntityIds || []).forEach((eid) => {
            assignedToOtherAssault.set(eid, m.targetTerritoryId);
        });
    });

    const buckets = new Map();
    const ensureBucket = (tid) => {
        if (!buckets.has(tid)) {
            buckets.set(tid, {
                territory: state.territories?.[tid] || null,
                ownerKey: state.territories?.[tid]?.owner || NEUTRAL_FACTION_KEY,
                byFaction: new Map(), // factionKey -> { entities: [], missions: [], isStationedForeign: false }
                stationedForeignFactions: new Set(),
                activeAssaultFactions: new Set(),
            });
        }
        return buckets.get(tid);
    };

    // 1. 收集实地驻留在该地块的机动战斗编制（非战役世界仅收录主动参战/明确标注编制的部队，避免误伤旧模式静态贴图）
    Object.entries(sandbox.entities.byTerritoryId || {}).forEach(([tid, entityIds]) => {
        const territory = state.territories?.[tid];
        if (!territory) return;
        const ownerKey = territory.owner || NEUTRAL_FACTION_KEY;
        entityIds.forEach((eid) => {
            const entity = sandbox.entities.byId?.[eid];
            if (!isLiveCombatant(entity)) return;
            const assaultTarget = assignedToOtherAssault.get(eid);
            if (assaultTarget && assaultTarget !== tid) return;

            const fKey = entity.factionId || NEUTRAL_FACTION_KEY;
            if (!isCampaign && fKey !== ownerKey && !entity.metadata?.isFormation && !activeAssaultsByTarget.has(tid)) {
                return;
            }
            const bucket = ensureBucket(tid);
            if (!bucket.byFaction.has(fKey)) {
                bucket.byFaction.set(fKey, { entities: [], missions: [], hasStationedForeign: false });
            }
            const entry = bucket.byFaction.get(fKey);
            entry.entities.push(entity);
            if (fKey !== ownerKey) {
                entry.hasStationedForeign = true;
                bucket.stationedForeignFactions.add(fKey);
            }
        });
    });

    // 2. 合并正在发起交战的突击任务兵力
    activeAssaultsByTarget.forEach((missions, tid) => {
        const bucket = ensureBucket(tid);
        missions.forEach((m) => {
            const fKey = m.factionId || NEUTRAL_FACTION_KEY;
            bucket.activeAssaultFactions.add(fKey);
            if (!bucket.byFaction.has(fKey)) {
                bucket.byFaction.set(fKey, { entities: [], missions: [], hasStationedForeign: false });
            }
            const entry = bucket.byFaction.get(fKey);
            entry.missions.push(m);
            (m.assignedEntityIds || []).forEach((eid) => {
                const entity = sandbox.entities.byId?.[eid];
                if (isLiveCombatant(entity) && !entry.entities.some((e) => e.id === entity.id)) {
                    entry.entities.push(entity);
                }
            });
        });
    });

    return buckets;
}

export function isAuthorizedStationedInTerritory(territory, ownerKey, fKey, alliedMap) {
    if (!fKey || fKey === NEUTRAL_FACTION_KEY) return false;
    if (fKey === ownerKey) return true;
    if (territory && hasTerritoryControlShare(territory, fKey)) return true;
    if (ownerKey !== NEUTRAL_FACTION_KEY && isAlliedPair(alliedMap, fKey, ownerKey)) return true;
    if (territory && isTerritoryPartitioned(territory)) {
        return getTerritoryControllerIds(territory).some((cid) => isAlliedPair(alliedMap, fKey, cid));
    }
    return false;
}

export function isBucketMultiFactionOrStranded(bucket, atWarMap, alliedMap = null) {
    if (!bucket?.territory || bucket.byFaction.size < 2) return false;
    const keys = [...bucket.byFaction.keys()];
    // 检查是否存在“非领主/非分治共管/非同盟”的滞留外国兵团
    const hasNonAlliedForeign = [...bucket.stationedForeignFactions].some(
        (fKey) => !isAuthorizedStationedInTerritory(bucket.territory, bucket.ownerKey, fKey, alliedMap),
    );
    if (hasNonAlliedForeign) return true;
    // 或有 >= 2 股外部突击势力同时进攻此地（不同阵营围殴 OR 同联盟联合进攻均纳入多方战线协同结算！）
    let hostileInvaders = 0;
    for (const fKey of keys) {
        if (fKey !== bucket.ownerKey && bucket.byFaction.get(fKey).entities.length > 0 && bucket.activeAssaultFactions.has(fKey)) {
            hostileInvaders += 1;
        }
    }
    if (hostileInvaders >= 2) return true;

    // 分治领土中若共管方彼此宣战并有驻军或进攻，交由多方混战系统按现有分治战线直接续打！
    if (isTerritoryPartitioned(bucket.territory)) {
        for (let i = 0; i < keys.length; i += 1) {
            for (let j = i + 1; j < keys.length; j += 1) {
                if (areFactionsHostileInTerritory(keys[i], keys[j], bucket.ownerKey, atWarMap, bucket.activeAssaultFactions, alliedMap)) {
                    return true;
                }
            }
        }
    }

    // 若领土内仅有领主 + 领主盟友协防军面对单个攻方，交由 frontlineResolutionSystem 5扇区主战线推进（含盟友协防加成）
    if (hostileInvaders === 1 && !hasNonAlliedForeign) {
        return false;
    }

    // 任何同地存在未挂任务却彼此处于 WAR 状态的实体组合
    for (let i = 0; i < keys.length; i += 1) {
        for (let j = i + 1; j < keys.length; j += 1) {
            if (areFactionsHostileInTerritory(keys[i], keys[j], bucket.ownerKey, atWarMap, bucket.activeAssaultFactions, alliedMap)) {
                if (keys.length === 2 && bucket.activeAssaultFactions.size === 1 && !hasNonAlliedForeign) {
                    return false;
                }
                return true;
            }
        }
    }
    return false;
}

export function hasCoLocatedHostileEntities(state) {
    const atWarMap = buildAtWarLookup(state);
    const alliedMap = buildAlliedLookup(state);
    const buckets = buildTerritoryCombatBuckets(state);
    for (const bucket of buckets.values()) {
        const hasNonAlliedForeign = [...bucket.stationedForeignFactions].some(
            (fKey) => !isAuthorizedStationedInTerritory(bucket.territory, bucket.ownerKey, fKey, alliedMap),
        );
        if (hasNonAlliedForeign) return true;
        if (isBucketMultiFactionOrStranded(bucket, atWarMap, alliedMap)) return true;
    }
    return false;
}

export function collectMultiFactionMutableIds(state) {
    const atWarMap = buildAtWarLookup(state);
    const alliedMap = buildAlliedLookup(state);
    const buckets = buildTerritoryCombatBuckets(state);
    const territoryIds = new Set();
    const entityIds = new Set();
    let hasStrandedForeignOnly = false;

    for (const [tid, bucket] of buckets.entries()) {
        const strandedForeign = [...bucket.stationedForeignFactions].some(
            (fKey) => !isAuthorizedStationedInTerritory(bucket.territory, bucket.ownerKey, fKey, alliedMap),
        );
        const activeMelee = isBucketMultiFactionOrStranded(bucket, atWarMap, alliedMap);
        if (!strandedForeign && !activeMelee) continue;

        if (strandedForeign) hasStrandedForeignOnly = true;
        territoryIds.add(tid);
        bucket.byFaction.forEach((entry, fKey) => {
            entry.entities.forEach((e) => entityIds.add(e.id));
            (entry.missions || []).forEach((m) => {
                (m.sourceTerritoryIds || []).forEach((sid) => territoryIds.add(sid));
            });
            if (fKey !== NEUTRAL_FACTION_KEY) {
                const escape = findFriendlyEscapeTerritory(state, tid, fKey);
                if (escape?.id) territoryIds.add(escape.id);
            }
        });
    }

    return {
        hasWork: territoryIds.size > 0 || hasStrandedForeignOnly,
        territoryIds,
        entityIds,
    };
}
