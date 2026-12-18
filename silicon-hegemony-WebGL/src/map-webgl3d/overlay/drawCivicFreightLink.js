import { LAND_SEAM_BASE_Y, SEA_LEVEL_Y, planeXToWorldX, planeYToWorldZ } from '../webglSandtableLayout.js';

export function drawCivicFreightLink(ctx,{route,humanFactionId,worldSites,territories,camera,width,height,sampleSurfaceElev}) {
    if (!route || !humanFactionId || route.factionId!==humanFactionId) return false;
    const from=worldSites?.byId?.[route.from],to=worldSites?.byId?.[route.to];
    if (!from || !to || from.id===to.id || [from,to].some(site=>site.ownerFactionId!==humanFactionId
        || territories?.[site.regionId]?.owner!==humanFactionId
        || !Number.isFinite(site.planeX)||!Number.isFinite(site.planeY))) return false;
    const project=site=>{
        const heightAt=sampleSurfaceElev?.(site.planeX,site.planeY);
        const y=Number.isFinite(heightAt)?Math.max(SEA_LEVEL_Y,heightAt):LAND_SEAM_BASE_Y;
        return camera.projectWorldToScreen(planeXToWorldX(site.planeX),y+.5,planeYToWorldZ(site.planeY),width,height,{});
    };
    const a=project(from),b=project(to);
    if (!a.visible && !b.visible) return false;
    if (![a.x,a.y,b.x,b.y].every(Number.isFinite) || Math.hypot(a.x-b.x,a.y-b.y)<3) return false;
    const line=width=>{
        ctx.lineWidth=width;
        ctx.beginPath();
        ctx.moveTo(a.x,a.y);
        ctx.lineTo(b.x,b.y);
        ctx.stroke();
    };
    ctx.save();
    ctx.lineCap='round';
    ctx.setLineDash(route.waiting?[3,6]:[10,6]);
    ctx.strokeStyle='rgba(10, 24, 38, .91)';
    line(6);
    ctx.strokeStyle=route.returned?'#ffd591':'#7de8d4';
    line(2.5);
    ctx.setLineDash([]);
    for(const point of [a,b]) if(point.visible) {
        ctx.beginPath();
        ctx.arc(point.x,point.y,4,0,Math.PI*2);
        ctx.fillStyle='#0a1826';
        ctx.fill();
        ctx.stroke();
    }
    ctx.restore();
    return true;
}
