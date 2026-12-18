// No candidate server, browser profile or external connection is needed here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync,readFileSync,rmdirSync,unlinkSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import gameReducer,{gameLoadedFromSave} from '../../../silicon-hegemony-core/src/store/gameSlice.js';
import { disposeBattlefieldSimulation,getBattlefieldSimulation } from '../../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';

const runner=fileURLToPath(new URL('../../scripts/playwright-multi-ai-civic-soak.mjs',import.meta.url));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^CIVIC_SOAK_|^CHROME_PATH$|^BASE_URL$/i.test(k)));
const dry={...env,CIVIC_SOAK_SEED:'LEGACY-ROTATION-AUDIT',CIVIC_SOAK_SIM_MS:'60000',CIVIC_SOAK_COMPARISON_MS:'30000',
    CIVIC_SOAK_TRACE_FARM:'1',BASE_URL:'http://not-a-candidate.invalid/silicon-hegemony/',CHROME_PATH:'missing-browser-for-dry-test'};
const cli=(args,updates={})=>{
    const result=spawnSync(process.execPath,[runner,...args],{env:{...dry,...updates},encoding:'utf8',windowsHide:true,timeout:30000});
    if(result.error)throw result.error;
    return result;
};

test('civic soak uses one SHA-bound, synthetic save for an intrinsically paired start',async t=>{
    const tmp=mkdtempSync(join(tmpdir(),'civic-soak-fixture-test-'));
    const files=new Set();
    const named=file=>{const path=join(tmp,file);files.add(path);return path;};
    t.after(()=>{
        // These are the explicit files created in this test's own directory.
        for(const path of files)try{unlinkSync(path);}catch(e){if(e.code!=='ENOENT')throw e;}
        rmdirSync(tmp);
    });
    const start=named('new-paired-start.json');
    const emitted=cli(['--fixture-out',start]);
    assert.equal(emitted.status,0,emitted.stderr);
    const meta=JSON.parse(emitted.stdout), blob=readFileSync(start);
    assert.equal(meta.fixture.fileSha256,digest(blob));
    assert.equal(meta.fixture.fileBytes,blob.length);
    assert.equal(meta.fixture.config.map.requestedArchetype,'coastal_rim');
    assert.equal(meta.fixture.config.map.archetype,'continental');
    assert.equal(meta.fixture.config.run.traceFarm,true);
    assert.equal(meta.fixture.config.run.comparisonMs,30000);
    const envelope=JSON.parse(blob.toString('utf8'));
    const body=JSON.parse(envelope.body);
    assert.equal(meta.fixture.bodySha256,digest(envelope.body));
    assert.equal(meta.fixture.slotSha256,digest(body.slotJson));
    for(let i=0;i<2;i++){
        const read=cli(['--fixture-in',start,'--fixture-only']);
        assert.equal(read.status,0,read.stderr);
        assert.deepEqual(JSON.parse(read.stdout),meta,'both preflights return the recorded opening, without regenerating');
    }

    await t.test('normal game reducer rehydrates both independent loads from the exact slot',()=>{
        const init=[];
        for(let i=0;i<2;i++){
            const slot=JSON.parse(body.slotJson);
            const loaded=gameReducer(undefined,gameLoadedFromSave(slot.payload)).game;
            try {
                const sim=getBattlefieldSimulation(loaded.battlefieldSessionId);
                assert.ok(sim);
                assert.equal(loaded.isPaused,true);
                assert.equal(loaded.campaignMap.seed,meta.fixture.config.map.seed);
                assert.deepEqual(loaded.aiControls,meta.fixture.config.controls);
                init.push({turnSeed:loaded.turnSeed,battlefieldSeed:sim.seed,rngCursor:sim._rngCursor,
                    stepCount:sim.stepCount,simTimeSec:sim.simTimeSec,gameTimeMs:loaded.simulationTimeMs});
            } finally { disposeBattlefieldSimulation(loaded.battlefieldSessionId); }
        }
        assert.deepEqual(init,[meta.fixture.opening,meta.fixture.opening]);
    });

    const bad=named('bad.json');
    const checkFail=(path,rx,env={})=>{
        const r=cli(['--fixture-in',path,'--fixture-only'],env);
        assert.notEqual(r.status,0,'invalid fixture unexpectedly passed');
        assert.match(r.stderr,rx);
    };
    const wrongBody=(change)=>{
        const changed=JSON.parse(envelope.body);
        const slot=JSON.parse(changed.slotJson);
        change(slot,changed);
        changed.slotJson=JSON.stringify(slot);
        const text=JSON.stringify(changed);
        writeFileSync(bad,JSON.stringify({format:envelope.format,bodySha256:digest(text),body:text})+'\n');
    };

    await t.test('integrity rejects altered bytes, unsupported envelopes and raw saves',()=>{
        writeFileSync(bad,JSON.stringify({...envelope,body:envelope.body+' '})+'\n');
        checkFail(bad,/SHA-256 mismatch/);
        writeFileSync(bad,' '+blob.toString());
        checkFail(bad,/does not match the exported bytes/);
        writeFileSync(bad,body.slotJson);
        checkFail(bad,/unsupported fixture format/);
        writeFileSync(bad,'{');
        checkFail(bad,/invalid fixture envelope JSON/);
    });
    await t.test('configuration, seeds and cursor fail closed even with a recomputed checksum',()=>{
        checkFail(start,/configuration mismatch: map/,{CIVIC_SOAK_SEED:'DIFFERENT-START'});
        checkFail(start,/configuration mismatch: map/,{CIVIC_SOAK_ERA:'modern'});
        checkFail(start,/configuration mismatch: run/,{CIVIC_SOAK_TRACE_FARM:'0'});
        checkFail(start,/natural starts only/,{CIVIC_SOAK_INTAKE_OUTAGE:'1'});
        wrongBody(slot=>{delete slot.payload.game.turnSeed;});
        checkFail(bad,/strategic turn seed/);
        wrongBody(slot=>{delete slot.payload.battlefield.seed;});
        checkFail(bad,/battlefield seed/);
        wrongBody(slot=>{slot.payload.battlefield.state._rngCursor=-1;});
        checkFail(bad,/impossible starting battlefield RNG cursor/);
        wrongBody(slot=>{slot.payload.battlefield.state._rngCursor=Number.MAX_SAFE_INTEGER;});
        checkFail(bad,/impossible starting battlefield RNG cursor/);
        wrongBody(slot=>{slot.payload.game.aiControls.llmStrategyEnabled=true;});
        checkFail(bad,/expected three local-rule AI factions/);
        wrongBody(slot=>{slot.payload.aiConfigurations.faction_2={provider:'not-local'};});
        checkFail(bad,/endpoint configuration is not allowed/);
        wrongBody((_,fixture)=>{fixture.opening.rngCursor++;});
        checkFail(bad,/checkpoint metadata do not match/);
    });
    await t.test('export cannot replace evidence, and legacy dry runs still work',()=>{
        const r=cli(['--fixture-out',start]);
        assert.notEqual(r.status,0);
        assert.match(r.stderr,/EEXIST/);
        assert.deepEqual(readFileSync(start),blob);
        const noOutput=cli(['--fixture-in',start]);
        assert.notEqual(noOutput.status,0);
        assert.match(noOutput.stderr,/new, explicit evidence output directory/);
        const legacy=cli(['--fixture-only']);
        assert.equal(legacy.status,0,legacy.stderr);
        assert.equal(Object.hasOwn(JSON.parse(legacy.stdout),'fixture'),false);
    });

    await t.test('two disposable Chromium contexts read the exact slot in real IndexedDB, without a listening port',
        {skip:!process.env.CIVIC_SOAK_IDB_CHROME_PATH},async ()=>{
        const {seedCivicSoakIndexedDb}=await import('../../scripts/playwright-multi-ai-civic-soak.mjs');
        const {chromium}=await import('playwright');
        const browser=await chromium.launch({headless:true,executablePath:process.env.CIVIC_SOAK_IDB_CHROME_PATH});
        try {
            for(let i=0;i<2;i++){
                const context=await browser.newContext({serviceWorkers:'block'});
                try {
                    const url='http://127.0.0.1:48961/fixture-bootstrap';
                    await context.routeWebSocket('**/*',socket=>socket.close());
                    await context.route('**/*',route=>route.request().url()===url
                        ? route.fulfill({contentType:'text/html',body:'<!doctype html><title>Fixture only</title>'}) : route.abort());
                    const page=await context.newPage();
                    await page.goto(url);
                    const good={slotJson:body.slotJson,slotSha256:meta.fixture.slotSha256};
                    await assert.rejects(page.evaluate(seedCivicSoakIndexedDb,{...good,slotSha256:'0'.repeat(64)}),
                        /SHA-256 changed before IndexedDB write/);
                    assert.deepEqual(await page.evaluate(seedCivicSoakIndexedDb,good),{verified:true,slotSha256:good.slotSha256});
                    await assert.rejects(page.evaluate(seedCivicSoakIndexedDb,good),/empty disposable IndexedDB/);
                } finally { await context.close(); }
            }
        } finally { await browser.close(); }
    });
});
