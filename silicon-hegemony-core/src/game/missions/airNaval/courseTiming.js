export function timeCourse(legs, { cruise, turningSpeed, acceleration, braking }, initialSpeed = 0) {
    const limits = legs.map(({ curvature }) => curvature ? turningSpeed : cruise);
    if (legs.length === 0 || initialSpeed > limits[0] + 1e-4) return null;
    const junctions = [initialSpeed, ...limits.slice(1).map((speed, i) => Math.min(limits[i], speed)), 0];
    for (let i = 0; i < legs.length; i += 1) {
        junctions[i + 1] = Math.min(junctions[i + 1], Math.sqrt(junctions[i] ** 2 + 2 * acceleration * legs[i].length));
    }
    for (let i = legs.length - 1; i >= 0; i -= 1) {
        junctions[i] = Math.min(junctions[i], Math.sqrt(junctions[i + 1] ** 2 + 2 * braking * legs[i].length));
    }
    if (initialSpeed - junctions[0] > 1e-4) return null;
    let totalSec = 0, totalMetres = 0, totalTurn = 0;
    const schedule = legs.map((leg, i) => {
        const startSpeed = junctions[i], endSpeed = junctions[i + 1];
        const peak = Math.min(limits[i], Math.sqrt((2 * leg.length * acceleration * braking
            + braking * startSpeed ** 2 + acceleration * endSpeed ** 2) / (acceleration + braking)));
        const accelerateSec = Math.max(0, (peak - startSpeed) / acceleration);
        const brakeSec = Math.max(0, (peak - endSpeed) / braking);
        const accelerateMetres = (startSpeed + peak) * accelerateSec * 0.5;
        const cruiseMetres = Math.max(0, leg.length - accelerateMetres - (endSpeed + peak) * brakeSec * 0.5);
        const cruiseSec = cruiseMetres / peak;
        const durationSec = accelerateSec + cruiseSec + brakeSec;
        const timedLeg = { ...leg, startSec: totalSec, startMetres: totalMetres, startTurn: totalTurn,
            durationSec, startSpeed, endSpeed, peak, accelerateSec, accelerateMetres, cruiseSec };
        totalSec += durationSec;
        totalMetres += leg.length;
        totalTurn += leg.length * leg.curvature;
        return timedLeg;
    });
    return { legs: schedule, totalSec, totalMetres, acceleration, braking };
}

export function sampleCourseTime(course, elapsedSec) {
    const time = Math.max(0, Math.min(course.totalSec, elapsedSec));
    if (time >= course.totalSec) {
        const last = course.legs.at(-1);
        return { leg: last, along: last.length, speed: last.endSpeed };
    }
    const leg = course.legs.find(({ startSec, durationSec }) => time < startSec + durationSec) ?? course.legs.at(-1);
    const local = time - leg.startSec;
    if (local < leg.accelerateSec) {
        return { leg, along: leg.startSpeed * local + 0.5 * course.acceleration * local ** 2,
            speed: leg.startSpeed + course.acceleration * local };
    }
    const cruiseTime = local - leg.accelerateSec;
    if (cruiseTime < leg.cruiseSec) {
        return { leg, along: leg.accelerateMetres + leg.peak * cruiseTime, speed: leg.peak };
    }
    const remaining = Math.max(0, leg.durationSec - local);
    return { leg, along: leg.length - leg.endSpeed * remaining - 0.5 * course.braking * remaining ** 2,
        speed: leg.endSpeed + course.braking * remaining };
}
