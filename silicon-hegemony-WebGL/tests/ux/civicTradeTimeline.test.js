import test from 'node:test';
import assert from 'node:assert/strict';
import { civicTradeClock,civicTradeTimeline } from '../../src/components/hud/civicTradeTimeline.js';
const entry=(id,status,started,ended=null,issuerFactionId='a',targetFactionId='b')=>({id,status,issuerFactionId,targetFactionId,
    startedAtMs:started,intendedEndAtMs:started+90000,endedAtMs:ended});
test('scoped timeline shows real records chronologically and suppresses duplicates and third parties',()=>{
    const withdrew=entry('earlier','withdrawn',10_000,28_000);
    const expired=entry('expired','expired',45_000,135_000,'b','a');
    const ongoing=entry('active','active',137_000);
    const history=civicTradeTimeline({selfPolicy:ongoing,peerPolicy:expired,history:[withdrew,expired,
        entry('other','active',178_000,null,'outside','a')]},'a','b');
    assert.deepEqual(history.map(row=>[row.id,row.status]),[['active','active'],['expired','expired'],['earlier','withdrawn']]);
    assert.equal(history[0].endedAtMs,null);
    assert.equal(civicTradeClock(history[1].endedAtMs),'02:15');
});
test('display never fabricates ended/active state for malformed or old aggregate values',()=>{
    const malformed=entry('x','withdrawn',1000,null);
    const endedButActive=entry('y','active',1000,4000);
    assert.deepEqual(civicTradeTimeline({paused:true,expiresAtMs:90000},'a','b'),[]);
    assert.deepEqual(civicTradeTimeline({history:[malformed,endedButActive]},'a','b'),[]);
});
