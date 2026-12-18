/**
 * @file aiUtilityScoring.js
 * @description Utility AI 的评分原语：响应曲线、加权求和、迟滞选择。
 *
 * 为什么需要它：
 * 旧实现是 `selectSupplyIntent || selectAssaultIntent || selectBuildIntent || ...`
 * 这样的固定优先级链，配合硬编码分数（如 `score: 82`）。后果是：
 *   - 不会权衡：只要存在弹药短缺就永远先运补给，哪怕首都被围攻；
 *   - 无法体现性格：四种指挥官在本地规则下行为完全一致；
 *   - 容易摇摆：每轮独立评分，没有跨回合承诺。
 *
 * Utility AI 把"该做什么"转成对每个候选意图的连续打分，再取最高分。
 * "智慧"来自多个考虑因素的交互，而不是人写死的分支。
 */

/**
 * 线性响应曲线：输入低于 min 得 0，高于 max 得 1，中间线性插值。
 */
export function linearCurve(value, min, max) {
    const numericValue = Number(value) || 0;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
        return 0;
    }

    return clamp01((numericValue - min) / (max - min));
}

/**
 * 反比（递减）曲线：输入越接近或超过 threshold 越趋近 0，
 * 用于"越短缺越紧急"之外的反向场景，例如"库存越充足越不需要补给"。
 */
export function inverseCurve(value, threshold) {
    const numericValue = Math.max(0, Number(value) || 0);
    const numericThreshold = Number(threshold) || 0;
    if (numericThreshold <= 0) {
        return numericValue <= 0 ? 1 : 0;
    }

    return clamp01(1 - numericValue / numericThreshold);
}

/**
 * 逻辑斯蒂曲线：平滑的 S 形过渡，适合"过某个临界点后急速上升"的量，
 * 例如兵力优势从持平转为压倒性时的进攻意愿。
 */
export function logisticCurve(value, midpoint, steepness = 6) {
    const numericValue = Number(value) || 0;
    const numericMidpoint = Number(midpoint) || 0;
    const k = Number(steepness) || 6;
    return clamp01(1 / (1 + Math.exp(-k * (numericValue - numericMidpoint))));
}

/**
 * 阈值阶跃：低于 threshold 为 0，否则为 1。带软边以保留一点连续性，
 * 用于"必须先满足某条件"的硬性考虑因素。
 */
export function stepCurve(value, threshold, softness = 0.05) {
    const numericValue = Number(value) || 0;
    const numericThreshold = Number(threshold) || 0;
    const edge = Math.max(1e-6, Number(softness) || 0.05);
    return clamp01((numericValue - (numericThreshold - edge)) / (2 * edge));
}

/**
 * 加权几何平均。相比算术平均，几何平均会惩罚任一维度过低的情况，
 * 因此"样样都还行"优于"某项极佳但另一项归零"——更接近真实战略判断。
 */
export function weightedGeometricMean(weightedValues = []) {
    const usable = weightedValues.filter((item) => (
        Number.isFinite(item?.value)
        && Number.isFinite(item?.weight)
        && item.weight > 0
    ));
    if (usable.length === 0) {
        return 0;
    }

    const totalWeight = usable.reduce((sum, item) => sum + item.weight, 0);
    if (totalWeight <= 0) {
        return 0;
    }

    // 加小量避免 log(0)；结果仍在 [0,1] 区间内。
    const epsilon = 1e-4;
    const weightedLogSum = usable.reduce((sum, item) => (
        sum + item.weight * Math.log(clamp01(item.value) + epsilon)
    ), 0);

    return clamp01(Math.exp(weightedLogSum / totalWeight));
}

/**
 * 组合多个考虑因素的效用得分。
 *
 * @param {Array<{name:string, value:number, weight?:number, personalityKey?:string}>} considerations
 * @param {object} personality 性格权重档（来自 aiPersonalityProfiles）
 * @param {object} [options]
 * @param {'geometric'|'arithmetic'} [options.mode] 组合方式，默认几何平均
 * @returns {{score:number, breakdown:Array<{name:string, raw:number, weighted:number, weight:number}>}}
 */
export function scoreConsiderations(considerations = [], personality = {}, options = {}) {
    const mode = options.mode === 'arithmetic' ? 'arithmetic' : 'geometric';
    const breakdown = considerations
        .filter((item) => item && Number.isFinite(item.value))
        .map((item) => {
            const personalityWeight = item.personalityKey
                ? clampNumber(personality[item.personalityKey], 0.2, 2.5, 1)
                : 1;
            const baseWeight = clampNumber(item.weight, 0, 10, 1);
            const weight = baseWeight * personalityWeight;
            return {
                name: item.name,
                // 性格改变的是权重而非原始观测值，便于调试时区分"看到了什么"与"在意多少"。
                personalityWeight,
                raw: clamp01(item.value),
                weight,
                weighted: clamp01(item.value) * weight,
            };
        });

    if (breakdown.length === 0) {
        return { breakdown, score: 0 };
    }

    // breakdown 用的是 raw/weight 字段，需转成 weightedGeometricMean 期望的 value/weight。
    const geometricInput = breakdown.map((item) => ({ value: item.raw, weight: item.weight }));
    const score = mode === 'arithmetic'
        ? clamp01(
            breakdown.reduce((sum, item) => sum + item.weighted, 0)
            / Math.max(1e-6, breakdown.reduce((sum, item) => sum + item.weight, 0)),
        )
        : weightedGeometricMean(geometricInput);

    return { breakdown, score };
}

/**
 * 带迟滞的候选选择。
 *
 * 单纯取最高分会让势力在分数接近时反复横跳。这里要求挑战者必须
 * 领先当前承诺超过 `switchMargin` 才允许切换，产生"承诺感"。
 *
 * @param {Array<{id:string, score:number}>} scoredCandidates
 * @param {string|null} currentCommitmentId 当前承诺的候选 id
 * @param {number} switchMargin 切换所需的最小领先幅度
 */
export function selectWithHysteresis(scoredCandidates = [], currentCommitmentId = null, switchMargin = 0.08) {
    const ranked = scoredCandidates
        .filter((item) => item && Number.isFinite(item.score))
        .sort((left, right) => right.score - left.score || String(left.id).localeCompare(String(right.id)));

    const best = ranked[0] ?? null;
    if (!best) {
        return { selected: null, switched: false };
    }

    if (!currentCommitmentId) {
        return { selected: best, switched: true };
    }

    const incumbent = ranked.find((item) => item.id === currentCommitmentId);
    if (!incumbent) {
        return { selected: best, switched: true };
    }

    const margin = clampNumber(switchMargin, 0, 1, 0.08);
    if (best.id === incumbent.id || best.score <= incumbent.score + margin) {
        return { selected: incumbent, switched: false };
    }

    return { selected: best, switched: true };
}

export function clamp01(value) {
    return clampNumber(value, 0, 1, 0);
}

export function clampNumber(value, min, max, fallback = 0) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
        return fallback;
    }

    return Math.max(min, Math.min(max, numeric));
}
