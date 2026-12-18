/**
 * @file gameStateDelta.js
 * @description 高性能联机增量状态 Diff/Patch 引擎：
 * - campaignMap 沿用未变更引用，沙盒地形和新建省份走普通增量
 * - 利用不可变引用相等短路（prev === next），跳过所有未变更领土/实体/势力子树
 * - 识别前置插入（log / worldEvents）与尾部追加（broadcastBubbles）列表，仅传新增项
 * - 应用补丁时保持未变更子树引用稳定，避免 Redux/React/WebGL 无谓重算
 */

const NO_CHANGE = Symbol('NO_CHANGE');
const MAX_DIFF_DEPTH = 7;
const MAX_ARRAY_SHIFT_SCAN = 32;

function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function deepEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
        return false;
    }
    if (Array.isArray(a)) {
        if (!Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i += 1) {
            if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
    }
    if (Array.isArray(b)) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i += 1) {
        const key = keysA[i];
        if (!Object.prototype.hasOwnProperty.call(b, key) || !deepEqual(a[key], b[key])) {
            return false;
        }
    }
    return true;
}

function isDeleteOp(patch) {
    return isPlainObject(patch) && patch.$del === true && Object.keys(patch).length === 1;
}

function isSetOp(patch) {
    return isPlainObject(patch) && Object.prototype.hasOwnProperty.call(patch, '$set') && Object.keys(patch).length === 1;
}

function isArrayOp(patch) {
    if (!isPlainObject(patch)) return false;
    if ((patch.$arr === 'prepend' || patch.$arr === 'append') && Array.isArray(patch.items)) {
        return true;
    }
    return patch.$arr === 'patch' && isPlainObject(patch.updates);
}

function diffArray(prevArr, nextArr) {
    if (prevArr === nextArr) return NO_CHANGE;
    if (prevArr.length === nextArr.length && deepEqual(prevArr, nextArr)) {
        return NO_CHANGE;
    }

    // 1. Prepend detection (e.g., log / worldEvents using unshift + maxLen trim)
    if (prevArr.length > 0 && nextArr.length > 0) {
        const maxShift = Math.min(nextArr.length - 1, MAX_ARRAY_SHIFT_SCAN);
        for (let k = 1; k <= maxShift; k += 1) {
            const overlap = nextArr.length - k;
            if (overlap <= 0 || overlap > prevArr.length) continue;
            if (!deepEqual(nextArr[k], prevArr[0])) continue;
            let matched = true;
            for (let i = 1; i < overlap; i += 1) {
                if (!deepEqual(nextArr[k + i], prevArr[i])) {
                    matched = false;
                    break;
                }
            }
            if (matched) {
                return {
                    $arr: 'prepend',
                    items: nextArr.slice(0, k),
                    maxLen: nextArr.length,
                };
            }
        }

        // 2. Append detection (grow without trim)
        if (nextArr.length > prevArr.length && nextArr.length - prevArr.length <= MAX_ARRAY_SHIFT_SCAN) {
            let prefixMatched = true;
            for (let i = 0; i < prevArr.length; i += 1) {
                if (!deepEqual(nextArr[i], prevArr[i])) {
                    prefixMatched = false;
                    break;
                }
            }
            if (prefixMatched) {
                return {
                    $arr: 'append',
                    items: nextArr.slice(prevArr.length),
                    maxLen: nextArr.length,
                };
            }
        }

        // 3. Sliding-window append detection (same length, shifted left by k)
        if (nextArr.length === prevArr.length) {
            const maxShiftAppend = Math.min(nextArr.length - 1, MAX_ARRAY_SHIFT_SCAN);
            for (let k = 1; k <= maxShiftAppend; k += 1) {
                const overlap = nextArr.length - k;
                if (!deepEqual(nextArr[0], prevArr[k])) continue;
                let matched = true;
                for (let i = 1; i < overlap; i += 1) {
                    if (!deepEqual(nextArr[i], prevArr[k + i])) {
                        matched = false;
                        break;
                    }
                }
                if (matched) {
                    return {
                        $arr: 'append',
                        items: nextArr.slice(overlap),
                        maxLen: nextArr.length,
                    };
                }
            }
        }
        // 4. Sparse in-place update detection (e.g., worldEvents dedupe bumping repeatCount / hotspots score update)
        if (nextArr.length === prevArr.length && nextArr.length >= 4) {
            const updates = {};
            let changedCount = 0;
            const maxSparseChanges = Math.max(2, Math.floor(nextArr.length * 0.35));
            for (let i = 0; i < nextArr.length; i += 1) {
                if (prevArr[i] === nextArr[i] || deepEqual(prevArr[i], nextArr[i])) continue;
                changedCount += 1;
                if (changedCount > maxSparseChanges) break;
                const elemDiff = diffValue(prevArr[i], nextArr[i], 2);
                updates[i] = elemDiff === NO_CHANGE ? { $set: nextArr[i] } : elemDiff;
            }
            if (changedCount > 0 && changedCount <= maxSparseChanges) {
                return {
                    $arr: 'patch',
                    len: nextArr.length,
                    updates,
                };
            }
        }
    }

    return { $set: nextArr };
}

function diffValue(prevVal, nextVal, depth) {
    if (Object.is(prevVal, nextVal)) {
        return NO_CHANGE;
    }
    if (nextVal === undefined) {
        return { $del: true };
    }
    if (prevVal === null || nextVal === null || typeof prevVal !== 'object' || typeof nextVal !== 'object') {
        if (nextVal !== null && typeof nextVal === 'object') {
            return { $set: nextVal };
        }
        return nextVal;
    }
    if (Array.isArray(prevVal) || Array.isArray(nextVal)) {
        if (Array.isArray(prevVal) && Array.isArray(nextVal)) {
            return diffArray(prevVal, nextVal);
        }
        return { $set: nextVal };
    }
    if (depth >= MAX_DIFF_DEPTH) {
        return deepEqual(prevVal, nextVal) ? NO_CHANGE : { $set: nextVal };
    }
    return diffObject(prevVal, nextVal, depth + 1);
}

function diffObject(prevObj, nextObj, depth) {
    if (prevObj === nextObj) {
        return NO_CHANGE;
    }
    const patch = {};
    let hasChanges = false;

    const nextKeys = Object.keys(nextObj);
    for (let i = 0; i < nextKeys.length; i += 1) {
        const key = nextKeys[i];
        const nextVal = nextObj[key];
        if (nextVal === undefined) {
            if (Object.prototype.hasOwnProperty.call(prevObj, key) && prevObj[key] !== undefined) {
                patch[key] = { $del: true };
                hasChanges = true;
            }
            continue;
        }
        if (!Object.prototype.hasOwnProperty.call(prevObj, key)) {
            patch[key] = (nextVal !== null && typeof nextVal === 'object') ? { $set: nextVal } : nextVal;
            hasChanges = true;
            continue;
        }
        const childDiff = diffValue(prevObj[key], nextVal, depth);
        if (childDiff !== NO_CHANGE) {
            patch[key] = childDiff;
            hasChanges = true;
        }
    }

    const prevKeys = Object.keys(prevObj);
    for (let i = 0; i < prevKeys.length; i += 1) {
        const key = prevKeys[i];
        if (!Object.prototype.hasOwnProperty.call(nextObj, key) && prevObj[key] !== undefined) {
            patch[key] = { $del: true };
            hasChanges = true;
        }
    }

    return hasChanges ? patch : NO_CHANGE;
}

/**
 * 计算两个游戏状态之间的紧凑增量补丁。
 * 若完全没有实质变化，返回 null。
 */
export function computeGameStateDelta(prevGame, nextGame) {
    if (!isPlainObject(prevGame) || !isPlainObject(nextGame)) {
        return null;
    }
    const result = diffObject(prevGame, nextGame, 0);
    return result === NO_CHANGE ? null : result;
}

function applyPatchValue(currentVal, patchVal) {
    if (isSetOp(patchVal)) {
        return patchVal.$set;
    }
    if (isArrayOp(patchVal)) {
        const baseArr = Array.isArray(currentVal) ? currentVal : [];
        if (patchVal.$arr === 'patch') {
            const nextArr = baseArr.slice(0, Number.isFinite(patchVal.len) ? patchVal.len : baseArr.length);
            const idxKeys = Object.keys(patchVal.updates);
            for (let i = 0; i < idxKeys.length; i += 1) {
                const idx = Number(idxKeys[i]);
                if (!Number.isInteger(idx) || idx < 0) continue;
                nextArr[idx] = applyPatchValue(nextArr[idx], patchVal.updates[idxKeys[i]]);
            }
            return nextArr;
        }
        const maxLen = Number.isFinite(patchVal.maxLen) ? Math.max(0, patchVal.maxLen) : null;
        if (patchVal.$arr === 'prepend') {
            const combined = [...patchVal.items, ...baseArr];
            return maxLen !== null ? combined.slice(0, maxLen) : combined;
        }
        const combined = [...baseArr, ...patchVal.items];
        return maxLen !== null ? combined.slice(Math.max(0, combined.length - maxLen)) : combined;
    }
    if (isPlainObject(patchVal)) {
        const baseObj = isPlainObject(currentVal) ? currentVal : {};
        return applyObjectPatch(baseObj, patchVal);
    }
    return patchVal;
}

function applyObjectPatch(currentObj, patchObj) {
    const keys = Object.keys(patchObj);
    if (keys.length === 0) {
        return currentObj;
    }
    let nextObj = null;
    for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        const patchVal = patchObj[key];
        if (isDeleteOp(patchVal)) {
            if (Object.prototype.hasOwnProperty.call(currentObj, key)) {
                if (!nextObj) nextObj = { ...currentObj };
                delete nextObj[key];
            }
            continue;
        }
        const prevChild = currentObj[key];
        const nextChild = applyPatchValue(prevChild, patchVal);
        if (!Object.is(prevChild, nextChild) || !Object.prototype.hasOwnProperty.call(currentObj, key)) {
            if (!nextObj) nextObj = { ...currentObj };
            nextObj[key] = nextChild;
        }
    }
    return nextObj || currentObj;
}

/**
 * 将单个增量补丁不可变地应用到当前游戏状态（保留静态 campaignMap 及所有未改动子树引用）。
 */
export function applyGameStateDelta(currentGame, delta) {
    if (!isPlainObject(currentGame) || !isPlainObject(delta)) {
        return currentGame;
    }
    return applyObjectPatch(currentGame, delta);
}

/**
 * 按顺序应用一批缺失增量帧（支持原始 delta 对象或 { delta } 帧包装）。
 */
export function applyGameStateDeltas(currentGame, deltaFrames = []) {
    if (!isPlainObject(currentGame) || !Array.isArray(deltaFrames) || deltaFrames.length === 0) {
        return currentGame;
    }
    let state = currentGame;
    for (let i = 0; i < deltaFrames.length; i += 1) {
        const entry = deltaFrames[i];
        const patch = entry && isPlainObject(entry.delta) ? entry.delta : entry;
        if (isPlainObject(patch)) {
            state = applyObjectPatch(state, patch);
        }
    }
    return state;
}

/**
 * 剥离静态 campaignMap，用于轻量化持久化检查点快照。
 */
export function stripCampaignMapForCheckpoint(game) {
    if (!isPlainObject(game)) return game;
    if (!Object.prototype.hasOwnProperty.call(game, 'campaignMap')) return game;
    const copy = { ...game };
    delete copy.campaignMap;
    return copy;
}
