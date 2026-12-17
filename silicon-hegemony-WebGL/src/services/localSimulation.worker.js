// Register a receiver synchronously: the engine graph includes async WebAssembly modules.
const inbox = [];
let receive;
self.addEventListener('message', ({ data }) => {
    if (receive) receive(data);
    else if (inbox.length < 128) inbox.push(data);
});
import('./localSimulationWorkerRuntime.js').then(runtime => {
    receive = runtime.handleSimulationMessage;
    for (const message of inbox.splice(0)) receive(message);
}).catch(error => {
    self.postMessage({ type: 'bootFailed', error: String(error?.message ?? error) });
});
