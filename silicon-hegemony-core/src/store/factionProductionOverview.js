import { GROUND_EQUIPMENT_PROFILES } from '../game/battlefield/logistics/groundEquipmentProduction.js';
import { listProductionLineProfilesReadOnly } from '../game/productionLineCatalog.js';

const lineOrder = new Map(listProductionLineProfilesReadOnly().map(({ id }, index) => [id, index]));

export function buildFactionProductionOverview(territories, sandbox, factionId) {
    const byType = new Map();
    const reports = sandbox?.economy?.bySettlementId;
    for (const town of Object.values(sandbox?.settlements?.byId ?? {})) {
        if (!town?.id || town.factionId !== factionId) continue;
        const territory = territories?.[town.territoryId];
        if (territory?.id && territory.owner !== factionId) continue;
        const report = reports?.[town.id];
        if (report?.factionId && report.factionId !== factionId) continue;

        for (const line of report?.productionLines?.lines ?? []) {
            if (!line?.type || !(line.slots > 0)) continue;
            let group = byType.get(line.type);
            if (!group) {
                group = { type: line.type, nameKey: line.nameKey, output: {}, towns: [] };
                byType.set(line.type, group);
            }
            const output = {};
            for (const [resource, amount] of Object.entries(line.output ?? {})) {
                if (!Number.isFinite(amount) || amount <= 0) continue;
                output[resource] = amount;
                group.output[resource] = Math.round(((group.output[resource] ?? 0) + amount) * 100) / 100;
            }
            group.towns.push({ id: town.id, name: territory?.name ?? town.name ?? town.id, output });
        }
    }
    return [...byType.values()].sort((a, b) =>
        (lineOrder.get(a.type) ?? lineOrder.size) - (lineOrder.get(b.type) ?? lineOrder.size) || a.type.localeCompare(b.type));
}

export function buildFactionManufacturingOrders({ territories, sandbox, battlefieldSummary, worldSites, factionId }) {
    const orders = [];
    for (const order of sandbox?.productionQueue ?? []) {
        if (order.factionId !== factionId || territories?.[order.territoryId]?.owner !== factionId) continue;
        orders.push({
            id: order.id,
            nameZh: order.zhTitle ?? order.branch,
            nameEn: order.enTitle ?? order.branch,
            site: worldSites?.byId?.[order.factorySiteId]?.name ?? territories[order.territoryId]?.name,
            progress: Math.round((order.progress ?? 0) * 100),
            status: order.status,
        });
    }
    for (const order of battlefieldSummary?.groundEquipmentOrders ?? []) {
        const site = worldSites?.byId?.[order.siteId];
        const profile = GROUND_EQUIPMENT_PROFILES[order.mode];
        if (order.factionId !== factionId || site?.ownerFactionId !== factionId || !profile) continue;
        orders.push({ id: `ground:${order.id}`, nameZh: profile.zh, nameEn: profile.en, site: site.name, progress: order.progress });
    }
    for (const [mode, fleet] of Object.entries(battlefieldSummary?.transportFleet?.[factionId] ?? {})) {
        if (!(fleet.building > 0)) continue;
        orders.push({ id: `transport:${mode}`, nameZh: fleet.unitZh ?? fleet.labelZh, nameEn: fleet.labelEn,
            quantity: fleet.building, progress: Math.round((fleet.activeBuildProgress ?? 0) * 100) });
    }
    return orders;
}
