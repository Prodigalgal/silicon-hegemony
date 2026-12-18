import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getAirfieldApron } from '../../sovereignty/sites/airfieldApronGeometry.js';
import { getFormationProfile } from '../../formations/formationCatalog.js';
import { PLANE_WIDTH_METRES, planeDistanceMetres } from '../../battlefield/navigation/planarCourse.js';
import { hasOperationalStrategicCrew } from '../../battlefield/simulation/strategicEquipmentCrew.js';
import { airfieldGroundCourse, planFixedWingRoute } from './formationFlightPlans.js';
import { isOperationalAirfield } from './airfieldParking.js';
import { deckGroundCourse, deckReservations, resolveCarrierDeck } from './carrierDeck.js';
import { AIR_BASE_RANGE_PLANE } from './theaterControl.js';

export function openAirfieldBay(state, roster, site, profile, reserved, raster, returningId = null) {
    const occupied = new Set(reserved);
    for (const [id, station] of roster) {
        if (id === returningId) continue;
        if (station.site?.id === site.id && station.canDepart && !station.profile.vertical) {
            occupied.add(station.stand?.parkingBay ?? 0);
        }
    }
    for (const aircraft of Object.values(state.totalWarSandbox.entities.byId)) {
        if (aircraft.id === returningId || !aircraft.missionId || aircraft.hp <= 0) continue;
        const mission = state.totalWarSandbox.missions?.byId?.[aircraft.missionId];
        const plan = mission?.metadata?.airFlightPlansById?.[aircraft.id];
        if (plan?.arrivalSiteId === site.id && !plan.groundRecall) occupied.add(plan.endStand.parkingBay ?? 0);
    }
    const apron = getAirfieldApron(site.runway);
    for (let bay = apron ? 1 : 0; bay <= (apron?.bays ?? 0); bay += 1) {
        if (occupied.has(bay)) continue;
        const ground = airfieldGroundCourse(site, profile, raster, bay || null);
        if (ground) reserved.add(bay);
        return ground;
    }
    return null;
}

export function planCarrierFlight(state, aircraft, roster, target, destinationId, reserved) {
    const { campaignMap, totalWarSandbox: sandbox } = state;
    const { profile, site, stand, deck, aboard } = roster.get(aircraft.id);
    if (!profile.carrierCapable) return { error: '当前机型无法使用航母甲板。' };
    const carrier = aboard ? deck : resolveCarrierDeck(campaignMap, sandbox, destinationId, aircraft.factionId);
    if (!carrier || !carrier.available || (!aboard && carrier.regionId !== target.id)) {
        return { error: '请指定目标地块内本方已停航且有安全泊位的航母。' };
    }
    const ship = sandbox.entities.byId[carrier.id];
    if (!hasOperationalStrategicCrew(state, ship)) return { error: '航母人员尚未到位，暂时无法开放甲板。' };
    const raster = getBaseMapRaster(campaignMap);
    const from = aboard ? deckGroundCourse(carrier, stand?.deckBay, profile)
        : airfieldGroundCourse(site, profile, raster, stand?.parkingBay ?? null);
    if (!from || !stand) return { error: '无法从当前机位安全滑出。' };
    let to = from;
    if (destinationId) {
        if (aboard) {
            const field = state.worldSites?.byId?.[destinationId];
            if (!isOperationalAirfield(field, aircraft.factionId) || field.regionId !== target.id) {
                return { error: '离舰转场需要指定本方可用机场。' };
            }
            to = openAirfieldBay(state, roster, field, profile, reserved, raster);
            if (!to) return { error: '目的机场没有空余机位，或跑道不适合该机型。' };
        } else {
            const { bays, capacity } = deckReservations(sandbox, carrier.id);
            let bay = 1;
            while (bays.has(bay) || reserved.has(bay)) bay += 1;
            if (bay > capacity) return { error: '目标航母机位已满，包含正在转场的飞机。' };
            reserved.add(bay);
            to = deckGroundCourse(carrier, bay, profile);
        }
        const range = PLANE_WIDTH_METRES * AIR_BASE_RANGE_PLANE * getFormationProfile(aircraft.type).airRangeMultiplier;
        if (!to || planeDistanceMetres(from.datum, to.datum) > range) return { error: '目的地超出舰载机转场航程。' };
    }
    const plan = planFixedWingRoute(raster, profile, from, to, destinationId ? null : [target.planeX, target.planeY]);
    if (!plan) return { error: '起降方向、空域边界或地形净空不足，无法规划舰载机航线。' };
    return destinationId ? { ...plan, arrivalTerritoryId: target.id } : plan;
}
