import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCivicFxEnvironment } from '../../src/map-webgl3d/civicFxEnvironment.js';
import { readPresentationProfile } from '../../src/map-webgl3d/ambientPresentation.js';

test('off wins, while app and OS motion, coarse pointer and CPU budget share one effective tier', () => {
    assert.deepEqual(resolveCivicFxEnvironment('high',{logicalCores:32}),{requested:'high',effective:'high',reasons:[]});
    assert.deepEqual(resolveCivicFxEnvironment('invalid',{}),{requested:'medium',effective:'medium',reasons:[]});
    assert.deepEqual(resolveCivicFxEnvironment('high',{logicalCores:4,coarsePointer:true,prefersReducedMotion:true}),
        {requested:'high',effective:'low',reasons:['reduced_motion','coarse_pointer','limited_cores']});
    assert.equal(resolveCivicFxEnvironment('medium',{reduceGameMotion:true}).effective,'low');
    assert.deepEqual(resolveCivicFxEnvironment('off',{coarsePointer:true,reduceGameMotion:true}),
        {requested:'off',effective:'off',reasons:[]});
});

test('the actual presentation reader honors OS reduced motion without silently replacing the saved choice', () => {
    const dataset={civicFxQuality:'high',reducedMotion:'false'};
    const host={document:{documentElement:{dataset}},navigator:{hardwareConcurrency:16},
        matchMedia:(query)=>({matches:query.includes('prefers-reduced-motion')})};
    assert.equal(readPresentationProfile(host).motion,false);
    assert.equal(readPresentationProfile(host).airborne,0);
    assert.equal(dataset.civicFxQuality,'high');
});
