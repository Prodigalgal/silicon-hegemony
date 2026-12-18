import {
    BufferAttribute, BufferGeometry, DataTexture, DynamicDrawUsage, LinearFilter, RedFormat,
    ShaderMaterial, Points,
} from 'three';
import { civicFxProfile } from './civicFeedbackPolicy.js';
import { resolveCivicFxEnvironment } from './civicFxEnvironment.js';
import { planeXToWorldX, planeYToWorldZ } from './webglSandtableLayout.js';

const VERTEX = /* glsl */ [
    'attribute float aSize;',
    'attribute float aOpacity;',
    'attribute vec3 aColor;',
    'varying float vOpacity;',
    'varying vec3 vColor;',
    'uniform float uDpr;',
    'void main(){',
    '  vec4 eye = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * eye;',
    '  gl_PointSize = clamp(uDpr * aSize * 155.0 / max(4.0,-eye.z), 1.0, 36.0);',
    '  vOpacity = aOpacity;',
    '  vColor = aColor;',
    '}',
].join('\n');
const FRAGMENT = /* glsl */ [
    'uniform sampler2D uMask;',
    'varying float vOpacity;',
    'varying vec3 vColor;',
    'void main(){',
    '  float opacity = texture2D(uMask, gl_PointCoord.xy).r * vOpacity;',
    '  if(opacity < .004) discard;',
    '  gl_FragColor = vec4(vColor, opacity);',
    '}',
].join('\n');

let coarsePointer, reduceMotion;
export function readPresentationProfile(host = globalThis) {
    const prefs = host.document?.documentElement?.dataset;
    const isDefaultHost = host === globalThis;
    const pointer = isDefaultHost ? (coarsePointer ??= host.matchMedia?.('(pointer: coarse)'))
        : host.matchMedia?.('(pointer: coarse)');
    const systemMotion = isDefaultHost ? (reduceMotion ??= host.matchMedia?.('(prefers-reduced-motion: reduce)'))
        : host.matchMedia?.('(prefers-reduced-motion: reduce)');
    const { effective } = resolveCivicFxEnvironment(prefs?.civicFxQuality, {
        logicalCores:host.navigator?.hardwareConcurrency,
        coarsePointer:pointer?.matches,
        prefersReducedMotion:systemMotion?.matches,
        reduceGameMotion:prefs?.reducedMotion==='true',
    });
    return civicFxProfile(effective);
}

function makeMask(size) {
    const data=new Uint8Array(size*size);
    for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
        const r=Math.hypot((x+.5)*2/size-1,(y+.5)*2/size-1);
        data[y*size+x]=Math.round(Math.max(0,1-r)**1.5*255);
    }
    const tex=new DataTexture(data,size,size,RedFormat);
    tex.generateMipmaps=false;
    tex.minFilter=LinearFilter; tex.magFilter=LinearFilter; tex.needsUpdate=true;
    return tex;
}
const ATTRS={ position:3,aSize:1,aOpacity:1,aColor:3 };
const inside=(box,x,z)=>x>=box.minX && x<=box.maxX && z>=box.minZ && z<=box.maxZ;

/** Purely decorative airborne elements. Neither simulation nor other effects can write into this pool. */
export class AmbientPresentation {
    constructor(scene) {
        this.scene=scene;
        this.live=[];
        this.mask=null;
        this.cloud=null;
        this.profile=null;
        this.untilNext=0;
        this.tick=0;
        this.anchorCursor=0;
        this.drawnPoints=0;
        this.box={minX:0,maxX:0,minZ:0,maxZ:0};
    }

    reset() {
        this.live.length=0;
        this.untilNext=0;
        this.anchorCursor=0;
        this.drawnPoints=0;
        if(this.cloud?.visible){this.cloud.geometry.setDrawRange(0,0);this.cloud.visible=false;}
    }

    releaseGraphics() {
        this.drawnPoints=0;
        if (!this.cloud) return;
        this.cloud.removeFromParent();
        this.cloud.geometry.dispose();
        this.cloud.material.dispose();
        this.mask.dispose();
        this.cloud=null;
        this.mask=null;
    }

    setProfile(profile) {
        if(this.profile===profile) return;
        this.reset();
        this.releaseGraphics();
        this.profile=profile;
    }

    ensureGraphics() {
        if(this.cloud || !this.profile.airborne) return;
        const geo=new BufferGeometry();
        for(const [name,width] of Object.entries(ATTRS)){
            geo.setAttribute(name,new BufferAttribute(new Float32Array(this.profile.airborne*width),width).setUsage(DynamicDrawUsage));
        }
        geo.setDrawRange(0,0);
        this.mask=makeMask(this.profile.texture);
        const material=new ShaderMaterial({ vertexShader:VERTEX,fragmentShader:FRAGMENT,
            uniforms:{uMask:{value:this.mask},uDpr:{value:1}}, transparent:true,depthWrite:false });
        const cloud=new Points(geo,material);
        cloud.name='ambient-presentation-budget';
        cloud.visible=false;
        cloud.frustumCulled=false;
        cloud.renderOrder=6;
        cloud.onBeforeRender=()=>{
            if(this.cloud===cloud && cloud.visible)this.drawnPoints=geo.drawRange.count;
        };
        this.cloud=cloud;
        this.scene.add(cloud);
    }

    step({ profile, bounds, chimneyAnchors=[], dt=0, paused=false, dpr=1, cameraDistance=120, visibility=null }={}) {
        this.drawnPoints=0;
        if(!profile) return 0;
        this.setProfile(profile);
        if(!profile.airborne) return 0;
        if(!bounds || cameraDistance>profile.viewDistance){this.reset();return 0;}
        const box=this.box;
        box.minX=planeXToWorldX(bounds.minPx);
        box.maxX=planeXToWorldX(bounds.maxPx);
        box.minZ=planeYToWorldZ(bounds.minPy);
        box.maxZ=planeYToWorldZ(bounds.maxPy);

        const advance=paused ? 0 : Math.min(.05,Math.max(0,Number(dt)||0));
        const live=this.live, before=live.length;
        let count=0;
        for(let i=0;i<before;i++){
            const p=live[i];
            p.age+=advance;
            if(p.age<p.life && (!p.regionId || !visibility || visibility.has(p.regionId))
                && inside(box,p.x+p.dx*p.age,p.z+p.dz*p.age))live[count++]=p;
        }
        live.length=count;
        this.untilNext-=advance;
        if(advance && this.untilNext<=0){
            this.untilNext+=profile.spawnInterval;
            this.emit(profile,box,chimneyAnchors,visibility);
        }

        if(!live.length && !this.cloud)return 0;
        this.ensureGraphics();
        const cloud=this.cloud;
        // Camera and fog may change while paused. Compact immediately if they remove points,
        // but never queue fresh GPU buffer uploads for an unchanged set of stationary particles.
        const gpuDataChanged=advance>0 || count!==before || live.length!==count;
        if(gpuDataChanged && live.length){
            const attrs=cloud.geometry.attributes;
            for(let index=0;index<live.length;index++){
                const p=live[index], t=p.age/p.life;
                attrs.position.setXYZ(index,p.x+p.dx*p.age,p.y+p.dy*p.age,p.z+p.dz*p.age);
                attrs.aSize.setX(index,p.size*(.7+t*.8));
                attrs.aOpacity.setX(index,p.opacity*Math.min(1,t*7+.18)*(1-t));
                attrs.aColor.setXYZ(index,...p.color);
            }
            for(const attr of Object.values(attrs)){
                attr.clearUpdateRanges();
                attr.addUpdateRange(0,live.length*attr.itemSize);
                attr.needsUpdate=true;
            }
        }
        cloud.material.uniforms.uDpr.value=Math.min(dpr,profile.dpr);
        if(cloud.geometry.drawRange.count!==live.length)cloud.geometry.setDrawRange(0,live.length);
        cloud.visible=live.length>0;
        return live.length;
    }

    emit(profile,box,anchors,visibility) {
        if (this.live.length >= profile.airborne) return;
        const sequence=++this.tick;
        const rand=(salt)=>(Math.imul((sequence^salt)>>>0,0x85ebca6b)>>>0)/4294967296;
        const [cx,cz]=[(box.minX+box.maxX)/2,(box.minZ+box.maxZ)/2];
        if (profile.motes && sequence%2===0) this.live.push({
            x:cx+(rand(3)-.5)*Math.min(12,box.maxX-box.minX),y:1.6+rand(7)*1.2,
            z:cz+(rand(8)-.5)*Math.min(12,box.maxZ-box.minZ),age:0,life:profile.life*.92,
            dx:.19,dy:.032,dz:-.075,size:.14,opacity:.24,color:[1,.89,.62],
        });
        let n=0;
        const length=anchors.length;
        // Bounded scan, round-robin; culled anchors don't starve visible ones.
        while(n<Math.min(64,length) && this.live.length<profile.airborne){
            const anchor=anchors[this.anchorCursor%length];
            this.anchorCursor=(this.anchorCursor+1)%length;
            n++;
            if(!anchor?.civicAmbient || (visibility && !visibility.has(anchor.regionId)) || !inside(box,anchor.wx,anchor.wz)
                || !Number.isFinite(anchor.wy+anchor.yStart*anchor.scale))continue;
            this.live.push({ x:anchor.wx,y:anchor.wy+anchor.yStart*anchor.scale,z:anchor.wz,regionId:anchor.regionId,
                age:0,life:profile.life,dx:.11,dy:.24,dz:-.05,size:.30*anchor.scale,
                opacity:.21,color:[.88,.9,.93] });
            break;
        }
    }

    dispose() {this.reset();this.releaseGraphics();}
}
