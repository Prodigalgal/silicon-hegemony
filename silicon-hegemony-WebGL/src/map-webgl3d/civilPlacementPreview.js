import { BufferAttribute, BufferGeometry, LineSegments, LineBasicMaterial, Points, PointsMaterial } from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import {
    CIVIC_ROAD_TOOL, CIVIC_SITE_TYPES, CIVIC_UNIT_PRICE, civicPlacementError, civicSpread, previewCivicSite, quoteCivicRoadPlacement,
} from '@silicon-hegemony/core/engine/realtime/civilSandboxPlacement.js';
import { nearbyCivicUnitOccupancy, quoteCivicUnitPlacement } from '@silicon-hegemony/core/engine/realtime/civicUnitPlacement.js';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { querySovereigntyAtPlane } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { isPassablePlanePoint } from '@silicon-hegemony/core/game/battlefield/continuousPathfinding.js';
import { publishCivicPreview } from './civicPreviewStore.js';
import { planeXToWorldX, planeYToWorldZ, SANDTABLE_WIDTH, SANDTABLE_DEPTH, LAND_SEAM_BASE_Y } from './webglSandtableLayout.js';

const N=40;

function classify(tool) {
    return tool?.action===CIVIC_ROAD_TOOL ? CIVIC_ROAD_TOOL
        : Object.hasOwn(CIVIC_UNIT_PRICE,tool?.unitRole) ? 'place_unit'
        : CIVIC_SITE_TYPES.includes(tool?.buildingType) ? 'place_site' : null;
}
function request(runtime,plane,siteId) {
    const { sandboxEditTool:tool,data:state }=runtime.state;
    const type=classify(tool);
    if(!type || !plane || !state) return null;
    const site=type===CIVIC_ROAD_TOOL && state.worldSites?.byId?.[siteId];
    const owner=site ? state.territories?.[site.regionId]?.owner : querySovereigntyAtPlane(state,...plane).ownerFactionId;
    const challenge=tool.placementMode==='challenge';
    const human=runtime.state.humanFactionId ?? Object.values(state.factions??{}).find(faction=>faction.isHuman)?.id;
    const factionId=challenge ? human : tool.targetFactionId==='__TERRITORY_OWNER__' ? (owner??human)
        : (state.factions?.[tool.targetFactionId]?.id??human);
    const sim=challenge && type==='place_unit' && state.battlefieldSessionId
        ? getBattlefieldSimulation(state.battlefieldSessionId) : null;
    return {type,tool,state,siteId,site,owner,challenge,factionId,sim};
}
function quote(chosen,plane) {
    const {type,tool,state,site,siteId,owner,challenge,factionId,sim}=chosen;
    const faction=state.factions?.[factionId];
    const point=site?[site.planeX,site.planeY]:plane;
    if (type==='place_unit' && challenge) {
        const live=sim ? {bodies:nearbyCivicUnitOccupancy(sim,plane,tool.spreadMetres)} : null;
        return quoteCivicUnitPlacement(state,factionId,plane,tool,live);
    }
    if (challenge && owner!==factionId) return {ok:false,reason:'own_land',point};
    if (challenge && (state.simulationTimeMs??0)<(faction?.sandboxCivilPlacementReadyAtMs??0)) return {ok:false,reason:'cooldown',point};
    if (type===CIVIC_ROAD_TOOL) {
        if (challenge && civicPlacementError(type,tool,site||point,state,owner,factionId)) return {ok:false,reason:'count',point};
        return {...quoteCivicRoadPlacement(state,factionId,siteId,tool.count,challenge),point};
    }
    if (type==='place_site') return previewCivicSite(state,tool,factionId,plane);
    return {ok:isPassablePlanePoint(state.campaignMap,...plane),point:plane};
}
function normalize(runtime,chosen,plane) {
    const result=quote(chosen,plane);
    const valid=Boolean(result.ok);
    return {visible:true,type:chosen.type,toolKey:chosen.tool.toolKey,valid,reason:valid?null:(result.reason??'terrain'),
        anchor:result.point??plane,input:[...plane],screen:runtime.state.civicHoverScreen,cost:valid?(result.cost??null):null,
        materialsRequired:result.materialsRequired??result.materialCost??null,requested:result.requested??null,
        count:result.count??null,spots:valid?(result.spots??[]):[],footprints:valid?(result.footprintPolygons??result.footprints??[]):[],
        quoteKey:chosen.challenge && valid ? result.quoteKey : undefined};
}

export function civicClickPlacement(runtime,plane,siteId,screen,pointerType) {
    const chosen=request(runtime,plane,siteId);
    if (!chosen?.challenge || chosen.type===CIVIC_ROAD_TOOL) return null;
    const last=runtime.civicPlacementPreview;
    // If the same pointer pixel still displays an admitted quote, send exactly its
    // original ground input. Do not silently re-pick a different surface after
    // camera easing or a worker update; authority can reject a stale quote.
    if (pointerType!=='touch' && last?.toolKey===chosen.tool.toolKey && last?.type===chosen.type
        && last.input && last.screen && screen && last.quoteKey
        && Math.abs(last.screen[0]-screen[0])<1 && Math.abs(last.screen[1]-screen[1])<1) {
        return {input:last.input,quoteKey:last.quoteKey};
    }
    return {input:plane,quoteKey:normalize(runtime,chosen,plane).quoteKey};
}

function visualObjects(runtime) {
    if (runtime._civicPlacementRing) return [runtime._civicPlacementRing,runtime._civicPlacementSpots];
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new BufferAttribute(new Float32Array(512*3),3));
    const ring=runtime._civicPlacementRing=new LineSegments(geometry,new LineBasicMaterial({transparent:true,opacity:.9,depthTest:false}));
    const pointsGeometry=new BufferGeometry();
    pointsGeometry.setAttribute('position',new BufferAttribute(new Float32Array(12*3),3));
    const spots=runtime._civicPlacementSpots=new Points(pointsGeometry,
        new PointsMaterial({color:0xa9f7d5,size:8,sizeAttenuation:false,depthTest:false}));
    for(const mesh of [ring,spots]) {
        mesh.renderOrder=12;
        mesh.frustumCulled=false;
        runtime.scene.add(mesh);
    }
    return [ring,spots];
}

function polygon(shape) {
    if (Array.isArray(shape) && Array.isArray(shape[0])) return shape;
    if (!shape?.shape?.corners) return [];
    return shape.shape.corners.map(({x,z})=>[
        shape.x+(shape.cos*x+shape.sin*z)*shape.scale/SANDTABLE_WIDTH,
        shape.y+(-shape.sin*x+shape.cos*z)*shape.scale/SANDTABLE_DEPTH,
    ]);
}

export function syncCivilPlacementPreview(runtime) {
    const {hoveredPlanePos:plane,hoveredSiteId:siteId}=runtime.state;
    const chosen=request(runtime,plane,siteId);
    if(!chosen || runtime.dragState?.moved) {
        if(runtime._civicPlacementRing) runtime._civicPlacementRing.visible=false;
        if(runtime._civicPlacementSpots) runtime._civicPlacementSpots.visible=false;
        runtime.civicPlacementPreview=null;
        runtime._civicPreviewKey=null;
        publishCivicPreview(null);
        return;
    }
    const {type,tool,state,factionId,owner,sim}=chosen;
    const faction=state.factions?.[factionId];
    const ready=(state.simulationTimeMs??0)>=(faction?.sandboxCivilPlacementReadyAtMs??0);
    const key=JSON.stringify([type,...plane,runtime.state.civicHoverScreen,siteId,tool.toolKey,tool.placementMode,tool.count,tool.spreadMetres,factionId,owner,
        faction?.money,ready,state.worldSites?.revision,state.worldSites?.structureRevision,state.sovereigntyField?.revision,
        state.campaignMap?.sandboxTerrainRevision,sim?.stepCount,sim?.activeCount,
        state.totalWarSandbox?.economy?.lastTickAtMs,state.battlefieldSummary?.factionTotals?.[factionId]?.total,state.battlefieldSummary?.totalAlive]);
    if(runtime._civicPreviewKey===key && runtime.civicPlacementPreview) return;
    runtime._civicPreviewKey=key;
    const result=runtime.civicPlacementPreview=normalize(runtime,chosen,plane);
    const [ring,spots]=visualObjects(runtime);
    ring.visible=true;
    ring.material.color.setHex(result.valid?0x91e1c3:0xff7479);
    const attr=ring.geometry.attributes.position, pointAttr=spots.geometry.attributes.position;
    const set=(buffer,index,x,y,elevation)=>buffer.setXYZ(index,planeXToWorldX(x),
        (runtime.sampleSurfaceElev?.(x,y)??LAND_SEAM_BASE_Y)+metresToWorld(elevation),planeYToWorldZ(y));
    const r=metresToWorld(type==='place_unit'?(chosen.challenge?civicSpread(tool.spreadMetres):3):4);
    const [x,y]=result.anchor;
    const outline=result.footprints.map(polygon).filter(points=>points.length>2);
    if (!outline.length) outline.push(Array.from({length:N},(_,i)=>[
        x+Math.cos(i*2*Math.PI/N)*r/SANDTABLE_WIDTH,
        y+Math.sin(i*2*Math.PI/N)*r/SANDTABLE_DEPTH,
    ]));
    let written=0;
    for(const points of outline) {
        for(let i=0;i<points.length && written+1<attr.count;i++) {
            set(attr,written++,...points[i],.12);
            set(attr,written++,...points[(i+1)%points.length],.12);
        }
    }
    ring.geometry.setDrawRange(0,written);
    attr.needsUpdate=true;
    for(let i=0;i<result.spots.length && i<pointAttr.count;i++) set(pointAttr,i,...result.spots[i],.19);
    spots.geometry.setDrawRange(0,Math.min(result.spots.length,pointAttr.count));
    spots.visible=result.spots.length>0;
    pointAttr.needsUpdate=true;
    publishCivicPreview(chosen.challenge ? result : null);
}
export function disposeCivilPlacementPreview(runtime) {
    for (const key of ['_civicPlacementRing','_civicPlacementSpots']) {
        const mark=runtime[key];
        if (!mark) continue;
        mark.removeFromParent();
        mark.geometry.dispose();
        mark.material.dispose();
        runtime[key]=null;
    }
    publishCivicPreview(null);
    runtime.civicPlacementPreview=null;
}
