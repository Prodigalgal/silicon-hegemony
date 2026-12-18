import { EMPTY_FLOAT32_ARRAY } from './globeSettings.js';

export function areAnimationQueuesEqual(left = [], right = []) {
    if (left === right) {
        return true;
    }

    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
        return false;
    }

    for (let index = 0; index < left.length; index += 1) {
        const leftItem = left[index] || {};
        const rightItem = right[index] || {};
        if (
            leftItem.key !== rightItem.key
            || leftItem.type !== rightItem.type
            || leftItem.factionId !== rightItem.factionId
            || leftItem.from !== rightItem.from
            || leftItem.to !== rightItem.to
            || leftItem.target !== rightItem.target
            || leftItem.fromTerritoryId !== rightItem.fromTerritoryId
            || leftItem.toTerritoryId !== rightItem.toTerritoryId
            || leftItem.targetTerritoryId !== rightItem.targetTerritoryId
        ) {
            return false;
        }
    }

    return true;
}

export function buildAnimationQueueSignature(queue = []) {
    if (!Array.isArray(queue) || queue.length === 0) {
        return '';
    }

    return queue.map((item) => [
        item?.key ?? '',
        item?.type ?? '',
        item?.factionId ?? '',
        item?.from ?? item?.fromTerritoryId ?? '',
        item?.to ?? item?.target ?? item?.toTerritoryId ?? item?.targetTerritoryId ?? '',
        item?.durationMs ?? '',
    ].join(':')).join('|');
}

export function recordRenderReasons(debugState, nextInputs) {
    const previous = debugState.previous;
    if (!previous) {
        debugState.previous = nextInputs;
        return;
    }

    const reasons = Object.keys(nextInputs).filter((key) => previous[key] !== nextInputs[key]);
    debugState.lastReasons = reasons.length > 0 ? reasons : ['unknown'];
    debugState.previous = nextInputs;
    debugState.reasonCounts = {
        ...debugState.reasonCounts,
    };
    debugState.lastReasons.forEach((reason) => {
        debugState.reasonCounts[reason] = (debugState.reasonCounts[reason] || 0) + 1;
    });
}

export function buildInteractionBoundaryPositions(boundaryPositions, segmentStride = 1) {
    const stride = Math.max(1, Math.floor(segmentStride));
    if (!(boundaryPositions instanceof Float32Array) || stride <= 1) {
        return boundaryPositions || EMPTY_FLOAT32_ARRAY;
    }

    const segmentFloatLength = 6;
    const sourceSegmentCount = Math.floor(boundaryPositions.length / segmentFloatLength);
    const targetSegmentCount = Math.ceil(sourceSegmentCount / stride);
    const target = new Float32Array(targetSegmentCount * segmentFloatLength);
    let targetOffset = 0;

    for (let segmentIndex = 0; segmentIndex < sourceSegmentCount; segmentIndex += stride) {
        const sourceOffset = segmentIndex * segmentFloatLength;
        target.set(boundaryPositions.subarray(sourceOffset, sourceOffset + segmentFloatLength), targetOffset);
        targetOffset += segmentFloatLength;
    }

    return target;
}

export function resolveRenderedBoundaryVertexCount(boundaryPositions, segmentStride = 1) {
    if (!boundaryPositions?.length) {
        return null;
    }

    const stride = Math.max(1, Math.floor(segmentStride));
    if (stride <= 1) {
        return boundaryPositions.length / 3;
    }

    const sourceSegmentCount = Math.floor(boundaryPositions.length / 6);
    return Math.ceil(sourceSegmentCount / stride) * 2;
}
