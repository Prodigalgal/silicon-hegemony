import { useCallback, useEffect, useState } from 'react';
import { tacticalAudio } from '../services/tacticalAudio.js';

const AX_STORAGE_KEY = 'SH_AX_PREFS_V1';
const AX_EVENT_NAME = 'sh:ax-prefs-changed';

export function getDefaultAccessibilityPrefs() {
    const prefersReducedMotion = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const audioPrefs = tacticalAudio.getPrefs();
    return {
        reducedMotion: Boolean(prefersReducedMotion),
        highContrast: false,
        civicFxQuality: 'medium',
        uiScale: 'normal',
        screenShake: !prefersReducedMotion,
        soundMuted: Boolean(audioPrefs.muted),
        soundVolume: Number.isFinite(audioPrefs.volume) ? audioPrefs.volume : 0.35,
    };
}

export function readAccessibilityPrefs() {
    const defaults = getDefaultAccessibilityPrefs();
    if (typeof window === 'undefined' || !window.localStorage) {
        return defaults;
    }
    try {
        const raw = window.localStorage.getItem(AX_STORAGE_KEY);
        if (!raw) return defaults;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return defaults;
        const audioPrefs = tacticalAudio.getPrefs();
        return {
            reducedMotion: typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : defaults.reducedMotion,
            highContrast: Boolean(parsed.highContrast),
            civicFxQuality: ['off','low','medium','high'].includes(parsed.civicFxQuality) ? parsed.civicFxQuality : 'medium',
            uiScale: ['compact', 'normal', 'large'].includes(parsed.uiScale) ? parsed.uiScale : 'normal',
            screenShake: typeof parsed.screenShake === 'boolean' ? parsed.screenShake : !parsed.reducedMotion,
            soundMuted: typeof parsed.soundMuted === 'boolean' ? parsed.soundMuted : audioPrefs.muted,
            soundVolume: Number.isFinite(Number(parsed.soundVolume)) ? Number(parsed.soundVolume) : audioPrefs.volume,
        };
    } catch {
        return defaults;
    }
}

export function applyAccessibilityPrefsToDom(prefs) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.reducedMotion = prefs.reducedMotion ? 'true' : 'false';
    root.dataset.highContrast = prefs.highContrast ? 'true' : 'false';
    root.dataset.uiScale = prefs.uiScale || 'normal';
    root.dataset.civicFxQuality = prefs.civicFxQuality || 'medium';
    root.dataset.screenShake = !prefs.reducedMotion && prefs.screenShake ? 'true' : 'false';
}

export function useAccessibilityPrefs() {
    const [prefs, setPrefs] = useState(() => readAccessibilityPrefs());

    useEffect(() => {
        applyAccessibilityPrefsToDom(prefs);
        tacticalAudio.setMuted(prefs.soundMuted);
        tacticalAudio.setVolume(prefs.soundVolume);
    }, [prefs]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const handleSync = (event) => {
            if (event?.detail) {
                setPrefs(event.detail);
            } else {
                setPrefs(readAccessibilityPrefs());
            }
        };
        window.addEventListener(AX_EVENT_NAME, handleSync);
        return () => window.removeEventListener(AX_EVENT_NAME, handleSync);
    }, []);

    const updatePrefs = useCallback((patchOrUpdater) => {
        setPrefs((prev) => {
            const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(prev) : patchOrUpdater;
            const next = {
                ...prev,
                ...patch,
            };
            if (patch?.reducedMotion === true && patch?.screenShake === undefined) {
                next.screenShake = false;
            }
            if (typeof next.soundMuted === 'boolean') {
                tacticalAudio.setMuted(next.soundMuted);
            }
            if (Number.isFinite(Number(next.soundVolume))) {
                tacticalAudio.setVolume(next.soundVolume);
            }
            applyAccessibilityPrefsToDom(next);
            if (typeof window !== 'undefined' && window.localStorage) {
                try {
                    window.localStorage.setItem(AX_STORAGE_KEY, JSON.stringify(next));
                } catch {
                    // Ignore storage quota errors
                }
                window.dispatchEvent(new CustomEvent(AX_EVENT_NAME, { detail: next }));
            }
            return next;
        });
    }, []);

    const toggleMuted = useCallback(() => {
        updatePrefs((prev) => ({ soundMuted: !prev.soundMuted }));
    }, [updatePrefs]);

    return { prefs, updatePrefs, toggleMuted };
}
