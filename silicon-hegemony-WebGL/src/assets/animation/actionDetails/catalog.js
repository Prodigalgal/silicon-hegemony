import { WORKER, CARE, REPAIR, LEADER } from './professions.js';
import { UNDEAD } from './undead.js';
import { BATTLEFIELD_ROLES as ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { CONVOY_ASSET_IDS as C, TACTICAL_UNIT_ASSET_IDS as T } from '../../artAssetContracts.js';
import { FOOT } from './foot.js';
import { CARRIAGE } from './carriage.js';
import { AIRFRAME, HULL } from './vessels.js';

function palette(name, clips, pitch, roll) {
    const still = clips.filter(x => x.cue === 'still');
    const travel = clips.filter(x => x.cue === 'travel');
    return Object.freeze({ name, clips, still:Object.freeze(still), travel:Object.freeze(travel), pitch,roll });
}
export const DETAIL_PALETTES = Object.freeze({
    worker:palette('worker',WORKER,.31,.27),
    care:palette('care',CARE,.31,.27),
    repair:palette('repair',REPAIR,.31,.27),
    leader:palette('leader',LEADER,.31,.27),
    undead:palette('undead',UNDEAD,.34,.31),
    foot:palette('foot',FOOT,.31,.27),
    // Chassis/feet contacts constrain translations. These are bounded body accents.
    road:palette('road',CARRIAGE,.072,.088),
    mounted:palette('mounted',CARRIAGE,.075,.08),
    rail:palette('rail',CARRIAGE,.039,.055),
    air:palette('air',AIRFRAME,.093,.13),
    sea:palette('sea',HULL,.095,.145)
});
const P = DETAIL_PALETTES;
const groundRoles = new Set(Object.values(ROLE));
const vehicleRoles = new Set([ROLE.TANK, ROLE.CHARIOT, ROLE.ARTILLERY, ROLE.AA_VEHICLE, ROLE.SAM_VEHICLE, ROLE.ANTI_TANK_GUN, ROLE.HOWITZER]);
const formations = new Map([
    [T.INFANTRY,P.foot],[T.ARMOR,P.road],[T.ARTILLERY,P.road],[T.SUPPORT,P.road],[T.MOBILE_MISSILE_LAUNCHER,P.road],
    [T.BOARD_EVENT_CARRIER,P.road],
    [T.AIRCRAFT,P.air],[T.CARRIER_FIGHTER,P.air],[T.BOMBER,P.air],[T.HELICOPTER,P.air],
    [T.NAVAL,P.sea],[T.STRATEGIC_SHIP,P.sea],[T.DESTROYER,P.sea],[T.SUBMARINE,P.sea],[T.CARRIER,P.sea],[T.ANTI_SUBMARINE_SHIP,P.sea]
]);
const convoys = new Map([
    [C.WOODEN_CART,P.road],[C.SUPPORT_TRUCK,P.road],[C.LOCOMOTIVE,P.rail],[C.CARGO_PLANE,P.air],
    [C.STRIKE_DRONE,P.air],[C.WOODEN_FERRY,P.sea],[C.MODERN_FERRY,P.sea]
]);
export function resolveDetailActions({entityKind,role,assetId,isMounted,isVehicle,rigProfileId}) {
    if (entityKind === 'formation') return formations.get(assetId) ?? null;
    if (entityKind === 'convoy') return convoys.get(assetId) ?? null;
    if (entityKind === 'shuttle') return P.road;
    if (entityKind !== 'ground' || !groundRoles.has(role)) return null;
    if (role === ROLE.ZOMBIE) return P.undead;
    if (isMounted || rigProfileId === 'chariot_team') return P.mounted;
    if (isVehicle ?? vehicleRoles.has(role)) return P.road;
    if (role === ROLE.WORKER || role === ROLE.PIONEER) return P.worker;
    if (role === ROLE.MEDIC) return P.care;
    if (role === ROLE.REPAIR_TECHNICIAN) return P.repair;
    if (role === ROLE.CAPTAIN) return P.leader;
    return P.foot;
}
