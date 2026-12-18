const PI = Math.PI;

export function trackLoopPose(travel, radius, centerY, rear, front) {
    const straight = front - rear;
    const arc = PI * radius;
    const perimeter = 2 * (straight + arc);
    let distance = ((travel % perimeter) + perimeter) % perimeter;
    if (distance < straight) return [centerY - radius, front - distance, 0];
    distance -= straight;
    if (distance < arc) {
        const angle = distance / radius;
        return [centerY - radius * Math.cos(angle), rear - radius * Math.sin(angle), angle];
    }
    distance -= arc;
    if (distance < straight) return [centerY + radius, rear + distance, PI];
    const angle = PI + (distance - straight) / radius;
    return [centerY - radius * Math.cos(angle), front - radius * Math.sin(angle), angle];
}

export const TRACK_LOOP_GLSL = /* glsl */ `
vec3 trackLoopPose(float travel, float radius, float centerY, float rear, float front) {
    const float PI_TRACK = 3.141592653589793;
    float straight = front - rear;
    float arc = PI_TRACK * radius;
    float distance = mod(travel, 2.0 * (straight + arc));
    if (distance < straight) return vec3(centerY - radius, front - distance, 0.0);
    distance -= straight;
    if (distance < arc) {
        float angle = distance / radius;
        return vec3(centerY - radius * cos(angle), rear - radius * sin(angle), angle);
    }
    distance -= arc;
    if (distance < straight) return vec3(centerY + radius, rear + distance, PI_TRACK);
    float angle = PI_TRACK + (distance - straight) / radius;
    return vec3(centerY - radius * cos(angle), front - radius * sin(angle), angle);
}
`;
