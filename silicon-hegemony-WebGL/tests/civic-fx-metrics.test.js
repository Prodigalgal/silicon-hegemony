import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Mesh, MeshBasicMaterial, RingGeometry } from 'three';
import { trimCivicFeedbackGraphics } from '../src/map-webgl3d/civicFeedback.js';
import { readCivicFxRuntimeMetrics } from '../src/map-webgl3d/civicFxMetrics.js';

test('reports actual draw counts separately from quality limits and retained GPU storage',()=>{
    assert.equal(readCivicFxRuntimeMetrics({}),null);
    const out=readCivicFxRuntimeMetrics({
        civicFrameProfile:{slots:8,airborne:72,texture:64,life:3.4},
        _civicFeedback:{pool:[{visible:true},{visible:false},{visible:true}]},
        ambientPresentation:{drawnPoints:12,mask:{image:{width:64}}},
        civicFreightTrailSummary:{segments:7,drawnSegments:6,uploads:31,clockMs:50500},
        _civicFreightTrail:{mesh:{geometry:{attributes:{position:{count:128}}}}},
    });
    assert.deepEqual(out,{effective:'high',markerLimit:8,markers:2,markerResident:3,
        ambientPointLimit:72,ambientDrawnPoints:12,ambientTexturePx:64,ambientTextureResidentPx:64,ambientLifetimeSec:3.4,
        trailSegments:7,trailDrawnSegments:6,trailUploads:31,trailResidentVertices:128,clockMs:50500});
    const off=readCivicFxRuntimeMetrics({civicFrameProfile:{slots:0,airborne:0,texture:0}});
    assert.equal(off.effective,'off');
    assert.equal(off.ambientDrawnPoints+off.ambientTextureResidentPx+off.trailResidentVertices,0);
});

test('dialing down releases extra marker materials and Off releases both geometries with observer still intact',()=>{
    const scene=new Group(), group=new Group(), geometry=new RingGeometry(), shortageGeometry=new RingGeometry();
    const observer={ownCommittedCursor:8};
    scene.add(group);
    let materialReleases=0,geometryReleases=0;
    const pool=Array.from({length:8},(_,i)=>{
        const material=new MeshBasicMaterial();
        material.addEventListener('dispose',()=>materialReleases++);
        const shape=i%2?geometry:shortageGeometry;
        const mesh=new Mesh(shape,material);
        group.add(mesh);
        return mesh;
    });
    for(const geo of [geometry,shortageGeometry])geo.addEventListener('dispose',()=>geometryReleases++);
    const view={observer,group,geometry,shortageGeometry,pool};
    trimCivicFeedbackGraphics(view,2);
    assert.equal(view.pool.length,2);
    assert.equal(group.children.length,2);
    assert.equal(materialReleases,6);
    assert.equal(geometryReleases,0);
    trimCivicFeedbackGraphics(view,0);
    assert.equal(view.pool.length,0);
    assert.equal(scene.children.length,0);
    assert.equal(materialReleases,8);
    assert.equal(geometryReleases,2);
    assert.equal(view.observer,observer);
    trimCivicFeedbackGraphics(view,0);
    assert.equal(materialReleases,8);
    assert.equal(geometryReleases,2);
});
