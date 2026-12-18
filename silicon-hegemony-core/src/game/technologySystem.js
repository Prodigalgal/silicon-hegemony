/**
 * @file technologySystem.js
 * @description Runtime technology state, research selection, progress ticks, and completion effects.
 */

import { getFactionEraIndex, isComputeEraActive } from './eras/eraIndex.js';
import { formatCivicPrerequisiteError, getCivicResearchFacilityStatus } from './civicPrerequisites.js';
import {
    TECHNOLOGY_PROFILES,
    getTechnologyProfile,
    isKnownTechnologyId,
    listTechnologyProfiles,
} from './technologyCatalog.js';
import { resolveEconomyModifiers } from './unifiedModifiers.js';
import { computeFactionShortageEffects } from './resourceShortageEffects.js';
import { PRODUCTION_LINE_TYPES, getProductionLineProfile } from './productionLineCatalog.js';

const DEFAULT_RESEARCH_PROGRESS = 0;
const SUMMARY_LIMIT = 8;
const OUTPUT_DIGITS = 2;
const COMPUTE_PER_DATA_CENTER_SLOT = getProductionLineProfile(PRODUCTION_LINE_TYPES.DATA_CENTER).outputPerSlot.compute;

export function createInitialFactionTechnologyState() {
    return {
        completed: [],
        researching: null,
        progressByTechnologyId: {},
        unlocked: [],
        modifiers: {},
        lastCompletedAtMs: null,
    };
}

export function normalizeFactionTechnologyState(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    const completed = normalizeTechnologyIdList(source.completed);
    const progressByTechnologyId = normalizeProgressMap(source.progressByTechnologyId);
    const researching = normalizeResearching(source.researching, completed, progressByTechnologyId);
    const explicitUnlocked = Array.isArray(source.unlocked)
        ? source.unlocked.filter((item) => typeof item === 'string' && item.trim())
        : [];
    const derivedUnlocked = completed.flatMap((id) => TECHNOLOGY_PROFILES[id]?.unlocks ?? []);
    const unlocked = [...new Set([...explicitUnlocked, ...derivedUnlocked])];
    const explicitModifiers = normalizeNumberRecord(source.modifiers);
    const derivedModifiers = completed.reduce(
        (acc, id) => mergeTechnologyModifiers(acc, TECHNOLOGY_PROFILES[id]?.modifiers),
        {},
    );
    const modifiers = Object.keys(explicitModifiers).length > 0
        ? { ...derivedModifiers, ...explicitModifiers }
        : derivedModifiers;

    return {
        completed,
        researching,
        progressByTechnologyId,
        unlocked,
        modifiers,
        lastCompletedAtMs: Number.isFinite(source.lastCompletedAtMs) ? Math.max(0, source.lastCompletedAtMs) : null,
    };
}

export function ensureFactionTechnologyState(faction) {
    if (!faction) {
        return createInitialFactionTechnologyState();
    }

    faction.technology = normalizeFactionTechnologyState(faction.technology);
    return faction.technology;
}

export function getAvailableTechnologyIds(faction, state) {
    return listTechnologyProfiles()
        .filter((profile) => getTechnologyAvailability(faction, profile.id, state).available)
        .map((profile) => profile.id);
}

export function getTechnologyAvailability(faction, technologyId, state) {
    const profile = getTechnologyProfile(technologyId);
    if (!profile) {
        return {
            available: false,
            reason: 'unknown_technology',
            missingPrerequisites: [],
        };
    }

    const technology = readFactionTechnologyState(faction);
    const completed = new Set(technology.completed);
    if (completed.has(profile.id)) {
        return {
            available: false,
            reason: 'completed',
            missingPrerequisites: [],
        };
    }

    if (profile.minimumEraIndex != null && getFactionEraIndex(faction, -1) < profile.minimumEraIndex) {
        return { available: false, reason: 'era_locked', missingPrerequisites: [] };
    }

    const missingPrerequisites = profile.prerequisites.filter((prerequisiteId) => !completed.has(prerequisiteId));
    if (missingPrerequisites.length > 0) {
        return {
            available: false,
            reason: 'missing_prerequisites',
            missingPrerequisites,
        };
    }

    const facilities = getCivicResearchFacilityStatus(state, faction?.id, technologyId);
    if (!facilities.ready) return { available: false, reason: 'missing_facilities',
        missingPrerequisites: [], missingFacilities: facilities.missing };
    return { available: true, reason: 'available', missingPrerequisites: [] };
}

export function selectResearchTechnology(faction, technologyId, options = {}) {
    const profile = getTechnologyProfile(technologyId);
    if (!profile) {
        return {
            ok: false,
            reason: 'unknown_technology',
        };
    }

    const availability = getTechnologyAvailability(faction, technologyId, options.state);
    if (!availability.available) {
        return {
            ok: false,
            reason: availability.reason,
            missingPrerequisites: availability.missingPrerequisites,
            ...(availability.missingFacilities ? { missingFacilities: availability.missingFacilities } : {}),
        };
    }

    const technology = ensureFactionTechnologyState(faction);
    if (technology.researching?.technologyId === technologyId) {
        return { ok: true, profile, researching: { ...technology.researching } };
    }
    const progress = technology.progressByTechnologyId[technologyId] ?? DEFAULT_RESEARCH_PROGRESS;
    technology.researching = {
        technologyId,
        progress,
        cost: profile.cost,
        startedAtMs: Number.isFinite(options.nowMs) ? Math.max(0, options.nowMs) : null,
        lastTickAtMs: null,
    };

    return {
        ok: true,
        profile,
        researching: { ...technology.researching },
    };
}

export function advanceTechnologyResearch(state, options = {}) {
    const nowMs = Number.isFinite(options.nowMs) ? Math.max(0, options.nowMs) : state?.simulationTimeMs ?? 0;
    const tickMs = Number.isFinite(options.tickMs) ? Math.max(1, options.tickMs) : 10000;
    const completedEvents = [];

    Object.values(state?.factions ?? {}).forEach((faction) => {
        const technology = ensureFactionTechnologyState(faction);
        const researching = technology.researching;
        if (!researching?.technologyId) {
            return;
        }

        const profile = TECHNOLOGY_PROFILES[researching.technologyId];
        if (!profile || technology.completed.includes(profile.id)) {
            technology.researching = null;
            return;
        }

        // A saved explicit economy tick may be replayed at Worker startup.
        // The project already received that period's research once.
        const creditedAtMs = Math.max(researching.lastTickAtMs ?? -Infinity, technology.lastCompletedAtMs ?? -Infinity);
        if (Number.isFinite(options.nowMs) && nowMs <= creditedAtMs) return;

        const admission = getTechnologyAvailability(faction, profile.id, state);
        if (!admission.available) {
            technology.researching = { ...researching, phase: 'waiting_prerequisites', lastTickAtMs: nowMs, output: 0 };
            return;
        }
        const output = calculateResearchOutput(state, faction.id);
        const gain = roundNumber(output * (tickMs / 10000));
        const nextProgress = roundNumber((technology.progressByTechnologyId[profile.id] ?? researching.progress ?? 0) + gain);
        technology.progressByTechnologyId[profile.id] = Math.min(profile.cost, nextProgress);
        technology.researching = {
            ...researching,
            progress: technology.progressByTechnologyId[profile.id],
            cost: profile.cost,
            lastTickAtMs: nowMs,
            output,
        };
        delete technology.researching.phase;

        if (technology.progressByTechnologyId[profile.id] >= profile.cost) {
            completeTechnology(faction, profile, nowMs);
            completedEvents.push(createTechnologyCompletedEvent(faction, profile, nowMs, output));
        }
    });

    return {
        events: completedEvents,
    };
}

export function resolveFactionResearchGating(state, factionId, technologyId) {
    const faction = state?.factions?.[factionId];
    const availability = getTechnologyAvailability(faction, technologyId, state);
    if (availability.available) {
        return {
            ok: true,
            code: 'available',
            reason: 'available',
            missingPrerequisites: [],
            missingFacilities: [],
            formattedError: '',
        };
    }
    const missingFacilities = availability.missingFacilities ?? [];
    const missingPrerequisites = availability.missingPrerequisites ?? [];
    const formattedError = missingFacilities.length > 0
        ? formatCivicPrerequisiteError(missingFacilities)
        : availability.reason;
    return {
        ok: false,
        code: availability.reason,
        reason: availability.reason,
        missingPrerequisites,
        missingFacilities,
        formattedError,
    };
}

export function summarizeTechnologyState(factions = {}, state = null) {
    const factionSummaries = Object.values(factions || {}).map((faction) => {
        const technology = readFactionTechnologyState(faction);
        const available = getAvailableTechnologyIds(faction, state);
        const researching = technology.researching
            ? {
                ...technology.researching,
                percent: roundNumber(((technology.researching.progress ?? 0) / Math.max(1, technology.researching.cost ?? 1)) * 100),
            }
            : null;
        const completedByDomain = technology.completed.reduce((acc, id) => {
            const domain = TECHNOLOGY_PROFILES[id]?.domain;
            if (domain) acc[domain] = (acc[domain] ?? 0) + 1;
            return acc;
        }, {});
        const facilityBlocked = state
            ? listTechnologyProfiles()
                .map((profile) => {
                    const availability = getTechnologyAvailability(faction, profile.id, state);
                    return availability.reason === 'missing_facilities'
                        ? {
                            id: profile.id,
                            domain: profile.domain,
                            missingFacilities: availability.missingFacilities ?? [],
                            formattedError: formatCivicPrerequisiteError(availability.missingFacilities ?? []),
                        }
                        : null;
                })
                .filter(Boolean)
            : [];

        return {
            factionId: faction.id,
            completedCount: technology.completed.length,
            completed: technology.completed.slice(0, SUMMARY_LIMIT),
            completedByDomain,
            researching,
            available: available.slice(0, SUMMARY_LIMIT),
            unlocked: technology.unlocked.slice(0, SUMMARY_LIMIT),
            modifiers: { ...technology.modifiers },
            ...(state ? { facilityBlocked } : {}),
        };
    });

    return {
        factionCount: factionSummaries.length,
        researchingCount: factionSummaries.filter((summary) => Boolean(summary.researching)).length,
        completedCount: factionSummaries.reduce((sum, summary) => sum + summary.completedCount, 0),
        factions: factionSummaries,
    };
}

export function getTechnologyProgressView(faction, state) {
    const technology = readFactionTechnologyState(faction);
    const completed = new Set(technology.completed);
    const researchingId = technology.researching?.technologyId ?? null;

    return listTechnologyProfiles().map((profile) => {
        const progress = technology.progressByTechnologyId[profile.id] ?? 0;
        const availability = getTechnologyAvailability(faction, profile.id, state);
        const missingFacilities = availability.missingFacilities ?? [];
        return {
            ...profile,
            available: availability.available,
            availabilityReason: availability.reason,
            missingFacilities,
            formattedMissingFacilities: missingFacilities.length > 0 ? formatCivicPrerequisiteError(missingFacilities) : '',
            completed: completed.has(profile.id),
            researching: researchingId === profile.id,
            waitingPrerequisites: Boolean(researchingId === profile.id && technology.researching?.phase === 'waiting_prerequisites'),
            progress,
            progressPercent: roundNumber((progress / Math.max(1, profile.cost)) * 100),
            missingPrerequisites: profile.prerequisites.filter((technologyId) => !completed.has(technologyId)),
        };
    });
}

function readFactionTechnologyState(faction) {
    return normalizeFactionTechnologyState(faction?.technology);
}

function completeTechnology(faction, profile, nowMs) {
    const technology = ensureFactionTechnologyState(faction);
    if (!technology.completed.includes(profile.id)) {
        technology.completed = [...technology.completed, profile.id];
    }
    technology.progressByTechnologyId[profile.id] = profile.cost;
    technology.unlocked = [...new Set([...technology.unlocked, ...profile.unlocks])];
    technology.modifiers = mergeTechnologyModifiers(technology.modifiers, profile.modifiers);
    technology.researching = null;
    technology.lastCompletedAtMs = nowMs;
    applyTechnologyCompletionEffects(faction, profile);
}

function applyTechnologyCompletionEffects(faction, profile) {
    const modifiers = profile.modifiers ?? {};

    if (Number.isFinite(modifiers.attackBonus)) {
        faction.attack_bonus = roundNumber((faction.attack_bonus ?? 0) + modifiers.attackBonus);
    }

    if (Number.isFinite(modifiers.commandQueueCap)) {
        faction.commandQueueCap = Math.max(1, Math.round((faction.commandQueueCap ?? 4) + modifiers.commandQueueCap));
    }

    if (Number.isFinite(modifiers.commandThroughput)) {
        faction.actionPointCap = Math.max(1, Math.round((faction.actionPointCap ?? 8) + modifiers.commandThroughput));
    }

    if (profile.unlocks?.includes('extra_operation_slot')) {
        faction.operationSlots = Math.max(1, Math.round((faction.operationSlots ?? 2) + 1));
    }

    faction.techLevel = Math.max(faction.techLevel ?? 0, Math.max(1, Math.ceil(profile.tier)));
}

export function calculateResearchOutput(state, factionId) {
    const faction = state?.factions?.[factionId];
    if (!faction) {
        return 0;
    }

    const computeActive = isComputeEraActive(faction);
    const economy = state?.totalWarSandbox?.economy?.byFactionId?.[factionId];
    let serverNodeOutput = 0;
    if (computeActive && state.pixelSandboxEnabled) {
        // Use last cycle's actual powered compute, never the region's design capacity.
        const delivered = Math.max(0, Number(economy?.production?.compute) || 0);
        serverNodeOutput = Math.min(8, Math.pow(delivered / COMPUTE_PER_DATA_CENTER_SLOT, 0.72) * 1.85);
    } else if (computeActive) {
        const totalNodeLevels = Object.values(state?.territories ?? {}).reduce((sum, territory) =>
            sum + (territory.owner === factionId ? (Number(territory.server_node_level) || 0) : 0), 0);
        // Preserve the nonphysical mode's established sublinear node curve.
        serverNodeOutput = totalNodeLevels > 0 ? Math.pow(totalNodeLevels, 0.72) * 1.85 : 0;
    }
    const computeStockpile = economy?.stockpile?.compute ?? 0;
    // 这里必须只读、不能调用 ensureFactionTechnologyState：
    // 该函数会重建并替换 faction.technology，使调用方（advanceTechnologyResearch）
    // 顶部捕获的引用变成孤儿，导致本次研究进度写入被丢弃。科技因此永远无法推进。
    const completedCount = Array.isArray(faction?.technology?.completed) ? faction.technology.completed.length : 0;
    const researchModifier = faction?.technology?.modifiers?.researchOutput ?? 0;
    const computeOutput = computeActive
        ? (state.pixelSandboxEnabled ? 0 : Math.min(8, (Number(faction.computing_power) || 0) / 36))
            + Math.min(6, computeStockpile / 90) : 0;
    const baseOutput = 4.5 + serverNodeOutput + computeOutput + completedCount * 0.4;
    const researchSpeedMult = resolveEconomyModifiers(state, factionId).researchSpeedMult;
    // 芯片、算力与工业/现代电力短缺通过单一真相源拖慢科技研发速度（绝不转为兵员减员）
    const { researchShortageMult } = computeFactionShortageEffects(state, factionId);

    return roundNumber(Math.max(1, baseOutput * (1 + researchModifier) * researchSpeedMult * researchShortageMult));
}

function mergeTechnologyModifiers(left = {}, right = {}) {
    const merged = { ...left };
    Object.entries(right || {}).forEach(([key, value]) => {
        if (Number.isFinite(value)) {
            merged[key] = roundNumber((merged[key] ?? 0) + value);
        }
    });
    return merged;
}

function createTechnologyCompletedEvent(faction, profile, nowMs, output) {
    return {
        id: `technology:completed:${faction.id}:${profile.id}:${Math.round(nowMs)}`,
        type: 'technology_completed',
        factionId: faction.id,
        technologyId: profile.id,
        domain: profile.domain,
        tier: profile.tier,
        unlocks: [...profile.unlocks],
        occurredAtMs: nowMs,
        researchOutput: output,
        message: `${faction.name ?? faction.id} completed ${profile.id}.`,
    };
}

function normalizeResearching(input, completed = [], progressByTechnologyId = {}) {
    if (!input?.technologyId || completed.includes(input.technologyId) || !isKnownTechnologyId(input.technologyId)) {
        return null;
    }

    const profile = TECHNOLOGY_PROFILES[input.technologyId];
    const progress = Math.max(0, Number(progressByTechnologyId[input.technologyId] ?? input.progress) || 0);
    return {
        technologyId: input.technologyId,
        progress: Math.min(profile.cost, roundNumber(progress)),
        cost: profile.cost,
        startedAtMs: Number.isFinite(input.startedAtMs) ? Math.max(0, input.startedAtMs) : null,
        lastTickAtMs: Number.isFinite(input.lastTickAtMs) ? Math.max(0, input.lastTickAtMs) : null,
        ...(input.phase === 'waiting_prerequisites' ? { phase: input.phase } : {}),
        output: Number.isFinite(input.output) ? Math.max(0, roundNumber(input.output)) : null,
    };
}

function normalizeTechnologyIdList(input) {
    if (!Array.isArray(input)) {
        return [];
    }

    return [...new Set(input.filter((technologyId) => isKnownTechnologyId(technologyId)))];
}

function normalizeProgressMap(input = {}) {
    return Object.entries(input && typeof input === 'object' ? input : {}).reduce((acc, [technologyId, progress]) => {
        if (isKnownTechnologyId(technologyId)) {
            acc[technologyId] = Math.max(0, roundNumber(Number(progress) || 0));
        }
        return acc;
    }, {});
}

function normalizeNumberRecord(input = {}) {
    return Object.entries(input && typeof input === 'object' ? input : {}).reduce((acc, [key, value]) => {
        if (Number.isFinite(Number(value))) {
            acc[key] = roundNumber(Number(value));
        }
        return acc;
    }, {});
}

function roundNumber(value) {
    const factor = 10 ** OUTPUT_DIGITS;
    return Math.round((Number(value) || 0) * factor) / factor;
}
