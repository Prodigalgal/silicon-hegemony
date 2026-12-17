import test from 'node:test';
import assert from 'node:assert/strict';
import { describeAiControlSettings } from '../../src/game/aiControlSwitches.js';

test('saved settings distinguish both planner layers independently without interpreting permissions as active external requests',()=>{
    for(const [local,external,mode,key] of [
        [false,false,'planning_off','modePlanningOff'],
        [true,false,'local_only','modeLocal'],
        [false,true,'external_allowed','modeExternalAllowed'],
        [true,true,'external_and_local','modeExternalAndLocal'],
    ]){
        for(const world of [false,true]){
            const controls={worldAutonomyEnabled:world,localFactionPlannerEnabled:local,llmStrategyEnabled:external};
            assert.deepEqual(describeAiControlSettings({aiControls:controls}),{controls,mode,labelKey:'aiControls.'+key});
        }
    }
    assert.equal(describeAiControlSettings({}).mode,'external_and_local','old setups keep the existing enabled permission defaults');
});
