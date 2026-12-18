import { BufferAttribute, BufferGeometry, DynamicDrawUsage, LineSegments, ShaderMaterial } from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { querySovereigntyAtPlane } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ } from './webglSandtableLayout.js';
import { CIVIC_TRAIL_MAX_SEGMENTS, makeCivicFreightTrailObserver, needsCivicTrailUpload } from './civicFreightTrailPolicy.js';
import { readPresentationProfile } from './ambientPresentation.js';

const material=()=>new ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`
        attribute float aOpacity;
        varying float vOpacity;
        void main(){
            vOpacity=aOpacity;
            gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }
    `,
    fragmentShader:`
        varying float vOpacity;
        void main(){
            gl_FragColor=vec4(.45,.79,.87,vOpacity);
        }
    `,
});

function reveal(runtime,view) {
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new BufferAttribute(new Float32Array(CIVIC_TRAIL_MAX_SEGMENTS*6),3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('aOpacity',new BufferAttribute(new Float32Array(CIVIC_TRAIL_MAX_SEGMENTS*2),1).setUsage(DynamicDrawUsage));
    geometry.setDrawRange(0,0);
    const mesh=new LineSegments(geometry,material());
    mesh.name='civic-recent-road-movement';
    mesh.frustumCulled=false;
    mesh.renderOrder=9;
    mesh.onBeforeRender=()=>{
        if(runtime.civicFreightTrailSummary)runtime.civicFreightTrailSummary.drawnSegments=geometry.drawRange.count/2;
    };
    runtime.scene.add(mesh);
    view.mesh=mesh;
    return mesh;
}

export function syncCivicFreightTrail(runtime,{sim,state,factionId,bounds,visibility,paused,allowLive,profile=readPresentationProfile()}){
    if(!allowLive || !sim || !state || (sim.isRemoteReplica&&!sim.isLocalWorkerReplica)){
        disposeCivicFreightTrail(runtime);
        return;
    }
    const view=runtime._civicFreightTrail??={read:makeCivicFreightTrailObserver(),mesh:null,lastSegments:null,
        lastTerrain:null,uploads:0};
    const res=view.read({
        convoys:sim.convoys,stateKey:sim,factionId,
        tickMs:Number.isFinite(sim.simTimeSec)?Math.round(sim.simTimeSec*1000):state.simulationTimeMs,
        paused,bounds,visibility,profile,
        regionOf:(x,y)=>querySovereigntyAtPlane(state,x,y).regionId,
        civicOwner:region=>state.territories?.[region]?.owner===factionId,
    });
    runtime.civicFreightTrailSummary={roadVehicles:res.roads,segments:res.segments.length,drawnSegments:0,
        clockMs:res.clock,active:res.enabled,uploads:view.uploads};
    if(!profile.motion && view.mesh)releaseCivicFreightGeometry(view);
    if(!res.segments.length){
        if(view.mesh){view.mesh.visible=false;view.mesh.geometry.setDrawRange(0,0);}
        return;
    }
    const mesh=view.mesh??reveal(runtime,view);
    const map=state.campaignMap;
    const terrain=map?.sandboxTerrainRevision??map?.terrainRevision??0;
    const changed=view.lastMap!==map || needsCivicTrailUpload(view.lastSegments,res.segments,view.lastTerrain,terrain);
    mesh.geometry.setDrawRange(0,res.segments.length*2);
    mesh.visible=true;
    if(!changed)return;
    const pos=mesh.geometry.getAttribute('position'),alpha=mesh.geometry.getAttribute('aOpacity');
    let i=0;
    for(const seg of res.segments){
        for(const [point,a] of [[seg.a,seg.opacity[0]],[seg.b,seg.opacity[1]]]){
            const y=(runtime.sampleSurfaceElev?.(point.x,point.y)??LAND_SEAM_BASE_Y)+metresToWorld(.08);
            pos.setXYZ(i,planeXToWorldX(point.x),y,planeYToWorldZ(point.y));
            alpha.setX(i++,a);
        }
    }
    pos.clearUpdateRanges();alpha.clearUpdateRanges();
    pos.addUpdateRange(0,i*3);alpha.addUpdateRange(0,i);
    pos.needsUpdate=alpha.needsUpdate=true;
    view.lastSegments=res.segments;
    view.lastMap=map;
    view.lastTerrain=terrain;
    runtime.civicFreightTrailSummary.uploads=++view.uploads;
}

function releaseCivicFreightGeometry(view){
    if(!view?.mesh)return;
    view.mesh.removeFromParent();
    view.mesh.geometry.dispose();
    view.mesh.material.dispose();
    view.mesh=null;
    view.lastMap=null;
    view.lastSegments=null;
}

export function disposeCivicFreightTrail(runtime){
    releaseCivicFreightGeometry(runtime._civicFreightTrail);
    runtime._civicFreightTrail=null;
    runtime.civicFreightTrailSummary=null;
}
