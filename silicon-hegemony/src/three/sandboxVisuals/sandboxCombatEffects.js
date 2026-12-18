import { COMBAT_EVENT_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { DEFAULT_COMBAT_EFFECT_LIMIT, compareDescriptorId } from './sandboxDescriptorSettings.js';
import {
    isTerritoryAllowed,
    normalizeCombatEffectColor,
    resolveEntityPosition,
    resolveTerritoryPosition,
} from './sandboxDescriptorGeometry.js';

const COMBAT_EFFECT_CONFIG = Object.freeze({
    [COMBAT_EVENT_TYPES.SHOT_FIRED]: {
        color: '#ffd166',
        durationMs: 620,
        effectCode: 0,
        effectKind: 'projectile',
        pathStyle: 'solid',
        pulsePixelSize: 34,
        targetEffect: 'muzzle',
    },
    [COMBAT_EVENT_TYPES.HIT]: {
        color: '#ff4d6d',
        durationMs: 760,
        effectCode: 0,
        effectKind: 'impact',
        pathStyle: 'solid',
        pulsePixelSize: 46,
        targetEffect: 'impact',
    },
    [COMBAT_EVENT_TYPES.MISS]: {
        color: '#b8c7e0',
        durationMs: 540,
        effectCode: 1,
        effectKind: 'miss',
        pathStyle: 'dashed',
        pulsePixelSize: 32,
        targetEffect: 'scatter',
    },
    [COMBAT_EVENT_TYPES.OUT_OF_RANGE]: {
        color: '#8bd3ff',
        durationMs: 520,
        effectCode: 1,
        effectKind: 'out_of_range',
        pathStyle: 'dashed',
        pulsePixelSize: 30,
        targetEffect: 'range',
    },
    [COMBAT_EVENT_TYPES.ENTITY_DESTROYED]: {
        color: '#ff7a45',
        durationMs: 900,
        effectCode: 0,
        effectKind: 'destroyed',
        pathStyle: 'none',
        pulsePixelSize: 58,
        targetEffect: 'blast',
    },
    [COMBAT_EVENT_TYPES.BUILDING_DAMAGED]: {
        color: '#ffd166',
        durationMs: 820,
        effectCode: 4,
        effectKind: 'building_damaged',
        pathStyle: 'none',
        pulsePixelSize: 52,
        targetEffect: 'construct',
    },
    [COMBAT_EVENT_TYPES.MISSILE_LAUNCHED]: {
        color: '#ffcf66',
        durationMs: 1200,
        effectCode: 0,
        effectKind: 'missile_launch',
        pathStyle: 'solid',
        pulsePixelSize: 42,
        targetEffect: 'muzzle',
    },
    [COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED]: {
        color: '#8bd3ff',
        durationMs: 1200,
        effectCode: 1,
        effectKind: 'missile_intercept',
        pathStyle: 'dashed',
        pulsePixelSize: 50,
        targetEffect: 'intercept',
    },
    [COMBAT_EVENT_TYPES.STRATEGIC_IMPACT]: {
        color: '#ff4d6d',
        durationMs: 1400,
        effectCode: 0,
        effectKind: 'strategic_impact',
        pathStyle: 'solid',
        pulsePixelSize: 68,
        targetEffect: 'blast',
    },
    [COMBAT_EVENT_TYPES.RETREAT]: {
        color: '#9d7cff',
        durationMs: 980,
        effectCode: 3,
        effectKind: 'retreat',
        pathStyle: 'dashed',
        pulsePixelSize: 44,
        targetEffect: 'withdraw',
    },
    [COMBAT_EVENT_TYPES.OCCUPATION_CHANGED]: {
        color: '#5cffc8',
        durationMs: 980,
        effectCode: 5,
        effectKind: 'occupation',
        pathStyle: 'none',
        pulsePixelSize: 54,
        targetEffect: 'claim',
    },
});

export function buildCombatEffectDescriptors(totalWarSandboxState, territories, factions, definitionsById, options) {
    const events = Array.isArray(totalWarSandboxState?.combatEvents?.recent)
        ? totalWarSandboxState.combatEvents.recent
        : [];
    const entitiesById = totalWarSandboxState?.entities?.byId || {};
    const maxEffects = Number.isFinite(options.maxEffects)
        ? Math.max(0, Math.floor(options.maxEffects))
        : DEFAULT_COMBAT_EFFECT_LIMIT;

    return events
        .slice(0, maxEffects)
        .map((event, index) => {
            if (!event?.id || !isTerritoryAllowed(event.territoryId, options.allowedTerritoryIds)) {
                return null;
            }

            const config = COMBAT_EFFECT_CONFIG[event.type];
            if (!config) {
                return null;
            }

            const targetPosition = resolveCombatEventTargetPosition(event, entitiesById, territories, definitionsById, options.radius);
            if (!targetPosition) {
                return null;
            }

            const fromPosition = resolveCombatEventSourcePosition(event, entitiesById, territories, definitionsById, options.radius);
            const hasPath = Boolean(fromPosition && config.pathStyle !== 'none');
            const pathPositions = hasPath
                ? new Float32Array([
                    fromPosition[0],
                    fromPosition[1],
                    fromPosition[2],
                    targetPosition[0],
                    targetPosition[1],
                    targetPosition[2],
                ])
                : null;

            return {
                color: normalizeCombatEffectColor(config.color, factions?.[event.factionId]?.color),
                combatEventType: event.type,
                damage: Number.isFinite(event.damage) ? event.damage : 0,
                durationMs: config.durationMs,
                effectCode: config.effectCode,
                effectKind: config.effectKind,
                factionId: event.factionId || null,
                fromPosition,
                id: event.id,
                occurredAtMs: Number.isFinite(event.occurredAtMs) ? event.occurredAtMs : null,
                pathPositions,
                pathStyle: hasPath ? config.pathStyle : 'none',
                pulsePixelSize: config.pulsePixelSize,
                targetEffect: config.targetEffect,
                targetEntityId: event.targetEntityId || null,
                targetPosition,
                territoryId: event.territoryId,
                zIndex: events.length - index,
            };
        })
        .filter(Boolean)
        .sort((left, right) => (
            (left.occurredAtMs ?? 0) - (right.occurredAtMs ?? 0)
            || compareDescriptorId(left.id, right.id)
        ));
}

export function resolveCombatEventTargetPosition(event, entitiesById, territories, definitionsById, radius) {
    const targetEntity = entitiesById?.[event.targetEntityId];
    if (targetEntity) {
        const position = resolveEntityPosition(targetEntity, territories, definitionsById, radius);
        if (position) {
            return position;
        }
    }

    return resolveTerritoryPosition(event.territoryId, territories, definitionsById, radius);
}

function resolveCombatEventSourcePosition(event, entitiesById, territories, definitionsById, radius) {
    const sourceEntityId = Array.isArray(event.sourceEntityIds) ? event.sourceEntityIds[0] : null;
    const sourceEntity = entitiesById?.[sourceEntityId];
    if (sourceEntity) {
        const position = resolveEntityPosition(sourceEntity, territories, definitionsById, radius);
        if (position) {
            return position;
        }
    }

    return null;
}
