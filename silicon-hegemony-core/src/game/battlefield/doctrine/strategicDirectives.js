import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../sovereignty/worldSites.js';
import { dispatchRoadTroopTransport } from '../logistics/roadTroopTransport.js';
import { orderMedicalAid } from '../simulation/medicalService.js';
import { orderGroundRepair } from '../simulation/repairService.js';
import { triggerFactionRebellion } from '../rebellionSchismSystem.js';
import { selectFactionEraPlan } from '../../eraProgressionSystem.js';
import { launchMissileFromSilo } from '../airSortieSim.js';
import { dispatchSettlementSupplyOrder } from '../logistics/settlementSupplyOrders.js';
import { getBattlefieldSiteContacts } from '../simulation/battlefieldFactionIntel.js';
import { orderChariotCrew } from '../simulation/chariotRelief.js';
import { getKnownRivalSites } from '../../../ai/strategy/planning/strategicSiteIntel.js';
import { STRATEGIC_COMMAND_REQUIRED, usesStrategicCommand } from '../autonomy/strategicCommandPolicy.js';
import { executeAutonomyGoal } from '../autonomy/autonomyGoals.js';

export const STRATEGIC_ORDER_TYPES = Object.freeze({
    ASSAULT_SECTOR: 'ASSAULT_SECTOR',
    GARRISON_FRONTLINE: 'GARRISON_FRONTLINE',
    PATROL_AREA: 'PATROL_AREA',
    RETREAT_REGROUP: 'RETREAT_REGROUP',
    FOUND_CITY: 'FOUND_CITY',
    DISPATCH_LOGISTICS: 'DISPATCH_LOGISTICS',
    BUILD_VEHICLE: 'BUILD_VEHICLE',
    LAUNCH_MISSILE_STRIKE: 'LAUNCH_MISSILE_STRIKE',
});

function resolvePointFromTarget(state, factionId, rawTarget, siteId = null, territoryId = null) {
    if (Array.isArray(rawTarget) && rawTarget.length >= 2) {
        const x = Number(rawTarget[0]);
        const y = Number(rawTarget[1]);
        if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
    }
    if (rawTarget && typeof rawTarget === 'object') {
        const x = Number(rawTarget.x ?? rawTarget.planeX ?? rawTarget.plane_x);
        const y = Number(rawTarget.y ?? rawTarget.planeY ?? rawTarget.plane_y);
        if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
    }
    const site = resolveKnownSite(state, factionId, siteId);
    if (site) return [site.planeX, site.planeY];
    const tid = territoryId || (typeof rawTarget === 'string' ? rawTarget : null);
    if (tid && state?.campaignMap?.regionsById?.[tid]) {
        const r = state.campaignMap.regionsById[tid];
        return [r.planeX, r.planeY];
    }
    const targetSite = resolveKnownSite(state, factionId, tid);
    return targetSite ? [targetSite.planeX, targetSite.planeY] : null;
}

function resolveKnownSite(state, factionId, siteId) {
    if (!siteId) return null;
    const site = state.worldSites?.byId?.[siteId];
    if (site && (!state.pixelSandboxEnabled || site.ownerFactionId === factionId)) return site;
    const contact = getBattlefieldSiteContacts(state.battlefieldSummary, factionId)
        .find((entry) => entry.id === siteId && entry.observationStatus === 'observed');
    if (contact) return contact;
    if (state.pixelSandboxEnabled && typeof siteId === 'string' && siteId.startsWith('site:city:')) {
        return getKnownRivalSites(state, state.battlefieldSummary, factionId).find((entry) => entry.id === siteId) ?? null;
    }
    return null;
}

/**
 * 执行单条高层抽象战略指令（玩家、战区参谋长、LLM 大模型与本地策略统一入口）。
 */
export function executeStrategicDirective(sim, state, factionId, directive = {}) {
    if (!sim || !state?.campaignMap || !factionId || !directive) {
        return { ok: false, error: '无效的战略指令参数' };
    }
    const rawType = String(directive.type || '').trim().toUpperCase();
    if (rawType === 'AUTONOMY_GOAL' || rawType === 'SANDBOX_AUTONOMY_GOAL') {
        return executeAutonomyGoal(sim, state, factionId, directive);
    }
    if (usesStrategicCommand(state)) return { ok: false, error: STRATEGIC_COMMAND_REQUIRED };
    const resolvePoint = (target, siteId, territoryId) => resolvePointFromTarget(state, factionId, target, siteId, territoryId);

    if (rawType === STRATEGIC_ORDER_TYPES.ASSAULT_SECTOR || rawType === 'SANDBOX_ASSAULT_SECTOR') {
        const pt = Number.isFinite(Number(directive.targetPlaneX ?? directive.target_plane_x))
            && Number.isFinite(Number(directive.targetPlaneY ?? directive.target_plane_y))
            ? [Number(directive.targetPlaneX ?? directive.target_plane_x), Number(directive.targetPlaneY ?? directive.target_plane_y)]
            : resolvePoint(
                directive.target,
                directive.siteId ?? directive.site_id,
                directive.territoryId ?? directive.territory_id,
            );
        if (!pt) return { ok: false, error: 'ASSAULT_SECTOR 缺少合法目标坐标或城市 ID' };
        return sim.issueAssaultOrder(state, factionId, pt[0], pt[1], {
            forceRatio: directive.forceRatio ?? directive.force_ratio ?? 0.65,
            corpsId: directive.corpsId ?? directive.corps_id ?? null,
            reserveLooseUnits: directive.reserveLooseUnits,
            minimumAssaultUnits: directive.minimumAssaultUnits,
            name: directive.name || null,
        });
    }

    if (rawType === STRATEGIC_ORDER_TYPES.GARRISON_FRONTLINE || rawType === 'SANDBOX_GARRISON_LINE') {
        const pFrom = Number.isFinite(Number(directive.fromPlaneX ?? directive.from_plane_x))
            ? [Number(directive.fromPlaneX ?? directive.from_plane_x), Number(directive.fromPlaneY ?? directive.from_plane_y)]
            : resolvePoint(directive.from);
        const pTo = Number.isFinite(Number(directive.toPlaneX ?? directive.to_plane_x))
            ? [Number(directive.toPlaneX ?? directive.to_plane_x), Number(directive.toPlaneY ?? directive.to_plane_y)]
            : resolvePoint(directive.to);
        if (!pFrom || !pTo) return { ok: false, error: 'GARRISON_FRONTLINE 缺少起止防线坐标' };
        return sim.issueGarrisonLineOrder(state, factionId, pFrom[0], pFrom[1], pTo[0], pTo[1], {
            forceRatio: directive.forceRatio ?? directive.force_ratio ?? 0.5,
            name: directive.name || null,
        });
    }

    if (rawType === STRATEGIC_ORDER_TYPES.PATROL_AREA || rawType === 'SANDBOX_PATROL_AREA') {
        const pt = Number.isFinite(Number(directive.centerPlaneX ?? directive.center_plane_x ?? directive.planeX))
            ? [
                Number(directive.centerPlaneX ?? directive.center_plane_x ?? directive.planeX),
                Number(directive.centerPlaneY ?? directive.center_plane_y ?? directive.planeY),
            ]
            : resolvePoint(directive.center ?? directive.target, directive.siteId, directive.territoryId);
        if (!pt) return { ok: false, error: 'PATROL_AREA 缺少巡逻中心坐标' };
        return sim.issuePatrolAreaOrder(state, factionId, pt[0], pt[1], {
            radius: directive.radius ?? 0.042,
            forceRatio: directive.forceRatio ?? directive.force_ratio ?? 0.35,
            name: directive.name || null,
        });
    }

    if (rawType === STRATEGIC_ORDER_TYPES.RETREAT_REGROUP || rawType === 'SANDBOX_RETREAT_CORPS') {
        let corpsId = Number(directive.corpsId ?? directive.corps_id);
        if (!Number.isInteger(corpsId) || !sim.corpsById.has(corpsId)) {
            let candidate = null;
            sim.corpsById.forEach((c) => {
                if (c.factionId === factionId && (!candidate || (c.ammoRatio ?? 1) < (candidate.ammoRatio ?? 1))) {
                    candidate = c;
                }
            });
            corpsId = candidate?.id ?? -1;
        }
        return sim.issueRetreatOrder(state, factionId, corpsId);
    }

    if (rawType === STRATEGIC_ORDER_TYPES.FOUND_CITY || rawType === 'SANDBOX_FOUND_CITY') {
        const pt = Number.isFinite(Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX))
            ? [
                Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX),
                Number(directive.targetPlaneY ?? directive.target_plane_y ?? directive.planeY),
            ]
            : resolvePoint(directive.target);
        if (!pt) return { ok: false, error: 'FOUND_CITY 缺少荒野目标坐标' };
        return sim.dispatchPioneerCity(state, factionId, pt[0], pt[1], {
            chargeCost: directive.chargeCost !== false,
        });
    }

    if (rawType === STRATEGIC_ORDER_TYPES.DISPATCH_LOGISTICS || rawType === 'SANDBOX_DISPATCH_LOGISTICS') {
        const targetTerritory = directive.targetTerritory ?? directive.target_territory_id;
        if (targetTerritory) {
            return dispatchSettlementSupplyOrder(sim, state, factionId, {
                targetTerritory,
                originTerritory: directive.originTerritory ?? directive.origin_territory_id,
                transportMode: directive.mode ?? directive.transportMode ?? directive.transport_mode,
                cargoScale: directive.cargoScale ?? directive.cargo_scale,
                resource: directive.resource ?? null,
                amount: directive.amount ?? null,
            });
        }
        const pt = Number.isFinite(Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX))
            ? [
                Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX),
                Number(directive.targetPlaneY ?? directive.target_plane_y ?? directive.planeY),
            ]
            : resolvePoint(directive.target, directive.targetSiteId ?? directive.siteId, directive.territoryId);
        return sim.dispatchSupplyConvoy(state, factionId, {
            targetX: pt ? pt[0] : null,
            targetY: pt ? pt[1] : null,
            corpsId: Number.isInteger(Number(directive.corpsId ?? directive.corps_id))
                ? Number(directive.corpsId ?? directive.corps_id)
                : null,
            mode: directive.mode ?? directive.transportMode ?? directive.transport_mode ?? 'auto',
            cargoScale: directive.cargoScale ?? directive.cargo_scale ?? 1.0,
        });
    }

    if (rawType === STRATEGIC_ORDER_TYPES.BUILD_VEHICLE || rawType === 'SANDBOX_BUILD_VEHICLE') {
        const mode = String(directive.mode ?? directive.vehicleMode ?? directive.vehicle_mode ?? '').trim().toLowerCase();
        const count = Math.max(1, Math.min(5, Math.floor(Number(directive.count) || 1)));
        return sim.buildTransportVehicle(state, factionId, mode, {
            count,
            siteId: directive.siteId ?? directive.site_id ?? null,
            chargeCost: directive.chargeCost !== false,
            immediate: Boolean(directive.immediate),
        });
    }

    if (rawType === 'SANDBOX_SELECT_ERA_PLAN' || rawType === 'SELECT_ERA_PLAN') {
        return selectFactionEraPlan(state, factionId, String(directive.planId ?? directive.plan_id ?? '').trim());
    }

    if (rawType === 'SANDBOX_CHARIOT_CREW') {
        return orderChariotCrew(sim, state, factionId, directive.unitUid ?? directive.unit_uid,
            directive.mode, directive.memberUid ?? directive.member_uid);
    }
    if (rawType === 'SANDBOX_MEDICAL_AID') {
        return orderMedicalAid(sim, factionId, directive.unitUid ?? directive.unit_uid, directive.self === true);
    }
    if (rawType === 'SANDBOX_REPAIR_VEHICLE') return orderGroundRepair(sim, factionId, directive.unitUid ?? directive.unit_uid);
    if (rawType === 'SANDBOX_ROAD_TROOP_TRANSFER' || rawType === 'ROAD_TROOP_TRANSFER') {
        const x = directive.targetPlaneX ?? directive.target_plane_x;
        const y = directive.targetPlaneY ?? directive.target_plane_y;
        const point = x != null && y != null ? [Number(x), Number(y)]
            : resolvePoint(directive.target, directive.targetSiteId, directive.territoryId);
        return dispatchRoadTroopTransport(sim, state, factionId, {
            targetX: point?.[0], targetY: point?.[1],
            originSiteId: directive.originSiteId ?? directive.origin_site_id,
            maxTroops: directive.maxTroops ?? directive.max_troops,
        });
    }

    if (rawType === 'SANDBOX_AIRDROP_TROOPS' || rawType === 'AIRDROP_TROOPS') {
        const pt = Number.isFinite(Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX))
            ? [
                Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX),
                Number(directive.targetPlaneY ?? directive.target_plane_y ?? directive.planeY),
            ]
            : resolvePoint(directive.target, directive.targetSiteId ?? directive.siteId, directive.territoryId);
        if (!pt) return { ok: false, error: 'AIRDROP_TROOPS 缺少空降目标坐标' };
        return sim.dispatchParatrooperAirdrop(state, factionId, {
            targetX: pt[0],
            targetY: pt[1],
            maxTroops: directive.maxTroops ?? directive.max_troops ?? 10,
            minBatch: directive.minBatch ?? directive.min_batch ?? 4,
            airbaseSiteId: directive.airbaseSiteId ?? directive.airbase_site_id ?? null,
            ignoreRunwayCooldown: Boolean(directive.ignoreRunwayCooldown),
        });
    }

    if (rawType === STRATEGIC_ORDER_TYPES.LAUNCH_MISSILE_STRIKE || rawType === 'SANDBOX_MISSILE_STRIKE') {
        const pt = Number.isFinite(Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX))
            ? [
                Number(directive.targetPlaneX ?? directive.target_plane_x ?? directive.planeX),
                Number(directive.targetPlaneY ?? directive.target_plane_y ?? directive.planeY),
            ]
            : resolvePoint(directive.target, directive.targetSiteId ?? directive.siteId, directive.territoryId);
        if (!pt) return { ok: false, error: 'LAUNCH_MISSILE_STRIKE 缺少导弹目标坐标' };
        const byId = state.worldSites?.byId || {};
        let chosenSilo = (directive.siloSiteId && byId[directive.siloSiteId]) || null;
        if (!chosenSilo || chosenSilo.ownerFactionId !== factionId || chosenSilo.kind !== WORLD_SITE_KINDS.MISSILE_SILO) {
            let bestDist = Infinity;
            for (const sid in byId) {
                if (!Object.hasOwn(byId, sid)) continue;
                const s = byId[sid];
                if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.MISSILE_SILO) continue;
                if (s.status === 'constructing' || s.status === 'ruined') continue;
                const d = Math.hypot(s.planeX - pt[0], s.planeY - pt[1]);
                if (d < bestDist) {
                    bestDist = d;
                    chosenSilo = s;
                }
            }
        }
        if (!chosenSilo) return { ok: false, error: '己方尚无已完工的导弹发射井' };
        return launchMissileFromSilo(sim, state, chosenSilo, pt[0], pt[1], {
            force: Boolean(directive.ignoreCooldown),
        });
    }

    if (rawType === 'BUILD_AT_POINT' || rawType === 'BUILD_SITE') {
        const pt = Number.isFinite(Number(directive.planeX ?? directive.plane_x ?? directive.targetPlaneX))
            ? [
                Number(directive.planeX ?? directive.plane_x ?? directive.targetPlaneX),
                Number(directive.planeY ?? directive.plane_y ?? directive.targetPlaneY),
            ]
            : resolvePoint(directive.target);
        if (!pt) return { ok: false, error: 'BUILD_AT_POINT 缺少合法建设坐标' };
        return constructWorldSiteAtPoint(state, {
            factionId,
            kind: directive.kind ?? directive.buildingType ?? directive.building_type ?? directive.siteKind,
            planeX: pt[0],
            planeY: pt[1],
            nowMs: state.simulationTimeMs ?? 0,
            chargeCost: directive.chargeCost !== false,
        });
    }

    if (rawType === 'TRIGGER_REBELLION' || rawType === 'SANDBOX_TRIGGER_REBELLION') {
        const targetFid = directive.targetFactionId ?? directive.target_faction_id ?? factionId;
        return triggerFactionRebellion(state, sim, targetFid, {
            rebellionType: directive.rebellionType ?? directive.rebellion_type ?? null,
            cause: directive.cause ?? directive.reason ?? null,
            nowMs: state.simulationTimeMs ?? 0,
        });
    }

    if (rawType === 'TRIGGER_ZOMBIE_OUTBREAK' || rawType === 'SANDBOX_TRIGGER_ZOMBIE_OUTBREAK') {
        return sim.triggerZombieOutbreak(state, {
            ratio: directive.ratio,
            minCount: directive.minCount ?? directive.min_count,
            maxCount: directive.maxCount ?? directive.max_count,
            createCrisisState: true,
        });
    }

    return { ok: false, error: `未知的像素沙盒战略指令类型：${rawType}` };
}
