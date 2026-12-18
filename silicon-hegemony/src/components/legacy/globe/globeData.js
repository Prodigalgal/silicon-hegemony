import { ACTIVE_TOTAL_WAR_MISSION_STATUSES } from './globeSettings.js';

export function summarizeScreenIconProjection(icons) {
    return (icons || []).reduce(
        (summary, icon) => {
            if (!Number.isFinite(icon?.anchorDelta)) {
                return summary;
            }

            return {
                maxAnchorDelta: Math.max(summary.maxAnchorDelta, icon.anchorDelta),
                sampleCount: summary.sampleCount + 1,
            };
        },
        { maxAnchorDelta: 0, sampleCount: 0 },
    );
}

export function summarizeTotalWarEntityGlyphs(totalWarSandbox) {
    const entities = Object.values(totalWarSandbox?.entities?.byId || {});
    return entities.reduce(
        (summary, entity) => {
            if (!entity || entity.state === 'dead') {
                return summary;
            }

            const next = {
                ...summary,
                total: summary.total + 1,
            };
            if (entity.category === 'unit') {
                next.units += 1;
            } else if (entity.category === 'vehicle') {
                next.vehicles += 1;
            } else if (entity.category === 'building') {
                next.buildings += 1;
            } else {
                next.unknown += 1;
            }

            if (entity.missionId) {
                next.withMission += 1;
            }
            if (entity.state === 'moving') {
                next.moving += 1;
            } else if (entity.state === 'attacking') {
                next.attacking += 1;
            } else if (entity.state === 'building') {
                next.constructing += 1;
            } else if (entity.state === 'disabled') {
                next.disabled += 1;
            }

            const hpRatio = entity.maxHp > 0 ? Math.max(0, Math.min(1, entity.hp / entity.maxHp)) : 1;
            if (hpRatio < 1) {
                next.damaged += 1;
            }
            if (hpRatio > 0 && hpRatio <= 0.35) {
                next.lowHp += 1;
            }

            return next;
        },
        {
            attacking: 0,
            buildings: 0,
            constructing: 0,
            damaged: 0,
            disabled: 0,
            lowHp: 0,
            moving: 0,
            total: 0,
            units: 0,
            unknown: 0,
            vehicles: 0,
            withMission: 0,
        },
    );
}

export function summarizeTotalWarMarchTrailCount(totalWarSandbox) {
    const entities = Object.values(totalWarSandbox?.entities?.byId || {});
    const missionsById = totalWarSandbox?.missions?.byId || {};
    return entities.reduce((count, entity) => {
        if (!entity?.missionId || entity.state === 'dead') {
            return count;
        }

        const mission = missionsById[entity.missionId];
        if (!mission || !ACTIVE_TOTAL_WAR_MISSION_STATUSES.has(mission.status) || !mission.targetTerritoryId) {
            return count;
        }

        return count + 1;
    }, 0);
}

export function summarizeTotalWarConstructionSites(totalWarSandbox) {
    const missions = Object.values(totalWarSandbox?.missions?.byId || {});
    return missions.reduce(
        (summary, mission) => {
            if (
                !mission
                || mission.type !== 'CONSTRUCT_BUILDING'
                || !ACTIVE_TOTAL_WAR_MISSION_STATUSES.has(mission.status)
            ) {
                return summary;
            }

            const next = {
                ...summary,
                total: summary.total + 1,
            };
            const buildingType = String(mission.metadata?.buildingType || 'unknown');
            next.byType = {
                ...summary.byType,
                [buildingType]: (summary.byType[buildingType] || 0) + 1,
            };
            if (mission.status === 'running') {
                next.running += 1;
            } else if (mission.status === 'preparing') {
                next.preparing += 1;
            }
            next.maxProgress = Math.max(
                summary.maxProgress,
                Number.isFinite(mission.progress) ? Math.max(0, Math.min(1, mission.progress)) : 0,
            );

            return next;
        },
        {
            byType: {},
            maxProgress: 0,
            preparing: 0,
            running: 0,
            total: 0,
        },
    );
}

export function buildTerritoryAnchorMap(territoryIds = [], positions = []) {
    const anchorsById = new Map();
    territoryIds.forEach((territoryId, index) => {
        const offset = index * 3;
        const x = positions[offset];
        const y = positions[offset + 1];
        const z = positions[offset + 2];
        if (territoryId && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            anchorsById.set(territoryId, [x, y, z]);
        }
    });
    return anchorsById;
}

export function buildScopedTerritoryCatalog(territoryCatalog, playableTerritoryIds) {
    if (!territoryCatalog || !Array.isArray(playableTerritoryIds) || playableTerritoryIds.length === 0) {
        return territoryCatalog;
    }

    const allTerritoryIds = territoryCatalog.allTerritoryIds || [];
    if (playableTerritoryIds.length >= allTerritoryIds.length) {
        return territoryCatalog;
    }

    const playableSet = new Set(playableTerritoryIds);
    const scopedAllTerritoryIds = allTerritoryIds.filter((territoryId) => playableSet.has(territoryId));

    if (scopedAllTerritoryIds.length === 0 || scopedAllTerritoryIds.length >= allTerritoryIds.length) {
        return territoryCatalog;
    }

    const definitionsById = {};
    const featuresById = {};
    const adjacencyById = {};

    scopedAllTerritoryIds.forEach((territoryId) => {
        if (territoryCatalog.definitionsById?.[territoryId]) {
            definitionsById[territoryId] = territoryCatalog.definitionsById[territoryId];
        }

        if (territoryCatalog.featuresById?.[territoryId]) {
            featuresById[territoryId] = territoryCatalog.featuresById[territoryId];
        }

        adjacencyById[territoryId] = (territoryCatalog.adjacencyById?.[territoryId] || [])
            .filter((neighborId) => playableSet.has(neighborId));
    });

    return {
        allTerritoryIds: scopedAllTerritoryIds,
        connectedTerritoryIds: (territoryCatalog.connectedTerritoryIds || [])
            .filter((territoryId) => playableSet.has(territoryId)),
        definitionsById,
        adjacencyById,
        featuresById,
    };
}

export function buildTerritoryVisualSignature(territories, factions, mapMode, selectedTerritoryId) {
    const shouldTrackSupplyValue = mapMode === 'SUPPLY';
    const territoryParts = Object.keys(territories || {}).sort().map((territoryId) => {
        const territory = territories[territoryId] || {};
        const army = territory.army || {};
        return [
            territoryId,
            territory.owner || '',
            territory.satisfaction ?? '',
            territory.money_yield ?? '',
            army.regulars ?? 0,
            army.militia ?? 0,
            territory.factories ?? 0,
            territory.civilian_factories ?? 0,
            territory.supply_depots ?? 0,
            territory.fort_level ?? 0,
            shouldTrackSupplyValue ? territory.supply ?? 0 : '',
            territory.has_supply_shortage ? 1 : 0,
            territory.is_supplied ? 1 : 0,
            territory.is_blackout ? 1 : 0,
            territory.server_node_level ?? 0,
        ].join(':');
    });
    const factionParts = Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    });

    return `${mapMode}|${selectedTerritoryId || ''}|${factionParts.join(',')}|${territoryParts.join(',')}`;
}

export function buildCapitalMarkerSignature(territories, factions) {
    const factionParts = Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    });
    const territoryParts = Object.values(territories || {})
        .filter((territory) => territory?.is_capital && territory.owner)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((territory) => [
            territory.id,
            territory.owner,
            territory.server_node_level ?? 0,
        ].join(':'));

    return `${factionParts.join(',')}|${territoryParts.join(',')}`;
}

export function buildGameplayIconSignature(territories, factions, mapMode) {
    const factionParts = Object.keys(factions || {}).sort().map((factionId) => {
        const faction = factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    });
    const territoryParts = Object.keys(territories || {}).sort().map((territoryId) => {
        const territory = territories[territoryId] || {};
        const army = territory.army || {};
        return [
            territoryId,
            territory.owner || '',
            territory.is_capital ? 1 : 0,
            army.regulars ?? 0,
            army.militia ?? 0,
            territory.factories ?? 0,
            territory.civilian_factories ?? 0,
            territory.supply_depots ?? 0,
            territory.fort_level ?? 0,
            territory.server_node_level ?? 0,
            territory.has_supply_shortage ? 1 : 0,
            territory.is_supplied ? 1 : 0,
            territory.is_blackout ? 1 : 0,
        ].join(':');
    });

    return `${mapMode}|${factionParts.join(',')}|${territoryParts.join(',')}`;
}
