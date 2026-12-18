export function createInitialPerformanceMetrics() {
    return {
        averageFrameGapMs: 0,
        fps: 0,
        frameCount: 0,
        longTaskCount: 0,
        longTaskTotalMs: 0,
        longestLongTaskMs: 0,
        maxFrameGapMs: 0,
        rendererInfo: createInitialRendererInfoMetrics(),
    };
}

export function createInitialRendererInfoMetrics() {
    return {
        drawCalls: 0,
        geometries: 0,
        lines: 0,
        points: 0,
        programs: 0,
        textures: 0,
        triangles: 0,
    };
}

export function sampleRendererInfoMetrics(rendererInfo = {}) {
    const renderInfo = rendererInfo.render || rendererInfo;
    const memoryInfo = rendererInfo.memory || rendererInfo;
    return {
        drawCalls: normalizeMetricNumber(renderInfo.calls ?? rendererInfo.drawCalls),
        geometries: normalizeMetricNumber(memoryInfo.geometries ?? rendererInfo.geometries),
        lines: normalizeMetricNumber(renderInfo.lines ?? rendererInfo.lines),
        points: normalizeMetricNumber(renderInfo.points ?? rendererInfo.points),
        programs: Array.isArray(rendererInfo.programs)
            ? rendererInfo.programs.length
            : normalizeMetricNumber(rendererInfo.programs),
        textures: normalizeMetricNumber(memoryInfo.textures ?? rendererInfo.textures),
        triangles: normalizeMetricNumber(renderInfo.triangles ?? rendererInfo.triangles),
    };
}

export function normalizeMetricNumber(value) {
    return Number.isFinite(value) ? value : 0;
}

export function createInitialLongTaskStats() {
    return {
        count: 0,
        totalMs: 0,
        longestMs: 0,
    };
}

export function roundMetric(value) {
    return Math.round((Number.isFinite(value) ? value : 0) * 10) / 10;
}

export function formatMetric(value) {
    return Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '-';
}
