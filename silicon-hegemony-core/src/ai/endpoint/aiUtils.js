/**
 * @file aiUtils.js
 * @description 包含用于打包AI提示和清理AI响应的辅助函数。
 */

/**
 * 将由 promptGenerator 生成的复杂提示字符串打包成适合 OpenAI-compatible Chat API 的 messages 数组。
 * @param {string} prompt - 完整的游戏状态和指令提示。
 * @returns {Array<object>} OpenAI messages 数组。
 */
export function packPromptForOpenAI(prompt) {
    return [
        {
            role: 'system',
            content: 'You are a master strategist AI playing a grand strategy game. Your task is to analyze the provided game state and rules, and then output a valid JSON object representing your actions for the turn, strictly adhering to the requested format. Do not include any explanatory text outside of the JSON object.',
        },
        {
            role: 'user',
            content: prompt,
        },
    ];
}

function isValidJsonObjectString(candidate) {
    if (!candidate) return false;
    try {
        const parsed = JSON.parse(candidate);
        return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
    } catch {
        return false;
    }
}

/**
 * 在字符串中按引号/转义感知的方式提取所有顶层平衡 `{ ... }` JSON 对象候选片段。
 * 能避免推理标签 (<think>...</think>) 或说明文案干扰，也能正确处理字符串字段里出现的 `{` / `}`。
 * @param {string} text
 * @returns {string[]}
 */
function extractBalancedJsonObjectCandidates(text) {
    const candidates = [];
    let inString = false;
    let escaped = false;
    let depth = 0;
    let startIndex = -1;

    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                inString = false;
            }
            continue;
        }

        if (ch === '"') {
            inString = true;
            continue;
        }

        if (ch === '{') {
            if (depth === 0) {
                startIndex = i;
            }
            depth += 1;
        } else if (ch === '}' && depth > 0) {
            depth -= 1;
            if (depth === 0 && startIndex >= 0) {
                candidates.push(text.slice(startIndex, i + 1).trim());
                startIndex = -1;
            }
        }
    }

    return candidates;
}

/**
 * 从可能包含思考标签、说明文字或 Markdown 代码块的文本中提取纯 JSON 对象字符串。
 * @param {string} rawText - 从 LLM 返回的原始文本。
 * @returns {string} 清理后的 JSON 字符串。
 */
export function cleanAndExtractJson(rawText) {
    if (!rawText) {
        console.warn('[日志][aiUtils] 接收到空的原始文本进行清理。');
        return '';
    }

    // 剥离部分模型泄漏到 content 中的 <think>...</think> 推理块
    const stripped = `${rawText}`.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const source = stripped || `${rawText}`.trim();

    // 1. 优先匹配 Markdown 代码块（可能存在多个代码块，选取首个可解析为 JSON 对象的代码块）
    const fenceMatches = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)];
    for (const match of fenceMatches) {
        const block = match[1]?.trim();
        if (block && isValidJsonObjectString(block)) {
            return block;
        }
    }
    if (fenceMatches.length > 0 && fenceMatches[0][1]?.trim()) {
        const firstBlock = fenceMatches[0][1].trim();
        const nestedCandidates = extractBalancedJsonObjectCandidates(firstBlock);
        const validNested = nestedCandidates.find(isValidJsonObjectString);
        if (validNested) {
            return validNested;
        }
        return firstBlock;
    }

    // 2. 若整段本身就是合法 JSON 对象，直接返回
    if (source.startsWith('{') && source.endsWith('}') && isValidJsonObjectString(source)) {
        return source;
    }

    // 3. 括号配对扫描兜底（容忍 JSON 前后夹杂解释文字或多段花括号）
    const balancedCandidates = extractBalancedJsonObjectCandidates(source);
    const validBalanced = balancedCandidates
        .filter(isValidJsonObjectString)
        .sort((a, b) => b.length - a.length);
    if (validBalanced.length > 0) {
        return validBalanced[0];
    }

    // 4. 最终兜底：截取首尾 { ... } 子串
    const firstBrace = source.indexOf('{');
    const lastBrace = source.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
        return source.slice(firstBrace, lastBrace + 1).trim();
    }

    return source;
}
