import { ammunitionShortagePeak, normalizeCargoResourceType } from '../strategicAmmunitionLedger.js';
import { isComputeEraActive } from '../eras/eraIndex.js';
import { RESOURCE_TYPES, RESOURCE_TYPE_VALUES } from '../economyResourceCatalog.js';
import {
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../totalWarSandboxSchema.js';
import { DEFAULT_SETTLEMENT_TRANSFER_AMOUNT, transferSettlementResources } from '../economyResourceSystem.js';
import { DEFAULT_MISSION_DURATION_MS, appendMissionEvent } from './missionState.js';
import { isAssaultMissionType } from './airNavalMission.js';
import { FIELD_SUPPLY_MAX } from '../supplyLineRules.js';
import { getStrategicWeaponProfile } from '../strategicWeaponCatalog.js';
import { resolveLogisticsAndAirDefenseModifiers } from '../unifiedModifiers.js';
import { resolveGlobalCrisisModifiers } from '../crisisCatalog.js';

// Summary identifier only, deliberately absent from the freight catalog.
const AMMUNITION_SHORTAGE_GROUP = 'ammunition';

const FUEL_SHORTAGE_DURATION_THRESHOLD = 0.2;

const MAX_FUEL_SHORTAGE_DURATION_MULTIPLIER = 2;

const AMMUNITION_SHORTAGE_FIREPOWER_THRESHOLD = 0.2;

const AMMUNITION_SHORTAGE_MIN_DAMAGE_MODIFIER = 0.45;

const FUEL_SHORTAGE_SORTIE_THRESHOLD = 0.2;

const FUEL_SHORTAGE_MIN_VEHICLE_DAMAGE_MODIFIER = 0.5;

const FUEL_SENSITIVE_MISSION_TYPES = new Set([
    MISSION_TYPES.MOVE_TO_TERRITORY,
    MISSION_TYPES.SUPPLY_CONVOY,
    MISSION_TYPES.ASSAULT_TERRITORY,
    MISSION_TYPES.AMPHIBIOUS_ASSAULT,
    MISSION_TYPES.AIRBORNE_DROP,
    MISSION_TYPES.AIR_SORTIE,
    MISSION_TYPES.NAVAL_OPERATION,
]);

export function buildMissionCargoManifest(intent, missionType) {
    if (missionType !== MISSION_TYPES.SUPPLY_CONVOY) {
        return null;
    }

    return {
        resourceType: normalizeCargoResourceType(intent.resourceType ?? intent.resource_type),
        requestedAmount: normalizeCargoAmount(intent.amount ?? intent.cargoAmount ?? intent.cargo_amount),
    };
}

function normalizeCargoAmount(value) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue) && numericValue > 0
        ? Math.max(1, Math.floor(numericValue))
        : DEFAULT_SETTLEMENT_TRANSFER_AMOUNT;
}

export function resolveMissionDurationMs(intent, missionType, logisticsModifiers = null) {
    if (Number.isFinite(intent.durationMs) && intent.durationMs > 0) {
        return intent.durationMs;
    }

    let baseDurationMs = DEFAULT_MISSION_DURATION_MS;
    if (missionType === MISSION_TYPES.CONSTRUCT_BUILDING) {
        baseDurationMs = 18000;
    } else if (missionType === MISSION_TYPES.MOVE_TO_TERRITORY || missionType === MISSION_TYPES.SUPPLY_CONVOY || missionType === MISSION_TYPES.ASSAULT_TERRITORY) {
        baseDurationMs = 12000;
    } else if (missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT) {
        baseDurationMs = 22000;
    } else if (missionType === MISSION_TYPES.AIRBORNE_DROP) {
        baseDurationMs = 7500;
    } else if (missionType === MISSION_TYPES.AIR_SORTIE) {
        baseDurationMs = 7500;
    } else if (missionType === MISSION_TYPES.NAVAL_OPERATION) {
        baseDurationMs = 9500;
    } else if (missionType === MISSION_TYPES.STRATEGIC_STRIKE) {
        baseDurationMs = getStrategicWeaponProfile(intent.weaponType)?.flightTimeMs ?? 10000;
    } else if (missionType === MISSION_TYPES.RECON) {
        baseDurationMs = 8000;
    }

    const fuelMult = Number(logisticsModifiers?.fuel?.durationMultiplier);
    const matMult = Number(logisticsModifiers?.industrialMaterials?.durationMultiplier);
    const computeMult = Number(logisticsModifiers?.compute?.durationMultiplier);
    const docTechMult = Number(logisticsModifiers?.doctrineTech?.durationMultiplier);
    let totalMult = 1;
    if (Number.isFinite(fuelMult) && fuelMult > 1) {
        totalMult *= fuelMult;
    }
    if (Number.isFinite(matMult) && matMult > 1) {
        totalMult *= matMult;
    }
    if (Number.isFinite(computeMult) && computeMult > 1) {
        totalMult *= computeMult;
    }
    if (Number.isFinite(docTechMult) && docTechMult > 0) {
        totalMult *= docTechMult;
    }
    return totalMult !== 1
        ? Math.max(1500, Math.round(baseDurationMs * totalMult))
        : baseDurationMs;
}

export function buildMissionLogisticsModifiers(state, missionType, sourceTerritoryIds = [], assignedEntityIds = []) {
    const sandbox = state.totalWarSandbox ?? {};
    const ownerFactionId = assignedEntityIds
        .map((entityId) => sandbox.entities?.byId?.[entityId]?.factionId)
        .find(Boolean)
        || sourceTerritoryIds.map((tid) => state?.territories?.[tid]?.owner).find(Boolean)
        || null;

    const crisisMods = resolveGlobalCrisisModifiers(state);
    if (missionType === MISSION_TYPES.CONSTRUCT_BUILDING) {
        const matShortage = resolveSourceResourceShortage(state, sourceTerritoryIds, RESOURCE_TYPES.INDUSTRIAL_MATERIALS);
        if (matShortage.severity >= 0.25) {
            return {
                industrialMaterials: {
                    applies: true,
                    durationMultiplier: roundMissionNumber(Math.min(1.8, 1 + matShortage.severity * 0.8)),
                    resourceType: RESOURCE_TYPES.INDUSTRIAL_MATERIALS,
                    severity: matShortage.severity,
                    sourceSettlementIds: matShortage.sourceSettlementIds,
                    sourceTerritoryIds: matShortage.sourceTerritoryIds,
                },
            };
        }
        return null;
    }
    if (missionType === MISSION_TYPES.RECON || missionType === MISSION_TYPES.STRATEGIC_STRIKE) {
        const unlocked = missionType === MISSION_TYPES.RECON && ownerFactionId
            ? (state?.factions?.[ownerFactionId]?.technology?.unlocked || [])
            : [];
        const droneReconMult = unlocked.includes('drone_doctrine') ? 0.78 : 1;
        const crisisReconMult = crisisMods.reconStrikeDurationMult ?? 1;
        const computeShortage = resolveSourceResourceShortage(state, sourceTerritoryIds, RESOURCE_TYPES.COMPUTE);
        const hasComputeShortage = computeShortage.severity >= 0.25 && isComputeEraActive(state?.factions?.[ownerFactionId]);
        const combinedMult = roundMissionNumber(droneReconMult * crisisReconMult);
        if (combinedMult === 1 && !hasComputeShortage) {
            return null;
        }
        const mods = {};
        if (combinedMult !== 1) {
            mods.doctrineTech = {
                durationMultiplier: combinedMult,
                applies: true,
                apRegenBonus: 0,
                droneDoctrine: unlocked.includes('drone_doctrine'),
            };
        }
        if (hasComputeShortage) {
            mods.compute = {
                applies: true,
                durationMultiplier: roundMissionNumber(Math.min(1.38, 1 + computeShortage.severity * 0.36)),
                resourceType: RESOURCE_TYPES.COMPUTE,
                severity: computeShortage.severity,
                sourceSettlementIds: computeShortage.sourceSettlementIds,
                sourceTerritoryIds: computeShortage.sourceTerritoryIds,
            };
        }
        return mods;
    }

    if (!FUEL_SENSITIVE_MISSION_TYPES.has(missionType)) {
        return null;
    }

    const unifiedMods = ownerFactionId
        ? resolveLogisticsAndAirDefenseModifiers(state, ownerFactionId, sourceTerritoryIds?.[0] ?? null)
        : null;
    const vehicleEntityIds = assignedEntityIds
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => entity?.category === ENTITY_CATEGORIES.VEHICLE)
        .map((entity) => entity.id);
    const vehicleCrisisMult = vehicleEntityIds.length > 0 ? (crisisMods.vehicleDurationMult ?? 1) : 1;
    const baseDocMult = unifiedMods?.missionDurationMult ?? 1;
    const combinedDocMult = roundMissionNumber(baseDocMult * vehicleCrisisMult);
    const hasDocTechLogistics = combinedDocMult !== 1;
    const fuelShortage = vehicleEntityIds.length > 0
        ? resolveSourceResourceShortage(state, sourceTerritoryIds, RESOURCE_TYPES.FUEL)
        : { severity: 0 };
    const hasFuelShortage = fuelShortage.severity >= FUEL_SHORTAGE_DURATION_THRESHOLD;

    if (!hasFuelShortage && !hasDocTechLogistics) {
        return null;
    }

    const result = {};
    if (hasFuelShortage) {
        const durationMultiplier = roundMissionNumber(1 + Math.min(1, fuelShortage.severity));
        result.fuel = {
            applies: true,
            durationMultiplier: Math.min(MAX_FUEL_SHORTAGE_DURATION_MULTIPLIER, durationMultiplier),
            resourceType: RESOURCE_TYPES.FUEL,
            severity: fuelShortage.severity,
            sourceSettlementIds: fuelShortage.sourceSettlementIds,
            sourceTerritoryIds: fuelShortage.sourceTerritoryIds,
            vehicleEntityIds,
        };
    }
    if (hasDocTechLogistics) {
        result.doctrineTech = {
            durationMultiplier: combinedDocMult,
            apRegenBonus: unifiedMods?.apRegenBonus ?? 0,
        };
    }
    return result;
}

export function buildAssaultAmmunitionReadiness(state, mission, attackers = []) {
    if (!mission || !isAssaultMissionType(mission.type)) {
        return null;
    }

    const shortage = resolveSourceResourceShortage(state, mission.sourceTerritoryIds, AMMUNITION_SHORTAGE_GROUP);
    const combatEntityIds = attackers
        .filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD)
        .map((entity) => entity.id);
    if (shortage.severity < AMMUNITION_SHORTAGE_FIREPOWER_THRESHOLD) {
        return {
            applies: false,
            combatEntityIds,
            damageModifier: 1,
            resourceType: AMMUNITION_SHORTAGE_GROUP,
            severity: roundMissionNumber(shortage.severity),
            sourceSettlementIds: shortage.sourceSettlementIds,
            sourceTerritoryIds: shortage.sourceTerritoryIds,
        };
    }

    const damageModifier = Math.max(
        AMMUNITION_SHORTAGE_MIN_DAMAGE_MODIFIER,
        1 - (Math.min(1, shortage.severity) * 0.55),
    );
    return {
        applies: true,
        combatEntityIds,
        damageModifier: roundMissionNumber(damageModifier),
        resourceType: AMMUNITION_SHORTAGE_GROUP,
        severity: roundMissionNumber(shortage.severity),
        sourceSettlementIds: shortage.sourceSettlementIds,
        sourceTerritoryIds: shortage.sourceTerritoryIds,
    };
}

export function buildAssaultFuelReadiness(state, mission, attackers = []) {
    if (!mission || !isAssaultMissionType(mission.type)) {
        return null;
    }

    const shortage = resolveSourceResourceShortage(state, mission.sourceTerritoryIds, RESOURCE_TYPES.FUEL);
    const liveAttackers = attackers.filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD);
    const combatEntityIds = liveAttackers.map((entity) => entity.id);
    const vehicleEntityIds = liveAttackers
        .filter((entity) => entity.category === ENTITY_CATEGORIES.VEHICLE)
        .map((entity) => entity.id);
    const armoredEntityIds = liveAttackers
        .filter(isArmoredVehicleEntity)
        .map((entity) => entity.id);
    if (vehicleEntityIds.length === 0 || shortage.severity < FUEL_SHORTAGE_SORTIE_THRESHOLD) {
        return {
            applies: false,
            armoredEntityIds,
            combatEntityIds,
            damageModifier: 1,
            effect: 'attacker_vehicle_combat_effectiveness',
            resourceType: RESOURCE_TYPES.FUEL,
            severity: roundMissionNumber(shortage.severity),
            sortieModifier: 1,
            sourceSettlementIds: shortage.sourceSettlementIds,
            sourceTerritoryIds: shortage.sourceTerritoryIds,
            vehicleEntityIds,
        };
    }

    const damageModifier = Math.max(
        FUEL_SHORTAGE_MIN_VEHICLE_DAMAGE_MODIFIER,
        1 - (Math.min(1, shortage.severity) * 0.5),
    );
    return {
        applies: true,
        armoredEntityIds,
        combatEntityIds,
        damageModifier: roundMissionNumber(damageModifier),
        effect: 'attacker_vehicle_combat_effectiveness',
        resourceType: RESOURCE_TYPES.FUEL,
        severity: roundMissionNumber(shortage.severity),
        sortieModifier: roundMissionNumber(damageModifier),
        sourceSettlementIds: shortage.sourceSettlementIds,
        sourceTerritoryIds: shortage.sourceTerritoryIds,
        vehicleEntityIds,
    };
}

export function buildDefenderAmmunitionReadiness(state, mission, defenders = []) {
    if (!mission?.targetTerritoryId) {
        return null;
    }
    const targetTerritories = [mission.targetTerritoryId];
    const shortage = resolveSourceResourceShortage(state, targetTerritories, AMMUNITION_SHORTAGE_GROUP);
    const combatEntityIds = defenders
        .filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD)
        .map((entity) => entity.id);
    if (shortage.severity < AMMUNITION_SHORTAGE_FIREPOWER_THRESHOLD) {
        return {
            applies: false,
            combatEntityIds,
            damageModifier: 1,
            resourceType: AMMUNITION_SHORTAGE_GROUP,
            severity: roundMissionNumber(shortage.severity),
            sourceSettlementIds: shortage.sourceSettlementIds,
            sourceTerritoryIds: shortage.sourceTerritoryIds,
        };
    }
    const damageModifier = Math.max(
        AMMUNITION_SHORTAGE_MIN_DAMAGE_MODIFIER,
        1 - (Math.min(1, shortage.severity) * 0.55),
    );
    return {
        applies: true,
        combatEntityIds,
        damageModifier: roundMissionNumber(damageModifier),
        resourceType: AMMUNITION_SHORTAGE_GROUP,
        severity: roundMissionNumber(shortage.severity),
        sourceSettlementIds: shortage.sourceSettlementIds,
        sourceTerritoryIds: shortage.sourceTerritoryIds,
    };
}

export function buildDefenderFuelReadiness(state, mission, defenders = []) {
    if (!mission?.targetTerritoryId) {
        return null;
    }
    const shortage = resolveSourceResourceShortage(state, [mission.targetTerritoryId], RESOURCE_TYPES.FUEL);
    const liveDefenders = defenders.filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD);
    const vehicleEntityIds = liveDefenders
        .filter((entity) => entity.category === ENTITY_CATEGORIES.VEHICLE)
        .map((entity) => entity.id);
    if (vehicleEntityIds.length === 0 || shortage.severity < FUEL_SHORTAGE_SORTIE_THRESHOLD) {
        return {
            applies: false,
            damageModifier: 1,
            resourceType: RESOURCE_TYPES.FUEL,
            severity: roundMissionNumber(shortage.severity),
            vehicleEntityIds,
        };
    }
    const damageModifier = Math.max(
        FUEL_SHORTAGE_MIN_VEHICLE_DAMAGE_MODIFIER,
        1 - (Math.min(1, shortage.severity) * 0.5),
    );
    return {
        applies: true,
        damageModifier: roundMissionNumber(damageModifier),
        resourceType: RESOURCE_TYPES.FUEL,
        severity: roundMissionNumber(shortage.severity),
        vehicleEntityIds,
    };
}

function isArmoredVehicleEntity(entity) {
    return entity?.type === VEHICLE_ENTITY_TYPES.TANK
        || entity?.type === VEHICLE_ENTITY_TYPES.ARMORED_CAR;
}

function resolveSourceResourceShortage(state, sourceTerritoryIds = [], resourceType) {
    const sandbox = state.totalWarSandbox ?? {};
    const sourceRecords = [...new Set(sourceTerritoryIds)]
        .map((territoryId) => {
            const settlementId = territoryId ? sandbox.settlements?.byTerritoryId?.[territoryId] : null;
            const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
            if (!settlement) {
                return null;
            }
            const readShortage = (records) => resourceType === AMMUNITION_SHORTAGE_GROUP
                ? ammunitionShortagePeak(records)
                : Number(records?.[resourceType]?.severity);
            const fromSettlement = readShortage(settlement.resourceShortages);
            const fromEconomy = readShortage(sandbox.economy?.bySettlementId?.[settlement.id]?.shortages);
            const severity = Math.max(
                Number.isFinite(fromSettlement) ? fromSettlement : 0,
                Number.isFinite(fromEconomy) ? fromEconomy : 0,
            );
            return {
                settlementId: settlement.id,
                territoryId,
                severity: Math.max(0, severity),
            };
        })
        .filter(Boolean)
        .sort((left, right) => right.severity - left.severity || left.territoryId.localeCompare(right.territoryId));
    const highest = sourceRecords[0];
    return {
        severity: highest?.severity ?? 0,
        sourceSettlementIds: sourceRecords.filter((record) => record.severity > 0).map((record) => record.settlementId),
        sourceTerritoryIds: sourceRecords.filter((record) => record.severity > 0).map((record) => record.territoryId),
    };
}

export function roundMissionNumber(value) {
    return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

export function applySupplyConvoyCargoTransfer(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    if (mission.metadata?.cargoReport && mission.metadata.cargoAppliedAtMs != null) return;
    const manifest = mission.metadata?.cargoManifest ?? {};
    const sourceTerritoryId = mission.sourceTerritoryIds?.[0] ?? null;
    const sourceSettlement = getSettlementByTerritoryId(sandbox, sourceTerritoryId);
    const targetSettlement = getSettlementByTerritoryId(sandbox, mission.targetTerritoryId);
    const settlementFactionErrors = [];

    if (!RESOURCE_TYPE_VALUES.includes(manifest.resourceType)) {
        settlementFactionErrors.push('cargo manifest requires an explicit catalog resource');
    }
    if (!sourceTerritoryId || sourceSettlement?.territoryId !== sourceTerritoryId
        || state.territories?.[sourceTerritoryId]?.owner !== mission.factionId
        || sourceSettlement?.factionId !== mission.factionId) {
        settlementFactionErrors.push('source settlement is not controlled by mission faction');
    }
    if (!mission.targetTerritoryId || targetSettlement?.territoryId !== mission.targetTerritoryId
        || state.territories?.[mission.targetTerritoryId]?.owner !== mission.factionId
        || targetSettlement?.factionId !== mission.factionId) {
        settlementFactionErrors.push('target settlement is not controlled by mission faction');
    }

    const result = settlementFactionErrors.length > 0
        ? {
            ok: false,
            errors: settlementFactionErrors,
            resourceType: manifest.resourceType,
            requestedAmount: manifest.requestedAmount,
            transferredAmount: 0,
            sourceSettlementId: sourceSettlement?.id ?? null,
            sourceTerritoryId,
            targetSettlementId: targetSettlement?.id ?? null,
            targetTerritoryId: mission.targetTerritoryId ?? null,
            sourceStockpileBefore: null,
            sourceStockpileAfter: null,
            targetStockpileBefore: null,
            targetStockpileAfter: null,
        }
        : transferSettlementResources(state, {
            amount: manifest.requestedAmount,
            nowMs: now,
            resourceType: manifest.resourceType,
            sourceTerritoryId,
            targetTerritoryId: mission.targetTerritoryId,
        });
    const cargoReport = {
        ...result,
        appliedAtMs: now,
        assignedEntityIds: [...(mission.assignedEntityIds || [])],
    };

    if (cargoReport.ok) {
        const targetT = state.territories?.[mission.targetTerritoryId];
        if (targetT && !Object.isFrozen(targetT) && targetT.supply_line_connected === false) {
            targetT.field_supply = Math.min(FIELD_SUPPLY_MAX, Math.round((Number(targetT.field_supply) || 0) + 45));
            targetT.is_supplied = true;
            targetT.supply_source = 'field';
            if ((Number(targetT.supply_load_ratio) || 0) >= 1.9) {
                targetT.supply_load_ratio = 0.85;
            }
            targetT.has_supply_shortage = false;
            targetT.supply_shortage_severity = 0;
        }
    }

    mission.metadata = {
        ...(mission.metadata || {}),
        cargoAppliedAtMs: now,
        cargoReport,
    };
    mission.assignedEntityIds.forEach((entityId) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity) {
            return;
        }
        sandbox.entities.byId[entityId] = {
            ...entity,
            metadata: {
                ...(entity.metadata || {}),
                lastCargoReport: {
                    ok: cargoReport.ok,
                    resourceType: cargoReport.resourceType,
                    transferredAmount: cargoReport.transferredAmount,
                    sourceSettlementId: cargoReport.sourceSettlementId,
                    targetSettlementId: cargoReport.targetSettlementId,
                    appliedAtMs: now,
                },
            },
        };
    });
    appendMissionEvent(sandbox, {
        type: cargoReport.ok ? 'supply_cargo_transferred' : 'supply_cargo_unavailable',
        missionId: mission.id,
        cargoReport,
        factionId: mission.factionId,
        territoryIds: [mission.targetTerritoryId, sourceTerritoryId].filter(Boolean),
        message: cargoReport.ok
            ? `Supply convoy moved ${cargoReport.transferredAmount} ${cargoReport.resourceType} from ${cargoReport.sourceSettlementId} to ${cargoReport.targetSettlementId}.`
            : `Supply convoy reached ${mission.targetTerritoryId} but cargo transfer failed: ${(cargoReport.errors || []).join('; ') || 'unknown reason'}.`,
        occurredAtMs: now,
    });
}

function getSettlementByTerritoryId(sandbox, territoryId) {
    const settlementId = territoryId ? sandbox.settlements?.byTerritoryId?.[territoryId] : null;
    return settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
}
