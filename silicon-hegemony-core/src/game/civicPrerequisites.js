import { ERA_STRATEGIC_PLANS, getEraStrategicPlanById } from './eras/eraStrategicPlans.js';
import { getEraResearchEfficiency } from './eraResearchCatalog.js';
import { getFactionEraIndex } from './eras/eraIndex.js';
import { INDUSTRY_SITE_KINDS as K, INDUSTRY_SITE_PROFILES, getIndustryResearchStatus } from './industryCatalog.js';
import { TECHNOLOGY_IDS as T, TECHNOLOGY_PROFILES } from './technologyCatalog.js';

// The two supporting facilities must operate in the same owned region. A
// completed research record stays unlocked; active facilities are checked live.
const MATERIAL_FACILITIES = Object.freeze([K.MASONRY_KILN, K.QUARRY]);
const ASSAY = 'ind_laboratory_assay';
const RAIL = 'ind_high_pressure_rail';
const RAIL_FACILITIES = Object.freeze([K.SMELTER, K.MACHINE_WORKS]);
const RAIL_ALTERNATIVES = Object.freeze(INDUSTRY_SITE_PROFILES[K.RAIL_WORKS].research.filter(id => id !== RAIL));
const CIVIC_RESEARCH_FACILITIES = Object.freeze({
    [T.CIVIC_MATERIALS_STANDARDS]: MATERIAL_FACILITIES,
    [ASSAY]: MATERIAL_FACILITIES,
    [RAIL]: RAIL_FACILITIES,
});
const CIVIC_CONSTRUCTION = Object.freeze({
    [K.SMELTER]: Object.freeze({
        facilities: MATERIAL_FACILITIES,
        technologies: Object.freeze([T.CIVIC_MATERIALS_STANDARDS]),
        eraPlans: Object.freeze([ASSAY]),
    }),
    [K.RAIL_WORKS]: Object.freeze({
        facilities: RAIL_FACILITIES,
        technologies: Object.freeze([]),
        eraPlans: Object.freeze([RAIL]),
        independentEraPlans: RAIL_ALTERNATIVES,
    }),
});

export function hasCivicConstructionRequirements(kind) {
    return Object.hasOwn(CIVIC_CONSTRUCTION, kind);
}

const FACILITY_STATUS_RANK = Object.freeze({ operational: 0, constructing: 1, damaged: 2, disabled: 3, inactive: 4, ruined: 5 });

function siteStatus(site) {
    if (site.status !== 'operational') return site.status ?? 'inactive';
    if (site.decommission || site.disabled === true || site.operational === false || site.civilDispatch?.mode === 'paused') return 'disabled';
    if (!(site.hp > 0) || (site.maxHp > 0 && site.hp < site.maxHp * 0.5)) return 'damaged';
    if ((site.buildProgress ?? 1) < 1 || site.blueprint === true) return 'constructing';
    return 'operational';
}

export function resolveCivicFacilityRequirements(state, factionId, kinds, regionId = null) {
    if (!kinds?.length) return { ready: true, regionId, missing: [] };
    const regions = new Map();
    if (regionId) regions.set(regionId, new Map());
    for (const site of Object.values(state?.worldSites?.byId ?? {})) {
        if (!site) continue;
        const id = site.regionId;
        if (!id || site.ownerFactionId !== factionId || (regionId && regionId !== id)
            || (state?.territories && state.territories[id]?.owner !== factionId) || !kinds.includes(site.kind)) continue;
        if (!regions.has(id)) regions.set(id, new Map());
        const byKind = regions.get(id);
        const current = byKind.get(site.kind);
        const status = siteStatus(site);
        const rank = FACILITY_STATUS_RANK[status] ?? FACILITY_STATUS_RANK.inactive;
        if (!current || rank < current.rank || (rank === current.rank && String(site.id) < String(current.siteId))) {
            byKind.set(site.kind, { siteId: site.id, status, rank });
        }
    }
    const rows = [...regions].map(([id, byKind]) => ({
        regionId: id,
        missing: kinds.filter(kind => byKind.get(kind)?.status !== 'operational').map(kind => ({
            type: 'facility', id: kind, regionId: id,
            status: byKind.get(kind)?.status ?? 'missing', siteId: byKind.get(kind)?.siteId ?? null,
        })),
    })).sort((a, b) => a.missing.length - b.missing.length || a.regionId.localeCompare(b.regionId));
    const best = rows[0] ?? { regionId, missing: kinds.map(id => ({ type: 'facility', id, regionId, status: 'missing', siteId: null })) };
    return { ...best, ready: best.missing.length === 0 };
}

export function getCivicResearchFacilityStatus(state, factionId, researchId) {
    return resolveCivicFacilityRequirements(state, factionId,
        state?.pixelSandboxEnabled ? CIVIC_RESEARCH_FACILITIES[researchId] : null);
}

export function getCivicConstructionStatus(state, factionId, kind, eraIndex, regionId = null) {
    const faction = state?.factions?.[factionId];
    const gate = state?.pixelSandboxEnabled && Object.hasOwn(CIVIC_CONSTRUCTION, kind) ? CIVIC_CONSTRUCTION[kind] : null;
    if (!gate) {
        const license = getIndustryResearchStatus(faction, kind, eraIndex);
        return { ready: license.unlocked, regionId, missing: license.unlocked ? [] : [
            { type: 'research_any', ids: license.alternatives.map(plan => plan.id), status: 'not_researched' },
        ] };
    }
    const plans = faction?.era?.plans;
    const eligible = ids => (ids ?? []).filter(id => getEraStrategicPlanById(id)?.eraIndex <= eraIndex);
    const completed = id => faction?.industryResearchIds?.includes(id)
        || (plans?.completedIds?.includes(id) && (plans.progressById?.[id] == null
            || plans.progressById[id] >= getEraStrategicPlanById(id).cost));
    const eligibleEraResearch = eligible(gate.eraPlans);
    const independent = eligible(gate.independentEraPlans);
    if (independent.some(completed)) return { ready: true, regionId, missing: [] };
    const researched = gate.technologies.some(id => faction?.technology?.completed?.includes(id))
        || eligibleEraResearch.some(completed);
    const facilities = resolveCivicFacilityRequirements(state, factionId, gate.facilities, regionId);
    const missing = [...facilities.missing];
    if (!researched || (missing.length && independent.length)) {
        const ids = researched ? independent : [...gate.technologies, ...eligibleEraResearch, ...independent];
        missing.push({ type: 'research_any', ids, status: 'not_researched',
            ...(independent.length && { independentIds: independent }) });
    }
    return { ...facilities, ready: missing.length === 0, missing };
}

// The work-plan quote follows every nested missing supporting site, but never
// duplicates the same site in one region or charges for an already open project.
export function listMissingCivicSupportProjects(state, factionId, kind, eraIndex, regionId) {
    const visited = new Set([kind]), work = [];
    function scan(parent) {
        for (const row of getCivicConstructionStatus(state, factionId, parent, eraIndex, regionId).missing) {
            if (row.type !== 'facility' || row.status !== 'missing' || visited.has(row.id)) continue;
            visited.add(row.id);
            scan(row.id);
            work.push(row.id);
        }
    }
    scan(kind);
    return work;
}

export function civicConstructionPaused(state, site) {
    return Boolean(state?.pixelSandboxEnabled && site?.status === 'constructing' && hasCivicConstructionRequirements(site.kind)
        && !getCivicConstructionForFaction(state, site.ownerFactionId, site.kind, site.regionId).ready);
}

export function formatCivicPrerequisiteError(missing) {
    return missing.map(row => {
        if (row.type === 'research_any') {
            const names = row.ids.map(id => getEraStrategicPlanById(id)?.zh
                ?? (id === T.CIVIC_MATERIALS_STANDARDS ? '民用建材标准' : id));
            return names.length ? `需完成科研：${names.join(' 或 ')}` : '尚未完成可用的前置研究';
        }
        const status = { missing: '未建设', constructing: '未完工', damaged: '严重受损', disabled: '已停用',
            ruined: '已损毁' }[row.status] ?? '未运营';
        return `${INDUSTRY_SITE_PROFILES[row.id]?.zh ?? row.id}（${status}）`;
    }).join('；');
}

export function getCivicConstructionForFaction(state, factionId, kind, regionId = null) {
    return getCivicConstructionStatus(state, factionId, kind, getFactionEraIndex(state?.factions?.[factionId], 3), regionId);
}

// Model AND dependencies plus one alternative group per target. The era
// validator tests each permitted starting era independently; no hidden carryover.
export function validateCivicPrerequisiteGraph(nodes, maxEra = 4) {
    const errors = [];
    const byId = new Map();
    for (const node of nodes) {
        if (byId.has(node.id)) errors.push(`duplicate:${node.id}`);
        byId.set(node.id, node);
    }
    for (const { id, all = [], any = [] } of nodes) {
        for (const ref of [...all, ...any]) if (!byId.has(ref)) errors.push(`unknown:${id}:${ref}`);
    }
    const path = [], visited = new Set();
    function visit(id) {
        const i = path.indexOf(id);
        if (i !== -1) { errors.push(`cycle:${[...path.slice(i), id].join(' -> ')}`); return; }
        if (visited.has(id) || !byId.has(id)) return;
        path.push(id);
        const { all = [], any = [] } = byId.get(id);
        for (const ref of [...all, ...any]) visit(ref);
        path.pop();
        visited.add(id);
    }
    for (const id of byId.keys()) visit(id);
    for (let era = 0; era <= maxEra; era++) {
        const eligible = nodes.filter(node => node.eligible?.(era) ?? true);
        const eligibleIds = new Set(eligible.map(node => node.id));
        const reachable = new Set();
        let grew = true;
        while (grew) {
            grew = false;
            for (const { id, all = [], any = [], anyEnabled = () => true } of eligible) {
                if (!reachable.has(id) && all.every(ref => reachable.has(ref))
                    && (!any.length || any.some(ref => anyEnabled(ref, era) && eligibleIds.has(ref) && reachable.has(ref)))) {
                    reachable.add(id);
                    grew = true;
                }
            }
        }
        for (const { id } of eligible) if (!reachable.has(id)) errors.push(`unreachable:era${era}:${id}`);
    }
    return [...new Set(errors)].sort();
}

export function buildCivicPrerequisiteGraph() {
    const t = id => `tech:${id}`, p = id => `era:${id}`, s = id => `site:${id}`;
    const sites = [...new Set([...Object.keys(CIVIC_CONSTRUCTION), ...Object.values(CIVIC_RESEARCH_FACILITIES).flat()])];
    const earliestEra = (plan, visited = new Set()) => {
        if (!plan || visited.has(plan.id)) return 0; // dependency-cycle reporting is separate
        const next = new Set(visited).add(plan.id);
        return Math.max(0, ...(CIVIC_RESEARCH_FACILITIES[plan.id] ?? []).map(kind => INDUSTRY_SITE_PROFILES[kind]?.minEra ?? 0),
            ...plan.prerequisites.map(id => earliestEra(getEraStrategicPlanById(id), next)));
    };
    return [
        ...Object.values(TECHNOLOGY_PROFILES).map(profile => ({
            id: t(profile.id), all: [...profile.prerequisites.map(t), ...(CIVIC_RESEARCH_FACILITIES[profile.id] ?? []).map(s)],
        })),
        ...Object.values(ERA_STRATEGIC_PLANS).flat().map(plan => ({
            id: p(plan.id), all: [...plan.prerequisites.map(p), ...(CIVIC_RESEARCH_FACILITIES[plan.id] ?? []).map(s)],
            eligible: era => era >= earliestEra(plan) && getEraResearchEfficiency(era, plan.eraIndex) > 0,
        })),
        ...Object.entries(CIVIC_CONSTRUCTION).filter(([, rule]) => rule.independentEraPlans).map(([kind, rule]) => ({
            id: 'route:' + kind,
            all: rule.facilities.map(s),
            any: rule.eraPlans.map(p),
            eligible: era => era >= INDUSTRY_SITE_PROFILES[kind].minEra && rule.eraPlans.some(id => {
                const plan = getEraStrategicPlanById(id);
                return plan && era >= earliestEra(plan) && era >= plan.eraIndex
                    && getEraResearchEfficiency(era, plan.eraIndex) > 0;
            }),
            anyEnabled: (ref, era) => (getEraStrategicPlanById(ref.slice(4))?.eraIndex ?? Infinity) <= era,
        })),
        ...sites.filter(kind => INDUSTRY_SITE_PROFILES[kind]).map(kind => {
            const site = INDUSTRY_SITE_PROFILES[kind], rule = CIVIC_CONSTRUCTION[kind];
            return {
                id: s(kind), all: (rule?.independentEraPlans ? [] : rule?.facilities ?? []).map(s),
                any: rule?.independentEraPlans ? ['route:' + kind, ...rule.independentEraPlans.map(p)]
                    : rule ? [...rule.technologies.map(t), ...rule.eraPlans.map(p)] : site.research.map(p),
                eligible: era => era >= site.minEra,
                anyEnabled: (ref, era) => !ref.startsWith('era:') || (getEraStrategicPlanById(ref.slice(4))?.eraIndex ?? Infinity) <= era,
            };
        }),
    ];
}

