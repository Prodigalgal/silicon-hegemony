import { normalizeAllowedTerritoryIds } from './sandboxVisuals/sandboxDescriptorGeometry.js';
import {
    DEFAULT_COMBAT_EFFECT_RADIUS,
    DEFAULT_CONSTRUCTION_SITE_RADIUS,
    DEFAULT_ENTITY_RADIUS,
    DEFAULT_MARCH_TRAIL_RADIUS,
    DEFAULT_MISSION_RADIUS,
} from './sandboxVisuals/sandboxDescriptorSettings.js';
import { buildEntityActionDescriptors, buildEntityDescriptors } from './sandboxVisuals/sandboxEntityDescriptors.js';
import {
    buildConstructionSiteDescriptors,
    buildMarchTrailDescriptors,
    buildMarchTrailDescriptorsDirect,
    buildMissionDescriptors,
} from './sandboxVisuals/sandboxMissionDescriptors.js';
import { buildCombatEffectDescriptors } from './sandboxVisuals/sandboxCombatEffects.js';
import { buildVisualEntityDescriptors } from './sandboxVisuals/sandboxVisualEntities.js';

export const TOTAL_WAR_DESCRIPTOR_VERSION = 3;

export function buildTotalWarSandboxDescriptors(totalWarSandboxState, territories = {}, factions = {}, territoryCatalog = {}, options = {}) {
    const definitionsById = territoryCatalog?.definitionsById || {};
    const allowedTerritoryIds = normalizeAllowedTerritoryIds(options.allowedTerritoryIds);
    const entityRadius = Number.isFinite(options.entityRadius) ? options.entityRadius : DEFAULT_ENTITY_RADIUS;
    const missionRadius = Number.isFinite(options.missionRadius) ? options.missionRadius : DEFAULT_MISSION_RADIUS;
    const combatEffectRadius = Number.isFinite(options.combatEffectRadius) ? options.combatEffectRadius : DEFAULT_COMBAT_EFFECT_RADIUS;
    const marchTrailRadius = Number.isFinite(options.marchTrailRadius) ? options.marchTrailRadius : DEFAULT_MARCH_TRAIL_RADIUS;
    const constructionSiteRadius = Number.isFinite(options.constructionSiteRadius)
        ? options.constructionSiteRadius
        : DEFAULT_CONSTRUCTION_SITE_RADIUS;
    // `entityDescriptors` 只有 V2 与 legacy 地球仪地图读取；V3 只用 marchTrail，
    // 因此调用方可传 `skipEntityDescriptors: true` 走直出路径，
    // 省掉 1.8 万个描述符对象的分配、位置数学与排序（实测 32.9ms → 6.9ms）。
    const skipEntityDescriptors = options.skipEntityDescriptors === true;
    const entityDescriptors = skipEntityDescriptors
        ? []
        : buildEntityDescriptors(
            totalWarSandboxState,
            territories,
            factions,
            definitionsById,
            { allowedTerritoryIds, radius: entityRadius },
        );
    const missionDescriptors = buildMissionDescriptors(
        totalWarSandboxState,
        territories,
        factions,
        definitionsById,
        { allowedTerritoryIds, radius: missionRadius },
    );
    const combatEffectDescriptors = buildCombatEffectDescriptors(
        totalWarSandboxState,
        territories,
        factions,
        definitionsById,
        {
            allowedTerritoryIds,
            maxEffects: options.maxCombatEffects,
            radius: combatEffectRadius,
        },
    );
    const marchTrailDescriptors = skipEntityDescriptors
        ? buildMarchTrailDescriptorsDirect(
            totalWarSandboxState,
            territories,
            factions,
            definitionsById,
            { allowedTerritoryIds, entityRadius, radius: marchTrailRadius },
        )
        : buildMarchTrailDescriptors(
            entityDescriptors,
            factions,
            { radius: marchTrailRadius },
        );
    const constructionSiteDescriptors = buildConstructionSiteDescriptors(
        totalWarSandboxState,
        territories,
        factions,
        definitionsById,
        {
            allowedTerritoryIds,
            radius: constructionSiteRadius,
        },
    );
    const entityActionDescriptors = buildEntityActionDescriptors(
        totalWarSandboxState,
        territories,
        definitionsById,
        {
            allowedTerritoryIds,
            radius: entityRadius,
        },
    );
    const visualEntityDescriptors = buildVisualEntityDescriptors(
        totalWarSandboxState,
        territories,
        definitionsById,
        {
            allowedTerritoryIds,
            radius: entityRadius,
        },
    );

    return {
        descriptorVersion: TOTAL_WAR_DESCRIPTOR_VERSION,
        combatEffectDescriptors,
        constructionSiteDescriptors,
        entityActionDescriptors,
        entityDescriptors,
        marchTrailDescriptors,
        missionDescriptors,
        visualEntityDescriptors,
    };
}
