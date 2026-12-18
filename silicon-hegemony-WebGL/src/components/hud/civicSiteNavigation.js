import { CIVIC_FACTORY_LINES } from '@silicon-hegemony/core/game/civilFactoryDispatch.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';

const NAVIGABLE = new Set([
    SITE.FARMSTEAD, SITE.GRANARY, SITE.HOSPITAL,
    SITE.RESIDENTIAL_BLOCK, SITE.MATERIAL_WAREHOUSE,
    ...Object.keys(CIVIC_FACTORY_LINES),
]);

export function civicSiteNavigation(worldSites, site, factionId, regionOwner) {
    const empty = { town: null, facilities: [] };
    if (!factionId || !site?.regionId || site.ownerFactionId !== factionId || regionOwner !== factionId) return empty;
    const candidates = Object.values(worldSites ?? {}).filter(candidate => candidate.id !== site.id
        && candidate.regionId === site.regionId && candidate.ownerFactionId === factionId
        && candidate.status !== 'ruined' && candidate.hp !== 0 && !candidate.decommission);
    if (site.kind !== SITE.CITY) {
        const town = candidates.filter(candidate => candidate.kind === SITE.CITY)
            .sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.id.localeCompare(b.id))[0] ?? null;
        return { town, facilities: [] };
    }
    const facilities = candidates.filter(candidate => NAVIGABLE.has(candidate.kind))
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    return { town: null, facilities };
}

export function civicTownDirectory({ worldSites, territories }, factionId, language) {
    if (!factionId) return [];
    const own = territories ?? {};
    const names = language === 'en' ? 'en' : 'zh';
    return Object.values(worldSites?.byId ?? {}).filter(site => site.kind === SITE.CITY
        && site.ownerFactionId === factionId && own[site.regionId]?.owner === factionId
        && site.status !== 'ruined' && site.hp !== 0 && !site.decommission)
        .map(site => ({
            id: site.id,
            isCapital: Boolean(site.isCapital || own[site.regionId]?.isCapital),
            name: (names === 'en' ? (site.enName || own[site.regionId].enName) : site.name)
                || own[site.regionId].name || site.id,
        }))
        .sort((a, b) => Number(b.isCapital) - Number(a.isCapital)
            || a.name.localeCompare(b.name, names) || a.id.localeCompare(b.id));
}
