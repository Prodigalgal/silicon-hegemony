import { CONSTRUCTION_PULSE_SEC, getSiteConstructionStage } from '../../sovereignty/siteConstructionWork.js';

export const GREETING_SEC = 1.25;
export const MATERIAL_HANDOFF_SEC = 1.05;
export const TOOL_PICKUP_SEC = 0.90;

export function toolPickupRate(fatigue) {
    return 1 - Math.min(1, Math.max(0, Number(fatigue) || 0)) * 0.18;
}
export const RAIL_WORK_SEC = 0.92;

// The timer stores effort, not wall time. A long lift earns proportionally more
// work than a tap. Fatigue only changes the rate of spending that effort.
const strokeSeconds = { foundation: 1.15, frame: 1.3, enclosure: 0.85, finishing: 1 };

export function constructionStrokeSeconds(site) {
    return strokeSeconds[getSiteConstructionStage(site.buildProgress)];
}

export function workTimerRate(site, delivering, fatigue) {
    if (site?.status !== 'constructing' || site.isRailCorridor || delivering) return 1;
    const tired = Math.max(0, Math.min(1, Number(fatigue) || 0));
    return CONSTRUCTION_PULSE_SEC / constructionStrokeSeconds(site) * (1 - 0.27 * tired * tired);
}

export function getWorkCycleSec(site, delivering) {
    if (site?.isRailCorridor) return RAIL_WORK_SEC;
    return site?.status === 'constructing' && !delivering ? CONSTRUCTION_PULSE_SEC : MATERIAL_HANDOFF_SEC;
}
