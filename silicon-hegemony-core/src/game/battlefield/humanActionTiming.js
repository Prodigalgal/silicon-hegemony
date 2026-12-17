// Seconds on the 20 Hz sandbox clock, not UI timers or real-world procedures.
export const HUMAN_ACTION_TIMING = Object.freeze({
    selfAid: 2.2,
    fieldAid: 2.4,
    roadRampTurnRadiansPerSecond: 3.8,
    roadRampTurnBeforeWalking: 0.65,
});

export function humanActionProgress(nowSec, untilSec, durationSec) {
    if (!Number.isFinite(nowSec) || !Number.isFinite(untilSec) || !(durationSec > 0)) return 0;
    if (nowSec >= untilSec) return 1;
    const start = untilSec - durationSec;
    return nowSec <= start ? 0 : (nowSec - start) / durationSec;
}
