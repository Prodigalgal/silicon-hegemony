export const MAP_INTERACTION_CLOCK_SUSPEND_FLAG = '__siliconHegemonyMapInteractionActive';

export function setMapInteractionClockSuspended(isSuspended) {
    if (typeof window === 'undefined') {
        return;
    }

    window[MAP_INTERACTION_CLOCK_SUSPEND_FLAG] = isSuspended === true;
}

export function isMapInteractionClockSuspended() {
    return typeof window !== 'undefined' && window[MAP_INTERACTION_CLOCK_SUSPEND_FLAG] === true;
}
