import { ENTITY_STATES, MISSION_STATUSES, MISSION_TYPES } from '../../totalWarSandboxSchema.js';
import { FORMATION_BRANCHES, getFormationProfile, isAirFormation, isNavalFormation } from '../../formations/formationCatalog.js';
import { hasOperationalStrategicCrew } from '../../battlefield/simulation/strategicEquipmentCrew.js';
import { computeTerritoryPlaneDistance, hasClearSeaRoute, isTerritoryCoastal } from './seaRouteGeometry.js';
import { roundMissionNumber } from '../missionLogistics.js';
import { findContinuousSeaPath } from '../../battlefield/navigation/continuousAStar.js';
import { resolveCarrierDeck } from './carrierDeck.js';
import { PLANE_WIDTH_METRES, planeDistanceMetres } from '../../battlefield/navigation/planarCourse.js';

const sandboxSeaConnections = new WeakMap();

export const AIR_MISSION_MODES = Object.freeze({
    AIR_SUPERIORITY: 'air_superiority',
    CAS: 'cas',
    STRATEGIC_BOMBING: 'strategic_bombing',
    TRANSFER: 'transfer',
});

export const NAVAL_MISSION_MODES = Object.freeze({
    SEA_CONTROL: 'sea_control',
    SHORE_BOMBARDMENT: 'shore_bombardment',
    BLOCKADE: 'blockade',
});

export const THEATER_CONTROL_DURATION_MS = 90000;

export const AIR_BASE_RANGE_PLANE = 0.44;

export const NAVAL_BASE_RANGE_PLANE = 0.48;

export const AMPHIBIOUS_RANGE_PLANE = 0.44;

const AIR_MISSION_SET = new Set(Object.values(AIR_MISSION_MODES));

const NAVAL_MISSION_SET = new Set(Object.values(NAVAL_MISSION_MODES));

export function isAssaultMissionType(missionType) {
    return missionType === MISSION_TYPES.ASSAULT_TERRITORY
        || missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT;
}

export function normalizeAirMissionMode(mode) {
    const key = String(mode || '').trim().toLowerCase();
    return AIR_MISSION_SET.has(key) ? key : null;
}

export function normalizeNavalMissionMode(mode) {
    const key = String(mode || '').trim().toLowerCase();
    return NAVAL_MISSION_SET.has(key) ? key : null;
}

export function ensureTheaterControlRoot(sandbox) {
    if (!sandbox || typeof sandbox !== 'object' || Object.isFrozen(sandbox)) {
        return sandbox?.theaterControl || { airByTerritoryId: {}, seaByTerritoryId: {} };
    }
    if (!sandbox.theaterControl || typeof sandbox.theaterControl !== 'object' || Object.isFrozen(sandbox.theaterControl)) {
        sandbox.theaterControl = sandbox.theaterControl && typeof sandbox.theaterControl === 'object'
            ? { ...sandbox.theaterControl }
            : { airByTerritoryId: {}, seaByTerritoryId: {} };
    }
    if (!sandbox.theaterControl.airByTerritoryId || typeof sandbox.theaterControl.airByTerritoryId !== 'object' || Object.isFrozen(sandbox.theaterControl.airByTerritoryId)) {
        sandbox.theaterControl.airByTerritoryId = sandbox.theaterControl.airByTerritoryId && typeof sandbox.theaterControl.airByTerritoryId === 'object'
            ? { ...sandbox.theaterControl.airByTerritoryId }
            : {};
    }
    if (!sandbox.theaterControl.seaByTerritoryId || typeof sandbox.theaterControl.seaByTerritoryId !== 'object' || Object.isFrozen(sandbox.theaterControl.seaByTerritoryId)) {
        sandbox.theaterControl.seaByTerritoryId = sandbox.theaterControl.seaByTerritoryId && typeof sandbox.theaterControl.seaByTerritoryId === 'object'
            ? { ...sandbox.theaterControl.seaByTerritoryId }
            : {};
    }
    return sandbox.theaterControl;
}

export function isWithinAirRange(state, fromId, toId, formation = null) {
    if (!fromId || !toId) return false;
    const srcT = state?.territories?.[fromId];
    const airbaseLevel = Math.max(Number(srcT?.airbases) || 0, Number(srcT?.facilities?.airbase) || 0);
    const maxRange = AIR_BASE_RANGE_PLANE + Math.min(0.16, Math.max(0, airbaseLevel - 1) * 0.05);
    const rangeMultiplier = getFormationProfile(formation?.metadata?.formationBranch ?? formation?.branch ?? formation?.type).airRangeMultiplier ?? 1;
    if (formation?.spatial?.carrierId) {
        const deck = resolveCarrierDeck(state.campaignMap, state.totalWarSandbox, formation.spatial.carrierId, formation.factionId);
        const target = state.campaignMap?.regionsById?.[toId];
        return Boolean(deck?.available && target && planeDistanceMetres([deck.planeX, deck.planeY], [target.planeX, target.planeY])
            <= AIR_BASE_RANGE_PLANE * PLANE_WIDTH_METRES * rangeMultiplier);
    }
    return computeTerritoryPlaneDistance(state, fromId, toId) <= maxRange * rangeMultiplier;
}

export function supportsAirMission(formation, mode) {
    const profile = getFormationProfile(formation?.metadata?.formationBranch ?? formation?.branch ?? formation?.type);
    if (mode === AIR_MISSION_MODES.TRANSFER) return profile.id === FORMATION_BRANCHES.CARRIER_FIGHTER;
    return isAirFormation(formation) && (!mode || profile.id !== FORMATION_BRANCHES.HELICOPTER_WING || mode === AIR_MISSION_MODES.CAS);
}

export function supportsNavalMission(formation, mode) {
    const profile = getFormationProfile(formation?.metadata?.formationBranch ?? formation?.branch ?? formation?.type);
    return isNavalFormation(formation) && (mode !== NAVAL_MISSION_MODES.SHORE_BOMBARDMENT || profile.shoreSupport !== 0);
}

export function isWithinRawNavalDistance(state, fromId, toId) {
    if (!fromId || !toId) return false;
    const srcT = state?.territories?.[fromId];
    const navalBaseLevel = Math.max(Number(srcT?.naval_bases) || 0, Number(srcT?.facilities?.navalBase) || 0);
    const maxRange = NAVAL_BASE_RANGE_PLANE + Math.min(0.18, Math.max(0, navalBaseLevel - 1) * 0.06);
    return computeTerritoryPlaneDistance(state, fromId, toId) <= maxRange;
}

export function isWithinNavalRange(state, fromId, toId) {
    if (!isWithinRawNavalDistance(state, fromId, toId)) return false;
    if (hasClearSeaRoute(state, fromId, toId, { requireWaterCrossing: false })) return true;
    if (!state.pixelSandboxEnabled) return false;
    const from = state.campaignMap?.regionsById?.[fromId];
    const to = state.campaignMap?.regionsById?.[toId];
    if (!from || !to) return false;
    let connections = sandboxSeaConnections.get(state.campaignMap);
    if (!connections) {
        connections = new Map();
        sandboxSeaConnections.set(state.campaignMap, connections);
    }
    const key = fromId < toId ? `${fromId}:${toId}` : `${toId}:${fromId}`;
    if (!connections.has(key)) {
        if (connections.size >= 512) connections.delete(connections.keys().next().value);
        connections.set(key, findContinuousSeaPath(state.campaignMap, from.planeX, from.planeY, to.planeX, to.planeY).ok);
    }
    return connections.get(key);
}

export function isWithinRawAmphibiousDistance(state, fromId, toId) {
    if (!fromId || !toId || fromId === toId) return false;
    const srcT = state?.territories?.[fromId];
    const navalBaseLevel = Math.max(Number(srcT?.naval_bases) || 0, Number(srcT?.facilities?.navalBase) || 0);
    const maxRange = AMPHIBIOUS_RANGE_PLANE + Math.min(0.12, Math.max(0, navalBaseLevel - 1) * 0.04);
    return computeTerritoryPlaneDistance(state, fromId, toId) <= maxRange;
}

export function isWithinAmphibiousRange(state, fromId, toId) {
    return isWithinRawAmphibiousDistance(state, fromId, toId)
        && hasClearSeaRoute(state, fromId, toId, { requireWaterCrossing: true });
}

export function territoryHasNavalBaseOrFleet(state, factionId, territoryId) {
    if (!territoryId || !factionId) return false;
    const territory = state?.territories?.[territoryId];
    if (!territory || territory.owner !== factionId || !isTerritoryCoastal(state, territoryId)) return false;
    if ((Number(territory.naval_bases) || 0) > 0 || (Number(territory.facilities?.navalBase) || 0) > 0) {
        return true;
    }
    const sandbox = state?.totalWarSandbox;
    const ids = sandbox?.entities?.byTerritoryId?.[territoryId] || [];
    return ids.some((id) => {
        const e = sandbox?.entities?.byId?.[id];
        return e && e.factionId === factionId && e.state !== ENTITY_STATES.DEAD && (e.hp ?? 1) > 0
            && isNavalFormation(e) && hasOperationalStrategicCrew(state, e) && !getFormationProfile(e.metadata?.formationBranch || e.type).submerged;
    });
}

export function getActiveTheaterAirControl(state, territoryId, now = null) {
    if (!territoryId) return null;
    const entry = state?.totalWarSandbox?.theaterControl?.airByTerritoryId?.[territoryId];
    if (!entry || !entry.factionId) return null;
    const simNow = Number.isFinite(now) ? now : (Number(state?.simulationTimeMs) || 0);
    if (Number.isFinite(entry.expiresAtMs) && simNow > entry.expiresAtMs) return null;
    return entry;
}

export function getActiveTheaterSeaControl(state, territoryId, now = null) {
    if (!territoryId) return null;
    const entry = state?.totalWarSandbox?.theaterControl?.seaByTerritoryId?.[territoryId];
    if (!entry || !entry.factionId) return null;
    const simNow = Number.isFinite(now) ? now : (Number(state?.simulationTimeMs) || 0);
    if (Number.isFinite(entry.expiresAtMs) && simNow > entry.expiresAtMs) return null;
    return entry;
}

export function resolveTheaterAirNavalCombatModifiers(state, {
    attackerFactionId = null,
    defenderFactionId = null,
    targetTerritoryId = null,
    sourceTerritoryIds = [],
    isAmphibious = false,
    now = null,
} = {}) {
    const activeTags = [];
    let attackerMult = 1.0;
    let defenderMult = 1.0;
    let fortBypassBonus = 0;
    let attritionToAttackerMult = 1.0;

    if (!state || !targetTerritoryId) {
        return { attackerMult, defenderMult, fortBypassBonus, attritionToAttackerMult, activeTags };
    }

    const airCtrl = getActiveTheaterAirControl(state, targetTerritoryId, now);
    if (airCtrl) {
        if (attackerFactionId && airCtrl.factionId === attackerFactionId) {
            if (airCtrl.mission === AIR_MISSION_MODES.CAS) {
                attackerMult *= 1.22;
                defenderMult *= 0.90;
                activeTags.push('cas_support_attacker');
            } else if (airCtrl.mission === AIR_MISSION_MODES.STRATEGIC_BOMBING) {
                attackerMult *= 1.08;
                activeTags.push('air_interdiction_attacker');
            } else {
                attackerMult *= 1.15;
                defenderMult *= 0.94;
                activeTags.push('air_superiority_attacker');
            }
        } else if (defenderFactionId && airCtrl.factionId === defenderFactionId) {
            defenderMult *= 1.14;
            attackerMult *= 0.90;
            activeTags.push('air_superiority_defender');
        }
    }

    const coastalTarget = isTerritoryCoastal(state, targetTerritoryId);
    const seaCtrl = coastalTarget ? getActiveTheaterSeaControl(state, targetTerritoryId, now) : null;
    if (seaCtrl) {
        if (attackerFactionId && seaCtrl.factionId === attackerFactionId) {
            if (seaCtrl.mission === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT) {
                attackerMult *= 1.16;
                fortBypassBonus += 0.22;
                activeTags.push('shore_bombardment');
            } else {
                attackerMult *= 1.08;
                defenderMult *= 0.95;
                activeTags.push('sea_control_attacker');
            }
        } else if (defenderFactionId && seaCtrl.factionId === defenderFactionId) {
            defenderMult *= 1.10;
            attackerMult *= 0.92;
            activeTags.push('sea_control_defender');
        }
    }

    if (isAmphibious) {
        const hasAttackerSeaControl = Boolean(attackerFactionId && seaCtrl?.factionId === attackerFactionId);
        if (hasAttackerSeaControl) {
            if (seaCtrl?.mission === NAVAL_MISSION_MODES.SHORE_BOMBARDMENT) {
                attackerMult *= 0.78;
                attritionToAttackerMult *= 1.15;
            } else {
                attackerMult *= 0.76;
                attritionToAttackerMult *= 1.22;
            }
            activeTags.push('amphibious_escorted');
        } else {
            const sandbox = state?.totalWarSandbox;
            const hasActiveNavalMission = Object.values(sandbox?.missions?.byId || {}).some((m) => (
                m
                && m.factionId === attackerFactionId
                && m.type === MISSION_TYPES.NAVAL_OPERATION
                && m.targetTerritoryId === targetTerritoryId
                && (m.status === MISSION_STATUSES.RUNNING || m.status === MISSION_STATUSES.PREPARING)
            ));
            const hasFleetAtSource = (sourceTerritoryIds || []).some((sid) => (sandbox?.entities?.byTerritoryId?.[sid] || []).some((eid) => {
                const e = sandbox?.entities?.byId?.[eid];
                return e && e.factionId === attackerFactionId && e.state !== ENTITY_STATES.DEAD && (e.hp ?? 1) > 0
                    && isNavalFormation(e) && hasOperationalStrategicCrew(state, e);
            }));
            if (hasActiveNavalMission) {
                attackerMult *= 0.68;
                attritionToAttackerMult *= 1.35;
                activeTags.push('amphibious_fleet_escort');
            } else if (hasFleetAtSource) {
                attackerMult *= 0.58;
                attritionToAttackerMult *= 1.50;
                activeTags.push('amphibious_light_escort');
            } else {
                attackerMult *= 0.45;
                attritionToAttackerMult *= 1.80;
                activeTags.push('amphibious_uncontested_hazard');
            }
            if (defenderFactionId && seaCtrl?.factionId === defenderFactionId) {
                attackerMult *= 0.65;
                attritionToAttackerMult *= 1.35;
                activeTags.push('amphibious_interdicted_by_defender_fleet');
            }
        }
    }

    return {
        attackerMult: roundMissionNumber(attackerMult),
        defenderMult: roundMissionNumber(defenderMult),
        fortBypassBonus: Math.min(0.65, Number(fortBypassBonus.toFixed(2))),
        attritionToAttackerMult: roundMissionNumber(attritionToAttackerMult),
        activeTags,
    };
}
