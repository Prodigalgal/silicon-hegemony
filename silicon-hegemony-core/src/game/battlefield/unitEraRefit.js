import { getEraRoleSpec, isRoleUnlockedForEra, MAX_ERA_INDEX } from '../eraCatalog.js';
import { BATTLEFIELD_ROLES } from './battlefieldCatalog.js';

const {
    AA_VEHICLE, ARCHER, ARTILLERY, CAPTAIN, CHARIOT, CIVILIAN, MG_TROOPER,
    MILITIA, PIONEER, RIFLEMAN, ROCKET_TROOPER, SAM_VEHICLE, TANK, VANGUARD, WORKER,
} = BATTLEFIELD_ROLES;

// The reused role codes group training slots. They do not imply an equipment lineage.
const refitsByDestination = [
    null,
    new Set([ARCHER, CAPTAIN, CHARIOT, CIVILIAN, MILITIA, PIONEER, RIFLEMAN, ROCKET_TROOPER, VANGUARD, WORKER]),
    new Set([CAPTAIN, CIVILIAN, PIONEER, WORKER]),
    new Set([AA_VEHICLE, ARCHER, ARTILLERY, CAPTAIN, CHARIOT, CIVILIAN, MG_TROOPER, MILITIA, PIONEER, RIFLEMAN, ROCKET_TROOPER, TANK, VANGUARD, WORKER]),
    new Set([AA_VEHICLE, ARCHER, ARTILLERY, CAPTAIN, CHARIOT, CIVILIAN, MG_TROOPER, MILITIA, PIONEER, RIFLEMAN, ROCKET_TROOPER, SAM_VEHICLE, TANK, VANGUARD, WORKER]),
];

export function getUnitRefitEra(role, currentEra, factionEra) {
    if (!isRoleUnlockedForEra(role, currentEra)) return currentEra;
    let era = currentEra;
    while (era < factionEra && era < MAX_ERA_INDEX && refitsByDestination[era + 1]?.has(role)) {
        era += 1;
    }
    return era;
}

export function refitBattlefieldUnit(sim, unitIdx, factionEra) {
    if (sim.unitEraLocked?.[unitIdx]) return false;
    const currentEra = sim.unitEra[unitIdx];
    const role = sim.role[unitIdx];
    const nextEra = getUnitRefitEra(role, currentEra, factionEra);
    if (nextEra <= currentEra) return false;

    const hpRatio = sim.maxHp[unitIdx] > 0 ? Math.min(1, sim.hp[unitIdx] / sim.maxHp[unitIdx]) : 1;
    const ammoRatio = sim.maxAmmo[unitIdx] > 0 ? Math.min(1, sim.ammo[unitIdx] / sim.maxAmmo[unitIdx]) : 1;
    const spec = getEraRoleSpec(role, nextEra);
    const veteranRank = Math.min(3, sim.veteranRank?.[unitIdx] || 0);
    const maxHp = Math.round(spec.hp * Math.pow(1.14, veteranRank));

    sim.unitEra[unitIdx] = nextEra;
    sim.maxHp[unitIdx] = maxHp;
    sim.hp[unitIdx] = Math.max(1, Math.round(maxHp * hpRatio));
    sim.maxAmmo[unitIdx] = spec.maxAmmo;
    sim.ammo[unitIdx] = Math.round(spec.maxAmmo * ammoRatio);
    return true;
}
