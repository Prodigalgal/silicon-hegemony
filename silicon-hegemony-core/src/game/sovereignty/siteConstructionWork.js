import { WORLD_SITE_KINDS as SITE } from './worldSiteCatalog.js';
import { INDUSTRY_SITE_PROFILES } from '../industryCatalog.js';

export const CONSTRUCTION_PULSE_SEC = 0.85;

const LABOR_SECONDS = Object.freeze({
    [SITE.FARMLAND]: 18,
    [SITE.TIMBER_BARRICADE]: 20,
    [SITE.SANDBAG_WALL]: 18,
    [SITE.SANDBAG_EMPLACEMENT]: 24,
    [SITE.CITY_WALL]: 30,
    [SITE.LANDMINE]: 12,
    [SITE.RESIDENTIAL_BLOCK]: 42,
    [SITE.GRANARY]: 48,
    [SITE.MATERIAL_WAREHOUSE]: 52,
    [SITE.BARRACKS]: 60,
    [SITE.CITY]: 112,
    [SITE.MOTOR_POOL]: 62,
    [SITE.HOSPITAL]: 113,
    [SITE.MILITARY_FACTORY]: 90,
    [SITE.CIVILIAN_FACTORY]: 76,
    [SITE.AIRBASE]: 118,
    [SITE.NAVAL_BASE]: 96,
    [SITE.MISSILE_SILO]: 110,
});

export function getSiteConstructionDuration(site) {
    if (site.constructionLaborSeconds > 0) return site.constructionLaborSeconds;
    const industry = INDUSTRY_SITE_PROFILES[site.kind];
    const seconds = LABOR_SECONDS[site.kind] ?? (industry ? 22 + industry.deliveries * 9 : 50);
    return seconds * (site.wasOperational ? 0.7 : 1);
}

export const CONSTRUCTION_STAGE_START = Object.freeze({ foundation: 0, frame: 0.19, enclosure: 0.52, finishing: 0.82 });

export function getSiteConstructionStage(progress = 0) {
    if (progress < CONSTRUCTION_STAGE_START.frame) return 'foundation';
    if (progress < CONSTRUCTION_STAGE_START.enclosure) return 'frame';
    if (progress < CONSTRUCTION_STAGE_START.finishing) return 'enclosure';
    return 'finishing';
}

export function getConstructionMaterialLimit(site) {
    const required = Math.max(1, Number(site.materialsRequired) || 3);
    const received = Math.max(0, Number(site.materialsDelivered) || 0);
    const base = site.wasOperational ? 0.35 : 0.08;
    return base + (1 - base) * Math.min(1, received / required);
}

export function canWorkOnConstruction(site) {
    return site?.status === 'constructing' && getConstructionMaterialLimit(site) - (Number(site.buildProgress) || 0) > 1e-6;
}

export function applyConstructionLabor(site, laborSeconds, nowSec) {
    if (!canWorkOnConstruction(site) || !(laborSeconds > 0) || !Number.isFinite(nowSec)) return 0;
    const lastWorkSec = site.constructionLastWorkSec ?? nowSec - CONSTRUCTION_PULSE_SEC;
    const sinceLastWork = Math.max(0, nowSec - lastWorkSec);
    // Idle time can fund a single burst. Additional crews share the sustained work rate.
    const budget = Math.min(1.55, (site.constructionLaborBudget ?? 0) + sinceLastWork * 1.35);
    const progress = Number(site.buildProgress) || 0;
    const duration = getSiteConstructionDuration(site);
    const availableSeconds = (getConstructionMaterialLimit(site) - progress) * duration;
    const applied = Math.min(laborSeconds, budget, availableSeconds);
    site.constructionLastWorkSec = nowSec;
    site.constructionLaborBudget = budget - applied;
    site.buildProgress = Math.min(1, progress + applied / duration);
    return applied;
}
