import {
    getAdjacentTerritories,
    getTerritoryDefinition,
    getTerritoryVisibilityDistances,
    getVisibleTerritoryIds,
} from '../../game/mapUtils.js';
import { REBELLION_THRESHOLD } from '../../game/constants.js';
import { summarizeDiplomacy } from '../../game/diplomacySystem.js';
import { ENTITY_CATEGORIES, ENTITY_STATES, VEHICLE_ENTITY_TYPES } from '../../game/totalWarSandboxSchema.js';
import { evaluateFormationCombatReadiness } from '../../game/formations/formationApRules.js';
import { getFormationStance, isAirFormation, isFormationEntity, isNavalFormation } from '../../game/formations/formationCatalog.js';
import { isRetiredGroundFormation, summarizePhysicalStrategicUnit } from '../../game/formations/pixelFormationRules.js';
import { hasOperationalStrategicCrew } from '../../game/battlefield/simulation/strategicEquipmentCrew.js';
import {
    computeTerritoryPlaneDistance,
    getActiveTheaterAirControl,
    getActiveTheaterSeaControl,
    hasClearSeaRoute,
    isTerritoryCoastal,
    isWithinNavalRange,
} from '../../game/missions/airNavalMission.js';
import { calculateTerritoryEconomyMetrics } from '../../engine/realtime/realtimeEconomy.js';
import {
    computeFactionIntelSuppression,
    getActiveCognitiveDecoysForObserver,
} from '../../game/cognitiveWarfare.js';

function liveEntitiesAt(sandbox, territoryId) {
    const ids = sandbox.entities?.byTerritoryId?.[territoryId] ?? [];
    return ids.map((id) => sandbox.entities.byId[id])
        .filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD && (entity.hp ?? 1) > 0);
}

function isMobile(entity) {
    return entity.category === ENTITY_CATEGORIES.UNIT || entity.category === ENTITY_CATEGORIES.VEHICLE;
}

function summarizeOwnedForces(entities, state) {
    const { pixelSandboxEnabled } = state;
    const forces = { idleUnits: 0, moveReadyUnits: 0, assaultReadyUnits: 0, healthyAssaultReadyFormations: 0, airUnits: 0, navalUnits: 0, formations: [] };
    if (pixelSandboxEnabled) forces.physicalUnits = [];
    for (const entity of entities) {
        if (!isMobile(entity)) continue;
        const idle = entity.state === ENTITY_STATES.IDLE && !entity.missionId && hasOperationalStrategicCrew(state, entity);
        const isAir = isAirFormation(entity);
        const isNaval = isNavalFormation(entity);
        if (idle) {
            forces.idleUnits += 1;
            if (isAir) forces.airUnits += 1;
            if (isNaval) forces.navalUnits += 1;
        }
        const physical = pixelSandboxEnabled
            ? summarizePhysicalStrategicUnit(entity, state.totalWarSandbox?.missions?.byId?.[entity.missionId],
                state.totalWarSandbox, state.campaignMap) : null;
        if (physical) {
            const crew = state.battlefieldSummary?.strategicCrews?.[entity.id];
            forces.physicalUnits.push(crew ? { ...physical, crew: { aboard: crew.aboard, required: crew.required } } : physical);
            continue;
        }
        if (!isFormationEntity(entity)) {
            if (idle && !isAir && !isNaval) {
                forces.moveReadyUnits += 1;
                if (entity.type !== VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK) forces.assaultReadyUnits += 1;
            }
            continue;
        }
        const readiness = evaluateFormationCombatReadiness(entity);
        if (!isAir && !isNaval) {
            if (readiness.canMove) forces.moveReadyUnits += 1;
            if (readiness.canAssault) {
                forces.assaultReadyUnits += 1;
                if (!readiness.isShattered) forces.healthyAssaultReadyFormations += 1;
            }
        }
        forces.formations.push({
            id: entity.id,
            branch: readiness.profile.id,
            strength: Math.round((Number(entity.metadata?.representedCount) || readiness.profile.baseStrength) * readiness.hpRatio),
            maxStrength: Math.round(Number(entity.metadata?.representedCount) || readiness.profile.baseStrength),
            hpPercent: readiness.hpPct,
            ap: readiness.ap,
            stance: getFormationStance(entity),
            readiness: readiness.readinessTag,
        });
    }
    forces.formations = forces.formations.slice(0, 6);
    return forces;
}

function summarizeSettlement(sandbox, territoryId, factionId) {
    const id = sandbox.settlements?.byTerritoryId?.[territoryId];
    const settlement = sandbox.settlements?.byId?.[id];
    if (!settlement || settlement.factionId !== factionId) return undefined;
    const stockpile = Object.fromEntries(Object.entries(settlement.storage ?? {})
        .filter(([, amount]) => Number.isFinite(amount))
        .map(([resource, amount]) => [resource, Math.floor(amount)]));
    const shortages = Object.fromEntries(Object.entries(settlement.resourceShortages ?? {})
        .filter(([, shortage]) => shortage?.severity > 0)
        .map(([resource, shortage]) => [resource, shortage.severity]));
    const lines = sandbox.economy?.bySettlementId?.[settlement.id]?.productionLines?.lines ?? [];
    const stalledLines = lines.filter((line) => line.bottlenecks?.length).map((line) => ({ type: line.type, inputs: line.bottlenecks }));
    return { stockpile, shortages, ...(stalledLines.length ? { stalledLines } : {}) };
}

function summarizeOwnTerritory(territory, state, factionId, allowedIds) {
    const { id, name, owner } = territory;
    const sandbox = state.totalWarSandbox ?? {};
    const neighbors = getAdjacentTerritories(id).filter((neighborId) => allowedIds.has(neighborId));
    const occupation = sandbox.occupation?.byTerritoryId?.[id];
    const ownEntities = liveEntitiesAt(sandbox, id).filter((entity) => (
        entity.factionId === factionId && (!state.pixelSandboxEnabled || !isRetiredGroundFormation(entity))
    ));
    const econMetrics = calculateTerritoryEconomyMetrics(state, territory, state.factions?.[factionId]);
    const airCtrl = getActiveTheaterAirControl(state, id);
    const seaCtrl = getActiveTheaterSeaControl(state, id);
    return {
        id, name, owner,
        terrain: getTerritoryDefinition(id)?.terrain,
        isCoast: isTerritoryCoastal(state, id),
        capital: Boolean(territory.is_capital),
        contested: Boolean(occupation?.contested),
        adjacentOwned: neighbors.filter((neighborId) => state.territories[neighborId].owner === factionId),
        adjacentNonOwned: neighbors.filter((neighborId) => state.territories[neighborId].owner !== factionId),
        supply: territory.supply,
        supplyCapacity: territory.supply_capacity ?? null,
        supplyDemand: territory.supply_demand ?? null,
        supplyLoadRatio: territory.supply_load_ratio ?? null,
        supplyShortageSeverity: territory.supply_shortage_severity ?? 0,
        supplyShortage: territory.has_supply_shortage,
        connectedToSupply: territory.is_supplied,
        supplyLineConnected: territory.supply_line_connected ?? Boolean(territory.is_supplied),
        fieldSupply: Number.isFinite(Number(territory.field_supply)) ? Math.round(Number(territory.field_supply)) : null,
        supplySource: territory.supply_source ?? null,
        hasRail: Boolean(territory.hasRail || (territory.rail_level ?? 0) > 0),
        satisfaction: territory.satisfaction,
        rebellionRisk: (territory.satisfaction ?? 70) < REBELLION_THRESHOLD + 5,
        unrestTicks: territory.unrest_ticks ?? 0,
        isSuppressed: Boolean(territory.is_suppressed),
        generalId: territory.generalId ?? null,
        sabotagedTurns: territory.sabotaged_turns ?? 0,
        facilityUpkeep: econMetrics.facilityUpkeep,
        ...(airCtrl ? { airControl: { factionId: airCtrl.factionId, mission: airCtrl.mission } } : {}),
        ...(seaCtrl ? { seaControl: { factionId: seaCtrl.factionId, mission: seaCtrl.mission } } : {}),
        industry: {
            civilianFactories: territory.civilian_factories ?? 0,
            militaryFactories: territory.factories ?? 0,
            supplyDepots: territory.supply_depots ?? 0,
            propagandaTowers: territory.propaganda_towers ?? 0,
            fortLevel: territory.fort_level ?? 0,
            airbase: territory.airbases ?? territory.facilities?.airbase ?? 0,
            navalBase: territory.naval_bases ?? territory.facilities?.navalBase ?? 0,
        },
        settlement: summarizeSettlement(sandbox, id, factionId),
        forces: summarizeOwnedForces(ownEntities, state),
    };
}

function estimateDefenders(entities, factionId, scouted, { decoyCount = 0, noiseBonus = 0 } = {}) {
    const realCount = entities.filter((entity) => (
        entity.factionId !== factionId
        && isMobile(entity)
        && !isAirFormation(entity)
        && !isNavalFormation(entity)
    )).length;
    const count = realCount + Math.max(0, Math.round(Number(decoyCount) || 0));
    if (count === 0) {
        return [0, 0];
    }
    const spread = (scouted ? 0 : 1) + Math.max(0, Math.round(Number(noiseBonus) || 0));
    if (spread === 0) {
        return [count, count];
    }
    return [Math.max(1, count - spread), count + spread];
}

export function buildAiBoardTerritories(state, faction, theater) {
    const territoryById = state.territories ?? {};
    const inTheater = theater ? new Set(theater) : null;
    const allowedIds = new Set(Object.keys(territoryById).filter((id) => !inTheater || inTheater.has(id)));
    const scouted = new Set(Array.isArray(faction.scouted_territories) ? faction.scouted_territories : []);
    const intelSuppression = computeFactionIntelSuppression(state, faction.id);
    const maxHops = intelSuppression.effectiveVisibilityHops;
    const visibilityDistances = getTerritoryVisibilityDistances(faction.id, territoryById, { maxHops });
    const visibleIds = getVisibleTerritoryIds(faction.id, territoryById, [...scouted], { maxHops });
    const atWarSet = new Set(summarizeDiplomacy(state, faction.id)?.atWarWith ?? []);
    const ownTerritories = [];
    const knownNonOwnedTerritories = [];
    for (const id of visibleIds) {
        if (!allowedIds.has(id)) continue;
        const territory = territoryById[id];
        if (!territory) continue;
        if (territory.owner === faction.id) {
            ownTerritories.push(summarizeOwnTerritory(territory, state, faction.id, allowedIds));
            continue;
        }
        const wasScouted = scouted.has(id);
        const hopDistance = visibilityDistances.get(id);
        const sandbox = state.totalWarSandbox ?? {};
        const occupation = sandbox.occupation?.byTerritoryId?.[id];
        const ownOccupation = occupation?.progressByFactionId?.[faction.id];
        const activeDecoys = getActiveCognitiveDecoysForObserver(state, faction.id, id);
        const decoyCount = activeDecoys.reduce((sum, d) => sum + (Number(d.fakeDefenders) || 0), 0);
        const estimatedDefenders = (!state.pixelSandboxEnabled || decoyCount > 0)
            ? estimateDefenders(state.pixelSandboxEnabled ? [] : liveEntitiesAt(sandbox, id), faction.id, wasScouted, {
                decoyCount,
                noiseBonus: intelSuppression.defenderNoiseBonus,
            })
            : null;
        const fortLevel = territory.fort_level ?? 0;
        const airCtrl = getActiveTheaterAirControl(state, id);
        const seaCtrl = getActiveTheaterSeaControl(state, id);
        knownNonOwnedTerritories.push({
            id,
            name: territory.name,
            owner: territory.owner ?? null,
            ...(Number.isInteger(hopDistance) && hopDistance > 0 ? { hopDistance } : {}),
            ...(territory.is_capital ? { capital: true } : {}),
            atWar: Boolean(territory.owner && atWarSet.has(territory.owner)),
            ...(estimatedDefenders ? { undefended: estimatedDefenders[1] === 0 } : {}),
            terrain: getTerritoryDefinition(id)?.terrain,
            isCoast: isTerritoryCoastal(state, id),
            intel: wasScouted ? 'scouted' : (hopDistance === 1 ? 'border' : 'nearby'),
            estimatedDefenders,
            estimatedFortLevel: wasScouted
                ? [fortLevel, fortLevel]
                : [Math.max(0, fortLevel - 1), fortLevel + 1],
            ownOccupationPercent: ownOccupation > 0 ? Math.round(100 * ownOccupation) : undefined,
            ...(airCtrl ? { airControl: { factionId: airCtrl.factionId, mission: airCtrl.mission } } : {}),
            ...(seaCtrl ? { seaControl: { factionId: seaCtrl.factionId, mission: seaCtrl.mission } } : {}),
        });
    }
    knownNonOwnedTerritories.sort((a, b) => (
        (a.hopDistance ?? 99) - (b.hopDistance ?? 99)
        || String(a.id).localeCompare(String(b.id))
    ));

    // 战役地图下，为拥有沿海港口/舰队的势力追加海军航程内的跨海沿海目标，确保群岛场景下 LLM 能看到可跨海封锁与两栖登陆的目标岛屿
    if (state?.campaignMap) {
        const navalOrigins = ownTerritories.filter((ownT) => (
            ownT.isCoast && ((ownT.industry?.navalBase || 0) > 0 || (ownT.forces?.navalUnits || 0) > 0)
        ));
        if (navalOrigins.length > 0) {
            const maritimeCandidates = Object.values(territoryById)
                .filter((t) => (
                    t?.id
                    && allowedIds.has(t.id)
                    && !visibleIds.has(t.id)
                    && t.owner !== faction.id
                    && isTerritoryCoastal(state, t.id)
                ))
                .map((t) => {
                    let minDist = Number.POSITIVE_INFINITY;
                    navalOrigins.forEach((orig) => {
                        if (
                            hasClearSeaRoute(state, orig.id, t.id, { requireWaterCrossing: true })
                            && isWithinNavalRange(state, orig.id, t.id)
                        ) {
                            const d = computeTerritoryPlaneDistance(state, orig.id, t.id);
                            if (d < minDist) minDist = d;
                        }
                    });
                    return { territory: t, minDist };
                })
                .filter((item) => Number.isFinite(item.minDist))
                .sort((a, b) => a.minDist - b.minDist)
                .slice(0, 6);

            const sandbox = state.totalWarSandbox ?? {};
            maritimeCandidates.forEach(({ territory }) => {
                const airCtrl = getActiveTheaterAirControl(state, territory.id);
                const seaCtrl = getActiveTheaterSeaControl(state, territory.id);
                const estimatedDefenders = state.pixelSandboxEnabled ? null : estimateDefenders(liveEntitiesAt(sandbox, territory.id), faction.id, false);
                const fortLevel = territory.fort_level ?? 0;
                knownNonOwnedTerritories.push({
                    id: territory.id,
                    name: territory.name,
                    owner: territory.owner ?? null,
                    atWar: Boolean(territory.owner && atWarSet.has(territory.owner)),
                    ...(estimatedDefenders ? { undefended: estimatedDefenders[1] === 0 } : {}),
                    terrain: getTerritoryDefinition(territory.id)?.terrain,
                    isCoast: true,
                    maritimeReachable: true,
                    intel: 'maritime_patrol',
                    estimatedDefenders,
                    estimatedFortLevel: [Math.max(0, fortLevel - 1), fortLevel + 1],
                    ...(airCtrl ? { airControl: { factionId: airCtrl.factionId, mission: airCtrl.mission } } : {}),
                    ...(seaCtrl ? { seaControl: { factionId: seaCtrl.factionId, mission: seaCtrl.mission } } : {}),
                });
            });
        }
    }

    return { ownTerritories, knownNonOwnedTerritories };
}
