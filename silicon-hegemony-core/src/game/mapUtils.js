/**
 * @file mapUtils.js
 * @description 提供基于全球国家目录的地理与玩法辅助函数。
 */

import { TERRAIN_TYPES, getTerrainProfile } from './constants.js';
import { requireTerritoryCatalog } from './territoryCatalog.js';

export function getAllTerritories() {
    return requireTerritoryCatalog().allTerritoryIds;
}

export function getConnectedTerritories() {
    return requireTerritoryCatalog().connectedTerritoryIds;
}

export function getTerritoryDefinition(territoryId) {
    return requireTerritoryCatalog().definitionsById[territoryId] || null;
}

export function getAdjacentTerritories(territoryId) {
    return requireTerritoryCatalog().adjacencyById[territoryId] || [];
}

export function getFocusedTheaterTerritorySet(state) {
    const ids = state.mapDisplayTerritoryIds;
    if (state.startView?.scope !== 'COUNTRY' || !Array.isArray(ids) || ids.length === 0) return null;
    return ids.length < Object.keys(state.territories ?? {}).length ? new Set(ids) : null;
}

export function getTerritoryTerrain(territoryId) {
    const typeKey = getTerritoryDefinition(territoryId)?.terrain || 'PLAINS';
    return getTerrainProfile(typeKey) || TERRAIN_TYPES.PLAINS;
}

export function getTerritoryDisplayName(territoryId) {
    return getTerritoryDefinition(territoryId)?.name || territoryId;
}

export function getCountryNames() {
    const { definitionsById } = requireTerritoryCatalog();
    const countryNames = Object.values(definitionsById)
        .map((definition) => definition?.countryName)
        .filter(Boolean);

    return [...new Set(countryNames)].sort((a, b) => a.localeCompare(b));
}

export function getTerritoriesByCountry(countryName) {
    if (!countryName) {
        return [];
    }

    const { allTerritoryIds, definitionsById } = requireTerritoryCatalog();

    return allTerritoryIds.filter((territoryId) => definitionsById[territoryId]?.countryName === countryName);
}

export function getCountryNameForTerritory(territoryId) {
    return getTerritoryDefinition(territoryId)?.countryName || '';
}

export function getCountryViewCenter(countryName) {
    const territoryIds = getTerritoriesByCountry(countryName);
    if (territoryIds.length === 0) {
        return null;
    }

    let x = 0;
    let y = 0;
    let z = 0;
    let totalWeight = 0;

    territoryIds.forEach((territoryId) => {
        const definition = getTerritoryDefinition(territoryId);
        if (!definition || !Number.isFinite(definition.longitude) || !Number.isFinite(definition.latitude)) {
            return;
        }

        const weight = Math.max(1, definition.area || 1);
        const longitude = definition.longitude * Math.PI / 180;
        const latitude = definition.latitude * Math.PI / 180;
        const cosLatitude = Math.cos(latitude);

        x += Math.cos(longitude) * cosLatitude * weight;
        y += Math.sin(longitude) * cosLatitude * weight;
        z += Math.sin(latitude) * weight;
        totalWeight += weight;
    });

    if (totalWeight <= 0) {
        return null;
    }

    const longitude = Math.atan2(y / totalWeight, x / totalWeight) * 180 / Math.PI;
    const hypotenuse = Math.hypot(x / totalWeight, y / totalWeight);
    const latitude = Math.atan2(z / totalWeight, hypotenuse) * 180 / Math.PI;

    return {
        countryName,
        latitude,
        longitude,
        territoryIds,
    };
}

export function getCountrySelectionOptions() {
    return buildCountrySelectionOptionsFromCatalog(requireTerritoryCatalog());
}

export function buildCountrySelectionOptionsFromCatalog(catalog) {
    const definitionsById = catalog?.definitionsById || {};
    const countryNames = Object.values(definitionsById)
        .map((definition) => definition?.countryName)
        .filter(Boolean);

    return [...new Set(countryNames)].sort((a, b) => a.localeCompare(b)).map((countryName) => ({
        countryName,
        label: countryName,
        territoryCount: Object.values(definitionsById).filter((definition) => definition?.countryName === countryName).length,
    }));
}

export function getTerritorySelectionOptions() {
    return buildTerritorySelectionOptionsFromCatalog(requireTerritoryCatalog());
}

export function buildTerritorySelectionOptionsFromCatalog(catalog) {
    const allTerritoryIds = catalog?.allTerritoryIds || [];
    const definitionsById = catalog?.definitionsById || {};

    return allTerritoryIds
        .map((territoryId) => {
            const definition = definitionsById[territoryId] || {};
            const countryName = definition.countryName || 'Unknown';
            const regionName = definition.regionName || definition.name || territoryId;

            return {
                territoryId,
                countryName,
                regionName,
                label: countryName && countryName !== regionName
                    ? `${regionName}, ${countryName}`
                    : regionName,
            };
        })
        .sort((left, right) => (
            left.countryName.localeCompare(right.countryName)
            || left.regionName.localeCompare(right.regionName)
            || left.territoryId.localeCompare(right.territoryId)
        ));
}

export function getAdjacencySnapshot(territoryIds = null) {
    const { adjacencyById, allTerritoryIds } = requireTerritoryCatalog();
    const targetIds = territoryIds ? [...territoryIds] : allTerritoryIds;
    const targetSet = new Set(targetIds);

    return Object.fromEntries(
        targetIds.map((territoryId) => [
            territoryId,
            (adjacencyById[territoryId] || []).filter((neighborId) => targetSet.has(neighborId)),
        ]),
    );
}

export function findFriendlyLandPath(
    startTerritoryId,
    endTerritoryId,
    factionId,
    territories,
    adjacencyById = null,
    options = {},
) {
    if (!startTerritoryId || !endTerritoryId || !factionId || !territories) return null;

    const { allowStrandedStart = false, campaignMap = null, alliedFactionIds = null } = options;
    const allowedOwnerSet = new Set([factionId]);
    if (alliedFactionIds) {
        for (const aid of alliedFactionIds) {
            if (aid) allowedOwnerSet.add(aid);
        }
    }
    const hasAccess = (territory) => {
        if (!territory) return false;
        if (allowedOwnerSet.has(territory.owner)) return true;
        const partition = territory.partitionByFactionId;
        if (partition && typeof partition === 'object') {
            for (const fid of allowedOwnerSet) {
                if (Number(partition[fid]) > 0.01) return true;
            }
        }
        return false;
    };
    const startTerritory = territories[startTerritoryId];
    const endTerritory = territories[endTerritoryId];
    if (!startTerritory || !endTerritory) return null;
    if (!hasAccess(endTerritory)) return null;
    if (!hasAccess(startTerritory) && !allowStrandedStart) return null;
    if (startTerritoryId === endTerritoryId) return [startTerritoryId];

    const railPairSet = Array.isArray(campaignMap?.railPairKeys) && campaignMap.railPairKeys.length > 0
        ? new Set(campaignMap.railPairKeys)
        : null;
    const regionsById = campaignMap?.regionsById || null;
    const edgeWeight = (fromId, toId) => {
        let cost = 1.0;
        if (railPairSet) {
            const pairKey = fromId < toId ? `${fromId}|${toId}` : `${toId}|${fromId}`;
            if (railPairSet.has(pairKey)) cost -= 0.06;
        }
        if (regionsById?.[fromId] && regionsById?.[toId]) {
            const dx = (regionsById[toId].planeX ?? 0) - (regionsById[fromId].planeX ?? 0);
            const dy = (regionsById[toId].planeY ?? 0) - (regionsById[fromId].planeY ?? 0);
            cost += Math.min(0.05, Math.hypot(dx, dy) * 0.08);
        }
        return cost;
    };

    // Dijkstra：以最少经过地块数为主权重（每步约 1.0），以铁路与几何直线距离作细微打破平局权重，
    // 严格只穿越 owner === factionId 的友方地块，彻底绕开一切敌占区与中立阻隔地块。
    const distById = new Map([[startTerritoryId, 0]]);
    const prevById = new Map();
    const visited = new Set();
    const open = [startTerritoryId];

    while (open.length > 0) {
        let bestIdx = 0;
        let bestDist = distById.get(open[0]);
        for (let i = 1; i < open.length; i += 1) {
            const d = distById.get(open[i]);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        const currentId = open.splice(bestIdx, 1)[0];
        if (visited.has(currentId)) continue;
        visited.add(currentId);

        if (currentId === endTerritoryId) {
            const path = [];
            let cur = endTerritoryId;
            while (cur) {
                path.push(cur);
                cur = prevById.get(cur) || null;
            }
            path.reverse();
            return path;
        }

        const neighbors = adjacencyById
            ? (adjacencyById[currentId] || [])
            : getAdjacentTerritories(currentId);

        for (const neighborId of neighbors) {
            if (visited.has(neighborId)) continue;
            const neighborTerritory = territories[neighborId];
            if (!neighborTerritory || !hasAccess(neighborTerritory)) {
                continue;
            }
            const nextDist = bestDist + edgeWeight(currentId, neighborId);
            const oldDist = distById.get(neighborId);
            if (oldDist === undefined || nextDist < oldDist - 1e-9) {
                distById.set(neighborId, nextDist);
                prevById.set(neighborId, currentId);
                open.push(neighborId);
            }
        }
    }

    return null;
}

export function hasSupplyLine(startTerritoryId, endTerritoryId, factionId, territories, adjacencyById = null, options = {}) {
    return Boolean(findFriendlyLandPath(startTerritoryId, endTerritoryId, factionId, territories, adjacencyById, options));
}

export const DEFAULT_VISIBILITY_HOPS = 3;

export function getTerritoryVisibilityDistances(factionId, territories, { maxHops = DEFAULT_VISIBILITY_HOPS } = {}) {
    const distances = new Map();
    const queue = [];
    const safeMaxHops = Math.max(0, Math.floor(Number.isFinite(maxHops) ? maxHops : DEFAULT_VISIBILITY_HOPS));

    Object.values(territories || {}).forEach((territory) => {
        if (
            territory?.id
            && (
                territory.owner === factionId
                || Number(territory.partitionByFactionId?.[factionId]) > 0.01
            )
        ) {
            distances.set(territory.id, 0);
            queue.push(territory.id);
        }
    });

    let head = 0;
    while (head < queue.length) {
        const currentId = queue[head];
        head += 1;
        const dist = distances.get(currentId);
        if (dist >= safeMaxHops) {
            continue;
        }
        const neighbors = getAdjacentTerritories(currentId);
        for (const neighborId of neighbors) {
            if (!neighborId || distances.has(neighborId)) {
                continue;
            }
            if (territories && !Object.hasOwn(territories, neighborId)) {
                continue;
            }
            distances.set(neighborId, dist + 1);
            queue.push(neighborId);
        }
    }

    return distances;
}

export function getVisibleTerritoryIds(factionId, territories, scoutedTerritories = [], options = {}) {
    const distances = getTerritoryVisibilityDistances(factionId, territories, options);
    const visibleIds = new Set(distances.keys());

    if (Array.isArray(scoutedTerritories)) {
        scoutedTerritories.forEach((territoryId) => {
            if (territoryId) {
                visibleIds.add(territoryId);
            }
        });
    }

    return visibleIds;
}

export function isWinterAffectedTerritory(territory, season) {
    const latitude = territory?.latitude ?? getTerritoryDefinition(territory?.id)?.latitude ?? 0;

    if (latitude >= 35) {
        return season === 3;
    }

    if (latitude <= -35) {
        return season === 1;
    }

    return false;
}
