import { CIVILIAN_TECH_EFFECTS } from '@silicon-hegemony/core/game/civilianTechnologyEffects.js';

const CIVIC_SITES = new Set([
    'city', 'residential_block', 'hospital', 'farmstead', 'granary', 'material_warehouse',
    'sawmill', 'smelter', 'masonry_kiln', 'machine_works', 'civilian_factory', 'refinery',
    'power_plant', 'data_center', 'chip_fab', 'market', 'port', 'rail_terminal', 'rail_works',
]);
const CIVIC_CARGO = new Set([
    'food', 'grain', 'medicine', 'wood', 'logs', 'stone', 'metal', 'masonry', 'machine_parts',
    'industrial_materials', 'fuel', 'chips',
]);
const PROFILES = Object.freeze({
    off: Object.freeze({ slots:0, duration:0, motion:false, airborne:0, texture:0 }),
    low: Object.freeze({ slots:2, duration:.55, motion:false, airborne:0, texture:0 }),
    medium: Object.freeze({ slots:4, duration:.8, motion:true, airborne:24, texture:16, life:1.7, spawnInterval:.13, viewDistance:42, motes:false, dpr:1.25 }),
    high: Object.freeze({ slots:8, duration:1.1, motion:true, airborne:72, texture:64, life:3.4, spawnInterval:.075, viewDistance:68, motes:true, dpr:1.75 }),
});
export const CIVIC_FX_LEVELS = Object.freeze(Object.keys(PROFILES));

export function civicFxProfile(choice, { constrained = false, reducedMotion = false } = {}) {
    if (choice === 'off') return PROFILES.off;
    if (constrained || reducedMotion) return PROFILES.low;
    return Object.hasOwn(PROFILES, choice) ? PROFILES[choice] : PROFILES.medium;
}

const ORDER = { construction: 0, upgrade: 1, delivery: 2, civicShortage: 3 };
const NOTICE_ORDER = { civicShortage: 0, civicResearch: 1, civicTrade: 2 };
const AUDIO_ORDER = { civicResearch: 0, civicTrade: 1, construction: 2, upgrade: 3, delivery: 4, civicShortage: 5 };
const SHORTAGE_RESOURCES = new Set(['food','medicine','power']);
const WORLD_EVENT_LIFE_MS=3500;

function classifyCivilianWorldEvent(event,state,factionId,sites,bounds,visibility) {
    if (!Array.isArray(event.factionIds) || !event.factionIds.includes(factionId)
        || typeof event.dedupeKey !== 'string') return null;
    const { category,dedupeKey,details }=event;
    if (category==='technology' && Object.hasOwn(CIVILIAN_TECH_EFFECTS,details?.technologyId)
        && dedupeKey===['technology_completed',factionId,details.technologyId].join(':')) {
        return {kind:'civicResearch',scope:'faction',technologyId:details.technologyId};
    }
    if (category==='economy' && dedupeKey.startsWith('civic_trade:') && event.factionIds.length===2
        && dedupeKey.startsWith(['civic_trade',...event.factionIds,''].join(':'))) {
        return {kind:'civicTrade',scope:'faction'};
    }
    if (category!=='economy' || event.severity!=='warning'
        || !SHORTAGE_RESOURCES.has(details?.resourceType)
        || dedupeKey!==['resource_shortage',details?.settlementId,details?.resourceType].join(':')) return null;
    const territoryId=event.territoryIds?.[0];
    if (typeof territoryId!=='string') return null;
    const town=sites['site:city:'+territoryId] ?? Object.values(sites).find(site=>site.regionId===territoryId && site.kind==='city');
    if (town?.kind!=='city' || town.regionId!==territoryId || !civicSiteVisible(state,town,factionId,bounds,visibility)) return null;
    return {kind:'civicShortage',siteId:town.id,resourceType:details.resourceType,
        cityName:state.territories[territoryId]?.name};
}

export function civicSiteVisible(state, site, factionId, bounds, visibility) {
    return Boolean(bounds && site && site.ownerFactionId === factionId && site.status !== 'ruined' && site.hp > 0
        && state.territories?.[site.regionId]?.owner === factionId && CIVIC_SITES.has(site.kind)
        && Number.isFinite(site.planeX) && Number.isFinite(site.planeY)
        && site.planeX >= bounds.minPx && site.planeX <= bounds.maxPx
        && site.planeY >= bounds.minPy && site.planeY <= bounds.maxPy
        && (!visibility || visibility.has(site.regionId)));
}

/** Watches committed local state only; changing save/faction or rewinding re-baselines without replaying. */
export function makeCivicFeedbackObserver() {
    let session, owner, previousMs, siteRevision, lastSites, lastWorldEvents, initialized;
    let previous = new Map(), seen = new Map(), lastTone = -Infinity;
    return {
        read({ state, factionId, runtimeKey, bounds, visibility = null, paused = false, elapsedSec = 0 }) {
            const now = state?.simulationTimeMs;
            if (!factionId || !state?.pixelSandboxEnabled || !Number.isFinite(now)) {
                initialized = false;
                return { cues:[], notices:[], tone:null, reset:true };
            }
            const world = state.worldSites;
            const sites = world?.byId ?? {};
            const revision = world?.structureRevision ?? world?.revision;
            const reset = !initialized || session !== runtimeKey || owner !== factionId || now < previousMs;
            if (reset) {
                owner = factionId;
                session = runtimeKey;
                initialized = true;
                previous = new Map();
                seen = new Map();
                lastTone = -Infinity;
                lastWorldEvents = null;
            }
            const cues = [];
            const add = (kind, site, key) => {
                if (!reset && !paused && civicSiteVisible(state,site,factionId,bounds,visibility)) {
                    cues.push({ kind, siteId:site.id, key });
                }
            };
            if (reset || lastSites !== sites || siteRevision !== revision) {
                const snapshot = new Map();
                for (const site of Object.values(sites)) {
                    if (site.ownerFactionId !== factionId || !CIVIC_SITES.has(site.kind)) continue;
                    const baseline = previous.get(site.id);
                    if (baseline && site.status === 'operational' && site.buildProgress >= 1 && baseline.status === 'constructing') {
                        add('construction', site, 'construction:' + site.id + ':' + now);
                    } else if (baseline && site.status === 'operational' && baseline.status === 'operational'
                        && site.level > baseline.level && Number.isFinite(site.upgradedAtMs) && site.upgradedAtMs >= previousMs) {
                        add('upgrade', site, 'upgrade:' + site.id + ':' + site.upgradedAtMs);
                    }
                    snapshot.set(site.id, { status:site.status, level:site.level ?? 1 });
                }
                previous = snapshot;
                lastSites = sites;
                siteRevision = revision;
            }
            for (const [key, until] of seen) if (until < now) seen.delete(key);
            for (const row of (state.battlefieldSummary?.settlementShipmentHistory?.[factionId] ?? []).slice(0,32)) {
                if (!['delivered','partially_delivered'].includes(row.status) || row.relayIntermediate || row.convoyId == null
                    || !Number.isFinite(row.settledAtMs) || now < row.settledAtMs || now - row.settledAtMs > 1500
                    || !Object.entries(row.deliveredCargo ?? {}).some(([kind,n])=>CIVIC_CARGO.has(kind) && n > 0)) continue;
                const key = ['delivery', row.convoyId, row.circuitLeg ?? 0, row.arrivalSiteId, row.settledAtMs].join(':');
                if (seen.has(key)) continue;
                seen.set(key, row.settledAtMs + 1500);
                add('delivery', sites[row.arrivalSiteId], key);
            }
            const audio=[], notices=[];
            if (reset || lastWorldEvents !== state.worldEvents) {
                for (const event of (state.worldEvents ?? []).slice(0,32)) {
                    if (typeof event?.id !== 'string' || !Number.isFinite(event.timeMs)
                        || event.timeMs > now || now-event.timeMs > WORLD_EVENT_LIFE_MS) continue;
                    const key='event:'+event.id;
                    if (seen.has(key)) continue;
                    // Consume even if invisible or paused; don't replay retained events on view changes.
                    seen.set(key,event.timeMs+WORLD_EVENT_LIFE_MS);
                    if (reset || paused || event.timeMs < previousMs) continue;
                    const signal=classifyCivilianWorldEvent(event,state,factionId,sites,bounds,visibility);
                    if (!signal) continue;
                    const { kind, siteId, scope }=signal;
                    const cue={kind,key,...(siteId ? {siteId} : {}),...(scope ? {scope} : {})};
                    notices.push({...signal,key});
                    if (siteId) cues.push(cue);
                    else audio.push(cue);
                }
                lastWorldEvents=state.worldEvents;
            }
            previousMs = now;
            cues.sort((a,b)=>ORDER[a.kind]-ORDER[b.kind] || a.key.localeCompare(b.key));
            const tone = elapsedSec - lastTone >= .24
                ? [...cues,...audio].sort((a,b)=>AUDIO_ORDER[a.kind]-AUDIO_ORDER[b.kind] || a.key.localeCompare(b.key))[0] ?? null
                : null;
            if (tone) lastTone = elapsedSec;
            notices.sort((a,b)=>NOTICE_ORDER[a.kind]-NOTICE_ORDER[b.kind] || a.key.localeCompare(b.key));
            return { cues, notices, tone, reset };
        },
    };
}
