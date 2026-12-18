import { RESOURCE_TYPES as R } from '../economyResourceCatalog.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefield/battlefieldCatalog.js';
import { unitAmmunitionResource } from '../battlefield/logistics/fieldAmmunition.js';

// Abstract groups with an existing ground game-role equivalent share its inventory labels.
const groundRole = Object.freeze({
    infantry_division: ROLE.RIFLEMAN,
    armored_division: ROLE.TANK,
    artillery_brigade: ROLE.ARTILLERY,
    air_defense_brigade: ROLE.AA_VEHICLE,
    garrison_brigade: ROLE.MILITIA,
});

// These profiles have explicit abstract production budgets of their own.
const productionAmmunition = Object.freeze({
    missile_brigade: R.MISSILE_AMMUNITION,
    logistics_corps: R.BULLET_AMMUNITION,
    recon_wing: R.BULLET_AMMUNITION,
    fighter_wing: R.BULLET_AMMUNITION,
    carrier_fighter: R.BULLET_AMMUNITION,
    strike_wing: R.SHELL_AMMUNITION,
    helicopter_wing: R.BULLET_AMMUNITION,
    naval_fleet: R.SHELL_AMMUNITION,
    strategic_ship: R.MISSILE_AMMUNITION,
    destroyer: R.SHELL_AMMUNITION,
    submarine: R.SHELL_AMMUNITION,
    carrier: R.SHELL_AMMUNITION,
    anti_submarine_ship: R.SHELL_AMMUNITION,
});

const profileId = (profileOrId) => typeof profileOrId === 'string' ? profileOrId : profileOrId?.id;

export function isStrategicProductionAmmunitionProfile(profileOrId) {
    const id = profileId(profileOrId);
    return Object.hasOwn(groundRole, id) || Object.hasOwn(productionAmmunition, id);
}

export function getStrategicProductionAmmunitionResource(profileOrId, era) {
    if (!Number.isInteger(era) || era < 0 || era > 4) return null;
    const id = profileId(profileOrId);
    if (Object.hasOwn(groundRole, id)) return unitAmmunitionResource(groundRole[id], era);
    // An early piece with no represented ranged role does not draw arbitrary early inventory.
    if (era < 2 || !Object.hasOwn(productionAmmunition, id)) return null;
    return productionAmmunition[id] ?? null;
}
