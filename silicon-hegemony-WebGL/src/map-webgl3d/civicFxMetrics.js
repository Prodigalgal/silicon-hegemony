// Debug-only budgets and actual scene draw counters for the civilian layer.
export function readCivicFxRuntimeMetrics(runtime){
    const profile=runtime.civicFrameProfile;
    if(!profile)return null;
    const markers=runtime._civicFeedback?.pool??[];
    let markerCount=0;
    for(const item of markers) if(item.visible) markerCount++;
    const ambient=runtime.ambientPresentation;
    const tail=runtime.civicFreightTrailSummary;
    return {
        effective:profile.slots===0?'off':profile.slots===2?'low':profile.slots===8?'high':'medium',
        markerLimit:profile.slots,markers:markerCount,markerResident:markers.length,
        ambientPointLimit:profile.airborne,ambientDrawnPoints:ambient?.drawnPoints??0,
        ambientTexturePx:profile.texture,ambientTextureResidentPx:ambient?.mask?.image?.width??0,
        ambientLifetimeSec:profile.life??0,
        trailSegments:tail?.segments??0,trailDrawnSegments:tail?.drawnSegments??0,
        trailUploads:tail?.uploads??0,trailResidentVertices:runtime._civicFreightTrail?.mesh?.geometry?.attributes?.position?.count??0,
        clockMs:tail?.clockMs??null,
    };
}
