// Pure, simulation-clock driven. The renderer composes this pose on the hull;
// there is no second clock, random choice, or client-side game-state mutation.
const tiers = Object.freeze({
    rock: [0.23, 0.035, 0.025],
    hop: [0.84, 0.14, 0.52],
    flip: [Math.PI * 2, 0.19, 1.05],
});

export function sampleVehicleShockPose(recovery, unitUid, simTime, reducedMotion = false) {
    if (!recovery || recovery.kind !== 'vehicle-wave' || recovery.uid !== unitUid
        || !Object.hasOwn(tiers, recovery.tier) || !Number.isFinite(simTime)
        || !Number.isFinite(recovery.startedSec) || !Number.isFinite(recovery.untilSec)
        || recovery.untilSec <= recovery.startedSec || simTime < recovery.startedSec || simTime >= recovery.untilSec) return null;
    const t = (simTime - recovery.startedSec) / (recovery.untilSec - recovery.startedSec);
    const travel = t * t * (3 - 2 * t);
    const arc = 4 * t * (1 - t);
    const side = recovery.side === -1 ? -1 : 1;
    const [angle, lean, height] = tiers[recovery.tier];
    // Reduced motion preserves the destination and only gives a small tilt.
    if (reducedMotion) return { roll: side * arc * 0.075, pitch: 0, lift: 0, travel };
    const roll = recovery.tier === 'flip' ? angle * travel : angle * arc;
    return { roll: side * roll, pitch: lean * Math.sin(t * 2 * Math.PI), lift: height * arc, travel };
}
