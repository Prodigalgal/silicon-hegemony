import { applyCivicShuttleFrame } from './civicShuttleReplica.js';
import {
    getBattlefieldSimulation, snapshotBattlefieldForState, restoreBattlefieldForState,
} from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { applyBattlefieldPresentation } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldPresentationReplica.js';
import { setLocalSimulationController } from '@silicon-hegemony/core/services/localSimulationBridge.js';
import { localSimulationCommitted } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

// Cold local saves need time to load the Worker bundle and initialize wasm.
// Hard errors still fall back immediately; only a genuinely slow startup
// gets a longer window before the main thread restores the last checkpoint.
const BOOT_TIMEOUT_MS = 30000;
const REQUEST_TIMEOUT_MS = 15000;
let nextEpoch = 0;

export class LocalSimulationController {
    constructor(store, spawn = () => new Worker(new URL('./localSimulation.worker.js', import.meta.url), { type: 'module' })) {
        this.store = store;
        this.spawn = spawn;
        this.notRetrying = new Set();
        this.pending = new Map();
        this.timeline = [];
        this.nextRequest = 0;
        this.worker = null;
    }

    connect() {
        this.disconnectGlobal = setLocalSimulationController(this);
        this.unsubscribe = this.store.subscribe(() => this.reconcile());
        this.reconcile();
        return () => this.dispose();
    }

    owns(sessionId) {
        return !!this.worker && !!sessionId && this.sessionId === sessionId;
    }

    reconcile() {
        const root = this.store.getState();
        const game = root.game?.game;
        const key = !root.room?.isOnline && game?.pixelSandboxEnabled ? game.battlefieldSessionId : null;
        if (this.worker && this.sessionId !== key) this.stop('对局或运行模式已经切换。', Boolean(root.room?.isOnline));
        if (!key || this.worker || this.notRetrying.has(key) || typeof Worker === 'undefined') return;
        const sim = getBattlefieldSimulation(key);
        if (!sim || sim.isRemoteReplica) return;
        this.start(game, sim);
    }

    start(game, sim) {
        const sessionId = game.battlefieldSessionId;
        let worker;
        try {
            const checkpoint = snapshotBattlefieldForState(game);
            if (!checkpoint) return;
            worker = this.spawn();
            this.worker = worker;
            this.sessionId = sessionId;
            this.epoch = ++nextEpoch;
            this.ready = false;
            this.version = 0;
            this.lastFrame = 0;
            this.timeline = [];
            this.bootProgress = 'launch';
            this.checkpoint = checkpoint;
            // Mark ownership before sending the handoff. Neither the render loop nor Redux may step this copy.
            sim.isLocalWorkerReplica = true;
            sim.isRemoteReplica = true;
            worker.addEventListener('message', ({ data }) => {
                if (worker === this.worker) this.receive(data);
            });
            worker.addEventListener('error', event => {
                if (worker === this.worker) this.fail(event.message || 'Worker 执行失败。');
            });
            worker.addEventListener('messageerror', () => {
                if (worker === this.worker) this.fail('无法读取仿真消息。');
            });
            this.bootTimer = setTimeout(() => {
                if (this.worker === worker && !this.ready) this.fail('Worker 未能及时启动。 ('+(this.bootProgress??'launch')+')');
            }, BOOT_TIMEOUT_MS);
            this.post({ type: 'init', game, checkpoint });
        } catch (error) {
            if (worker === this.worker && worker) this.fail(String(error?.message ?? error));
            else this.notRetrying.add(sessionId);
        }
    }

    beforeWorldReplacement(action) {
        if (!this.worker) return;
        const replacementIsFresh = action.type === 'game/gameStarted' && action.payload?.battlefieldSessionId === this.sessionId;
        this.stop('已有新对局状态，未继续执行旧对局请求。', replacementIsFresh);
    }

    post(message) {
        this.worker.postMessage({ ...message, epoch: this.epoch, sessionId: this.sessionId });
    }

    receive(data) {
        if (data?.type==='bootProgress') { this.bootProgress=data.phase; return; }
        if (data?.type === 'bootFailed') { this.fail(data.error); return; }
        if (!data || data.epoch !== this.epoch || data.sessionId !== this.sessionId || !this.owns(data.sessionId)) return;
        const game = this.store.getState()?.game?.game;
        if (game?.battlefieldSessionId !== data.sessionId) return;
        try {
            if (data.type === 'failed') { this.fail(data.error); return; }
            if (data.type === 'commandError') { this.resolve(data.requestId, null, new Error(data.error)); return; }
            if (data.type === 'commit') {
                if (data.version !== this.version + 1 || !data.checkpoint) throw new Error('仿真提交顺序异常。');
                this.version = data.version;
                this.checkpoint = data.checkpoint;
                this.lastCheckpointStep = data.stepCount;
                this.checkpointSpeed = data.speed;
                this.checkpointPaused = data.paused;
                if (data.ready) {
                    this.ready = true;
                    clearTimeout(this.bootTimer);
                }
                // Apply world fields atomically, retaining main-thread selection, map controls and UI preferences.
                this.store.dispatch(localSimulationCommitted({ sessionId: data.sessionId, values: data.values,
                    removed: data.removed, clearFaction: data.clearFaction }));
                this.timeline.push({ type: 'commit', stepCount: data.stepCount, version: data.version, speed: data.speed,
                    paused: data.paused, producedAt: data.producedAt, receivedAt: Date.now() });
                if (this.timeline.length > 32) this.timeline.shift();
                this.resolve(data.requestId, this.store.getState().game.game);
                return;
            }
            if (data.type === 'saveResult') {
                this.resolve(data.requestId, { game: data.game, battlefield: data.battlefield });
                return;
            }
            if (data.type === 'frame') {
                if (data.sequence > this.lastFrame) {
                    const sim = getBattlefieldSimulation(data.sessionId);
                    if (!sim?.isLocalWorkerReplica) throw new Error('仿真显示副本已失效。');
                    if (data.frame.state.stepCount >= sim.stepCount) {
                        applyBattlefieldPresentation(sim, data.frame, { sentAt: data.sentAt, receivedAt: performance.now(),
                            game: this.store.getState().game.game, snap: data.paused });
                        applyCivicShuttleFrame(sim, data.frame.civicRoadShuttles, performance.now(), data.paused);
                        this.timeline.push({ type: 'frame', stepCount: sim.stepCount, sequence: data.sequence,
                            producedAt: data.producedAt, receivedAt: Date.now() });
                        if (this.timeline.length > 32) this.timeline.shift();
                    }
                    this.lastFrame = data.sequence;
                }
                this.post({ type: 'ackFrame', sequence: data.sequence });
            }
        } catch (error) {
            this.fail(String(error?.message ?? error));
        }
    }

    request(message) {
        if (!this.worker) return Promise.reject(new Error('单机仿真还未连接。'));
        const requestId = ++this.nextRequest;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => this.fail('仿真请求未能及时完成，未自动重试。'), REQUEST_TIMEOUT_MS);
            this.pending.set(requestId, { resolve, reject, timeout });
            try { this.post({ ...message, requestId }); } catch (error) { this.resolve(requestId, null, error); }
        });
    }

    dispatch(action) {
        const result = this.request({ type: 'command', action });
        // Toolbar events don't await dispatch. Thunks can still await and surface a rejected receipt.
        void result.catch(() => {});
        return result;
    }
    save() { return this.request({ type: 'save' }); }

    resolve(id, value, error = null) {
        const pending = this.pending.get(id);
        if (!pending) return;
        clearTimeout(pending.timeout);
        this.pending.delete(id);
        if (error) pending.reject(error);
        else pending.resolve(value);
    }

    fail(reason) {
        if (!this.worker) return;
        this.notRetrying.add(this.sessionId);
        this.stop(reason, true);
        this.store.dispatch(showSnackbar({ severity: 'warning', message: '后台仿真已切回兼容模式，从最近一次完整提交继续。未确认的指令没有重试。' }));
        console.warn('[LocalSimulation] Worker fallback:', reason);
    }

    stop(reason, restore) {
        if (!this.worker) return;
        const key = this.sessionId;
        const previous = this.worker;
        const checkpoint = this.checkpoint;
        this.worker = null;
        this.sessionId = null;
        this.ready = false;
        clearTimeout(this.bootTimer);
        previous.terminate();
        for (const id of this.pending.keys()) this.resolve(id, null, new Error(reason));
        const game = this.store.getState()?.game?.game;
        if (restore && game?.battlefieldSessionId === key && checkpoint) {
            restoreBattlefieldForState({ ...game }, checkpoint);
        }
    }

    getDiagnostics() {
        return { sessionId: this.sessionId, ready: this.ready, version: this.version,
            lastFrame: this.lastFrame, lastCheckpointStep: this.lastCheckpointStep, speed: this.checkpointSpeed,
            paused: this.checkpointPaused, timeline: this.timeline.slice() };
    }

    dispose() {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.disconnectGlobal?.();
        this.stop('仿真控制器已离开当前场景。', true);
    }
}
