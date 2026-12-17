import { markPendingRenderEntityDelta } from '../engine/renderDeltaTracker.js';
import { getStrategicLauncherStockpile, STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE } from './strategicCoverage.js';
import { BUILDING_ENTITY_TYPES, ENTITY_STATES, createWorldEntity, updateWorldEntityInIndexes } from './totalWarSandboxSchema.js';

const SILO = BUILDING_ENTITY_TYPES.MISSILE_SILO;

function isOperational(site, factionId) {
    return site?.kind === SILO && site.ownerFactionId === factionId && Boolean(factionId)
        && site.status !== 'constructing' && site.status !== 'ruined' && (site.hp ?? 1) > 0;
}

function replaceLauncher(state, previous, next) {
    const sandbox = state.totalWarSandbox;
    // 建筑可能在未预克隆实体索引的仿真帧完工或受击。
    const entities = {
        byId: { ...sandbox.entities.byId },
        byTerritoryId: { ...sandbox.entities.byTerritoryId },
        byFactionId: { ...sandbox.entities.byFactionId },
    };
    updateWorldEntityInIndexes(entities, previous, next);
    state.totalWarSandbox = Object.isFrozen(sandbox) ? { ...sandbox, entities } : sandbox;
    state.totalWarSandbox.entities = entities;
    const render = sandbox.render;
    if (!Object.isFrozen(render?._pendingEntityIds)) markPendingRenderEntityDelta(render, (next ?? previous).id);
}

export function syncWorldSiteMissileLauncher(state, site, territoryId = site?.regionId, { fullySupplied = false } = {}) {
    const byId = state?.totalWarSandbox?.entities?.byId;
    if (!state?.pixelSandboxEnabled || Object.isFrozen(state) || !byId || site?.kind !== SILO || !territoryId) return;

    const physicalId = `facility_site:${site.id}`;
    const legacy = byId[`facility_anchor:${territoryId}:${SILO}`];
    const legacyMatches = legacy?.metadata?.worldSiteId === site.id;
    const canMigrateLegacy = legacy && !legacy.metadata?.worldSiteId && legacy.factionId === site.ownerFactionId;
    const existing = byId[physicalId] ?? (legacyMatches || canMigrateLegacy ? legacy : null);
    const owner = site.ownerFactionId;
    const operational = isOperational(site, owner);
    if (!operational && !existing) return;

    const sameOwner = Boolean(existing && owner && existing.factionId === owner);
    const destroyed = site.status === 'ruined' || !owner;
    const missionId = operational && sameOwner ? existing.missionId : null;
    const status = destroyed ? ENTITY_STATES.DEAD : (operational ? (missionId ? existing.state : ENTITY_STATES.IDLE) : ENTITY_STATES.DISABLED);
    const level = Number(site.level) || 1;
    const currentStock = sameOwner && !destroyed ? getStrategicLauncherStockpile(existing) : 0;
    const stock = fullySupplied && operational
        ? Math.max(currentStock, STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE * level) : currentStock;
    const maxHp = site.maxHp ?? 440;
    const hp = destroyed ? 0 : (site.hp ?? maxHp);
    if (existing?.metadata?.worldSiteId === site.id && existing.state === status && existing.hp === hp
        && existing.maxHp === maxHp && existing.territoryId === territoryId && (!owner || sameOwner) && existing.missionId === missionId
        && existing.metadata.facilityLevel === level && stock === currentStock) return;

    const territory = state.territories?.[territoryId];
    const launcher = createWorldEntity({
        id: existing?.id ?? physicalId,
        type: SILO,
        factionId: owner ?? existing?.factionId,
        territoryId,
        hp,
        maxHp,
        state: status,
        missionId,
        position: existing?.position ?? { longitude: territory?.longitude ?? 0, latitude: territory?.latitude ?? 0 },
        createdAtMs: existing?.createdAtMs ?? site.builtAtMs ?? 0,
        metadata: {
            ...(sameOwner && !destroyed ? existing.metadata : {}),
            isFacilityAnchor: true,
            worldSiteId: site.id,
            facilityKey: 'missileSilo',
            facilityLevel: level,
            representedCount: level,
            missileStockpile: stock,
        },
    });
    launcher.spatial = { planeX: site.planeX, planeY: site.planeY };
    replaceLauncher(state, existing, launcher);
}

export function reconcileWorldSiteMissileLaunchers(state) {
    if (!state?.pixelSandboxEnabled || !state.worldSites?.byId || Object.isFrozen(state)) return;
    const sites = state.worldSites.byId;
    for (const site of Object.values(sites)) {
        if (site?.kind === SILO) syncWorldSiteMissileLauncher(state, site);
    }
    for (const entity of Object.values(state.totalWarSandbox?.entities?.byId ?? {})) {
        if (entity?.type === SILO && entity.metadata?.isFacilityAnchor && !sites[entity.metadata.worldSiteId]) {
            replaceLauncher(state, entity, null);
        }
    }
}

export function isStrategicLauncherOperational(state, entity) {
    if (!entity || entity.state === ENTITY_STATES.DEAD || entity.state === ENTITY_STATES.DISABLED || (entity.hp ?? 1) <= 0) return false;
    if (entity.metadata?.worldSiteId) {
        return isOperational(state.worldSites?.byId?.[entity.metadata.worldSiteId], entity.factionId);
    }
    return !state.pixelSandboxEnabled || entity.type !== SILO;
}
