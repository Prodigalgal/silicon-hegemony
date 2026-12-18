import { TECHNOLOGY_IDS as T } from '../../game/technologyCatalog.js';
import { getTechnologyAvailability } from '../../game/technologySystem.js';
import { getCivicResearchFacilityStatus } from '../../game/civicPrerequisites.js';

// Governance research concerns public civilian shocks and the faction's own
// settlement welfare. No military, medical-history or external signals enter it.
const CIVIC_CRISIS_TYPES = new Set(['FORAGE_DROUGHT','HARVEST_RUST','MARKET_CRASH','ENERGY_SHOCK','CLIMATE_EXTREME']);
const bounded = value => Math.max(0,Math.min(1, Number(value) || 0));

function validCivilianCrisis(state) {
    const crisis = state.activeCrisis;
    const remaining = Number(crisis?.turns_left ?? crisis?.duration);
    return CIVIC_CRISIS_TYPES.has(crisis?.type ?? crisis?.id)
        && Number.isFinite(remaining) && remaining > 0
        && !(Number(crisis.startedAtMs) > (state.simulationTimeMs ?? 0));
}

// Civilian ownership is refreshed between economy ticks. Both shortage copies can
// still describe the preceding owner; keep unsigned legacy summaries usable.
export function isCurrentCivicResearchRow(row, factionId, settlementId, territoryId) {
    return row == null || (
        (row.factionId == null || row.factionId === factionId)
        && (row.settlementId == null || row.settlementId === settlementId)
        && (row.territoryId == null || row.territoryId === territoryId)
    );
}

export function civilResearchPriority(state, faction) {
    if (!state?.pixelSandboxEnabled || !faction?.id || faction.technology?.researching) return null;
    const economy = state.totalWarSandbox?.economy?.bySettlementId ?? {};
    const towns = state.totalWarSandbox?.settlements;
    const isCrisis = validCivilianCrisis(state);
    const counted = new Set();
    let food=0, medicine=0, power=0, logistics=0, compute=0, worstWelfare=0, welfareSamples=0, strained=0;
    for (const id of towns?.byFactionId?.[faction.id] ?? []) {
        const town = towns.byId?.[id];
        const territory = state.territories?.[town?.territoryId];
        if (!town || territory?.owner !== faction.id || (town.factionId && town.factionId !== faction.id)) continue;
        if (isCrisis && Number.isFinite(territory.satisfaction) && !counted.has(town.territoryId)) {
            counted.add(town.territoryId);
            const vulnerability = bounded((60 - territory.satisfaction) / 36);
            welfareSamples++;
            if (vulnerability >= .17) strained++;
            worstWelfare = Math.max(worstWelfare,vulnerability);
        }
        const row = economy[id];
        if (!isCurrentCivicResearchRow(row, faction.id, town.id ?? id, town.territoryId)) continue;
        const input = row?.shortages ?? town.resourceShortages ?? {};
        const pressure = key => bounded(input[key]?.severity);
        food = Math.max(food, pressure('food'));
        medicine = Math.max(medicine, pressure('medicine'));
        power = Math.max(power, pressure('power'));
        logistics = Math.max(logistics, pressure('fuel'), pressure('industrial_materials'), pressure('grain') * 0.85);
        compute=Math.max(compute,pressure('compute'),pressure('chips'));
    }
    // A crisis in a well-functioning region is no reason to change topics. When
    // it hits the public's own towns, urgency grows without outscoring real acute
    // utility/food emergencies (those reach 1.18–1.20 on the same scale).
    const civicCrisisScore = strained ? .29 + .54 * worstWelfare + .15 * strained / welfareSamples : 0;
    const materialRegion = getCivicResearchFacilityStatus(state, faction.id, T.CIVIC_MATERIALS_STANDARDS);
    const canGrowMaterials = materialRegion.ready && !Object.values(state.worldSites?.byId ?? {}).some(site =>
        site.kind === 'smelter' && site.regionId === materialRegion.regionId && site.ownerFactionId === faction.id
        && (site.status === 'constructing' || site.status === 'operational'));
    const choices = [
        { technologyId:T.MODULAR_CITY_SERVICES, score:Math.max(food,medicine) * 1.2, reason:'civil_services_shortage' },
        { technologyId:T.CRISIS_DIPLOMACY, score:civicCrisisScore, reason:'civil_crisis_stability' },
        { technologyId:T.SMART_GRID, score:power * 1.18, reason:'power_shortage' },
        { technologyId:T.AUTOMATED_LOGISTICS, score:logistics, reason:'freight_shortage' },
        { technologyId:T.CIVIC_MATERIALS_STANDARDS, score:Math.max(logistics * 0.69, canGrowMaterials ? 0.54 : 0), reason:'civil_materials_shortage' },
        { technologyId:T.SEMICONDUCTOR_FABRICATION,score:compute*.95,reason:'digital_industry_shortage'},
        { technologyId:T.AI_COMMAND_ASSIST,score:compute*.73,reason:'digital_research_prerequisite'},
        // When progress is blocked by the prerequisite, choose the prerequisite
        // explicitly rather than bypassing research requirements.
        { technologyId:T.SMART_GRID, score:logistics * 0.78, reason:'freight_research_prerequisite' },
    ];
    return choices.filter(choice => choice.score >= 0.22
        && getTechnologyAvailability(faction,choice.technologyId,state).available)
        .sort((a,b) => b.score-a.score || a.technologyId.localeCompare(b.technologyId))[0] ?? null;
}
