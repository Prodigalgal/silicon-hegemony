import { AMMUNITION_RESOURCE_TYPES as BINS, isAmmunitionResource, RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';

// These are game stock labels for the actual era variant of each playable role.
// Unknown, locked, civilian and melee variants have no personal ammunition budget.
const { ARROW_AMMUNITION: arrows, JAVELIN_AMMUNITION: javelins, STONE_AMMUNITION: stones,
    PELLET_AMMUNITION: pellets, BULLET_AMMUNITION: bullets, SHELL_AMMUNITION: shells,
    MISSILE_AMMUNITION: missiles } = R;
const inventoryByRoleAndEra = Object.freeze({
    [ROLE.ARCHER]: [arrows, arrows, bullets, bullets, bullets],
    [ROLE.CHARIOT]: [arrows, arrows, shells, shells, shells],
    [ROLE.ROCKET_TROOPER]: [javelins, javelins, shells, missiles, missiles],
    [ROLE.MG_TROOPER]: [null, arrows, bullets, bullets, bullets],
    [ROLE.ARTILLERY]: [null, stones, shells, shells, missiles],
    [ROLE.RIFLEMAN]: [null, null, pellets, bullets, bullets],
    [ROLE.CAPTAIN]: [null, null, pellets, bullets, bullets],
    [ROLE.PIONEER]: [null, null, pellets, bullets, bullets],
    [ROLE.MILITIA]: [null, null, pellets, bullets, bullets],
    [ROLE.VANGUARD]: [null, null, bullets, bullets, bullets],
    [ROLE.TANK]: [null, null, shells, shells, shells],
    [ROLE.HOWITZER]: [null, null, shells, shells, shells],
    [ROLE.ANTI_TANK_GUN]: [null, null, shells, shells, shells],
    [ROLE.AA_VEHICLE]: [null, null, bullets, bullets, bullets],
    [ROLE.SAM_VEHICLE]: [null, null, null, missiles, missiles],
});

export function unitAmmunitionResource(role, era) {
    return Number.isInteger(role) && Number.isInteger(era) && era >= 0 && era <= 4
        ? inventoryByRoleAndEra[role]?.[era] ?? null : null;
}

export const FIELD_UNITS_PER_CRATE = 8;

export function ammunitionIn(manifest, resource) {
    if (!isAmmunitionResource(resource)) return 0;
    const value = manifest?.[resource];
    return Number.isFinite(value) && value > 0 ? value : 0;
}

export function ammunitionTotal(manifest) {
    return BINS.reduce((sum, kind) => sum + ammunitionIn(manifest, kind), 0);
}

// Each family gets a turn at the shared cargo slots; choose no stock the source doesn't own.
// This is bounded by the finite payload capacity, not by warehouse stock or map size.
export function packAmmunition(stock, capacity, requested = null) {
    const result = {};
    if (!Number.isFinite(capacity) || capacity < 1 || (requested != null && !isAmmunitionResource(requested))) return result;
    const kinds = requested ? [requested] : BINS;
    let remaining = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(capacity));
    let active = kinds.map(kind => [kind, Math.floor(ammunitionIn(stock, kind))]).filter(([, n]) => n > 0);
    while (remaining > 0 && active.length) {
        const rounds = Math.min(Math.floor(remaining / active.length), ...active.map(([, n]) => n));
        // The last, incomplete round follows the same deterministic catalogue order.
        const perKind = Math.max(1, rounds);
        for (const bin of active) {
            if (!remaining) break;
            result[bin[0]] = (result[bin[0]] ?? 0) + perKind;
            bin[1] -= perKind;
            remaining -= perKind;
        }
        active = active.filter(([, n]) => n > 0);
    }
    return result;
}

// Bulk counts are retained for presentation, but only labelled bins authorize issuance.
export function setFieldPayload(container, manifest) {
    const bins = {};
    for (const kind of BINS) {
        const n = ammunitionIn(manifest, kind);
        if (n > 0) bins[kind] = n;
    }
    container.ammoPayloadByResource = bins;
    container.ammoPayload = ammunitionTotal(bins);
}

// External cargo loss can reduce the displayed scalar. It may cap the tagged bins,
// but an absent tag or an inflated scalar can never mint a different kind.
export function currentFieldPayload(container) {
    const bins = container?.ammoPayloadByResource ?? {};
    const total = ammunitionTotal(bins);
    let remaining = Number.isFinite(container?.ammoPayload) ? Math.max(0, container.ammoPayload) : 0;
    if (remaining >= total) return bins;
    const kept = {};
    for (const kind of BINS) {
        const amount = Math.min(remaining, ammunitionIn(bins, kind));
        if (amount > 0) kept[kind] = amount;
        remaining -= amount;
    }
    return kept;
}

export function takeFieldUnits(container, resource, requested) {
    if (!Number.isFinite(requested) || requested < 1) return 0;
    const bins = currentFieldPayload(container);
    const stock = ammunitionIn(bins, resource);
    const taken = Math.floor(Math.min(stock, requested));
    if (taken > 0) {
        const remaining = { ...bins, [resource]: stock - taken };
        setFieldPayload(container, remaining);
    }
    return taken;
}

// Keep the original limit of four physical crates, even with all seven stock families.
// Keep labels separate inside a mixed crate. Never relabel leftovers to fill a slot.
export function splitFieldCrates(manifest, desired) {
    const bins = BINS.map(resource => ({ resource, units: Math.floor(ammunitionIn(manifest, resource)), packs: 1 }))
        .filter(bin => bin.units > 0);
    if (!bins.length) return [];
    const total = bins.reduce((count, bin) => count + bin.units, 0);
    const count = Math.min(4, total, Math.max(bins.length, Number.isSafeInteger(desired) ? desired : 0));
    if (bins.length > count) {
        const crates = Array.from({ length: count }, () => ({}));
        const sizes = Array(count).fill(0);
        for (const {resource, units} of bins) {
            const i = sizes.indexOf(Math.min(...sizes));
            crates[i][resource] = units;
            sizes[i] += units;
        }
        return crates;
    }
    for (let n = bins.length; n < count; n++) {
        let best = null;
        for (const bin of bins) {
            if (bin.packs < bin.units && (!best || bin.units / bin.packs > best.units / best.packs)) best = bin;
        }
        if (!best) break;
        best.packs++;
    }
    return bins.flatMap(({ resource, units, packs }) => Array.from({ length: packs }, (_, i) => ({
        [resource]: Math.floor(units / packs) + (i < units % packs ? 1 : 0),
    })));
}
