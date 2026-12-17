import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../sovereignty/worldSites.js';
import { FIELD_COVER_PROFILES } from '../fieldCoverProfiles.js';

const NEARBY_COVER_WORLD = 2.5;

function hasNearbyFriendlyFieldCover(state, factionId, x, y) {
    const sites = state.worldSites?.byId;
    if (!sites) return false;
    for (const id in sites) {
        if (!Object.hasOwn(sites, id)) continue;
        const site = sites[id];
        if (!site || site.ownerFactionId !== factionId || site.status === 'ruined') continue;
        if (!FIELD_COVER_PROFILES[site.kind]) continue;
        if (Math.hypot((site.planeX - x) * SANDTABLE_WORLD_W, (site.planeY - y) * SANDTABLE_WORLD_H) < NEARBY_COVER_WORLD) {
            return true;
        }
    }
    return false;
}

/**
 * 在可变 state 阶段落实步兵野战工事：先查重，再从本地仓库扣除沙包材料/军费并立即落成。
 * 该函数只允许由 society mutation 队列调用，避免在渲染期写入只读 Redux state。
 */
export function applyInfantryFieldWorksRequest(state, mutation) {
    if (!state?.sovereigntyField || !mutation) return { ok: false, error: 'no_state' };
    const { factionId, kind, planeX, planeY, modelYaw } = mutation;
    if (!factionId || (kind !== WORLD_SITE_KINDS.SANDBAG_WALL && kind !== WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT)) {
        return { ok: false, error: 'bad_params' };
    }
    if (hasNearbyFriendlyFieldCover(state, factionId, planeX, planeY)) return { ok: false, error: 'nearby_cover' };
    const res = constructWorldSiteAtPoint(state, {
        factionId,
        kind,
        planeX,
        planeY,
        nowMs: state.simulationTimeMs ?? 0,
        chargeCost: true,
        immediateOperational: true,
        placement: { modelYaw, onlyNew: true, allowOccupyFarmland: false },
    });
    return res?.ok ? { ok: true, site: res.site } : { ok: false, error: res?.error || 'build_failed' };
}
