import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal } from '../../../game/battlefield/autonomy/autonomyGoalPolicy.js';
import { isCivicWorksite } from '../../../game/battlefield/autonomy/civicWorkPolicy.js';
import { BUILDABLE_SITE_COST_MAP } from '../../../game/sovereignty/worldSiteCatalog.js';
import { getTechnologyAvailability } from '../../../game/technologySystem.js';
import { CIVILIAN_TECH_IDS } from '../../../game/technologyCatalog.js';
import { REALTIME_RESOURCE_TUNING } from '../../../game/constants.js';
import { liveFreightArrivals } from '../../../game/battlefield/logistics/civicFreightForecast.js';
import { forecastSettlementFood } from '../../../game/battlefield/logistics/settlementSupplyForecast.js';
import { needsRationIntakeRecovery } from '../../../game/civilianRationIntakePolicy.js';

const PERIOD = REALTIME_RESOURCE_TUNING.economyTickMs / 1000;
const FREIGHT = new Set(['food','medicine','grain','fuel','wood','logs','industrial_materials','masonry','stone','machine_parts','coal']);
const CIVIC_OUTPUT = new Set([...FREIGHT,'power','chips','compute']);
const regions = goal => goal.regionIds ?? [goal.territoryId];
const notMoreThanOne = a => Math.min(1, Math.max(0, Number(a)||0));

export function isCoordinatedCivicGoal(goal) {
    return goal.type==='AUTONOMY_GOAL' && (goal.kind===GOAL.RESTORE_SETTLEMENT
        || (goal.kind===GOAL.STOCKPILE_TARGET && FREIGHT.has(goal.resourceType))
        || (goal.kind===GOAL.PRODUCTION_TARGET && CIVIC_OUTPUT.has(goal.resourceType))
        || (goal.kind===GOAL.BUILD_STRUCTURES && isCivicWorksite({kind:goal.siteKind})));
}

export function projectedCivicFreight(sim,state,factionId) {
    const inbound=new Map();
    if (!sim || (sim.isRemoteReplica && !sim.isLocalWorkerReplica)) return inbound;
    for(const convoy of sim.convoys??[]) {
        if (convoy.factionId!==factionId) continue;
        for(const { leg,site,etaSec } of liveFreightArrivals(state,convoy)) {
            if (site.ownerFactionId!==factionId || !Number.isFinite(etaSec)) continue;
            for(const [resource,amount] of Object.entries(leg.cargo??{})) {
                if(!FREIGHT.has(resource) || !(amount>0)) continue;
                const key=leg.targetSettlementId+':'+resource;
                const list=inbound.get(key)??[];
                list.push({amount,etaSec});
                inbound.set(key,list);
            }
        }
    }
    return inbound;
}

function matchesCommitment(active,option) {
    if(!regions(active).includes(option.territoryId))return false;
    if(option.kind===GOAL.BUILD_STRUCTURES)
        return active.kind===GOAL.BUILD_STRUCTURES && active.siteKind===option.siteKind
            || (option.siteKind==='power_plant' && active.kind===GOAL.PRODUCTION_TARGET && active.resourceType==='power');
    if(option.kind===GOAL.PRODUCTION_TARGET)
        return active.kind===GOAL.PRODUCTION_TARGET && active.resourceType===option.resourceType
            || (option.resourceType==='power' && active.kind===GOAL.BUILD_STRUCTURES && active.siteKind==='power_plant');
    const resource=option.kind===GOAL.RESTORE_SETTLEMENT?'food':option.resourceType;
    return active.kind===GOAL.STOCKPILE_TARGET && active.resourceType===resource
        || (active.kind===GOAL.RESTORE_SETTLEMENT && resource==='food');
}

export function availableCivicPlanningCash(state,factionId,activeRows) {
    const faction=state.factions?.[factionId];
    const remainingBudget=activeRows.filter(g=>g.factionId===factionId && isActiveAutonomyGoal(g)
        && regions(g).some(id=>state.territories?.[id]?.owner===factionId))
        .reduce((sum,g)=>sum+Math.max(0,(g.moneyBudget??0)-(g.moneyUsed??0)),0);
    return Math.max(0,(faction?.money??0)-Math.max(faction?.reservedMoney??0,remainingBudget));
}

export function rankCivicGoals(state,factionId,options,activeRows,inbound) {
    const faction=state.factions?.[factionId], world=state.totalWarSandbox, economy=world?.economy?.bySettlementId??{};
    if(!faction || !state.pixelSandboxEnabled)return [];
    const active=activeRows.filter(g=>g.factionId===factionId && isActiveAutonomyGoal(g)
        && regions(g).some(id=>state.territories?.[id]?.owner===factionId));
    const cash=availableCivicPlanningCash(state,factionId,active);
    const ownSites=Object.values(state.worldSites?.byId??{}).filter(s=>s.ownerFactionId===factionId&&!s.decommission);
    const operationalCities=new Set(ownSites.filter(s=>s.kind==='city'&&s.status==='operational'&&s.hp>0).map(s=>s.regionId));
    const worksites=new Set(ownSites.filter(s=>s.status==='constructing').map(s=>s.regionId+':'+s.kind));
    const settlements=world?.settlements;
    const offers=[];
    for(const option of options){
        const territoryId=option.territoryId;
        if(!isCoordinatedCivicGoal(option) || state.territories?.[territoryId]?.owner!==factionId
            || active.some(g=>matchesCommitment(g,option)))continue;
        const id=settlements?.byTerritoryId?.[territoryId];
        const town=settlements?.byId?.[id];
        const row=economy[id];
        if(!town || (town.factionId && town.factionId!==factionId) || (row?.factionId && row.factionId!==factionId))continue;
        let score=0;
        if(option.kind===GOAL.BUILD_STRUCTURES){
            const cost=(BUILDABLE_SITE_COST_MAP[option.siteKind]??Infinity)*(option.count??1);
            if(cash<cost || worksites.has(territoryId+':'+option.siteKind))continue;
            score=option.siteKind==='hospital'?1.10:option.siteKind==='residential_block'?(option.priority===3?1.0:.67)
                // A real receiving point must exist before more relief trucks can help.
                :option.siteKind==='granary' && needsRationIntakeRecovery(state,factionId,territoryId,town,row,ownSites) ? 1.52
                :option.siteKind==='granary' && option.priority===3 && row?.civilianProvision?.food?.fullMillCycles>=2 ? 1.35
                :option.siteKind==='power_plant'?.45+notMoreThanOne(row?.shortages?.power?.severity)*.52:.38;
            score-=.12*cost/Math.max(cash,cost,1);
        }else if(option.kind===GOAL.PRODUCTION_TARGET){
            score=.55+notMoreThanOne(row?.shortages?.[option.resourceType]?.severity)*.64;
        }else{
            const resource=option.kind===GOAL.RESTORE_SETTLEMENT?'food':option.resourceType;
            const deliveries=inbound.get(id+':'+resource)??[];
            const current=town.storage?.[resource]??0;
            const demand=row?.demand?.[resource]??0;
            const cutoff=resource==='food'?Math.max(PERIOD,forecastSettlementFood(town,row).depletionSec):PERIOD*2;
            const delivered=deliveries.reduce((sum,s)=>sum+(s.etaSec<=cutoff?s.amount:0),0);
            const target=option.foodTarget??option.stockTarget??0;
            const shortage=Math.max(0,target-current-delivered);
            if(!shortage)continue;
            // A shipment goal must have usable source stock after its own local demand.
            const sourceIds=settlements.byFactionId?.[factionId]??[];
            const available=sourceIds.reduce((sum,originId)=>{
                const origin=settlements.byId[originId], originRow=economy[originId];
                const valid=originId!==id && origin && (!origin.factionId || origin.factionId===factionId)
                    && state.territories?.[origin.territoryId]?.owner===factionId
                    && (!originRow?.factionId || originRow.factionId===factionId)
                    && operationalCities.has(origin.territoryId);
                return sum+(valid?Math.max(0,(origin.storage?.[resource]??0)-Math.max(1,originRow?.demand?.[resource]??0)):0);
            },0);
            const committed=active.reduce((sum,g)=>{
                const next=settlements.byTerritoryId?.[g.territoryId], receiver=settlements.byId[next];
                if(!receiver || !matchesCommitment(g,{...option,territoryId:g.territoryId}))return sum;
                const expected=(inbound.get(next+':'+resource)??[]).reduce((n,v)=>n+v.amount,0);
                const requested=g.stockTarget??g.foodTarget??0;
                return sum+Math.max(0,requested-(receiver.storage?.[resource]??0)-expected);
            },0);
            if(available-committed<1)continue;
            const urgency=resource==='food' && forecastSettlementFood(town,row).depletionSec<=PERIOD ? .26 : 0;
            score=(resource==='medicine'?1.03:.76)+urgency+.25*notMoreThanOne(shortage/Math.max(1,target,demand));
        }
        offers.push({goal:option,score});
    }
    return offers.sort((a,b)=>b.score-a.score || a.goal.kind.localeCompare(b.goal.kind)
        || a.goal.territoryId.localeCompare(b.goal.territoryId));
}

export function chooseCoordinatedCivicStep(ranked, research, faction) {
    const top=ranked[0];
    const topic=research?.technologyId;
    const researchEligible=!!topic && !faction?.technology?.researching
        && CIVILIAN_TECH_IDS.includes(topic) && getTechnologyAvailability(faction,topic).available;
    // Infrastructure research does not directly feed or house someone this cycle.
    const researchScore=researchEligible ? Math.min(1.2, research.score??0)*.74 : 0;
    if(researchEligible && (!top || researchScore>top.score))return {goal:null,researchSelection:topic};
    return {goal:top?.goal??null,researchSelection:null};
}
