import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getFormationProfile, isPhysicalStrategicUnit } from '../../formations/formationCatalog.js';
import { isRetiredGroundFormation } from '../../formations/pixelFormationRules.js';
import { BATTLEFIELD_ROLES, ROLE_KEY_BY_CODE, isCorpsEligibleRole } from '../battlefieldCatalog.js';
import { lineCrossesMountain } from '../continuousPathfinding.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';

const OBSERVATION_INTERVAL_SEC = 0.75;
export const CORPS_CONTACT_RETENTION_SEC = 20;
export const SITE_CONTACT_RETENTION_SEC = 90;
const MAX_CONTACTS_PER_FACTION = 64;
const MAX_SITE_CONTACTS_PER_FACTION = 120;
const UNIT_SIGHT_WORLD = 8;
const SITE_SIGHT_WORLD = 15;
const WATCH_SITE_KINDS = new Set([
    WORLD_SITE_KINDS.CITY,
    WORLD_SITE_KINDS.FORTIFICATION,
    WORLD_SITE_KINDS.CONCRETE_BUNKER,
]);

function canObserve(raster, x, y, observerX, observerY, radius) {
    const dx = (observerX - x) * SANDTABLE_WORLD_W;
    const dy = (observerY - y) * SANDTABLE_WORLD_H;
    return dx * dx + dy * dy <= radius * radius
        && !lineCrossesMountain(raster, observerX, observerY, x, y);
}

function forEachSightCell(x, y, radius, visit) {
    const dx = radius / SANDTABLE_WORLD_W;
    const dy = radius / SANDTABLE_WORLD_H;
    const left = Math.max(0, Math.floor((x - dx) * HASH_W));
    const right = Math.min(HASH_W - 1, Math.floor((x + dx) * HASH_W));
    const top = Math.max(0, Math.floor((y - dy) * HASH_H));
    const bottom = Math.min(HASH_H - 1, Math.floor((y + dy) * HASH_H));
    for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) visit(row * HASH_W + col);
    }
}

function collectObservers(sim, raster, watchByCell, x, y, ownFaction, observers) {
    observers.clear();
    forEachSightCell(x, y, SITE_SIGHT_WORLD, (cell) => {
        const watchers = watchByCell.get(cell);
        if (!watchers) return;
        for (const site of watchers) {
            if (site.faction !== ownFaction && !observers.has(site.faction)
                && canObserve(raster, x, y, site.x, site.y, SITE_SIGHT_WORLD)) observers.add(site.faction);
        }
    });

    const dx = UNIT_SIGHT_WORLD / SANDTABLE_WORLD_W;
    const dy = UNIT_SIGHT_WORLD / SANDTABLE_WORLD_H;
    const left = Math.max(0, Math.floor((x - dx) * HASH_W));
    const right = Math.min(HASH_W - 1, Math.floor((x + dx) * HASH_W));
    const top = Math.max(0, Math.floor((y - dy) * HASH_H));
    const bottom = Math.min(HASH_H - 1, Math.floor((y + dy) * HASH_H));
    const canUseFactionMask = sim.factionIds.length <= 31;
    let ignoredMask = ownFaction >= 0 ? 1 << ownFaction : 0;
    for (const faction of observers) ignoredMask |= 1 << faction;

    for (let row = top; row <= bottom; row += 1) {
        if (canUseFactionMask && !(sim._rowFactionMask[row] & ~ignoredMask)) continue;
        for (let col = left; col <= right; col += 1) {
            const cell = row * HASH_W + col;
            const possibleObservers = sim._cellFactionMask[cell];
            if (canUseFactionMask && !(possibleObservers & ~ignoredMask)) continue;
            for (let unit = sim.cellHead[cell]; unit >= 0; unit = sim.nextUnit[unit]) {
                const faction = sim.factionIdx[unit];
                if (faction === ownFaction || observers.has(faction) || sim.role[unit] === BATTLEFIELD_ROLES.ZOMBIE) continue;
                if (canObserve(raster, x, y, sim.x[unit], sim.y[unit], UNIT_SIGHT_WORLD)) {
                    observers.add(faction);
                    ignoredMask |= 1 << faction;
                    if (canUseFactionMask && !(possibleObservers & ~ignoredMask)) break;
                }
            }
        }
    }
}

function collectWatchSites(sites, factionIndexes) {
    const watchByCell = new Map();
    for (const site of sites) {
        if (!WATCH_SITE_KINDS.has(site.kind) || site.status !== 'operational') continue;
        const faction = factionIndexes.get(site.ownerFactionId);
        if (faction === undefined) continue;
        forEachSightCell(site.planeX, site.planeY, 0, (cell) => {
            const watchers = watchByCell.get(cell) ?? [];
            watchers.push({ faction, x: site.planeX, y: site.planeY });
            watchByCell.set(cell, watchers);
        });
    }
    return watchByCell;
}

function collectGroundContacts(sim, raster, watchByCell, includeLoose) {
    const current = new Map();
    const loose = Object.create(null);
    if ((!includeLoose && sim.corpsById.size === 0) || sim.factionIds.length < 2) return { current, loose };
    const observers = new Set();
    for (let i = 0; i < sim.aliveListLen; i += 1) {
        const target = sim.aliveIndices[i];
        const corps = sim.corpsById.get(sim.corpsId[target]);
        const subject = sim.factionIds[sim.factionIdx[target]];
        const role = sim.role[target];
        const roleKey = ROLE_KEY_BY_CODE[role];
        if (!subject || sim.embarkedFerryId[target] >= 0 || (corps ? subject !== corps.factionId
            : !includeLoose || (!isCorpsEligibleRole(role) && role !== BATTLEFIELD_ROLES.MILITIA && role !== BATTLEFIELD_ROLES.CAPTAIN))) continue;
        collectObservers(sim, raster, watchByCell, sim.x[target], sim.y[target], sim.factionIdx[target], observers);
        for (const observer of observers) {
            const factionId = sim.factionIds[observer];
            if (!corps) {
                const bySubject = loose[factionId] ??= Object.create(null);
                const counts = bySubject[subject] ??= { units: 0, countsByRole: {} };
                counts.units += 1;
                counts.countsByRole[roleKey] = (counts.countsByRole[roleKey] ?? 0) + 1;
                continue;
            }
            let contacts = current.get(factionId);
            if (!contacts) {
                contacts = new Map();
                current.set(factionId, contacts);
            }
            let contact = contacts.get(corps.id);
            if (!contact) {
                contact = {
                    corpsId: corps.id,
                    factionId: corps.factionId,
                    pos: [sim.x[target], sim.y[target]],
                    units: 0,
                    countsByRole: {},
                    observedAtSec: sim.simTimeSec,
                    observationStatus: 'observed',
                };
                contacts.set(corps.id, contact);
            }
            contact.units += 1;
            contact.countsByRole[roleKey] = (contact.countsByRole[roleKey] ?? 0) + 1;
            if (target === corps.captainIdx) contact.pos = [sim.x[target], sim.y[target]];
        }
    }
    return { current, loose };
}

function collectSiteContacts(sim, raster, watchByCell, sites, factionIndexes) {
    const byObserver = new Map();
    const observers = new Set();
    for (const site of sites) {
        if (site.kind === WORLD_SITE_KINDS.LANDMINE) continue;
        const owner = factionIndexes.get(site.ownerFactionId) ?? -1;
        collectObservers(sim, raster, watchByCell, site.planeX, site.planeY, owner, observers);
        if (!observers.size) continue;
        const contact = {
            id: site.id,
            kind: site.kind,
            name: site.name ?? null,
            planeX: site.planeX,
            planeY: site.planeY,
            regionId: site.regionId ?? null,
            ownerFactionId: site.ownerFactionId ?? null,
            formerOwnerFactionId: site.formerOwnerFactionId ?? null,
            ruinedByFactionId: site.ruinedByFactionId ?? null,
            level: site.level ?? null,
            isCapital: Boolean(site.isCapital),
            status: site.status ?? null,
            observedAtSec: sim.simTimeSec,
            observationStatus: 'observed',
        };
        recordAssetContact(sim, byObserver, observers, contact);
    }
    return byObserver;
}

function recordAssetContact(sim, byObserver, observers, contact) {
    for (const observer of observers) {
        const id = sim.factionIds[observer];
        const contacts = byObserver.get(id) ?? new Map();
        contacts.set(contact.id, contact);
        byObserver.set(id, contacts);
    }
}

function collectFormationContacts(sim, state, raster, watchByCell, factionIndexes) {
    const byObserver = new Map();
    const observers = new Set();
    for (const entity of Object.values(state.totalWarSandbox?.entities?.byId ?? {})) {
        if (!isPhysicalStrategicUnit(entity) || isRetiredGroundFormation(entity)) continue;
        const position = entity.spatial;
        if (!isPlanePoint(position)) continue;
        const owner = factionIndexes.get(entity.factionId) ?? -1;
        collectObservers(sim, raster, watchByCell, position.planeX, position.planeY, owner, observers);
        if (!observers.size) continue;
        const profile = getFormationProfile(entity.metadata?.formationBranch || entity.type);
        recordAssetContact(sim, byObserver, observers, {
            id: entity.id,
            factionId: entity.factionId ?? null,
            name: entity.metadata?.formationName ?? profile.zhTitle,
            branch: profile.id,
            spatial: { planeX: position.planeX, planeY: position.planeY },
            territoryId: entity.territoryId ?? null,
            tileId: entity.tileId ?? null,
            observedAtSec: sim.simTimeSec,
            observationStatus: 'observed',
        });
    }
    return byObserver;
}

function isPlanePoint(point) {
    return point && Number.isFinite(point.planeX) && Number.isFinite(point.planeY)
        && point.planeX >= 0 && point.planeX < 1 && point.planeY >= 0 && point.planeY < 1;
}

function retainContacts(observed, previous, now, retentionSec, limit, getKey) {
    const contacts = [...observed.values()];
    for (const contact of previous ?? []) {
        if (!observed.has(getKey(contact)) && contact.observedAtSec <= now && now - contact.observedAtSec < retentionSec) {
            contacts.push({ ...contact, observationStatus: 'last_seen' });
        }
    }
    return contacts.slice(0, limit);
}

export function refreshBattlefieldFactionIntel(sim, state) {
    const previous = sim._factionIntel;
    if (sim.isRemoteReplica || !state?.campaignMap) return previous;
    const now = sim.simTimeSec;
    if (previous && previous.sampledAtSec <= now
        && now - previous.sampledAtSec < OBSERVATION_INTERVAL_SEC
        && previous.corpsCount === sim.corpsById.size
        && (!state.pixelSandboxEnabled || previous.visibleLooseForcesByFaction)) return previous;

    const raster = getBaseMapRaster(state.campaignMap);
    if (!raster) return previous;
    const factionIndexes = new Map(sim.factionIds.map((id, index) => [id, index]));
    const sites = Object.values(state.worldSites?.byId ?? {}).filter(isPlanePoint);
    const watchByCell = collectWatchSites(sites, factionIndexes);
    if (state.pixelSandboxEnabled || sim.corpsById.size) sim._rebuildSpatialHash();
    const { current: visible, loose: visibleLooseForcesByFaction } = collectGroundContacts(sim, raster, watchByCell, state.pixelSandboxEnabled);
    const visibleSites = state.pixelSandboxEnabled ? collectSiteContacts(sim, raster, watchByCell, sites, factionIndexes) : new Map();
    const visibleFormations = state.pixelSandboxEnabled
        ? collectFormationContacts(sim, state, raster, watchByCell, factionIndexes)
        : new Map();
    const contactsByFaction = {};
    const siteContactsByFaction = {};
    const formationContactsByFaction = {};
    for (const [factionId, faction] of Object.entries(state.factions ?? {})) {
        if (!faction || faction.isDefeated) continue;
        const contacts = retainContacts(visible.get(factionId) ?? new Map(), previous?.contactsByFaction?.[factionId], now,
            CORPS_CONTACT_RETENTION_SEC, MAX_CONTACTS_PER_FACTION, (contact) => contact.corpsId);
        if (contacts.length) contactsByFaction[factionId] = contacts;
        const siteContacts = retainContacts(visibleSites.get(factionId) ?? new Map(), previous?.siteContactsByFaction?.[factionId], now,
            SITE_CONTACT_RETENTION_SEC, MAX_SITE_CONTACTS_PER_FACTION, (contact) => contact.id);
        if (siteContacts.length) siteContactsByFaction[factionId] = siteContacts;
        const formationContacts = retainContacts(visibleFormations.get(factionId) ?? new Map(), previous?.formationContactsByFaction?.[factionId], now,
            CORPS_CONTACT_RETENTION_SEC, MAX_CONTACTS_PER_FACTION, (contact) => contact.id);
        if (formationContacts.length) formationContactsByFaction[factionId] = formationContacts;
    }
    sim._factionIntel = {
        sampledAtSec: now,
        corpsCount: sim.corpsById.size,
        contactsByFaction,
        siteContactsByFaction,
        formationContactsByFaction,
        visibleLooseForcesByFaction,
    };
    return sim._factionIntel;
}

export function getBattlefieldFactionContacts(summary, factionId) {
    return summary?.factionIntel?.contactsByFaction?.[factionId] ?? [];
}

export function getBattlefieldSiteContacts(summary, factionId) {
    return summary?.factionIntel?.siteContactsByFaction?.[factionId] ?? [];
}

export function getBattlefieldFormationContacts(summary, factionId) {
    return summary?.factionIntel?.formationContactsByFaction?.[factionId] ?? [];
}
