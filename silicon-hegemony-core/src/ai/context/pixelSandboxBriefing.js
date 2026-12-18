import { WORLD_SITE_KINDS } from '../../game/sovereignty/worldSiteCatalog.js';
import {
    assessFactionStrategicSituation,
    findBestWildernessCitySpot as findNearbyWildernessCitySpot,
} from '../strategy/sandboxStrategicAi.js';
import { getEraDefinition, getFactionEraIndex } from '../../game/eraCatalog.js';
import { getBattlefieldSimulation } from '../../game/battlefield/battlefieldRegistry.js';
import { getCampaignPhaseLabelZh, getFactionCampaignPlan } from '../strategy/campaignPlannerAi.js';
import {
    CORPS_CONTACT_RETENTION_SEC, SITE_CONTACT_RETENTION_SEC, getBattlefieldFactionContacts, getBattlefieldFormationContacts,
    getBattlefieldSiteContacts,
} from '../../game/battlefield/simulation/battlefieldFactionIntel.js';

/**
 * 为 LLM 最高统帅构建高情报密度的「动态像素沙盒」战情摘要（含态势评估、本土威胁、优先目标、瓶颈与可执行战术建议）。
 */
export function buildPixelSandboxAiBriefing(state, factionId) {
    if (!state?.pixelSandboxEnabled || !state?.battlefieldSummary) return null;
    const summary = state.battlefieldSummary;
    const campaignPhase = getFactionCampaignPlan(getBattlefieldSimulation(state.battlefieldSessionId), factionId)?.phase;
    const ownTotals = summary.factionTotals?.[factionId] || null;
    const sit = assessFactionStrategicSituation(state, factionId, summary, null);

    const ownCorps = (summary.corps || [])
        .filter((c) => c.factionId === factionId)
        .map((c) => ({
            corpsId: c.id,
            name: c.name,
            order: c.orderType,
            state: c.state,
            goalId: c.goalId ?? null,
            phaseDecision: c.phaseDecision ?? null,
            waypointIndex: c.waypointIndex ?? 0,
            waypointCount: c.waypointCount ?? 0,
            pos: [c.captainX, c.captainY],
            target: [c.targetX, c.targetY],
            units: c.unitCount,
            mix: c.countsByRole,
            ammoPct: Math.round((c.ammoRatio ?? 1) * 100),
            encircledPct: Math.round((c.encircledRatio ?? 0) * 100),
            ...(c.defense ? { defense: c.defense } : {}),
        }));

    const contacts = getBattlefieldFactionContacts(summary, factionId);
    const formationContacts = getBattlefieldFormationContacts(summary, factionId);
    const ownConvoys = (summary.convoys || []).filter((convoy) => convoy.factionId === factionId);

    const ownSitesAll = Object.values(state.worldSites?.byId || {}).filter((s) => s && s.ownerFactionId === factionId);
    const ownSiteIds = new Set(ownSitesAll.map((s) => s.id));
    const siteContacts = getBattlefieldSiteContacts(summary, factionId).filter((s) => !ownSiteIds.has(s.id));
    const observedSites = siteContacts.filter((s) => s.observationStatus === 'observed');
    const cities = [...ownSitesAll, ...observedSites]
        .filter((s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId && s.status !== 'ruined')
        .slice(0, 18)
        .map((s) => ({
            siteId: s.id,
            name: s.name,
            owner: s.ownerFactionId,
            isCapital: Boolean(s.isCapital),
            pos: [Number(s.planeX.toFixed(3)), Number(s.planeY.toFixed(3))],
        }));

    const ownAnchors = cities.filter((c) => c.owner === factionId);
    const suggestedWildernessSpot = sit?.suggestedCitySpot
        || (ownAnchors.length > 0 ? findNearbyWildernessCitySpot(state, ownAnchors[0].pos[0], ownAnchors[0].pos[1]) : null);

    const constructingSites = ownSitesAll
        .filter((s) => s.status === 'constructing')
        .map((s) => ({ siteId: s.id, kind: s.kind, progressPct: Math.round((s.buildProgress ?? 0) * 100), pos: [Number(s.planeX.toFixed(3)), Number(s.planeY.toFixed(3))] }));
    const damagedSites = ownSitesAll
        .filter((s) => s.status !== 'constructing' && s.status !== 'ruined' && Number.isFinite(s.hp) && Number.isFinite(s.maxHp) && s.hp < s.maxHp - 2)
        .map((s) => ({ siteId: s.id, kind: s.kind, hpPct: Math.round((s.hp / Math.max(1, s.maxHp)) * 100), pos: [Number(s.planeX.toFixed(3)), Number(s.planeY.toFixed(3))] }));
    const warehouses = ownSitesAll
        .filter((s) => (
            s.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE
            || s.kind === WORLD_SITE_KINDS.GRANARY
            || s.kind === WORLD_SITE_KINDS.AMMO_DEPOT
            || s.kind === WORLD_SITE_KINDS.FUEL_DEPOT
            || s.kind === WORLD_SITE_KINDS.FARMSTEAD
            || s.kind === WORLD_SITE_KINDS.BARRACKS
        ))
        .reduce((acc, s) => {
            acc[s.kind] = (acc[s.kind] || 0) + 1;
            return acc;
        }, {});

    const ownEraIndex = getFactionEraIndex(state.factions?.[factionId], 3);
    const ownEraDef = getEraDefinition(ownEraIndex);
    return {
        mode: 'DYNAMIC_PIXEL_SANDBOX',
        coordSpace: '[0..1] x [0..1] continuous continent (mountains impassable, auto-detoured by Captain A*)',
        era: {
            index: ownEraIndex,
            id: ownEraDef.id,
            nameZh: ownEraDef.zh,
            progressPct: Math.round((state.factions?.[factionId]?.era?.progress ?? 0) * 100),
            rivalEras: Object.keys(state.factions || {})
                .filter((id) => id !== factionId && !state.factions[id]?.eliminated)
                .map((id) => {
                    const eIdx = getFactionEraIndex(state.factions[id], 3);
                    return { factionId: id, eraIndex: eIdx, eraZh: getEraDefinition(eIdx).zh };
                }),
        },
        ownForce: ownTotals
            ? {
                totalUnits: ownTotals.total,
                regulars: ownTotals.regulars,
                loosePatrol: ownTotals.loose,
                inCorps: ownTotals.corpsUnits,
                encircled: ownTotals.encircled,
                combatPower: sit?.ownPower ?? 0,
                mix: {
                    rifleman: ownTotals.rifleman,
                    mg: ownTotals.mg_trooper,
                    tank: ownTotals.tank,
                    artillery: ownTotals.artillery,
                    aa: ownTotals.aa_vehicle,
                    pioneer: ownTotals.pioneer,
                },
            }
            : null,
        society: ownTotals
            ? {
                workers: ownTotals.worker,
                civilians: ownTotals.civilian,
                autonomousMilitias: ownTotals.militia,
                housingCap: sit?.housingCap ?? 0,
                gdpGenerated: ownTotals.gdpGenerated,
                sitesBuilt: ownTotals.sitesBuilt,
                sitesRepaired: ownTotals.sitesRepaired,
                militiaEnlisted: ownTotals.militiaEnlisted,
                regularsPromoted: ownTotals.regularsPromoted,
                workMaterials: summary.workMaterialsByFactionId?.[factionId] ?? null,
                warehouses,
                constructingSites,
                damagedSites,
            }
            : null,
        tacticalIntelligence: sit
            ? {
                personality: sit.personality.archetype,
                personalityZh: sit.personality.labelZh,
                posture: sit.posture,
                postureZh: sit.postureLabelZh,
                warPowerRatio: sit.warPowerRatio,
                powerComparison: sit.rivals.slice(0, 6).map((r) => ({
                    factionId: r.factionId,
                    name: r.name,
                    atWar: r.atWar,
                    allied: r.allied,
                    ownToEnemyRatio: r.powerRatio,
                    enemyPower: r.power,
                    forceIntel: r.forceIntel,
                    distance: r.distance,
                    nearestCityPos: r.nearestCityPos,
                    nearestCityIntel: r.nearestCityIntel,
                })),
                homelandThreats: sit.homelandThreats.slice(0, 4),
                priorityTargets: sit.priorityTargets.slice(0, 5),
                economicBottlenecks: sit.bottlenecks.slice(0, 4),
                recommendedDirectives: sit.recommendedDirectives,
                worldChronicle: Array.isArray(state.worldChronicle?.entries)
                    ? state.worldChronicle.entries.slice(-5).map((e) => ({ kind: e.kind, title: e.title, summary: e.summary }))
                    : [],
                campaignPhaseHint: getCampaignPhaseLabelZh(campaignPhase),
            }
            : null,
        ownCorps,
        visibleEnemyCorps: contacts.filter((contact) => contact.observationStatus === 'observed').slice(0, 8),
        lastSeenEnemyCorps: contacts.filter((contact) => contact.observationStatus === 'last_seen').slice(0, 8),
        corpsIntelSampledAtSec: summary.factionIntel?.sampledAtSec ?? null,
        corpsContactRetentionSec: CORPS_CONTACT_RETENTION_SEC,
        visibleEnemyFormations: formationContacts.filter((contact) => contact.observationStatus === 'observed').slice(0, 24),
        lastSeenEnemyFormations: formationContacts.filter((contact) => contact.observationStatus === 'last_seen').slice(0, 24),
        visibleSites: observedSites.slice(0, 24),
        lastSeenSites: siteContacts.filter((site) => site.observationStatus === 'last_seen').slice(0, 24),
        siteContactRetentionSec: SITE_CONTACT_RETENTION_SEC,
        transportFleet: summary.transportFleet?.[factionId] || null,
        activeConvoys: ownConvoys.length,
        ownConvoys: ownConvoys.map(({ id, status, mode, purpose, shipment, goalId }) => ({ id, status, mode, purpose, shipment, goalId })),
        goals: (summary.autonomyGoals ?? []).filter(goal => goal.factionId === factionId),
        recentShipmentOutcomes: (summary.settlementShipmentHistory?.[factionId] ?? []).slice(0, 8),
        cities,
        suggestedFoundCityCoord: suggestedWildernessSpot,
        rebellionStatus: {
            stability: Number(state.factions?.[factionId]?.stability ?? 82),
            unrest: Number(state.factions?.[factionId]?.unrest ?? 0),
            isRebelFaction: Boolean(state.factions?.[factionId]?.isRebelFaction),
            parentFactionId: state.factions?.[factionId]?.parentFactionId ?? null,
            inheritedAiEndpointFrom: state.factions?.[factionId]?.inheritedAiEndpointFrom ?? null,
            activeSplinters: Object.values(state.factions || {})
                .filter((f) => f && !f.isDefeated && f.isRebelFaction)
                .map((f) => ({
                    id: f.id,
                    name: f.name,
                    parentFactionId: f.parentFactionId,
                    rebellionType: f.rebellionType,
                })),
        },
    };
}
