import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../game/sovereignty/worldSiteCatalog.js';
import { segmentSiteFootprintHit, siteFootprintDistance } from '../../game/sovereignty/worldSiteGeometry.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../game/battlefield/battlefieldCatalog.js';
import { hasClearLineOnRaster } from '../../game/battlefield/continuousPathfinding.js';
import { firstSiteAlongRoute, routeAroundSites } from '../../game/battlefield/navigation/siteNavigation.js';
import { FIELD_COVER_FIRE_PHASES, FIELD_COVER_PROFILES } from '../../game/battlefield/fieldCoverProfiles.js';

const COVER_SEARCH_WORLD = 2.65;
const SLOT_CLEARANCE_WORLD = 0.23;
const SLOT_ARRIVAL_WORLD = 0.105;
const SLOT_RESERVATION_STEPS = 12;
const SIDE_FIRE_CLEARANCE_WORLD = 0.28;

function worldDistance(x, y, tx, ty) {
    return Math.hypot((tx - x) * SANDTABLE_WORLD_W, (ty - y) * SANDTABLE_WORLD_H);
}

function fromCoverLocal(footprint, x, z) {
    return {
        x: footprint.x + (footprint.cos * x + footprint.sin * z) / SANDTABLE_WORLD_W,
        y: footprint.y + (-footprint.sin * x + footprint.cos * z) / SANDTABLE_WORLD_H,
    };
}

export function cacheFieldCoverLayout(sim, site, owner, footprint) {
    const profile = FIELD_COVER_PROFILES[site.kind];
    if (!profile || !footprint || owner < 0 || site.status === 'constructing' || site.status === 'ruined' || site.hp <= 0) return null;

    let layout = sim._fieldCoverLayoutsById.get(site.id);
    if (!layout || layout.owner !== owner || layout.footprint.x !== footprint.x || layout.footprint.y !== footprint.y
        || layout.footprint.cos !== footprint.cos || layout.footprint.sin !== footprint.sin || layout.footprint.scale !== footprint.scale) {
        const halfWidth = profile.width * footprint.scale / 2;
        const halfDepth = profile.depth * footprint.scale / 2;
        layout = { id: site.id, owner, footprint, profile, slots: [] };
        const rowPositions = halfWidth >= 0.4 ? [-0.63, 0, 0.63] : [-0.63, 0.63];
        for (const side of [-1, 1]) {
            const z = side * (halfDepth + SLOT_CLEARANCE_WORLD);
            const detours = [-1, 1].map((end) => {
                const x = end * (halfWidth + SLOT_CLEARANCE_WORLD);
                return [fromCoverLocal(footprint, x, -z), fromCoverLocal(footprint, x, z)];
            });
            for (const fraction of rowPositions) {
                const point = fromCoverLocal(footprint, fraction * halfWidth, z);
                const firePoints = profile.canPeekOver ? [] : [-1, 1].map((end) =>
                    fromCoverLocal(footprint, end * (halfWidth + SIDE_FIRE_CLEARANCE_WORLD), z));
                layout.slots.push({ ...point, layout, detours, firePoints, unit: -1, reservedAt: -1, route: null, next: 0 });
            }
        }
        sim._fieldCoverLayoutsById.set(site.id, layout);
    }
    layout.revision = sim._fieldCoverCacheRevision;
    return layout;
}

export function isProtectedFrom(slot, attackerX, attackerY, x = slot.x, y = slot.y) {
    if (!Number.isFinite(attackerX) || !Number.isFinite(attackerY)) return false;
    const hit = segmentSiteFootprintHit(slot.layout.footprint, attackerX, attackerY, x, y);
    return hit > 0 && hit < 1;
}

function activeFieldCoverSlot(sim, unit) {
    const slot = sim._fieldCoverSlots?.[unit];
    if (!slot || slot.unit !== unit || slot.uid !== sim.unitUid[unit] || !sim.alive[unit] || sim.embarkedFerryId[unit] >= 0) return null;
    const layout = slot.layout;
    if (!isCoverOrder(sim.orderMode[unit])) return null;
    if (layout.owner !== sim.factionIdx[unit] || layout !== sim._fieldCoverLayoutsById.get(layout.id)) return null;
    const sites = sim._lastStateRef?.worldSites?.byId;
    const site = sites?.[layout.id];
    if (sites && (!site || site.status === 'ruined' || site.status === 'constructing' || site.hp <= 0
        || site.ownerFactionId !== sim.factionIds[layout.owner])) return null;
    return slot;
}

export function captureFieldCoverAssignments(sim, unitLength) {
    const assignments = [];
    for (let unit = 0; unit < unitLength; unit += 1) {
        const slot = activeFieldCoverSlot(sim, unit);
        if (!slot?.route?.[slot.next]) continue;
        assignments.push({
            unit,
            unitUid: slot.uid,
            siteId: slot.layout.id,
            slotIndex: slot.layout.slots.indexOf(slot),
            reservedAt: slot.reservedAt,
            waypoints: slot.route.slice(slot.next, -1).map(({ x, y }) => ({ x, y })),
            ...(slot.fireControl ? { fireControl: { ...slot.fireControl } } : {}),
        });
    }
    return assignments;
}

export function restoreFieldCoverAssignments(sim, assignments) {
    if (!Array.isArray(assignments)) return;
    for (const assignment of assignments) {
        if (!assignment) continue;
        const { unit, unitUid, siteId, slotIndex, reservedAt, waypoints, fireControl } = assignment;
        if (!Number.isInteger(unit) || !sim.alive[unit] || sim.unitUid[unit] !== unitUid
            || sim.embarkedFerryId[unit] >= 0 || sim._fieldCoverSlots[unit] || !isCoverOrder(sim.orderMode[unit])) continue;

        const layout = sim._fieldCoverLayoutsById.get(siteId);
        if (!layout || layout.owner !== sim.factionIdx[unit] || !Number.isInteger(slotIndex)) continue;
        const slot = layout.slots[slotIndex];
        if (!slot || slot.unit >= 0 || !Array.isArray(waypoints) || waypoints.length > 2
            || !waypoints.every((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y))) continue;

        slot.unit = unit;
        slot.uid = unitUid;
        slot.reservedAt = Number.isInteger(reservedAt) ? Math.min(reservedAt, sim.stepCount) : sim.stepCount;
        slot.route = [...waypoints, slot];
        slot.next = 0;
        if (fireControl && Object.values(FIELD_COVER_FIRE_PHASES).includes(fireControl.phase)
            && Number.isFinite(fireControl.untilSec)) {
            slot.fireControl = { phase: fireControl.phase, untilSec: fireControl.untilSec };
            if (fireControl.pointIndex === null) slot.fireControl.pointIndex = null;
            if (Number.isInteger(fireControl.pointIndex) && slot.firePoints[fireControl.pointIndex]) {
                slot.fireControl.pointIndex = fireControl.pointIndex;
            }
        }
        sim._fieldCoverSlots[unit] = slot;
    }
}

export function getUnitFieldCoverProtection(sim, unit, attackerX, attackerY) {
    const slot = activeFieldCoverSlot(sim, unit);
    if (!slot) return 0;
    const x = sim.x[unit];
    const y = sim.y[unit];
    if (worldDistance(x, y, slot.x, slot.y) > SLOT_ARRIVAL_WORLD) return 0;
    if (attackerX !== undefined && !isProtectedFrom(slot, attackerX, attackerY, x, y)) return 0;
    const phase = slot.fireControl?.phase;
    const exposure = phase === FIELD_COVER_FIRE_PHASES.PEEKING || phase === FIELD_COVER_FIRE_PHASES.EXPOSED;
    return slot.layout.profile.protection * (exposure ? 0.55 : 1);
}

export function getUnitPeekCoverSlot(sim, unit) {
    const slot = activeFieldCoverSlot(sim, unit);
    if (!slot) return null;
    const distance = worldDistance(sim.x[unit], sim.y[unit], slot.x, slot.y);
    const phase = slot.fireControl?.phase;
    const atFirePoint = phase === FIELD_COVER_FIRE_PHASES.PEEKING || phase === FIELD_COVER_FIRE_PHASES.EXPOSED
        || phase === FIELD_COVER_FIRE_PHASES.SUPPRESSED;
    return distance <= SLOT_ARRIVAL_WORLD || (atFirePoint && distance <= COVER_SEARCH_WORLD) ? slot : null;
}

export function getUnitFieldCoverFirePhase(sim, unit) {
    if (!sim._fieldCoverSlots?.[unit]?.fireControl) return null;
    return getUnitPeekCoverSlot(sim, unit)?.fireControl?.phase ?? null;
}

export function releaseFieldCoverSlot(sim, unit) {
    const slot = sim._fieldCoverSlots[unit];
    if (!slot) return;
    if (slot.unit === unit) {
        slot.unit = -1;
        slot.route = null;
        slot.fireControl = null;
    }
    sim._fieldCoverSlots[unit] = null;
}

function isCoverOrder(mode) {
    return mode === UNIT_ORDER_MODES.LOOSE_PATROL || mode === UNIT_ORDER_MODES.GARRISON_LINE || mode === UNIT_ORDER_MODES.CORPS_HOLD;
}

export function canUseFieldCover(spec, role, mode) {
    return isCoverOrder(mode)
        && !spec.isVehicle && !spec.isMounted && !spec.isMelee
        && (role === BATTLEFIELD_ROLES.RIFLEMAN || role === BATTLEFIELD_ROLES.ARCHER || role === BATTLEFIELD_ROLES.MG_TROOPER
            || role === BATTLEFIELD_ROLES.ROCKET_TROOPER || role === BATTLEFIELD_ROLES.VANGUARD
            || role === BATTLEFIELD_ROLES.CAPTAIN || role === BATTLEFIELD_ROLES.MILITIA);
}

function routeLegClear(sim, raster, x, y, tx, ty) {
    if (!hasClearLineOnRaster(raster, x, y, tx, ty, 0)) return false;
    if (sim._siteNavigation) return !firstSiteAlongRoute(sim._siteNavigation, x, y, tx, ty, 0.026);
    const left = Math.max(0, Math.floor(Math.min(x, tx) * sim.hashW) - 1);
    const right = Math.min(sim.hashW - 1, Math.floor(Math.max(x, tx) * sim.hashW) + 1);
    const bottom = Math.max(0, Math.floor(Math.min(y, ty) * sim.hashH) - 1);
    const top = Math.min(sim.hashH - 1, Math.floor(Math.max(y, ty) * sim.hashH) + 1);
    for (let hy = bottom; hy <= top; hy += 1) {
        for (let hx = left; hx <= right; hx += 1) {
            for (let s = sim._siteCellHead[hy * sim.hashW + hx]; s >= 0; s = sim._siteNext[s]) {
                const footprint = sim._siteFootprints[s];
                if (footprint && (siteFootprintDistance(footprint, tx, ty) < 0.12
                    || segmentSiteFootprintHit(footprint, x, y, tx, ty) !== Infinity)) return false;
            }
        }
    }
    return true;
}

export function isSideFiringPointOpen(slot, point, threatX, threatY) {
    return Boolean(point && segmentSiteFootprintHit(slot.layout.footprint, point.x, point.y, threatX, threatY) === Infinity);
}

export function findSideFiringPoint(sim, raster, unit, slot, threatX, threatY) {
    let nearest = -1;
    let distance = Infinity;
    const x = sim.x[unit];
    const y = sim.y[unit];
    for (let i = 0; i < slot.firePoints.length; i += 1) {
        const point = slot.firePoints[i];
        const nextDistance = worldDistance(x, y, point.x, point.y);
        if (nextDistance >= distance || !isSideFiringPointOpen(slot, point, threatX, threatY)
            || !routeLegClear(sim, raster, x, y, point.x, point.y)) continue;
        const taken = slot.layout.slots.some((other) => {
            const active = other.firePoints[other.fireControl?.pointIndex];
            return active?.x === point.x && active.y === point.y && slotReserved(sim, other, unit);
        });
        if (taken) continue;
        nearest = i;
        distance = nextDistance;
    }
    return nearest;
}

function findCoverRoute(sim, raster, x, y, slot) {
    if (routeLegClear(sim, raster, x, y, slot.x, slot.y)) return [slot];
    let best = null;
    let bestDistance = Infinity;
    for (const [entry, approach] of slot.detours) {
        if (!routeLegClear(sim, raster, approach.x, approach.y, slot.x, slot.y)) continue;
        if (routeLegClear(sim, raster, x, y, approach.x, approach.y)) {
            const distance = worldDistance(x, y, approach.x, approach.y) + worldDistance(approach.x, approach.y, slot.x, slot.y);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = [approach, slot];
            }
        } else if (routeLegClear(sim, raster, x, y, entry.x, entry.y) && routeLegClear(sim, raster, entry.x, entry.y, approach.x, approach.y)) {
            const distance = worldDistance(x, y, entry.x, entry.y) + worldDistance(entry.x, entry.y, approach.x, approach.y)
                + worldDistance(approach.x, approach.y, slot.x, slot.y);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = [entry, approach, slot];
            }
        }
    }
    if (best || !sim._siteNavigation) return best;
    const index = sim._siteNavigation;
    const obstacle = firstSiteAlongRoute(index, x, y, slot.x, slot.y, 0.026);
    const route = obstacle && routeAroundSites(index, x, y, slot.x, slot.y, 0.026, obstacle);
    return route ? [...route.slice(1, -1).map(([x, y]) => ({ x, y })), slot] : null;
}

function slotReserved(sim, slot, unit) {
    const other = slot.unit;
    return other >= 0 && other !== unit && sim.alive[other] && sim.unitUid[other] === slot.uid
        && sim.stepCount - slot.reservedAt <= SLOT_RESERVATION_STEPS;
}

export function selectFieldCoverPoint(sim, raster, unit, x, y, hx, hy, threatX, threatY, postRadius = null) {
    let slot = activeFieldCoverSlot(sim, unit);
    const evaluate = ((sim.stepCount + unit) % 5) === 0;
    const firePoint = slot?.firePoints[slot.fireControl?.pointIndex];
    const waypoint = firePoint ?? slot?.route?.[slot.next];
    if (!slot || !isProtectedFrom(slot, threatX, threatY) || worldDistance(x, y, slot.x, slot.y) > COVER_SEARCH_WORLD * 1.3
        || (postRadius && worldDistance(sim.homeX[unit], sim.homeY[unit], slot.x, slot.y) > postRadius)
        || (evaluate && (!waypoint || !routeLegClear(sim, raster, x, y, waypoint.x, waypoint.y)))) {
        releaseFieldCoverSlot(sim, unit);
        slot = null;
    }
    if (!slot && evaluate) {
        let score = -Infinity;
        let route = null;
        for (let row = Math.max(0, hy - 2); row <= Math.min(sim.hashH - 1, hy + 2); row += 1) {
            for (let col = Math.max(0, hx - 2); col <= Math.min(sim.hashW - 1, hx + 2); col += 1) {
                for (let s = sim._siteCellHead[row * sim.hashW + col]; s >= 0; s = sim._siteNext[s]) {
                    const layout = sim._siteFieldCoverLayouts[s];
                    if (!layout || layout.owner !== sim.factionIdx[unit]) continue;
                    for (const candidate of layout.slots) {
                        const distance = worldDistance(x, y, candidate.x, candidate.y);
                        const value = layout.profile.protection * 2 - distance / COVER_SEARCH_WORLD;
                        if (distance > COVER_SEARCH_WORLD || value <= score || slotReserved(sim, candidate, unit)) continue;
                        if (postRadius && worldDistance(sim.homeX[unit], sim.homeY[unit], candidate.x, candidate.y) > postRadius) continue;
                        if (!isProtectedFrom(candidate, threatX, threatY)) continue;
                        const steps = findCoverRoute(sim, raster, x, y, candidate);
                        if (!steps) continue;
                        score = value;
                        route = steps;
                        slot = candidate;
                    }
                }
            }
        }
        if (slot) {
            slot.unit = unit;
            slot.uid = sim.unitUid[unit];
            slot.route = route;
            slot.next = 0;
            slot.fireControl = null;
            sim._fieldCoverSlots[unit] = slot;
        }
    }
    if (!slot) return null;
    slot.reservedAt = sim.stepCount;
    if (slot.firePoints[slot.fireControl?.pointIndex]) return slot.firePoints[slot.fireControl.pointIndex];
    let target = slot.route[slot.next];
    if (worldDistance(x, y, target.x, target.y) <= SLOT_ARRIVAL_WORLD) {
        if (target === slot) return slot;
        slot.next += 1;
        target = slot.route[slot.next];
    }
    return target;
}
