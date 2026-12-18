// Compact passenger service persistence and projection; no engine dependencies.
export const cityService=(sim)=>sim?.societyStats?._civicShuttleService;
export const classify=c=>c.eraIndex<2?'cart':c.eraIndex===2?'steam':c.eraIndex===3?'road':'silicon';
export function getCivicRoadShuttles(sim) {return cityService(sim)?.active??[];}
export function civicShuttleReceipts(sim) {
    const service=cityService(sim);
    if(!service)return [];
    return [...service.active.map(c=>({id:c.id,factionId:c.factionId,originId:c.originId,destinationId:c.destinationId,
        phase:c.shuttlePhase,count:c.carriedUnitCount,kind:classify(c),paid:c.fuelPaid?1:0})),
        ...service.history.slice(-12).map(({id,factionId,originId,destinationId,phase,count,kind,paid,at,arrivedAsPlanned})=>
            ({id,factionId,originId,destinationId,phase,count,kind,paid,at,arrivedAsPlanned}))];
}


// Car behavior is loaded after the Core's asynchronous engine boots. Until
// installed, a request is rejected rather than pretending to dispatch a car.
let service;
export function installCivicRoadShuttleService(implementation) { service=implementation; }
export function requestCivicRoadShuttle(...args) {
    return service?.requestCivicRoadShuttle(...args)??{ok:false,error:'居民接驳正在准备，请稍后重试。'};
}
export function stepCivicRoadShuttles(...args) { service?.stepCivicRoadShuttles(...args); }
export function flushCivicRoadShuttleFuel(...args) { service?.flushCivicRoadShuttleFuel(...args); }