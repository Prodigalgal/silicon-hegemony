import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCivicFxEnvironment } from '../../src/map-webgl3d/civicFxEnvironment.js';
import { CIVIC_FX_LEVELS, civicFxProfile } from '../../src/map-webgl3d/civicFeedbackPolicy.js';
import { readPresentationProfile } from '../../src/map-webgl3d/ambientPresentation.js';
import {
    applyAccessibilityPrefsToDom,
    getDefaultAccessibilityPrefs,
    readAccessibilityPrefs,
} from '../../src/hooks/useAccessibilityPrefs.js';

test('global VFX quality tiers expose off/low/medium/high with monotonic budgets and medium fallback', () => {
    assert.deepEqual(CIVIC_FX_LEVELS, ['off', 'low', 'medium', 'high']);

    const off = civicFxProfile('off');
    const low = civicFxProfile('low');
    const med = civicFxProfile('medium');
    const high = civicFxProfile('high');

    assert.equal(off.slots, 0);
    assert.equal(off.duration, 0);
    assert.equal(off.motion, false);
    assert.equal(off.airborne, 0);
    assert.equal(off.texture, 0);

    assert.equal(low.motion, false);
    assert.equal(low.airborne, 0);
    assert.equal(low.texture, 0);
    assert.ok(off.slots < low.slots && low.slots < med.slots && med.slots < high.slots);
    assert.ok(off.duration < low.duration && low.duration < med.duration && med.duration < high.duration);
    assert.equal(med.motion, true);
    assert.equal(high.motion, true);
    assert.ok(med.airborne < high.airborne);
    assert.ok(med.texture < high.texture);
    assert.ok(med.viewDistance < high.viewDistance);
    assert.ok(med.dpr < high.dpr);

    // Invalid choice safely defaults to medium
    assert.deepEqual(resolveCivicFxEnvironment('ultra', { logicalCores: 16 }), {
        requested: 'medium',
        effective: 'medium',
        reasons: [],
    });
    assert.deepEqual(civicFxProfile('unknown_tier'), med);
});

test('reducedMotion, mobile coarsePointer, and limited CPU cores cap quality to static low without overriding off', () => {
    // OS reduced motion caps high -> low
    assert.deepEqual(
        resolveCivicFxEnvironment('high', { logicalCores: 16, prefersReducedMotion: true }),
        { requested: 'high', effective: 'low', reasons: ['reduced_motion'] },
    );

    // In-game reduced motion caps medium -> low
    assert.deepEqual(
        resolveCivicFxEnvironment('medium', { logicalCores: 16, reduceGameMotion: true }),
        { requested: 'medium', effective: 'low', reasons: ['reduced_motion'] },
    );

    // Mobile coarse pointer caps high -> low
    assert.deepEqual(
        resolveCivicFxEnvironment('high', { logicalCores: 8, coarsePointer: true }),
        { requested: 'high', effective: 'low', reasons: ['coarse_pointer'] },
    );

    // Low logical core count (<= 4) caps high -> low
    assert.deepEqual(
        resolveCivicFxEnvironment('high', { logicalCores: 4 }),
        { requested: 'high', effective: 'low', reasons: ['limited_cores'] },
    );

    // All three constraints combined preserve every reason code
    const combined = resolveCivicFxEnvironment('high', {
        logicalCores: 2,
        coarsePointer: true,
        prefersReducedMotion: true,
    });
    assert.equal(combined.effective, 'low');
    assert.deepEqual(combined.reasons, ['reduced_motion', 'coarse_pointer', 'limited_cores']);
    assert.equal(civicFxProfile(combined.effective).motion, false);
    assert.equal(civicFxProfile(combined.effective).airborne, 0);

    // Explicit off ALWAYS wins over accessibility/device constraints
    assert.deepEqual(
        resolveCivicFxEnvironment('off', {
            logicalCores: 2,
            coarsePointer: true,
            prefersReducedMotion: true,
            reduceGameMotion: true,
        }),
        { requested: 'off', effective: 'off', reasons: [] },
    );
    assert.equal(civicFxProfile('off', { constrained: true, reducedMotion: true }).slots, 0);
});

test('accessibility preferences sync to DOM dataset and drive readPresentationProfile cleanly across desktop and mobile', (t) => {
    const storage = new Map();
    const dataset = {};
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;

    globalThis.document = { documentElement: { dataset } };
    globalThis.window = {
        localStorage: {
            getItem: (k) => storage.get(k) ?? null,
            setItem: (k, v) => storage.set(k, v),
        },
        matchMedia: (q) => ({ matches: q.includes('prefers-reduced-motion') }),
    };
    t.after(() => {
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
        if (prevDocument === undefined) delete globalThis.document;
        else globalThis.document = prevDocument;
    });

    // OS prefers-reduced-motion disables screenShake by default
    const defaults = getDefaultAccessibilityPrefs();
    assert.equal(defaults.reducedMotion, true);
    assert.equal(defaults.screenShake, false);
    assert.equal(defaults.civicFxQuality, 'medium');

    // Persisted high quality + DOM sync
    storage.set('SH_AX_PREFS_V1', JSON.stringify({
        civicFxQuality: 'high',
        reducedMotion: false,
        screenShake: true,
        highContrast: false,
        uiScale: 'normal',
    }));
    const loaded = readAccessibilityPrefs();
    assert.equal(loaded.civicFxQuality, 'high');
    applyAccessibilityPrefsToDom(loaded);
    assert.equal(dataset.civicFxQuality, 'high');
    assert.equal(dataset.reducedMotion, 'false');
    assert.equal(dataset.screenShake, 'true');

    // Desktop host (16 cores, fine pointer, no reduced motion) gets full high budget
    const desktopHost = {
        document: { documentElement: { dataset } },
        navigator: { hardwareConcurrency: 16 },
        matchMedia: () => ({ matches: false }),
    };
    const desktopProfile = readPresentationProfile(desktopHost);
    assert.equal(desktopProfile.slots, 8);
    assert.equal(desktopProfile.airborne, 72);
    assert.equal(desktopProfile.motion, true);

    // Mobile touch host (coarse pointer) caps effective profile to static low without overwriting saved high
    const mobileHost = {
        document: { documentElement: { dataset } },
        navigator: { hardwareConcurrency: 8 },
        matchMedia: (q) => ({ matches: q.includes('pointer: coarse') }),
    };
    const mobileProfile = readPresentationProfile(mobileHost);
    assert.equal(mobileProfile.slots, 2);
    assert.equal(mobileProfile.airborne, 0);
    assert.equal(mobileProfile.motion, false);
    assert.equal(dataset.civicFxQuality, 'high', 'saved user tier is never overwritten');

    // Switching saved preference to off zeros all slots/particles
    applyAccessibilityPrefsToDom({ ...loaded, civicFxQuality: 'off' });
    const offProfile = readPresentationProfile(desktopHost);
    assert.equal(offProfile.slots, 0);
    assert.equal(offProfile.airborne, 0);
    assert.equal(offProfile.motion, false);
});
