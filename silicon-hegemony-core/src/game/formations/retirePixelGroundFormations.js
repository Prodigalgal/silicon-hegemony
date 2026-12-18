import { markPendingRenderEntityDelta, normalizeRenderRoot } from '../../engine/renderDeltaTracker.js';
import { cancelMission } from '../totalWarSandboxMissionSystem.js';
import { TERMINAL_MISSION_STATUSES } from '../missions/missionState.js';
import { indexMissions, indexWorldEntities } from '../totalWarSandboxSchema.js';
import { cancelArmyProduction } from './armyProductionSystem.js';
import { getFormationProfile } from './formationCatalog.js';
import { isPrematureStarter, migratePatrolContacts, migratePatrolOrder } from './pixelNavalMigration.js';
import { isPixelFormationProfile, isRetiredGroundFormation, isRetiredGroundMission, PIXEL_GROUND_FORMATION_ERROR, toPixelModeledUnit } from './pixelFormationRules.js';

const PIXEL_UNIT_SCHEMA_VERSION = 4;
const LEGACY_AUCTION_PRICE = 480;

function refundLegacyAuctionPurchases(state, entities, removed) {
    for (const entity of entities) {
        if (entity?.metadata?.source !== 'theater_event' || entity.type !== 'tank'
            || !removed.has(entity.id) || entity.state === 'dead' || entity.hp <= 0) continue;
        const faction = state.factions?.[entity.factionId];
        if (!faction) continue;
        state.factions = { ...state.factions, [entity.factionId]: {
            ...faction, money: (Number(faction.money) || 0) + LEGACY_AUCTION_PRICE,
        } };
    }
}

export function retirePixelGroundFormations(state) {
    const sandbox = state?.totalWarSandbox;
    if (!state?.pixelSandboxEnabled || !sandbox?.entities?.byId || sandbox.pixelUnitSchemaVersion >= PIXEL_UNIT_SCHEMA_VERSION) return;

    const entities = Object.values(sandbox.entities.byId);
    const removed = new Set(entities.filter(isRetiredGroundFormation).map((entity) => entity.id));
    refundLegacyAuctionPurchases(state, entities, removed);
    const event = state.theaterEvents?.activeEvent;
    if (event?.options?.some(option => option.effect?.spawnEntityType)) {
        state.theaterEvents = { ...state.theaterEvents, activeEvent: {
            ...event, options: event.options.filter(option => !option.effect?.spawnEntityType),
        } };
    }
    const ships = new Set(entities.filter(entity => isPrematureStarter(state, entity)).map(entity => entity.id));
    for (const id of ships) removed.add(id);
    const surviving = entities.filter((entity) => entity && !removed.has(entity.id)).map(toPixelModeledUnit);
    const migrated = {
        ...sandbox,
        pixelGroundFormationsRetired: true,
        pixelUnitSchemaVersion: PIXEL_UNIT_SCHEMA_VERSION,
        entities: indexWorldEntities(surviving),
        productionQueue: (sandbox.productionQueue ?? []).map(order => migratePatrolOrder(state, order)),
        missions: indexMissions(Object.values(sandbox.missions?.byId ?? {})),
        occupation: { byTerritoryId: { ...sandbox.occupation?.byTerritoryId } },
        missionEvents: { ...sandbox.missionEvents },
        render: normalizeRenderRoot(sandbox.render),
    };
    state.totalWarSandbox = migrated;
    if (state.battlefieldSummary) {
        const summary = { ...state.battlefieldSummary };
        if (summary.strategicCrews && removed.size) {
            summary.strategicCrews = { ...summary.strategicCrews };
            for (const id of removed) delete summary.strategicCrews[id];
        }
        if (summary.factionIntel) summary.factionIntel = migratePatrolContacts(state, summary.factionIntel);
        state.battlefieldSummary = summary;
    }
    markPendingRenderEntityDelta(migrated.render, [...removed, ...surviving.filter((entity) => entity.metadata?.physicalUnit).map((entity) => entity.id)]);

    for (const mission of Object.values(migrated.missions.byId)) {
        if (TERMINAL_MISSION_STATUSES.has(mission.status)) continue;
        if (mission.assignedEntityIds?.some(id => ships.has(id))) {
            cancelMission(state, mission.id, '已移除旧存档中提前配发的巡逻舰。', { immediate: true });
        } else if (isRetiredGroundMission(mission.type) || mission.assignedEntityIds?.some((id) => removed.has(id))) {
            cancelMission(state, mission.id, PIXEL_GROUND_FORMATION_ERROR);
        }
    }
    for (const order of sandbox.productionQueue ?? []) {
        if (order?.id && !isPixelFormationProfile(getFormationProfile(order.branch ?? order.entityType, { strict: true }))) {
            cancelArmyProduction(state, order.factionId, order.id);
        }
    }
    state.territories = Object.fromEntries(Object.entries(state.territories ?? {}).map(([id, territory]) => [
        id,
        territory?.army?.regulars || territory?.army?.militia ? { ...territory, army: { regulars: 0, militia: 0 } } : territory,
    ]));
}
