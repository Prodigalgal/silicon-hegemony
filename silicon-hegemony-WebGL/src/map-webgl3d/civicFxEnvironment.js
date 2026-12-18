const QUALITY_LEVELS = Object.freeze(['off','low','medium','high']);
const MIN_COMFORTABLE_LOGICAL_CORES = 4;

/** One policy for the setting copy and the real renderer. */
export function resolveCivicFxEnvironment(choice, {
    logicalCores, coarsePointer = false, prefersReducedMotion = false, reduceGameMotion = false,
} = {}) {
    const requested = QUALITY_LEVELS.includes(choice) ? choice : 'medium';
    // Off is explicit: do not spend on effects even for a static accessibility fallback.
    if (requested === 'off') return { requested, effective:'off', reasons:[] };
    const reasons = [];
    if (prefersReducedMotion || reduceGameMotion) reasons.push('reduced_motion');
    if (coarsePointer) reasons.push('coarse_pointer');
    if (Number.isFinite(logicalCores) && logicalCores > 0 && logicalCores<=MIN_COMFORTABLE_LOGICAL_CORES) {
        reasons.push('limited_cores');
    }
    return { requested, effective:reasons.length ? 'low' : requested, reasons };
}
