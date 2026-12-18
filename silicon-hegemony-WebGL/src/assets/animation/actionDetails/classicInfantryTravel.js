// A visual score for the classic three-figure display only. The old giant
// marker translation/rocking isn't a clip. Moves below touch the miniature's
// head, canvas pack, or legs, not gameplay, equipment, or the marker root.
const [PITCH, YAW, ROLL, X, Y, Z] = [0, 1, 2, 3, 4, 5];
const [LEAD, LEFT, RIGHT, BAG, LEFT_BAG, RIGHT_BAG, A, B, C, D, E, F] =
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const clip = (id, cue, ...tracks) => ({ id, cue, tracks });
const departure = [
    clip('ease-first-pace', 'departure', [A,PITCH,.43,.04,-.13], [B,PITCH,-.09,.25,.02], [LEAD,Y,-.016,-.006,0]),
    clip('followers-step-clear', 'departure', [D,PITCH,.06,.52,-.12], [E,PITCH,-.19,-.03,.40], [RIGHT,ROLL,-.11,.12,.01]),
    clip('canvas-catch', 'departure', [LEFT_BAG,ROLL,.02,.39,.12], [RIGHT_BAG,Z,-.008,-.026,-.004], [BAG,PITCH,.28,-.05,.06]),
    clip('align-first-stride', 'departure', [B,PITCH,-.32,.11,.29], [F,ROLL,.20,-.08,.035], [LEFT,X,-.005,-.025,-.004]),
];
const corner = [
    clip('glance-into-bend', 'bend', [LEAD,X,.008,.027,.019], [LEAD,ROLL,-.10,-.24,-.14], [RIGHT,Y,-.005,-.017,-.010]),
    clip('shorten-approach-step', 'bend', [A,PITCH,-.34,.05,.24], [B,ROLL,.15,.23,-.03], [BAG,PITCH,-.24,.03,-.10]),
    clip('outside-followers-round', 'bend', [C,YAW,-.03,-.32,-.05], [F,PITCH,.12,.46,.08], [RIGHT_BAG,X,-.019,.006,.015]),
    clip('balance-canvas-through-turn', 'bend', [LEFT_BAG,ROLL,-.35,-.09,.24], [RIGHT_BAG,PITCH,.04,-.30,.07], [LEFT,Y,-.007,-.013,-.022]),
    clip('inside-step-realign', 'bend', [D,ROLL,-.28,-.07,.12], [E,YAW,.24,.07,-.07], [LEAD,Z,-.012,-.021,.008]),
    clip('followers-look-along-exit', 'bend', [LEFT,Z,.007,.022,.012], [RIGHT,X,-.02,-.008,.017], [RIGHT,ROLL,.09,.28,.07]),
    clip('ease-back-to-line', 'bend', [B,YAW,.32,.14,-.08], [E,PITCH,-.25,.28,.36], [LEFT_BAG,Y,.009,.019,-.008]),
];
const arrival = [
    clip('shortened-approach-pace', 'arrival', [A,ROLL,.10,.27,.14], [F,PITCH,-.30,-.10,.09], [LEAD,PITCH,.26,.13,-.10]),
    clip('last-following-step', 'arrival', [C,PITCH,.37,-.08,-.17], [D,YAW,-.22,.03,.06], [E,ROLL,.03,.21,.04]),
    clip('lower-carried-packs', 'arrival', [BAG,Y,.005,-.024,-.012], [LEFT_BAG,Z,.017,.008,-.017], [RIGHT_BAG,ROLL,.15,-.21,-.05]),
    clip('lead-settles-while-walking', 'arrival', [LEAD,PITCH,-.14,.26,.04], [LEAD,X,.010,-.015,-.011], [A,YAW,.15,-.22,-.09]),
    clip('final-small-adjustment', 'arrival', [B,PITCH,.12,-.31,.03], [C,ROLL,-.15,.03,.10], [RIGHT,Z,-.006,.027,.01]),
];
const ambient = [
    clip('look-down-at-next-step', 'steady', [LEAD,Z,.005,.023,-.008], [LEAD,Y,-.024,-.030,-.008], [B,PITCH,-.20,.02,.32]),
    clip('left-canvas-rebound', 'steady', [LEFT_BAG,X,-.017,.011,.005], [LEFT_BAG,PITCH,-.32,.27,-.07], [RIGHT,ROLL,.13,-.05,-.03]),
    clip('right-check-footfall', 'steady', [E,ROLL,.065,.26,-.11], [F,YAW,.02,-.19,-.11], [RIGHT,Y,-.013,-.031,-.005]),
    clip('lead-toe-settle', 'steady', [A,YAW,.07,.26,-.18], [A,PITCH,-.28,-.04,.32], [BAG,Z,.015,-.018,-.002]),
    clip('follower-head-levels', 'steady', [LEFT,ROLL,-.26,.13,.10], [LEFT,X,-.024,.015,.005], [D,PITCH,.08,.34,.23]),
    clip('lead-canvas-settles', 'steady', [BAG,ROLL,.35,-.17,.21], [BAG,Y,.024,-.008,-.016], [RIGHT_BAG,Z,.004,.019,.011]),
    clip('uneven-cadence-catches-up', 'steady', [C,PITCH,-.43,-.12,.02], [F,ROLL,-.25,.03,-.04], [LEAD,Z,.017,-.019,.010]),
    clip('brief-following-glance', 'steady', [LEFT,Z,.018,-.011,.006], [RIGHT,ROLL,-.08,.24,-.18], [LEFT_BAG,ROLL,-.16,.03,.25]),
];

const oppositePart = [0, 2, 1, 3, 5, 4, 7, 6, 11, 10, 9, 8];
const oppositeAxis = [1, -1, -1, -1, 1, 1];
const beats = [0, .23, .52, .79, 1];
const stepDurations = [.72, .58, .81, .62, .70, .75, .59, .82];
const cruiseDuration = stepDurations.reduce((sum, sec) => sum + sec, 0);
export const CLASSIC_FIGURE_CHANNELS = 72;
const smooth = (t) => t * t * (3 - 2 * t);

function curveWindow(group, phase) {
    const index = Math.min(group.length - 1, Math.floor(phase * group.length));
    return { score: group[index], phase: phase * group.length - index };
}

function steadyWindow(actorId, elapsedSec) {
    let seed = 0;
    for (let i = 0; i < actorId.length; i++) seed = (seed * 31 + actorId.charCodeAt(i)) >>> 0;
    let now = (elapsedSec + (seed % 97) * .035) % cruiseDuration;
    for (let i = 0; i < ambient.length; i++) {
        if (now < stepDurations[i] || i === ambient.length - 1) {
            return { score: ambient[i], phase: now / stepDurations[i] };
        }
        now -= stepDurations[i];
    }
    return null;
}

// Only the original, continuous, adjacent land route may supply cues. The
// owner check is evaluated on every frame, including when a paused save updates.
export function classicFigureRoute(item, humanFactionId, territories, campaignMap, reduced, specialized) {
    const m = item.mission;
    const route = m?.metadata?.routeTerritoryIds;
    if (reduced || specialized || typeof humanFactionId !== 'string' || !humanFactionId.trim()
        || typeof item.id !== 'string' || !item.id || typeof m?.id !== 'string' || !m.id
        || item.isPioneer || item.anchor.isFrontline || !item.anchor.isMoving
        || item.factionId !== humanFactionId || m?.factionId !== humanFactionId
        || m.type !== 'MOVE_TO_TERRITORY' || m.status !== 'running'
        || !Array.isArray(m.assignedEntityIds) || !m.assignedEntityIds.includes(item.id)
        || !Array.isArray(route) || route.length < 2
        || new Set(route).size !== route.length || route.at(-1) !== m.targetTerritoryId
        || !Array.isArray(m.sourceTerritoryIds) || !m.sourceTerritoryIds.includes(route[0]) || item.anchor.territoryId !== route[0]
        || !Number.isFinite(m.progress) || m.progress < .05 || m.progress >= .95
        || !Number.isFinite(m.metadata.durationMs) || m.metadata.durationMs < 1) return null;

    const points = [];
    const lengths = [];
    let total = 0;
    for (let i = 0; i < route.length; i++) {
        const id = route[i];
        const rect = campaignMap?.regionsById?.[id];
        if (!id || !rect || territories?.[id]?.owner !== humanFactionId
            || !Number.isFinite(rect.planeX) || !Number.isFinite(rect.planeY)) return null;
        if (i > 0) {
            const adjacent = campaignMap.adjacencyById?.[route[i - 1]];
            if (!Array.isArray(adjacent) || !adjacent.includes(id)) return null;
            const from = points[i - 1];
            const dx = rect.planeX - from.planeX, dz = rect.planeY - from.planeY;
            const length = Math.hypot(dx, dz);
            if (length < 1e-5) return null;
            lengths.push({ length, dx, dz });
            total += length;
        }
        points.push(rect);
    }
    return { points, lengths, total };
}

function waypointWindow(route, progress, anchor) {
    let lengthSoFar = 0;
    for (let i = 1; i < route.points.length - 1; i++) {
        const previous = route.lengths[i - 1], next = route.lengths[i];
        lengthSoFar += previous.length;
        const ax = previous.dx / previous.length, az = previous.dz / previous.length;
        const bx = next.dx / next.length, bz = next.dz / next.length;
        if (ax * bx + az * bz > .87) continue;
        const center = lengthSoFar / route.total;
        const half = Math.min(.14, previous.length / route.total * .39, next.length / route.total * .39);
        const p = (progress - center + half) / (2 * half);
        const at = route.points[i];
        // Hex detours may genuinely bypass a strategic corner. Never label a
        // distant walk as a bend just because the strategic points form one.
        if (p >= 0 && p < 1 && Math.hypot(anchor.planeX - at.planeX, anchor.planeY - at.planeY)
            <= Math.max(previous.length, next.length) * .48) {
            return { ...curveWindow(corner, p), reflected: az * bx - ax * bz < 0 };
        }
    }
    return null;
}

export function sampleClassicFigureTravel(cursor, item, route, moving, paused, yawRate) {
    const m = item.mission;
    if (!route || !m) { cursor.sample = null; return null; }
    if (paused) return cursor.sample?.missionId === m.id && cursor.sample.progress === m.progress ? cursor.sample : null;
    if (!moving) { cursor.sample = null; return null; }
    const progress = m.progress;
    const window = (progress < .222)
        ? curveWindow(departure, (progress - .05) / .172)
        : (progress >= .76)
            ? curveWindow(arrival, (progress - .76) / .19)
            : (waypointWindow(route, progress, item.anchor)
                ?? (Math.abs(yawRate ?? 0) < .64 ? steadyWindow(item.id, progress * m.metadata.durationMs / 1000) : null));
    // A hex detour can briefly turn the displayed group the other way than its
    // strategic waypoint suggests. Keep the old display in that interval rather
    // than playing a confident accent against a measured turn.
    const oppositeLocalTurn = window?.score.cue === 'bend' && Number.isFinite(yawRate)
        && (window.reflected ? -yawRate : yawRate) < -.32;
    if (!window || oppositeLocalTurn || window.phase <= 1e-4 || window.phase >= .9999) {
        cursor.sample = null;
        return null;
    }

    const body = cursor.body ??= new Float32Array(CLASSIC_FIGURE_CHANNELS);
    body.fill(0);
    let k = 0;
    while (k < 3 && window.phase >= beats[k + 1]) k++;
    const u = smooth((window.phase - beats[k]) / (beats[k + 1] - beats[k]));
    for (const [part, channel, v1, v2, v3] of window.score.tracks) {
        const a = k === 0 ? 0 : k === 1 ? v1 : k === 2 ? v2 : v3;
        const b = k === 0 ? v1 : k === 1 ? v2 : k === 2 ? v3 : 0;
        const index = window.reflected ? oppositePart[part] : part;
        body[index * 6 + channel] = (a + (b - a) * u) * (window.reflected ? oppositeAxis[channel] : 1);
    }
    return cursor.sample = { ...window, body, missionId: m.id, progress };
}
