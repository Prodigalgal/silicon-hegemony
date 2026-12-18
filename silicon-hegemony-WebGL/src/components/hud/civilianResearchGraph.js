import { CIVILIAN_TECH_IDS, TECHNOLOGY_DOMAINS } from '@silicon-hegemony/core/game/technologyCatalog.js';
import { ERA_RESEARCH_BRANCHES } from '@silicon-hegemony/core/game/eraResearchCatalog.js';
import { civicPrerequisiteLabel } from './civicPrerequisiteLabels.js';
import { translateUi } from '../../i18n/translations.js';

const civicIds = new Set(CIVILIAN_TECH_IDS);

export const TECH_CATEGORY_GROUPS = Object.freeze([
    Object.freeze({ id: 'all', labelKey: 'research.category.all', zh: '全部', en: 'All' }),
    Object.freeze({ id: 'civilian', labelKey: 'research.category.civilian', zh: '民生', en: 'Civilian' }),
    Object.freeze({ id: 'industrial', labelKey: 'research.category.industrial', zh: '工业', en: 'Industrial' }),
    Object.freeze({ id: 'military', labelKey: 'research.category.military', zh: '军事', en: 'Military' }),
    Object.freeze({ id: 'strategic', labelKey: 'research.category.strategic', zh: '战略', en: 'Strategic' }),
]);

export const TECHNOLOGY_DOMAIN_META = Object.freeze({
    [TECHNOLOGY_DOMAINS.CIVILIAN_CITY]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.CIVILIAN_CITY,
        category: 'civilian',
        order: 0,
        nameKey: 'technology.domain.civilian_city',
        zh: '民生城镇',
        en: 'Civic Services',
    }),
    [TECHNOLOGY_DOMAINS.DIPLOMACY_GOVERNANCE]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.DIPLOMACY_GOVERNANCE,
        category: 'civilian',
        order: 1,
        nameKey: 'technology.domain.diplomacy_governance',
        zh: '外交治理',
        en: 'Diplomacy & Governance',
    }),
    [TECHNOLOGY_DOMAINS.INDUSTRY_LOGISTICS]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.INDUSTRY_LOGISTICS,
        category: 'industrial',
        order: 2,
        nameKey: 'technology.domain.industry_logistics',
        zh: '工业物流',
        en: 'Industry & Logistics',
    }),
    [TECHNOLOGY_DOMAINS.COMPUTE_AI]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.COMPUTE_AI,
        category: 'industrial',
        order: 3,
        nameKey: 'technology.domain.compute_ai',
        zh: '算力与 AI',
        en: 'Compute & AI',
    }),
    [TECHNOLOGY_DOMAINS.CYBER_EW]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.CYBER_EW,
        category: 'military',
        order: 4,
        nameKey: 'technology.domain.cyber_ew',
        zh: '赛博电子战',
        en: 'Cyber & EW',
    }),
    [TECHNOLOGY_DOMAINS.CONVENTIONAL_MILITARY]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.CONVENTIONAL_MILITARY,
        category: 'military',
        order: 5,
        nameKey: 'technology.domain.conventional_military',
        zh: '常规军事',
        en: 'Conventional Military',
    }),
    [TECHNOLOGY_DOMAINS.STRATEGIC_WEAPONS]: Object.freeze({
        id: TECHNOLOGY_DOMAINS.STRATEGIC_WEAPONS,
        category: 'strategic',
        order: 6,
        nameKey: 'technology.domain.strategic_weapons',
        zh: '战略武器',
        en: 'Strategic Weapons',
    }),
});

const ERA_BRANCH_META = Object.freeze({
    foundation: Object.freeze({ id: 'foundation', category: 'era', order: 0, zh: ERA_RESEARCH_BRANCHES.foundation.zh, en: ERA_RESEARCH_BRANCHES.foundation.en }),
    economy: Object.freeze({ id: 'economy', category: 'civilian', order: 1, zh: ERA_RESEARCH_BRANCHES.economy.zh, en: ERA_RESEARCH_BRANCHES.economy.en }),
    defense: Object.freeze({ id: 'defense', category: 'military', order: 2, zh: ERA_RESEARCH_BRANCHES.defense.zh, en: ERA_RESEARCH_BRANCHES.defense.en }),
    logistics: Object.freeze({ id: 'logistics', category: 'industrial', order: 3, zh: ERA_RESEARCH_BRANCHES.logistics.zh, en: ERA_RESEARCH_BRANCHES.logistics.en }),
});

const FLAT_INTEGER_MODIFIERS = new Set(['commandThroughput', 'commandQueueCap', 'treasuryBonus', 'economicOutput']);

export function getTechnologyDomainMeta(domainId) {
    if (domainId && Object.hasOwn(TECHNOLOGY_DOMAIN_META, domainId)) {
        return TECHNOLOGY_DOMAIN_META[domainId];
    }
    if (domainId && Object.hasOwn(ERA_BRANCH_META, domainId)) {
        return ERA_BRANCH_META[domainId];
    }
    return {
        id: domainId || 'other',
        category: 'civilian',
        order: 99,
        nameKey: `technology.domain.${domainId || 'other'}`,
        zh: domainId || '其他',
        en: domainId || 'Other',
    };
}

export function describeCivicResearchGraph(catalog = [], permittedIds = civicIds) {
    const nodes = (catalog ?? []).filter((node) => permittedIds.has(node.id))
        .sort((a, b) => a.tier - b.tier || a.id.localeCompare(b.id));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const nextById = new Map(nodes.map((node) => [node.id, []]));
    for (const node of nodes) {
        for (const before of node.prerequisites ?? []) nextById.get(before)?.push(node.id);
    }
    return { nodes, byId, nextById };
}

export function civicResearchStatus(node, currentResearchId) {
    if (node.completed) return 'completed';
    if (node.researching) return node.missingFacilities?.length ? 'paused' : 'researching';
    if (!node.available || node.missingPrerequisites?.length || node.missingFacilities?.length) return 'locked';
    return currentResearchId ? 'waiting' : 'available';
}

export function describeTechLockReasons(node = {}, options = {}) {
    const {
        currentResearchId = null,
        byId = null,
        resolveName = null,
        language = 'zh',
        aheadEfficiency = 1,
        eraLocked = false,
        requiredEraLabel = null,
    } = options;
    const isEn = language === 'en';
    const lang = isEn ? 'en' : 'zh';
    const getName = (id) => {
        if (typeof resolveName === 'function') return resolveName(id);
        const ref = byId?.get?.(id);
        if (ref) return isEn ? (ref.en || ref.name || id) : (ref.zh || ref.name || id);
        return translateUi(lang, `technology.${id}.name`, {}, id);
    };

    const missingPrerequisiteIds = Array.isArray(node.missingPrerequisites)
        ? node.missingPrerequisites
        : [];
    const missingFacilities = Array.isArray(node.missingFacilities)
        ? node.missingFacilities
        : [];
    const effectiveNode = eraLocked
        ? { ...node, available: false }
        : node;
    const status = civicResearchStatus(effectiveNode, currentResearchId);
    const reasons = [];

    if (eraLocked) {
        reasons.push({
            kind: 'era_locked',
            label: translateUi(lang, 'research.lock.eraLocked', { era: requiredEraLabel || '' }),
        });
    }
    if (missingPrerequisiteIds.length > 0 && !node.completed) {
        const items = missingPrerequisiteIds.map((id) => ({ id, label: getName(id) }));
        reasons.push({
            kind: 'prerequisite',
            ids: missingPrerequisiteIds,
            items,
            label: translateUi(lang, 'research.lock.missingPrereq', {
                names: items.map((item) => item.label).join(isEn ? ', ' : '、'),
            }),
        });
    }
    if (missingFacilities.length > 0 && !node.completed) {
        const formatted = missingFacilities.map((row) => ({
            ...row,
            label: civicPrerequisiteLabel(row, isEn),
        }));
        reasons.push({
            kind: 'facility',
            items: formatted,
            label: translateUi(lang, 'research.lock.missingFacility', {
                names: formatted.map((row) => row.label).join(isEn ? '; ' : '；'),
            }),
        });
    }
    if (status === 'waiting' && currentResearchId && currentResearchId !== node.id) {
        reasons.push({
            kind: 'slot_busy',
            activeId: currentResearchId,
            activeLabel: getName(currentResearchId),
            label: translateUi(lang, 'research.lock.slotBusy', { name: getName(currentResearchId) }),
        });
    }
    if (!node.completed && aheadEfficiency > 0 && aheadEfficiency < 1) {
        reasons.push({
            kind: 'ahead_efficiency',
            percent: Math.round(aheadEfficiency * 100),
            label: translateUi(lang, 'research.lock.aheadPenalty', { percent: Math.round(aheadEfficiency * 100) }),
        });
    }

    return {
        status,
        canStart: status === 'available',
        isBlocked: status === 'locked' || status === 'paused',
        missingPrerequisiteIds,
        missingFacilities,
        reasons,
    };
}

/**
 * Full-domain research graph covering all active domains (civilian, industrial, compute,
 * cyber, conventional military, strategic weapons, diplomacy, or custom domains).
 * Preserves cross-domain edges even when filtered by category or domain.
 */
export function describeFullDomainResearchGraph(catalog = [], options = {}) {
    const {
        permittedIds = null,
        category = 'all',
        domain = 'all',
        currentResearchId = null,
        getMissingFacilities = null,
        language = 'zh',
        resolveName = null,
    } = options;

    const rawNodes = (catalog ?? [])
        .filter((node) => node && node.id && (!permittedIds || permittedIds.has(node.id)));

    const inferredCurrentId = currentResearchId
        ?? rawNodes.find((node) => node.researching)?.id
        ?? null;

    const enrichedAll = rawNodes
        .map((node) => {
            const domainMeta = getTechnologyDomainMeta(node.domain);
            const extraFacilities = !node.completed && typeof getMissingFacilities === 'function'
                ? (getMissingFacilities(node.id) ?? [])
                : [];
            const missingFacilities = Array.isArray(node.missingFacilities) && node.missingFacilities.length > 0
                ? node.missingFacilities
                : extraFacilities;
            const prerequisites = Array.isArray(node.prerequisites) ? [...node.prerequisites] : [];
            const missingPrerequisites = Array.isArray(node.missingPrerequisites)
                ? [...node.missingPrerequisites]
                : [];
            const available = node.available !== undefined
                ? Boolean(node.available) && missingPrerequisites.length === 0 && missingFacilities.length === 0
                : !node.completed && missingPrerequisites.length === 0 && missingFacilities.length === 0;
            const normalized = {
                ...node,
                tier: Number.isFinite(node.tier) ? node.tier : 1,
                domain: node.domain || domainMeta.id,
                domainMeta,
                category: domainMeta.category,
                prerequisites,
                missingPrerequisites,
                missingFacilities,
                available,
            };
            return normalized;
        })
        .sort((a, b) => (
            a.domainMeta.order - b.domainMeta.order
            || a.tier - b.tier
            || a.id.localeCompare(b.id)
        ));

    const allById = new Map(enrichedAll.map((node) => [node.id, node]));
    const nextById = new Map(enrichedAll.map((node) => [node.id, []]));
    const prevById = new Map(enrichedAll.map((node) => [node.id, [...node.prerequisites]]));
    const edges = [];

    for (const node of enrichedAll) {
        for (const prereqId of node.prerequisites) {
            const source = allById.get(prereqId) ?? null;
            if (source) {
                nextById.get(prereqId)?.push(node.id);
            }
            edges.push({
                from: prereqId,
                to: node.id,
                fromDomain: source?.domain ?? null,
                toDomain: node.domain,
                crossDomain: Boolean(source && source.domain !== node.domain),
                satisfied: Boolean(source?.completed) && !node.missingPrerequisites.includes(prereqId),
                missingSource: !source,
            });
        }
    }

    for (const node of enrichedAll) {
        const lock = describeTechLockReasons(node, {
            currentResearchId: inferredCurrentId,
            byId: allById,
            resolveName,
            language,
            eraLocked: node.availabilityReason === 'era_locked',
            requiredEraLabel: node.minimumEraIndex === 3 ? (language === 'en' ? 'Modern' : '现代') : null,
        });
        node.status = lock.status;
        node.lock = lock;
        node.dependentIds = nextById.get(node.id) ?? [];
    }

    const countsByCategory = {
        all: { total: enrichedAll.length, completed: 0, available: 0, locked: 0 },
        civilian: { total: 0, completed: 0, available: 0, locked: 0 },
        industrial: { total: 0, completed: 0, available: 0, locked: 0 },
        military: { total: 0, completed: 0, available: 0, locked: 0 },
        strategic: { total: 0, completed: 0, available: 0, locked: 0 },
    };

    for (const node of enrichedAll) {
        if (!countsByCategory[node.category]) {
            countsByCategory[node.category] = { total: 0, completed: 0, available: 0, locked: 0 };
        }
        countsByCategory[node.category].total += 1;
        if (node.status === 'completed') {
            countsByCategory.all.completed += 1;
            countsByCategory[node.category].completed += 1;
        } else if (node.status === 'available') {
            countsByCategory.all.available += 1;
            countsByCategory[node.category].available += 1;
        } else if (node.status === 'locked' || node.status === 'paused') {
            countsByCategory.all.locked += 1;
            countsByCategory[node.category].locked += 1;
        }
    }

    const filteredNodes = enrichedAll.filter((node) => {
        if (category && category !== 'all' && node.category !== category) return false;
        if (domain && domain !== 'all' && node.domain !== domain) return false;
        return true;
    });
    const byId = new Map(filteredNodes.map((node) => [node.id, node]));

    const domainOrder = [...new Set(filteredNodes.map((node) => node.domain))]
        .sort((a, b) => getTechnologyDomainMeta(a).order - getTechnologyDomainMeta(b).order || a.localeCompare(b));

    const domains = domainOrder.map((domainId) => {
        const domainNodes = filteredNodes.filter((node) => node.domain === domainId);
        const tierNums = [...new Set(domainNodes.map((node) => node.tier))].sort((a, b) => a - b);
        const tiers = tierNums.map((tier) => ({
            tier,
            nodes: domainNodes.filter((node) => node.tier === tier),
        }));
        return {
            id: domainId,
            meta: getTechnologyDomainMeta(domainId),
            category: getTechnologyDomainMeta(domainId).category,
            nodes: domainNodes,
            tiers,
            totalCount: domainNodes.length,
            completedCount: domainNodes.filter((n) => n.status === 'completed').length,
            availableCount: domainNodes.filter((n) => n.status === 'available').length,
            lockedCount: domainNodes.filter((n) => n.status === 'locked' || n.status === 'paused').length,
            researchingId: domainNodes.find((n) => n.status === 'researching' || n.status === 'paused')?.id ?? null,
        };
    });

    return {
        nodes: filteredNodes,
        allNodes: enrichedAll,
        byId,
        allById,
        nextById,
        prevById,
        edges,
        domains,
        currentResearchId: inferredCurrentId,
        counts: {
            total: enrichedAll.length,
            completed: countsByCategory.all.completed,
            available: countsByCategory.all.available,
            locked: countsByCategory.all.locked,
            byCategory: countsByCategory,
        },
    };
}

/**
 * DAG graph builder for Era Strategic Plans across foundation/economy/defense/logistics.
 * Computes topological tier depth from prerequisites, cross-branch edges, and complete lock reasons.
 */
export function describeEraResearchGraph(plans = [], options = {}) {
    const {
        completedIds = [],
        activePlanId = null,
        progressById = {},
        getMissingFacilities = null,
        aheadEfficiency = 1,
        branch = 'all',
        language = 'zh',
        resolvePlanById = null,
    } = options;

    const completedSet = completedIds instanceof Set ? completedIds : new Set(completedIds ?? []);
    const rawList = (plans ?? []).filter((plan) => plan && plan.id);
    const rawById = new Map(rawList.map((plan) => [plan.id, plan]));

    const tierMemo = new Map();
    const computeTier = (planId, stack = new Set()) => {
        if (tierMemo.has(planId)) return tierMemo.get(planId);
        const plan = rawById.get(planId);
        if (!plan || !Array.isArray(plan.prerequisites) || plan.prerequisites.length === 0) {
            tierMemo.set(planId, 1);
            return 1;
        }
        if (stack.has(planId)) return 1;
        const nextStack = new Set(stack);
        nextStack.add(planId);
        let maxParentTier = 0;
        for (const preId of plan.prerequisites) {
            if (rawById.has(preId)) {
                maxParentTier = Math.max(maxParentTier, computeTier(preId, nextStack));
            } else {
                maxParentTier = Math.max(maxParentTier, 1);
            }
        }
        const tier = maxParentTier + 1;
        tierMemo.set(planId, tier);
        return tier;
    };

    const resolveName = (id) => {
        const ref = rawById.get(id) ?? (typeof resolvePlanById === 'function' ? resolvePlanById(id) : null);
        if (!ref) return id;
        return language === 'en' ? (ref.en || ref.zh || id) : (ref.zh || ref.en || id);
    };

    const enrichedAll = rawList.map((plan) => {
        const done = completedSet.has(plan.id);
        const researching = !done && activePlanId === plan.id;
        const prerequisites = Array.isArray(plan.prerequisites) ? [...plan.prerequisites] : [];
        const missingPrerequisites = done ? [] : prerequisites.filter((id) => !completedSet.has(id));
        const missingFacilities = done || typeof getMissingFacilities !== 'function'
            ? []
            : (getMissingFacilities(plan.id) ?? []);
        const progress = Number(progressById?.[plan.id] ?? 0);
        const progressPercent = done
            ? 100
            : Math.min(99, Math.max(0, Math.round((progress / Math.max(1, plan.cost || 1)) * 100)));
        const tier = computeTier(plan.id);
        const domainMeta = getTechnologyDomainMeta(plan.branch || 'foundation');
        const available = !done && missingPrerequisites.length === 0 && missingFacilities.length === 0;
        return {
            ...plan,
            domain: plan.branch || 'foundation',
            domainMeta,
            tier,
            completed: done,
            researching,
            available,
            progress,
            progressPercent,
            prerequisites,
            missingPrerequisites,
            missingFacilities,
        };
    }).sort((a, b) => a.domainMeta.order - b.domainMeta.order || a.tier - b.tier || a.id.localeCompare(b.id));

    const allById = new Map(enrichedAll.map((plan) => [plan.id, plan]));
    const nextById = new Map(enrichedAll.map((plan) => [plan.id, []]));
    const prevById = new Map(enrichedAll.map((plan) => [plan.id, [...plan.prerequisites]]));
    const edges = [];

    for (const plan of enrichedAll) {
        for (const preId of plan.prerequisites) {
            const source = allById.get(preId) ?? null;
            if (source) {
                nextById.get(preId)?.push(plan.id);
            }
            edges.push({
                from: preId,
                to: plan.id,
                fromDomain: source?.domain ?? null,
                toDomain: plan.domain,
                crossDomain: Boolean(source && source.domain !== plan.domain),
                satisfied: completedSet.has(preId),
                missingSource: !source,
            });
        }
    }

    for (const plan of enrichedAll) {
        const lock = describeTechLockReasons(plan, {
            currentResearchId: activePlanId,
            byId: allById,
            resolveName,
            language,
            aheadEfficiency,
        });
        plan.status = lock.status;
        plan.lock = lock;
        plan.dependentIds = nextById.get(plan.id) ?? [];
    }

    const filteredNodes = branch && branch !== 'all'
        ? enrichedAll.filter((plan) => plan.domain === branch)
        : enrichedAll;
    const byId = new Map(filteredNodes.map((plan) => [plan.id, plan]));

    const branchKeys = Object.keys(ERA_RESEARCH_BRANCHES);
    const branches = branchKeys.map((branchId) => {
        const branchNodes = enrichedAll.filter((plan) => plan.domain === branchId);
        const tierNums = [...new Set(branchNodes.map((plan) => plan.tier))].sort((a, b) => a - b);
        return {
            id: branchId,
            meta: getTechnologyDomainMeta(branchId),
            nodes: branchNodes,
            tiers: tierNums.map((tier) => ({
                tier,
                nodes: branchNodes.filter((plan) => plan.tier === tier),
            })),
            totalCount: branchNodes.length,
            completedCount: branchNodes.filter((plan) => plan.completed).length,
            availableCount: branchNodes.filter((plan) => plan.status === 'available').length,
            lockedCount: branchNodes.filter((plan) => plan.status === 'locked' || plan.status === 'paused').length,
        };
    });

    return {
        nodes: filteredNodes,
        allNodes: enrichedAll,
        byId,
        allById,
        nextById,
        prevById,
        edges,
        branches,
    };
}

function formatModifierEntry(key, value, language) {
    const isEn = language === 'en';
    const lang = isEn ? 'en' : 'zh';
    if (key === 'treasuryBonus') {
        return {
            key,
            value,
            formatted: isEn ? `Treasury +${value}` : `国库 +${value}`,
        };
    }
    if (key === 'economicOutput') {
        return {
            key,
            value,
            formatted: isEn ? `Era output +${value}` : `时代经济 +${value}`,
        };
    }
    if (key === 'researchSpeed') {
        const pct = Math.round(value * 1000) / 10;
        return {
            key,
            value,
            formatted: isEn ? `Research speed +${pct}%` : `研究速度 +${pct}%`,
        };
    }
    const label = translateUi(lang, `research.modifier.${key}`, {}, key);
    if (!Number.isFinite(value)) {
        return { key, value, formatted: label };
    }
    if (FLAT_INTEGER_MODIFIERS.has(key)) {
        const sign = value > 0 ? '+' : '';
        return { key, value, formatted: `${label} ${sign}${value}` };
    }
    const pct = Math.round(value * 1000) / 10;
    const sign = pct > 0 ? '+' : '';
    return { key, value, formatted: `${label} ${sign}${pct}%` };
}

/**
 * Structured detail view model for any technology or era plan node.
 */
export function describeTechNodeDetail(nodeId, graph, options = {}) {
    if (!nodeId || !graph) return null;
    const node = graph.allById?.get?.(nodeId) ?? graph.byId?.get?.(nodeId) ?? null;
    if (!node) return null;
    const language = options.language === 'en' ? 'en' : 'zh';
    const isEn = language === 'en';
    const resolveName = (id) => {
        if (typeof options.resolveName === 'function') return options.resolveName(id);
        const ref = graph.allById?.get?.(id) ?? graph.byId?.get?.(id);
        if (ref) {
            if (ref.en || ref.zh) return isEn ? (ref.en || ref.zh) : (ref.zh || ref.en);
            return translateUi(language, ref.nameKey || `technology.${id}.name`, {}, id);
        }
        return translateUi(language, `technology.${id}.name`, {}, id);
    };

    const prerequisites = (node.prerequisites ?? []).map((id) => {
        const ref = graph.allById?.get?.(id) ?? null;
        return {
            id,
            label: resolveName(id),
            completed: Boolean(ref?.completed) && !(node.missingPrerequisites ?? []).includes(id),
            domain: ref?.domain ?? null,
            crossDomain: Boolean(ref && ref.domain !== node.domain),
            inGraph: Boolean(ref),
        };
    });

    const dependents = (graph.nextById?.get?.(node.id) ?? node.dependentIds ?? []).map((id) => {
        const ref = graph.allById?.get?.(id) ?? null;
        return {
            id,
            label: resolveName(id),
            completed: Boolean(ref?.completed),
            domain: ref?.domain ?? null,
            crossDomain: Boolean(ref && ref.domain !== node.domain),
            inGraph: Boolean(ref),
        };
    });

    const rawModifiers = node.modifiers ?? node.bonus ?? {};
    const modifiers = Object.entries(rawModifiers)
        .filter(([, value]) => Number.isFinite(value) && value !== 0)
        .map(([key, value]) => formatModifierEntry(key, value, language));

    const risks = (node.risks ?? []).map((riskKey) => ({
        key: riskKey,
        label: translateUi(language, `research.risk.${riskKey}`, {}, riskKey),
    }));

    return {
        id: node.id,
        label: resolveName(node.id),
        description: node.descriptionKey
            ? translateUi(language, node.descriptionKey, {}, '')
            : '',
        domain: node.domain,
        domainMeta: node.domainMeta ?? getTechnologyDomainMeta(node.domain),
        tier: node.tier ?? 1,
        cost: node.cost ?? 0,
        progress: node.progress ?? 0,
        progressPercent: Math.max(0, Math.min(100, Math.round(Number(node.progressPercent) || 0))),
        status: node.status ?? civicResearchStatus(node, graph.currentResearchId ?? null),
        canStart: Boolean(node.lock?.canStart ?? (node.status === 'available')),
        lockReasons: node.lock?.reasons ?? [],
        missingFacilities: node.missingFacilities ?? [],
        prerequisites,
        dependents,
        modifiers,
        unlocks: Array.isArray(node.unlocks) ? [...node.unlocks] : [],
        risks,
    };
}
