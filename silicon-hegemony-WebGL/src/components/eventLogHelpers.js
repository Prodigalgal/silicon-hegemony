/**
 * 事件日志面板的纯逻辑。
 *
 * 抽出来是为了可测：面板本身是 JSX，Node 端单测不渲染组件
 * （项目既有约定见 setupScreenConfigHelpers.js）。
 */

/**
 * 日志摘要行显示的条目数。
 *
 * 结构化世界事件优先（新链路），否则退回传统 log 数组。
 * 与渲染逻辑保持一致：`shouldRenderStructuredEvents` 为真时只渲染结构化事件。
 *
 * @param {Array} worldEvents 结构化世界事件
 * @param {Array} log 传统日志条目
 * @returns {number}
 */
export function resolveEventLogCount(worldEvents, log) {
    const structured = Array.isArray(worldEvents) ? worldEvents : [];
    if (structured.length > 0) {
        return structured.length;
    }
    return Array.isArray(log) ? log.length : 0;
}

/**
 * 面板是否应显示"暂无事件"空态。
 *
 * 只有在既没有结构化事件、也没有传统日志时才为空 ——
 * 两类数据任一非空都必须走内容渲染，否则真实事件会被空态盖住。
 *
 * @param {Array} worldEvents 结构化世界事件
 * @param {Array} log 传统日志条目
 * @returns {boolean}
 */
export function shouldShowEventLogEmptyState(worldEvents, log) {
    return resolveEventLogCount(worldEvents, log) === 0;
}
