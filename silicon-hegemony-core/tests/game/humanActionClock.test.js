import assert from 'node:assert/strict';
import test from 'node:test';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_STEP_DT as STEP } from '../../src/game/battlefield/battlefieldCatalog.js';
import { HUMAN_ACTION_TIMING, humanActionProgress } from '../../src/game/battlefield/humanActionTiming.js';
import { CONSTRUCTION_PULSE_SEC } from '../../src/game/sovereignty/siteConstructionWork.js';
import { constructionStrokeSeconds, workTimerRate } from '../../src/game/battlefield/society/activityTiming.js';

function driver() {
    const sim = new BattlefieldSimulation({ capacity: 4 });
    const state = { campaignMap: {} };
    sim.seeded = true;
    sim._fixedStep = (dt, frameState, options) => {
        assert.equal(dt, STEP);
        assert.equal(frameState, state);
        assert.equal(options.deferStateWrites, true);
        sim.stepCount++;
        sim.simTimeSec += dt;
    };
    return { sim, state };
}

test('10 Hz and uneven presentation still deliver the same fixed steps at 1x, 2x and 4x', () => {
    for (const rate of [1, 2, 4]) {
        const schedules = [Array(60).fill(1 / 60), Array(10).fill(0.1), [0.06, 0.19, 0.035, 0.115, 0.175, 0.07, 0.14, 0.055, 0.16]];
        const res = schedules.map(frames => {
            const { sim, state } = driver();
            for (const wallSec of frames) sim.advanceRenderFrame(wallSec * rate, state);
            return [sim.stepCount, Math.round(sim.simTimeSec * 1e6), sim.accumulatorSec];
        });
        for (const [steps, micros, remainder] of res) {
            assert.equal(steps, rate * 20);
            assert.equal(micros, rate * 1000000);
            assert.ok(remainder < 1e-8);
        }
    }
});

test('pause holds queued action time, then continues the same 20 Hz boundaries', () => {
    const { sim, state } = driver();
    sim.advanceRenderFrame(0.075, state);
    assert.equal(sim.stepCount, 1);
    assert.ok(Math.abs(sim.accumulatorSec - 0.025) < 1e-8);
    state.isPaused = true;
    assert.equal(sim.advanceRenderFrame(5, state), 0);
    assert.equal(sim.stepCount, 1);
    assert.ok(Math.abs(sim.accumulatorSec - 0.025) < 1e-8);
    state.isPaused = false;
    sim.advanceRenderFrame(0.025, state);
    assert.equal(sim.stepCount, 2);
});

test('a presentation hitch cannot replay unlimited simulation or jump an animation state', () => {
    const { sim, state } = driver();
    assert.equal(sim.advanceRenderFrame(10, state), 24);
    assert.ok(Math.abs(sim.simTimeSec - 1.2) < 1e-8);
    assert.ok(sim.accumulatorSec <= 0.8 + 1e-8);
    assert.equal(sim.advanceRenderFrame(0.1, state), 18);
    assert.ok(sim.accumulatorSec < 1e-8);
});

test('action phase is relative to its start, while a construction stroke does not change labor accounting', () => {
    const duration = HUMAN_ACTION_TIMING.fieldAid;
    assert.equal(humanActionProgress(30 - duration, 30, duration), 0);
    assert.ok(Math.abs(humanActionProgress(30 - duration * 0.5, 30, duration) - 0.5) < 1e-8);
    assert.equal(humanActionProgress(30, 30, duration), 1);
    assert.equal(humanActionProgress(100, NaN, duration), 0);
    for (const buildProgress of [0.05, 0.30, 0.65, 0.99]) {
        const site = { status: 'constructing', buildProgress };
        const seconds = constructionStrokeSeconds(site);
        assert.ok(seconds >= 0.85 && seconds <= 1.30);
        assert.ok(Math.abs(seconds * workTimerRate(site, false, 0) - CONSTRUCTION_PULSE_SEC) < 1e-8);
    }
});
