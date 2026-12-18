import { getFactionEraIndex, getSiteUnlockEra } from '../eraCatalog.js';
import { getEraSiteLabel } from '../eras/eraSitePresentation.js';
import { RESOURCE_TYPES } from '../economyResourceCatalog.js';
import { SITE_KIND_LABELS } from './worldSiteCatalog.js';
import { findLocalWorkStock } from '../battlefield/society/workMaterialLedger.js';
import { canSpendSettlementCargo, spendSettlementCargo } from '../battlefield/logistics/settlementCargo.js';

export const SITE_ERA_UPGRADE_BASE_MONEY = 240;

/** 建筑翻新到下一时代等级的军费与建材需求（等级越高越贵）。 */
export function getSiteEraUpgradeCost(site, targetTier = 1) {
    const level = Math.max(1, Number(site?.level) || 1);
    const money = Math.round((SITE_ERA_UPGRADE_BASE_MONEY + level * 90) * (1 + Math.max(0, targetTier) * 0.32));
    return {
        money,
        cargo: {
            [RESOURCE_TYPES.STONE]: Math.max(0, Math.round(10 * targetTier)),
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: Math.max(0, Math.round(6 * targetTier)),
        },
    };
}

export function getWorldSiteEraTier(site) {
    if (!site) return 0;
    return Number.isFinite(site.eraTier) ? site.eraTier : getSiteUnlockEra(site.kind);
}

export function isWorldSiteUpgradeable(state, siteId, factionId) {
    const site = state?.worldSites?.byId?.[siteId];
    if (!site || site.ownerFactionId !== factionId) return { ok: false, error: '只能升级本国建筑。' };
    if (site.status === 'constructing') return { ok: false, error: '建筑尚在施工中。' };
    if (site.status === 'ruined') return { ok: false, error: '废墟需要先修复。' };
    const faction = state.factions?.[factionId];
    const factionEra = getFactionEraIndex(faction, 3);
    const eraTier = getWorldSiteEraTier(site);
    if (eraTier >= factionEra) {
        return { ok: false, error: '建筑已达到当前文明时代水平，需先推进时代科研。', eraTier, factionEra };
    }
    return { ok: true, site, faction, factionEra, eraTier, targetTier: eraTier + 1 };
}

/**
 * 单独翻新建筑：时代晋升只解锁上限，既有建筑必须另行付费并消耗建材才能升级到新时代。
 * 升级后等级 +1、耐久提高、可按新时代产线与外观运作；不会免费跟随势力时代。
 */
export function upgradeWorldSiteEra(state, { siteId, factionId, nowMs } = {}) {
    const check = isWorldSiteUpgradeable(state, siteId, factionId);
    if (!check.ok) return check;
    const { site, faction, targetTier, eraTier } = check;
    const cost = getSiteEraUpgradeCost(site, targetTier);
    if ((Number(faction.money) || 0) < cost.money) {
        return { ok: false, error: `资金不足以翻新建筑（需要 ${cost.money}）。` };
    }
    const stock = findLocalWorkStock(state, { planeX: site.planeX, planeY: site.planeY }, factionId);
    if (stock && !canSpendSettlementCargo(stock, cost.cargo)) {
        return { ok: false, error: '本地仓库建材不足，无法翻新建筑。' };
    }
    if (stock) spendSettlementCargo(state, stock, cost.cargo);
    faction.money = Math.round((Number(faction.money) || 0) - cost.money);

    site.eraTier = targetTier;
    site.level = Math.min(5, (Number(site.level) || 1) + 1);
    site.maxHp = Math.round((Number(site.maxHp) || 100) * 1.18);
    site.hp = site.maxHp;
    site.updatedAtMs = Number.isFinite(nowMs) ? nowMs : (state.simulationTimeMs ?? site.updatedAtMs ?? 0);
    site.upgradedAtMs = site.updatedAtMs;
    const fallback = SITE_KIND_LABELS[site.kind];
    site.name = getEraSiteLabel(site.kind, targetTier, 'zh', fallback);
    site.enName = getEraSiteLabel(site.kind, targetTier, 'en', fallback);
    if (state.worldSites) {
        state.worldSites.revision = (Number(state.worldSites.revision) || 0) + 1;
        state.worldSites.structureRevision = (Number(state.worldSites.structureRevision) || 0) + 1;
    }
    return { ok: true, site, cost, fromTier: eraTier, toTier: targetTier };
}
