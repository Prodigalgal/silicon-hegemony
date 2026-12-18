// Register a receiver synchronously: the engine graph includes async WebAssembly modules.
const inbox = [];
let receive;
self.postMessage({type:'bootProgress',phase:'entry'});
self.addEventListener('message', ({ data }) => {
    if (receive) receive(data);
    else if (inbox.length < 128) inbox.push(data);
});
import('./localSimulationWorkerRuntime.js').then(runtime => {
    self.postMessage({type:'bootProgress',phase:'runtime'});
    receive = runtime.handleSimulationMessage;
    for (const message of inbox.splice(0)) receive(message);
    // Optional civic service has its own readiness; never delay the authoritative clock.
    import('@silicon-hegemony/core/game/battlefield/logistics/civicRoadShuttle.js')
        .catch(error=>console.warn('[CivicShuttle] unavailable:', String(error?.message??error)));
}).catch(error => {
    self.postMessage({ type: 'bootFailed', error: String(error?.message ?? error) });
});
