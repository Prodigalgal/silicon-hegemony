import { isRetiredGroundFormation } from '../game/formations/pixelFormationRules.js';
import { querySovereigntyAtPlane } from '../game/sovereignty/sovereigntyField.js';

export function buildMcpFactionAssets(state, factionId, board) {
    const assets = [];
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (site?.ownerFactionId !== factionId) continue;
        const { id, kind, name, regionId, status, hp, maxHp, level } = site;
        assets.push({ type: 'site', id, kind, name, regionId, status, hp, maxHp, level });
    }
    const { settlements, missions, entities } = state.totalWarSandbox ?? {};
    for (const id of settlements?.byFactionId?.[factionId] ?? []) {
        const city = settlements.byId[id];
        if (!city || city.factionId !== factionId || state.territories?.[city.territoryId]?.owner !== factionId) continue;
        assets.push({ type: 'settlement', id, name: city.name, regionId: city.territoryId, stock: city.storage });
    }
    for (const corps of board.pixelSandbox?.ownCorps ?? []) {
        const { corpsId, name, state: status, order, units, ammoPct, pos } = corps;
        const regionId = pos ? querySovereigntyAtPlane(state, pos[0], pos[1]).regionId : null;
        assets.push({ type: 'corps', id: String(corpsId), name, status, regionId, order, units, ammoPct });
    }
    for (const convoy of board.pixelSandbox?.ownConvoys ?? []) {
        assets.push({ ...convoy, type: 'convoy', id: String(convoy.id), regionId: convoy.shipment?.targetTerritory ?? null });
    }
    for (const entityId of entities?.byFactionId?.[factionId] ?? []) {
        const entity = entities.byId[entityId];
        if (!entity || entity.factionId !== factionId || (state.pixelSandboxEnabled && isRetiredGroundFormation(entity))) continue;
        const { id, type: kind, name, state: status, territoryId: regionId, supply } = entity;
        assets.push({ type: 'entity', id, name, status, regionId, kind, supply });
    }
    for (const missionId of missions?.byFactionId?.[factionId] ?? []) {
        const mission = missions.byId[missionId];
        if (!mission || mission.factionId !== factionId) continue;
        const { id, status, targetTerritoryId } = mission;
        assets.push({ type: 'mission', id, status, kind: mission.type, regionId: targetTerritoryId });
    }
    return assets;
}
