// The camera may ease a hitch, but it must not shorten the time units get to act.
const VISUAL_MAX_SEC = 0.05;
// Less than the engine's 1.5 s renderer handoff; moderate stalls still count towards 1x.
const MAX_VISIBLE_INTERVAL_SEC = 1.25;

export function sampleBattlefieldFrame(nowMs, previousMs) {
    const intervalSec = Number.isFinite(nowMs) && Number.isFinite(previousMs)
        ? Math.max(0, (nowMs - previousMs) * 0.001) : 0;
    return {
        visualSec: Math.max(0.001, Math.min(VISUAL_MAX_SEC, intervalSec)),
        // After a long suspended frame the engine may already have taken the clock.
        // Start a fresh window instead of replaying the entire dormant interval.
        actionSec: intervalSec <= MAX_VISIBLE_INTERVAL_SEC ? intervalSec : 0,
    };
}
