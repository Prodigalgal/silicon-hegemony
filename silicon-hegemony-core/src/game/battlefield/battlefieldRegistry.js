/**
 * @file battlefieldRegistry.js
 * @description 高频战场仿真实例运行时注册表（按 battlefieldSessionId 索引）：
 * - 使 600~1200 个活体单位的 TypedArray 彻底脱离 Redux 不可变状态树克隆开销；
 * - WebGL 60 FPS 渲染循环可直接只读访问当前对局的 BattlefieldSimulation 坐标缓冲区；
 * - 保持最多 6 个会话 LRU 缓存，重开对局自动清理旧实例防止内存泄漏。
 */

import { BattlefieldSimulation } from './battlefieldSim.js';
import { restoreFieldCoverAssignments } from '../../ai/tactics/fieldCoverAi.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from './simulation/battlefieldSnapshot.js';
import { detachEquipmentCrew, staffStartingEquipment } from './simulation/equipmentCrew.js';
import { isPrematureStarterId, migratePatrolContacts } from '../formations/pixelNavalMigration.js';
import { disposeBattlefieldContacts } from './simulation/battlefieldContacts.js';
import { disposeParachutePhysics } from './logistics/parachutePhysics.js';

const MAX_SESSIONS = 6;
const GLOBAL_STORE_KEY = '__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__';
const sessions = (() => {
    if (typeof globalThis !== 'undefined') {
        if (!globalThis[GLOBAL_STORE_KEY]) {
            globalThis[GLOBAL_STORE_KEY] = new Map();
        }
        return globalThis[GLOBAL_STORE_KEY];
    }
    return new Map();
})();

function hashSessionSeed(str = '') {
    let h = 2166136261;
    const s = String(str || 'silicon');
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 4242;
}

export function createBattlefieldSessionId(seed = 'map') {
    const suffix = Math.floor(Math.random() * 1e6).toString(36);
    return `bf_${String(seed || 'map').replace(/[^a-zA-Z0-9_-]/g, '')}_${suffix}`;
}

export function getBattlefieldSimulation(sessionId) {
    if (!sessionId) return null;
    return sessions.get(sessionId) || null;
}

function registerSimulation(sessionId, sim) {
    disposeBattlefieldSimulation(sessionId);
    if (sessions.size >= MAX_SESSIONS) {
        disposeBattlefieldSimulation(sessions.keys().next().value);
    }
    sessions.set(sessionId, sim);
}

export function snapshotBattlefieldForState(state, options) {
    const sim = getBattlefieldSimulation(state?.battlefieldSessionId);
    // A local Worker replica may be midway through interpolating two display poses. Only its owner may save it.
    return sim && !sim.isLocalWorkerReplica ? captureBattlefieldSnapshot(sim, options) : null;
}

export function restoreBattlefieldForState(state, snapshot, { newSession = false, replica = false } = {}) {
    if (!state?.campaignMap || !state.pixelSandboxEnabled) return null;
    const previousId = state.battlefieldSessionId;
    const mapSeed = state.campaignMap.seed || 'map';
    const sessionId = newSession || !previousId ? createBattlefieldSessionId(mapSeed) : previousId;
    const sim = new BattlefieldSimulation({
        capacity: snapshot?.capacity,
        seed: snapshot?.seed ?? hashSessionSeed(mapSeed + ':' + (previousId || sessionId)),
    });
    sim.isRemoteReplica = replica;
    sim.staffStartingStrategicUnits = !replica;
    if (snapshot) {
        hydrateBattlefieldSnapshot(sim, snapshot);
        if (state.pixelSandboxEnabled && state.totalWarSandbox?.entities?.byId) {
            // A removed starter is a save migration, never a vehicle loss.
            for (const [key, crew] of sim.equipmentCrews) {
                if (crew.strategic && !state.totalWarSandbox.entities.byId[key]
                    && isPrematureStarterId(state, key, sim.factionIds[crew.factionIdx])) {
                    detachEquipmentCrew(sim, state, key);
                }
            }
            sim._factionIntel = migratePatrolContacts(state, sim._factionIntel);
        }
        if (!replica && !snapshot.state?.maps?.equipmentCrews) {
            for (let index = 0; index < snapshot.unitLength; index += 1) {
                if (sim.alive[index] && sim.embarkedFerryId[index] < 0 && !sim.equipmentCrews.has(index)) {
                    staffStartingEquipment(sim, state, index);
                }
            }
        }
        sim._lastStateRef = state;
        sim._syncSiteSpatialCache(state);
        sim._refreshWarMask(state);
        sim._rebuildSpatialHash();
        restoreFieldCoverAssignments(sim, snapshot.coverAssignments);
    } else {
        // Legacy saves only recorded the session ID. Seed a separate instance for that save.
        sim.seedInitialArmies(state);
    }
    if (previousId !== sessionId) state.battlefieldSessionId = sessionId;
    registerSimulation(sessionId, sim);
    return sim;
}

export function ensureBattlefieldSimulation(state) {
    if (!state?.campaignMap || !state?.pixelSandboxEnabled) return null;
    let sessionId = state.battlefieldSessionId;
    if (!sessionId) {
        sessionId = createBattlefieldSessionId(state.campaignMap?.seed || 'map');
        if (!Object.isFrozen(state)) {
            state.battlefieldSessionId = sessionId;
        }
    }
    let sim = sessions.get(sessionId);
    if (!sim) {
        sim = new BattlefieldSimulation({
            seed: hashSessionSeed(`${state.campaignMap?.seed || 'map'}:${sessionId}`),
        });
        sim.staffStartingStrategicUnits = true;
        registerSimulation(sessionId, sim);
    }
    if (!sim.seeded && state.factions && Object.keys(state.factions).length > 0) {
        sim.seedInitialArmies(state);
    }
    return sim;
}

export function disposeBattlefieldSimulation(sessionId) {
    if (!sessionId) return;
    const sim = sessions.get(sessionId);
    if (!sim) return;
    disposeBattlefieldContacts(sim);
    disposeParachutePhysics(sim);
    sim.projectiles.disposeFlightPhysics?.();
    sessions.delete(sessionId);
}

export function clearAllBattlefieldSimulations() {
    for (const sessionId of sessions.keys()) disposeBattlefieldSimulation(sessionId);
}
