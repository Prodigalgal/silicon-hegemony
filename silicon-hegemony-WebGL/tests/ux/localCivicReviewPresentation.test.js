import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCivicSimTime, selectLocalCivicReviews } from '../../src/components/hud/localCivicReviewPresentation.js';
const safe={id:'decision_001',source:'local_rule',factionId:'orchard',createdAtMs:1930,
    reasoningSummary:'private raw summary',thinkingTrace:'secret',civicReview:{kind:'stockpile_target',resourceType:'food',status:'accepted'}};
const factions={orchard:{name:'Orchard',isHuman:false},human:{name:'Player',isHuman:true}};
const run=(records,extra={}) => selectLocalCivicReviews({online:false,pixelSandbox:true,factions,records,...extra});
test('only known local offline simulated faction rows can enter the dedicated view', () => {
    assert.equal(run([safe],{online:true}).length,0);
    assert.equal(run([safe],{pixelSandbox:false}).length,0);
    const invalid=[{...safe,source:'llm'},{...safe,source:'mcp'},{...safe,source:'player'},
        {...safe,factionId:'human'},{...safe,factionId:'unknown'},{...safe,civicReview:null},
        {...safe,civicReview:{kind:'stockpile_target',resourceType:'ammunition'}},
        {...safe,civicReview:{kind:'attack'}},
        {...safe,civicReview:{kind:'build_structures',siteKind:'military_factory'}},
        {...safe,civicReview:{kind:'research',technologyId:'unadmitted'}}];
    assert.deepEqual(run(invalid),[]);
    const [row]=run([safe]);
    assert.equal(row.factionName,'Orchard');
    assert.equal(row.resourceType,'food');
    assert.equal(JSON.stringify(row).includes('private'),false);
    assert.equal(JSON.stringify(row).includes('secret'),false);
    assert.equal(row.nextReviewAtMs,null);
});
test('timeline is bounded, ordered, and never invents a review schedule from default time', () => {
    const records=Array.from({length:9},(_,i)=>({...safe,id:'decision_0'+i,createdAtMs:i*1000,
        civicReview:{...safe.civicReview,nextReviewAtMs:i===8?14000:i===7?6000:undefined}}));
    const rows=run(records);
    assert.equal(rows.length,6);
    assert.equal(rows[0].createdAtMs,8000);
    assert.equal(rows[0].nextReviewAtMs,14000);
    assert.equal(rows[1].nextReviewAtMs,null);
    assert.equal(formatCivicSimTime(66500),'01:06');
});


test('success, genuine blockers and no-new-work stay distinguishable without filling in missing fields', () => {
    const rejected={...safe,id:'decision_003',createdAtMs:3000,civicReview:{kind:'research',
        technologyId:'smart_grid',reasonCode:'power_shortage',status:'rejected',blockedReasonCode:'research_in_progress'}};
    const reviewAt=i=>({...safe,id:'decision_00'+i,createdAtMs:i*1000,civicReview:{kind:'none',status:'not_selected',reasonCode:'no_new_goal'}});
    const [latest,blocked,prior]=run([safe,rejected,reviewAt(4),reviewAt(5)]);
    assert.equal(latest.status,'not_selected');
    assert.equal(latest.reasonCode,'no_new_goal');
    assert.equal(blocked.status,'rejected');
    assert.equal(blocked.blockedReasonCode,'research_in_progress');
    assert.equal(blocked.nextReviewAtMs,null);
    assert.equal(prior.status,'accepted');
    assert.equal(prior.reasonCode,undefined);
});
