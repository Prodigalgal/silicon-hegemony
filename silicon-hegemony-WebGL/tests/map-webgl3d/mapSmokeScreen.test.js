import assert from 'node:assert/strict';
import test from 'node:test';
import { drawMapSmokeScreens } from '../../src/map-webgl3d/overlay/drawMapSmokeScreens.js';
import { describeFullDomainResearchGraph } from '../../src/components/hud/civilianResearchGraph.js';
import { getTechnologyProgressView } from '@silicon-hegemony/core/game/technologySystem.js';
import { translateUi } from '../../src/i18n/translations.js';

test('map smoke has a stationary opaque center, respects fog and disappears at the exact simulation boundary', () => {
    const calls = [], points = [];
    const ctx = {save(){},restore(){},transform(...args){calls.push(args);},createRadialGradient(){
        return {addColorStop(...args){calls.push(args);}};
    },fillRect(...args){calls.push(args);}};
    const faction = {mapSmokeItem:{territoryId:'home',revision:1,usedAtMs:100}};
    const args = {factions:{player:faction},simulationTimeMs:100,width:1000,height:800,regionElevById:{home:2},
        campaignMap:{regionsById:{home:{id:'home',planeX:0.62,planeY:0.45}}},
        camera:{projectWorldToScreen(x,y,z){return {x:500+x*10,y:400+z*10,visible:y>3};}},
        sampleSurfaceElev:(x,y)=>{ points.push([x,y]); return 4; }};
    assert.equal(drawMapSmokeScreens(ctx,{...args,visibleTerritoryIds:new Set()}),0);
    assert.equal(drawMapSmokeScreens(ctx,args),1);
    assert.deepEqual(points,[[0.62,0.45]]);
    assert(calls.some(([at,color])=>at===0 && color==='#c6ced5'));
    const first=structuredClone(calls);calls.length=0;
    assert.equal(drawMapSmokeScreens(ctx,{...args,simulationTimeMs:12_099}),1);
    assert.deepEqual(calls,first);
    assert.equal(drawMapSmokeScreens(ctx,{...args,simulationTimeMs:12_100}),0);
});

test('both locales show a named, era-locked technology and a researchable modern node', () => {
    const nodeFor = (era,language) => describeFullDomainResearchGraph(getTechnologyProgressView({
        id:'player', era:{index:era},technology:{completed:[]},
    }),{language}).allById.get('smoke_projection');
    for(const [lang,name,lock] of [['zh','烟幕投影','现代'],['en','Smoke Projection','Modern']]){
        const early=nodeFor(2,lang);
        assert.equal(translateUi(lang,early.nameKey),name);
        assert.equal(early.lock.canStart,false);
        assert(early.lock.reasons.some(reason=>reason.kind==='era_locked' && reason.label.includes(lock)));
        assert(nodeFor(3,lang).lock.canStart);
    }
});
