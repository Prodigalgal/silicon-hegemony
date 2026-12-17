import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W } from '../../sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { clampToPassablePlanePoint } from '../continuousPathfinding.js';
import { getGroundEquipmentCrewProfile } from '../equipmentCrewCatalog.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { FOOT_SPEED } from '../unitLocomotion.js';
import { crewFatigue } from '../movementPace.js';
import { getAirMissionPose } from '../../missions/airNaval/airMissionMotion.js';
import { deckStand, resolveCarrierDeck } from '../../missions/airNaval/carrierDeck.js';
import { getNavalMissionPose } from '../../missions/airNaval/navalMissionMotion.js';
import { steerAroundUnitSites } from '../navigation/siteNavigation.js';
import { cabDoorPose, cabClimbPose, TRUCK_CAB } from '../logistics/truckCab.js';
import { chariotDeck, deckClimb } from '../logistics/chariotDeck.js';
import { cartBoarding, CART_BENCH } from '../logistics/cartBench.js';
import { getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { stepDeckDeparture, stepDeckOrders } from './chariotRelief.js';
import { hasMedicalMovementOverride } from './medicalWounds.js';

import { cabPoint, findCartDriver, findCrewMember, fitForDeck, moveTo, offsetPoint, stationPoint, releaseCrewMember } from './crewAccess.js';
const LEGACY_CABIN_BASE = 2_000_000;
const MOUNT_DURATION = 0.96;
const ACCESS_SWING_SECONDS = 0.28;

export function attachGroundEquipmentCrew(sim, equipment, siteId) {
    const role = sim.role[equipment];
    const era = sim.unitEra[equipment];
    const profile = getGroundEquipmentCrewProfile(role, era);
    if (!profile) return;
    const { radius, width, height, length } = getGroundUnitDimensions(role, era);
    const halfWidth = width * METRES_PER_WORLD_UNIT / 2;
    const halfLength = length * METRES_PER_WORLD_UNIT / 2;
    return attachEquipmentCrew(sim, equipment, profile, {
        factionIdx: sim.factionIdx[equipment], uid: sim.unitUid[equipment], role, era,
        siteId, halfWidth, halfLength, clearanceRadius: radius * METRES_PER_WORLD_UNIT,
        mountHeight: height * METRES_PER_WORLD_UNIT * (role === ROLE.TANK ? 0.84 : 0.48),
        rearEntry: role === ROLE.CHARIOT && era >= 3,
        openPlatform: role === ROLE.CHARIOT && era <= 1,
        anchor: { x: sim.x[equipment], y: sim.y[equipment], yaw: sim.yaw[equipment] },
    });
}

export function staffStartingEquipment(sim, state, equipment) {
    const crew = attachGroundEquipmentCrew(sim, equipment, null);
    if (!crew) return 0;
    return fillStartingEquipmentCrew(sim, state, equipment, crew);
}

export function fillStartingEquipmentCrew(sim, state, equipment, crew) {
    let recruited = 0;
    const deck = chariotDeck(crew);
    for (let seat = 0; seat < crew.members.length; seat += 1) {
        const [x, y] = deck ? stationPoint(crew, seat) : crew.enclosed ? [crew.anchor.x, crew.anchor.y]
            : clampToPassablePlanePoint(state.campaignMap, ...stationPoint(crew, seat), 5);
        const index = sim.spawnUnit({ factionId: sim.factionIds[crew.factionIdx], role: ROLE.RIFLEMAN,
            eraIndex: crew.era, x, y, exactPosition: true });
        if (index < 0) break;
        if (deck) sim.yaw[index] = sim.prevYaw[index] = crew.anchor.yaw;
        const member = { index, uid: sim.unitUid[index], equipment, seat, phase: crew.enclosed ? 'seated' : 'stationed' };
        crew.members[seat] = member;
        sim.equipmentCrewByUnit.set(index, member);
        if (crew.enclosed) sim.embarkedFerryId[index] = crew.cabinId;
        recruited += 1;
    }
    if (recruited === crew.members.length) crew.everFullyStaffed = true;
    return recruited;
}

export function attachEquipmentCrew(sim, key, profile, carrier) {
    const crew = {
        ...carrier,
        stations: [...profile.stations],
        enclosed: profile.enclosed,
        cabinId: typeof key === 'number' ? LEGACY_CABIN_BASE + key : sim.nextEquipmentCabinId++,
        members: Array(profile.stations.length).fill(null),
        nextMusterAt: sim.simTimeSec,
        accessOpen: 0,
        prevAccessOpen: 0,
    };
    sim.equipmentCrews.set(key, crew);
    sim.summaryRevision += 1;
    return crew;
}

function memberReady(sim, member) {
    return (member?.phase === 'seated' || member?.phase === 'stationed') && sim.alive[member.index]
        && sim.unitUid[member.index] === member.uid && !hasMedicalMovementOverride(sim, member.index);
}

export function equipmentLacksCrew(sim, key) {
    const crew = sim.equipmentCrews?.get(key);
    return Boolean(crew && (crew.parked || crew.deckOrder || crew.accessOpen > 0 || crew.members.some((member) => !memberReady(sim, member))));
}

export function equipmentCannotOperate(sim, key, operation) {
    const crew = sim.equipmentCrews.get(key);
    if (!crew) return false;
    if (typeof key !== 'number' || !crew.everFullyStaffed || !crew.enclosed
        || crew.parked || crew.deckOrder || crew.accessOpen > 0) return equipmentLacksCrew(sim, key);
    if (operation === 'move') return !memberReady(sim, crew.members[crew.stations.indexOf('driver')]);
    return crew.stations.some((station, i) => (station === 'gunner' || station === 'loader') && !memberReady(sim, crew.members[i]));
}

export function describeEquipmentCrew(sim, key) {
    const crew = sim.equipmentCrews.get(key);
    if (!crew) return null;
    const ready = crew.members.map((member) => Boolean(memberReady(sim, member)));
    const deck = chariotDeck(crew);
    const status = deck && (crew.parked ? 'parked' : crew.deckOrder?.stage ?? 'active');
    const aboard = ready.filter(Boolean).length;
    return { aboard, required: ready.length, enclosed: crew.enclosed, accessOpen: crew.accessOpen ?? 0,
        status: crew.parked ? 'parked' : aboard === ready.length && !crew.accessOpen ? 'ready'
            : crew.underway ? 'underway_missing_crew' : crew.members.some(member => !member) ? 'waiting_crew' : 'boarding',
        canMove: !equipmentCannotOperate(sim, key, 'move'),
        canFire: !equipmentCannotOperate(sim, key, 'fire'),
        ...(deck && { deckStatus: status, reliefUid: crew.relief?.uid ?? null }),
        stations: crew.stations.map((job, index) => {
            const member = crew.members[index];
            const station = { job, ready: ready[index], phase: member?.phase ?? 'vacant' };
            if (deck && member && sim.alive[member.index] && sim.unitUid[member.index] === member.uid) {
                station.uid = member.uid;
                station.name = sim.unitName[member.index];
                station.fatigue = Math.round(100 * sim.fatigue[member.index]);
                if (member.phase === 'dismounting' && !member.progress) station.phase = 'unpacking';
                if (member.phase === 'mounting' && member.stowProgress < 1) station.phase = 'stowing';
            }
            return station;
        }) };
}

function stepCabDriver(sim, crew, index, pose, dt) {
    const [x, y] = cabPoint(crew, pose);
    sim.vx[index] = (x - sim.x[index]) / dt;
    sim.vy[index] = (y - sim.y[index]) / dt;
    sim.x[index] = x;
    sim.y[index] = y;
    sim.yaw[index] = crew.anchor.yaw + pose.yaw;
}

function musterCrew(sim, state, key, crew, seat) {
    const member = crew.cartScale ? findCartDriver(sim, state, key, crew) : findCrewMember(sim, state, key, crew, seat);
    if (!member) return;
    member.lastApproachAtSec = sim.simTimeSec;
    member.approachWaypoint = member.waypoint;
    crew.members[seat] = member;
    sim.equipmentCrewByUnit.set(member.index, member);
    sim.summaryRevision += 1;
}

export function relocateAircraftCrew(sim, state, crew, stand, entry) {
    for (const member of crew.members) {
        if (!member || member.phase === 'seated') continue;
        releaseCrewMember(sim, state, crew, member);
        crew.members[member.seat] = null;
    }
    crew.aircraftStand = stand;
    crew.anchor = { x: stand.planeX, y: stand.planeY, yaw: stand.yaw };
    crew.entry = entry;
    crew.nextMusterAt = sim.simTimeSec;
    sim.summaryRevision += 1;
}

export function detachEquipmentCrew(sim, state, key, { lost = false } = {}) {
    const crew = sim.equipmentCrews.get(key);
    if (!crew) return;
    if (crew.relief) releaseCrewMember(sim, state, crew, crew.relief);
    for (const member of crew.members) {
        if (!member) continue;
        if (lost && member.phase === 'seated' && memberReady(sim, member)) sim.killUnit(member.index);
        releaseCrewMember(sim, state, crew, member);
    }
    sim.equipmentCrews.delete(key);
    sim.summaryRevision += 1;
}

function stepCrewMember(sim, crew, member, dt) {
    const { index, seat } = member;
    const deck = chariotDeck(crew);
    const platform = deck || crew.cartScale;
    if (member.phase === 'seated') {
        if (platform) {
            [sim.x[index], sim.y[index]] = stationPoint(crew, seat);
            sim.yaw[index] = crew.anchor.yaw;
        } else {
            sim.x[index] = crew.anchor.x;
            sim.y[index] = crew.anchor.y;
        }
    } else if (member.phase === 'approach') {
        const goal = member.path[member.waypoint];
        // Cart routes already include the parked body and the walkable yard.
        const detour = crew.cartScale ? null : steerAroundUnitSites(sim, index, sim.x[index], sim.y[index], ...goal);
        // Bring the last steps down to walking pace before taking the rear step.
        const metres = platform ? Math.hypot((goal[0] - sim.x[index]) * W, (goal[1] - sim.y[index]) * H) * METRES_PER_WORLD_UNIT : 0;
        const pace = platform ? Math.min(FOOT_SPEED.JOG, Math.sqrt(0.92 ** 2 + 2.7 * metres)) : FOOT_SPEED.JOG;
        const arrived = moveTo(sim, index, detour ?? goal, pace, dt, platform ? 2.35 : Infinity);
        // Two shoulder-to-shoulder operators can be pushed 3 cm apart at
        // the narrow rear step. Plant the final foot within reach of it.
        const atStep = platform && member.waypoint === member.path.length - 1 && metres <= 0.04;
        if ((!arrived && !atStep) || (detour && (detour[0] !== goal[0] || detour[1] !== goal[1]))) return;
        member.waypoint += 1;
        if (member.waypoint < member.path.length) return;
        if (platform) {
            const entry = stationPoint(crew, seat, true);
            if (Math.hypot((sim.x[index] - entry[0]) * W, (sim.y[index] - entry[1]) * H) > metresToWorld(0.07)) {
                member.path = [goal, entry];
                member.waypoint = 1;
                return;
            }
            [sim.x[index], sim.y[index]] = entry;
            member.startYaw = sim.yaw[index];
            member.progress = member.prevProgress = 0;
            member.stowProgress = member.prevStowProgress = 0;
        }
        member.phase = crew.enclosed ? (crew.openPlatform ? 'mounting' : 'opening') : 'positioning';
        member.start = [sim.x[index], sim.y[index]];
        sim.vx[index] = sim.vy[index] = 0;
        sim.summaryRevision += 1;
    } else if (member.phase === 'opening') {
        if (crew.cabScale) stepCabDriver(sim, crew, index, cabDoorPose(crew.accessOpen), dt);
        else {
            const dx = crew.anchor.x - sim.x[index];
            const dy = crew.anchor.y - sim.y[index];
            sim.yaw[index] = Math.atan2(dx * W, dy * H);
            sim.vx[index] = sim.vy[index] = 0;
        }
        if (crew.accessOpen >= 1) {
            member.phase = 'mounting';
            sim.summaryRevision += 1;
        }
    } else if (member.phase === 'stationed' || member.phase === 'positioning') {
        const atStation = moveTo(sim, index, stationPoint(crew, seat), FOOT_SPEED.WALK, dt);
        const dx = crew.anchor.x - sim.x[index];
        const dy = crew.anchor.y - sim.y[index];
        if (atStation) {
            sim.yaw[index] = Math.atan2(dx * W, dy * H);
            if (member.phase !== 'stationed') sim.summaryRevision += 1;
            member.phase = 'stationed';
        }
    } else if (member.phase === 'mounting') {
        member.prevProgress = member.progress;
        // Older snapshots already in the climb have passed the preparation step.
        if (deck && member.stowProgress != null) {
            member.prevStowProgress = member.stowProgress;
            const prep = Math.min(dt, (1 - member.stowProgress) * deck.stowSeconds);
            member.stowProgress = Math.min(1, member.stowProgress + prep / deck.stowSeconds);
            dt -= prep;
            if (dt < 1e-8) return;
        }
        const duration = crew.cartScale ? CART_BENCH.seconds : crew.cabScale ? TRUCK_CAB.climbSeconds : deck?.duration ?? MOUNT_DURATION;
        member.progress = Math.min(1, member.progress + dt / duration);
        if (deck) {
            const step = deckClimb(deck, seat, member.progress);
            const [x, y] = offsetPoint(crew.anchor, step.x, step.z);
            sim.vx[index] = (x - sim.x[index]) / dt;
            sim.vy[index] = (y - sim.y[index]) / dt;
            sim.x[index] = x;
            sim.y[index] = y;
            sim.yaw[index] = crew.anchor.yaw;
        } else if (crew.cartScale) {
            const start = (member.startYaw ?? crew.anchor.yaw) - crew.anchor.yaw;
            stepCabDriver(sim, crew, index, cartBoarding(member.progress, crew.entrySide, start), dt);
        } else if (crew.cabScale) stepCabDriver(sim, crew, index, cabClimbPose(member.progress), dt);
        else {
            const target = stationPoint(crew, seat);
            const travel = member.progress * member.progress * (3 - 2 * member.progress);
            sim.x[index] = member.start[0] + (target[0] - member.start[0]) * travel;
            sim.y[index] = member.start[1] + (target[1] - member.start[1]) * travel;
            sim.yaw[index] = Math.atan2((target[0] - member.start[0]) * W, (target[1] - member.start[1]) * H);
        }
        if (member.progress < 1) return;
        member.phase = 'seated';
        sim.embarkedFerryId[index] = crew.cabinId;
        sim.vx[index] = sim.vy[index] = 0;
        sim.summaryRevision += 1;
    }
}

// A relocation (or a saved climb using an older side entrance) can leave
// the steps out of reach. Release the reservation and use normal routing
// from the operator's last real position on the next muster.
function missedDeck(sim, crew, member) {
    const deck = chariotDeck(crew);
    if ((!deck && !crew.cartScale) || member.phase === 'seated') return false;
    const { index, seat } = member;
    if ((member.phase === 'approach' || member.phase === 'mounting') && !fitForDeck(sim, index)) return true;
    if (member.phase === 'mounting' || member.phase === 'dismounting') {
        const pose = deck ? deckClimb(deck, seat, member.progress) : cartBoarding(member.progress, crew.entrySide);
        const [x, y] = deck ? offsetPoint(crew.anchor, pose.x, pose.z) : cabPoint(crew, pose);
        return Math.hypot((sim.x[index] - x) * W, (sim.y[index] - y) * H) > metresToWorld(0.28);
    }
    if (member.phase !== 'approach') return false;
    const [x, y] = stationPoint(crew, seat, true);
    const goal = member.path.at(-1);
    return Math.hypot((goal[0] - x) * W, (goal[1] - y) * H) > metresToWorld(0.28);
}

function cannotContinueBoarding(sim, member) {
    if (member.phase === 'seated') return false;
    if (hasMedicalMovementOverride(sim, member.index)) return true;
    if (member.phase !== 'approach') return false;
    const point = member.path[member.waypoint];
    if (!point) return true;
    const distance = Math.hypot((sim.x[member.index] - point[0]) * W, (sim.y[member.index] - point[1]) * H);
    if (member.approachWaypoint !== member.waypoint || member.approachDistance == null || distance < member.approachDistance - metresToWorld(0.15)) {
        member.approachWaypoint = member.waypoint;
        member.approachDistance = distance;
        member.lastApproachAtSec = sim.simTimeSec;
        return false;
    }
    return sim.simTimeSec - (member.lastApproachAtSec ?? sim.simTimeSec) > 14;
}

export function stepEquipmentCrews(sim, state, dt) {
    const activeTransports = sim.convoys.some((convoy) => convoy.crewKey)
        ? new Map(sim.convoys.filter((convoy) => convoy.crewKey).map((convoy) => [convoy.id, convoy])) : null;
    for (const [key, crew] of sim.equipmentCrews) {
        let roadVehicle = null;
        if (typeof key === 'number') {
            if (!sim.alive[key] || sim.unitUid[key] !== crew.uid || sim.role[key] !== crew.role) {
                detachEquipmentCrew(sim, state, key);
                continue;
            }
            if (sim.unitEra[key] !== crew.era) {
                detachEquipmentCrew(sim, state, key);
                attachGroundEquipmentCrew(sim, key, crew.siteId);
                continue;
            }
            crew.anchor = { x: sim.x[key], y: sim.y[key], yaw: sim.yaw[key] };
        } else if (crew.transportId != null) {
            const convoy = activeTransports?.get(crew.transportId);
            if (!convoy || convoy.vehicleLossRecorded) {
                detachEquipmentCrew(sim, state, key, { lost: Boolean(convoy?.vehicleLossRecorded) });
                continue;
            }
            if (convoy.mode === 'road') roadVehicle = convoy;
            if (roadVehicle && convoy.eraIndex <= 1) {
                crew.cartScale ??= getSurfaceConvoyBodyScale(convoy);
                crew.anchor = { x: convoy.x, y: convoy.y, yaw: convoy.yaw ?? 0 };
                crew.openPlatform = true;
            }
        } else if (crew.strategic) {
            const entity = state.totalWarSandbox?.entities?.byId?.[key];
            if (!entity || entity.hp <= 0 || sim.factionIds[crew.factionIdx] !== entity.factionId) {
                detachEquipmentCrew(sim, state, key, { lost: crew.underway });
                continue;
            }
            const carrierId = entity.spatial?.carrierId;
            crew.underway = Boolean(entity.missionId || carrierId);
            const mission = state.totalWarSandbox.missions?.byId?.[entity.missionId];
            const flight = getAirMissionPose(entity, mission);
            const deck = carrierId && resolveCarrierDeck(state.campaignMap, state.totalWarSandbox, carrierId, entity.factionId);
            const position = flight ?? deckStand(deck, entity.spatial?.deckBay) ?? getNavalMissionPose(entity, mission)
                ?? crew.aircraftStand ?? entity.spatial;
            if (position) {
                const { planeX: x, planeY: y, yaw, headingX, headingY } = position;
                crew.anchor = { x, y, yaw: yaw ?? Math.atan2(headingX || 0, headingY || 0) };
            }
        }
        if (chariotDeck(crew)) stepDeckOrders(sim, state, key, crew, dt);
        const muster = !crew.parked && !crew.deckOrder && !crew.underway && sim.simTimeSec >= crew.nextMusterAt;
        if (muster) crew.nextMusterAt = sim.simTimeSec + 1.5;
        const previous = crew.accessOpen ?? 0;
        crew.prevAccessOpen = previous;
        const accessNeeded = crew.enclosed && !crew.openPlatform
            && crew.members.some((member) => member?.phase === 'opening' || member?.phase === 'mounting');
        const swing = dt / (crew.cabScale ? TRUCK_CAB.openSeconds : ACCESS_SWING_SECONDS);
        crew.accessOpen = accessNeeded ? Math.min(1, previous + swing) : Math.max(0, previous - swing);
        if (previous > 0 && crew.accessOpen === 0) sim.summaryRevision += 1;
        for (let seat = 0; seat < crew.members.length; seat += 1) {
            const member = crew.members[seat];
            if (!member) {
                if (muster) musterCrew(sim, state, key, crew, seat);
                continue;
            }
            const index = member.index;
            if (!sim.alive[index] || sim.unitUid[index] !== member.uid || sim.factionIdx[index] !== crew.factionIdx
                || missedDeck(sim, crew, member) || cannotContinueBoarding(sim, member)) {
                if (sim.alive[index] && sim.unitUid[index] === member.uid && member.phase === 'approach') {
                    crew.boardingRetry ??= {};
                    crew.boardingRetry[seat] = { uid: member.uid, untilSec: sim.simTimeSec + 7 };
                }
                if (member.phase === 'dismounting' && sim.unitUid[index] === member.uid) sim.embarkedFerryId[index] = -1;
                releaseCrewMember(sim, state, crew, member);
                crew.members[seat] = null;
                sim.summaryRevision += 1;
            } else if (member.phase === 'dismounting' || member.phase === 'clearing') {
                stepDeckDeparture(sim, state, crew, member, dt);
            } else {
                stepCrewMember(sim, crew, member, dt);
                // Seated operators are excluded from the walking fatigue pass.
                if (member.phase === 'seated' && (roadVehicle || typeof key === 'number')) {
                    const moving = roadVehicle ? roadVehicle.vx || roadVehicle.vy : sim.vx[key] || sim.vy[key];
                    sim.fatigue[index] = Math.max(0, Math.min(1, sim.fatigue[index] + dt * (moving ? 0.001 : -0.008)));
                }
            }
        }
        if (!crew.everFullyStaffed && crew.members.every(member => memberReady(sim, member)) && !crew.accessOpen) {
            crew.everFullyStaffed = true;
            sim.summaryRevision++;
        }
        if (roadVehicle) roadVehicle.driverFatigue = crewFatigue(sim, crew);
    }
}

export function rebuildEquipmentCrewIndex(sim, legacyTanks) {
    if (Array.isArray(legacyTanks) && sim.equipmentCrews.size === 0) {
        for (const [equipment, saved] of legacyTanks) {
            const crew = attachGroundEquipmentCrew(sim, equipment, saved.siteId);
            if (crew) {
                crew.members = saved.members.map((member) => member ? { ...member, equipment } : null);
                crew.nextMusterAt = saved.nextMusterAt;
            }
        }
    }
    sim.equipmentCrewByUnit.clear();
    for (const [key, crew] of sim.equipmentCrews) {
        if (typeof key === 'number' && crew.role === ROLE.CHARIOT && crew.era <= 1 && crew.openPlatform == null) {
            crew.openPlatform = true;
            crew.clearanceRadius ??= getGroundUnitDimensions(crew.role, crew.era).radius * METRES_PER_WORLD_UNIT;
        }
        for (const member of crew.relief ? [...crew.members, crew.relief] : crew.members) {
            if (member && sim.alive[member.index] && sim.unitUid[member.index] === member.uid) {
                sim.equipmentCrewByUnit.set(member.index, member);
            }
        }
    }
}

export function isAtEquipmentStation(sim, unit) {
    const phase = sim.equipmentCrewByUnit.get(unit)?.phase;
    return phase === 'opening' || phase === 'mounting' || phase === 'dismounting' || phase === 'positioning' || phase === 'stationed';
}
