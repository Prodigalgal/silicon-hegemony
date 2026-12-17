import test from 'node:test';
import assert from 'node:assert/strict';
import {commandChronicleGroup,commandChronicleTime,selectCommandChronicleRows} from '../../src/components/hud/commandChronicleModel.js';

test('command chronicle filters the already visible events in place without duplicates or hidden metadata',()=>{
    const source=[
        {id:'res',title:'Food arrived',summary:'A civilian delivery reached the ward.',category:'logistics',occurredAtMs:65024,secret:'unused'},
        {id:'res2',title:'Work complete',summary:'Work complete',category:'construction'},
        {id:'tech',title:'Research queued',summary:'Civil power study.',category:'technology'},
        {id:'dip',title:'Commercial agreement',category:'trade',severity:'warning'},
        {id:'misc',title:'Clock resumed',category:'interface'},
        null,
    ];
    const all=selectCommandChronicleRows(source,'all');
    assert.deepEqual(all.map(r=>r.id),['res','res2','tech','dip','misc']);
    assert.deepEqual(selectCommandChronicleRows(source,'economy').map(r=>r.id),['res','res2']);
    assert.deepEqual(selectCommandChronicleRows(source,'diplomacy').map(r=>r.id),['dip']);
    assert.deepEqual(selectCommandChronicleRows(source,'research').map(r=>r.id),['tech']);
    assert.equal(all[1].detail,'');
    assert.equal(all[3].important,true);
    assert.equal(Object.hasOwn(all[0],'secret'),false);
    assert.equal(all[0].time.text,'01:05');
});
test('empty, legacy and malformed chronicle times remain readable',()=>{
    assert.deepEqual(selectCommandChronicleRows(null),[]);
    assert.equal(commandChronicleGroup(null),'other');
    assert.equal(commandChronicleTime(-5),null);
    assert.equal(commandChronicleTime(1000).text,'00:01');
    assert.equal(selectCommandChronicleRows([{title:'Older event',summary:'Description'}],'all')[0].detail,'Description');
});
