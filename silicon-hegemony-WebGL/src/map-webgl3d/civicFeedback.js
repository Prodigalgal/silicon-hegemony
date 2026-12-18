import { DoubleSide, Group, Mesh, MeshBasicMaterial, RingGeometry } from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { LAND_SEAM_BASE_Y, planeXToWorldX, planeYToWorldZ } from './webglSandtableLayout.js';
import { civicSiteVisible, makeCivicFeedbackObserver } from './civicFeedbackPolicy.js';
import { readPresentationProfile } from './ambientPresentation.js';
import { tacticalAudio } from '../services/tacticalAudio.js';

const COLORS = { construction:0x63d9a3, upgrade:0xf2cf7a, delivery:0x75c4f1, civicShortage:0xffad53 };
const RADII = { construction:3.2, upgrade:2.5, delivery:1.65, civicShortage:2.85 };
const NOTICE_SEC = 2.8;
const MIN_SHORTAGE_RADIUS_CSS_PX = 10;
const MAX_SHORTAGE_RADIUS_WORLD = metresToWorld(48);

/** The ground marker is a map annotation: retain a readable radius without stretching far beyond its city. */
export function readableCivicShortageRadius(radius, camera, position, height) {
    const fov = camera?.getEffectiveFOV?.();
    if (!(height > 0) || !(fov > 0 && fov < 180) || !camera?.position?.distanceTo) return radius;
    const distance = camera.position.distanceTo(position);
    if (!Number.isFinite(distance)) return radius;
    const screenRadius = MIN_SHORTAGE_RADIUS_CSS_PX * 2 * distance * Math.tan(fov * Math.PI / 360) / height;
    return Math.max(radius, Math.min(MAX_SHORTAGE_RADIUS_WORLD, screenRadius));
}

export function syncCivicFeedback(runtime, { sim, state, factionId, bounds, visibility, paused, elapsedSec,
    profile=readPresentationProfile() }) {
    if (!sim || (sim.isRemoteReplica && !sim.isLocalWorkerReplica)) {
        if (runtime._civicFeedback) disposeCivicFeedback(runtime);
        return;
    }
    if (!runtime._civicFeedback) {
        runtime._civicFeedback = { observer:makeCivicFeedbackObserver(), active:[], pool:[], group:null, geometry:null, shortageGeometry:null, notice:null };
    }
    const view = runtime._civicFeedback;
    const { cues, notices, tone, reset } = view.observer.read({ state, factionId, runtimeKey:sim, bounds, visibility, paused, elapsedSec });
    const sites = state.worldSites?.byId;
    const canSee = cue => civicSiteVisible(state,sites?.[cue.siteId],factionId,bounds,visibility);
    if (reset || paused) view.active.length = 0;
    view.active = view.active.filter(cue => elapsedSec - cue.started < profile.duration && canSee(cue)).slice(0,profile.slots);
    for (const cue of cues) {
        if (view.active.length >= profile.slots) break;
        view.active.push({ ...cue, started:elapsedSec });
    }
    const prior = view.notice;
    if (reset || paused || !profile.slots || (prior
        && (elapsedSec-prior.started >= NOTICE_SEC || (prior.siteId && !canSee(prior))))) view.notice=null;
    if (!view.notice && profile.slots && notices[0]) view.notice={...notices[0],started:elapsedSec};
    // One short, static notice. In particular no invented map location for research or trade.
    if (prior!==view.notice) runtime.onCivicEventStatus?.(view.notice);
    // Sound has its own user setting and is independent from visual quality.
    if (tone?.scope==='faction') {
        tacticalAudio.playCivicCue(tone.kind);
    } else if (tone && canSee(tone)) {
        const site=sites[tone.siteId], camera=runtime.cameraCtrl?.camera;
        if (camera) {
            const distance=Math.hypot(camera.position.x-planeXToWorldX(site.planeX),camera.position.z-planeYToWorldZ(site.planeY));
            if (distance<20) tacticalAudio.playCivicCue(tone.kind,1/(1+(distance/8)**2));
        }
    }
    trimCivicFeedbackGraphics(view,profile.slots);
    if (!view.active.length && !view.pool.length) return;
    if (!view.group) {
        view.group = new Group();
        view.group.name = 'civic-feedback';
        view.geometry = new RingGeometry(.82, 1, 24);
        view.shortageGeometry = new RingGeometry(.72, 1, 8);
        runtime.scene.add(view.group);
    }
    while (view.pool.length < view.active.length) {
        const ring = new Mesh(view.geometry,new MeshBasicMaterial({
            side:DoubleSide, transparent:true, depthWrite:false, opacity:0,
        }));
        ring.rotation.x = -Math.PI/2;
        ring.renderOrder = 10;
        view.group.add(ring);
        view.pool.push(ring);
    }
    view.pool.forEach((ring,index) => {
        const cue = view.active[index];
        ring.visible = !!cue;
        if (!cue) return;
        const shortage=cue.kind==='civicShortage';
        ring.userData.civicKind=cue.kind;
        ring.geometry=shortage ? view.shortageGeometry : view.geometry;
        // Own, currently visible site notifications are map annotations, not buried ground decals.
        // Keep the ordinary construction/upgrade/receipt pool slots depth tested when reused.
        ring.material.depthTest=!shortage;
        ring.renderOrder=shortage ? 90 : 10;
        const site=sites[cue.siteId], progress=Math.min(1,(elapsedSec-cue.started)/profile.duration);
        const y=(runtime.sampleSurfaceElev?.(site.planeX,site.planeY) ?? LAND_SEAM_BASE_Y) + metresToWorld(.12);
        ring.position.set(planeXToWorldX(site.planeX),y,planeYToWorldZ(site.planeY));
        const radius=metresToWorld(RADII[cue.kind])*(profile.motion ? .7+progress*.48 : 1);
        ring.scale.setScalar(shortage
            ? readableCivicShortageRadius(radius,runtime.cameraCtrl?.camera,ring.position,runtime.height)
            : radius);
        ring.material.color.setHex(COLORS[cue.kind]);
        ring.material.opacity=profile.motion ? .75*(1-progress) : .67;
    });
}

// Release visual resources without resetting the event cursor or sound.
export function trimCivicFeedbackGraphics(view,capacity) {
    while(view.pool.length>capacity){
        const item=view.pool.pop();
        item.removeFromParent();
        item.material.dispose();
    }
    if(capacity>0)return;
    view.group?.removeFromParent();
    view.geometry?.dispose();
    view.shortageGeometry?.dispose();
    view.group=null;
    view.geometry=null;
    view.shortageGeometry=null;
}

export function disposeCivicFeedback(runtime) {
    const view=runtime._civicFeedback;
    if(!view) return;
    trimCivicFeedbackGraphics(view,0);
    if(view.notice) runtime.onCivicEventStatus?.(null);
    runtime._civicFeedback=null;
}
