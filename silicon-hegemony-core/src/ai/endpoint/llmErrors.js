const PARTIAL_PREVIEW_MAX_LENGTH = 400;

export const LLM_ERROR_CODES = {
    transport: 'TRANSPORT_ERROR',
    timeout: 'UPSTREAM_TIMEOUT',
    streamInterrupted: 'UPSTREAM_STREAM_INTERRUPTED',
    emptyResponse: 'EMPTY_RESPONSE',
    invalidOutput: 'INVALID_OUTPUT',
    missingFinalContent: 'MISSING_FINAL_CONTENT',
};

const ERROR_CODE_ALIASES = Object.freeze({
    transport: LLM_ERROR_CODES.transport,
    transport_error: LLM_ERROR_CODES.transport,
    network_error: LLM_ERROR_CODES.transport,
    timeout: LLM_ERROR_CODES.timeout,
    upstream_timeout: LLM_ERROR_CODES.timeout,
    request_timeout: LLM_ERROR_CODES.timeout,
    deadline_exceeded: LLM_ERROR_CODES.timeout,
    stream_interrupted: LLM_ERROR_CODES.streamInterrupted,
    upstream_stream_interrupted: LLM_ERROR_CODES.streamInterrupted,
    stream_error: LLM_ERROR_CODES.streamInterrupted,
    empty_response: LLM_ERROR_CODES.emptyResponse,
    invalid_output: LLM_ERROR_CODES.invalidOutput,
    missing_final_content: LLM_ERROR_CODES.missingFinalContent,
});

export function normalizeLlmErrorCode(rawCode) {
    if (typeof rawCode !== 'string') {
        return null;
    }
    const clean = rawCode.trim();
    if (!clean) {
        return null;
    }
    const alias = ERROR_CODE_ALIASES[clean.toLowerCase()];
    return alias || clean;
}

export function createLlmError(message, code, extra = {}) {
    const error = new Error(message);
    error.code = normalizeLlmErrorCode(code) || code;
    Object.assign(error, extra);
    return error;
}

export function createTransportError(message, extra = {}) {
    const { code, ...details } = extra;
    const normalizedCode = normalizeLlmErrorCode(code);
    const text = `${message || ''}`;
    const timedOut = normalizedCode === LLM_ERROR_CODES.timeout
        || details.status === 408
        || details.status === 504
        || details.status === 524
        || /\b(?:timed?\s*-?\s*out|time\s*-?\s*out|deadline exceeded|ETIMEDOUT)\b|请求超时|流式响应超时|上游响应超时/i.test(text);
    const streamDropped = !timedOut && (
        normalizedCode === LLM_ERROR_CODES.streamInterrupted
        || /上游流式连接中断|流式连接中断|代理流中断|stream[_\s-]?interrupted|body stream|UND_ERR_SOCKET/i.test(text)
    );
    const type = timedOut
        ? LLM_ERROR_CODES.timeout
        : streamDropped
            ? LLM_ERROR_CODES.streamInterrupted
            : LLM_ERROR_CODES.transport;
    return createLlmError(message, type, details);
}

export function createTimeoutError(message = 'AI 请求超时，已达到本次决策的等待上限。') {
    return createTransportError(message, { code: LLM_ERROR_CODES.timeout });
}

export function isUpstreamLatencyError(error) {
    const code = normalizeLlmErrorCode(error?.code);
    return code === LLM_ERROR_CODES.timeout || code === LLM_ERROR_CODES.streamInterrupted;
}

export function limitPreview(text) {
    const normalizedText = `${text || ''}`.trim();
    if (!normalizedText) {
        return '';
    }

    return normalizedText.length > PARTIAL_PREVIEW_MAX_LENGTH
        ? `${normalizedText.slice(0, PARTIAL_PREVIEW_MAX_LENGTH)}...`
        : normalizedText;
}

export function formatTransportError(error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        return '请求超时。模型响应时间超过当前等待上限。';
    }

    const message = `${error?.message || ''}`;
    if (
        message.includes('Failed to fetch')
        || message.includes('network error')
        || message.includes('NetworkError')
        || message.includes('Load failed')
    ) {
        return '网络请求失败。浏览器直连目标接口失败（可能是 CORS 限制、网络波动或端点不可达）。';
    }

    return message || '请求失败。';
}

export function formatProviderError(providerLabel, error) {
    const message = error?.message || '请求失败。';
    const code = normalizeLlmErrorCode(error?.code);

    if (code === LLM_ERROR_CODES.transport || isUpstreamLatencyError(error)) {
        return `与 ${providerLabel} 通信失败: ${message}`;
    }

    if (
        code === LLM_ERROR_CODES.emptyResponse
        || code === LLM_ERROR_CODES.invalidOutput
        || code === LLM_ERROR_CODES.missingFinalContent
    ) {
        return `${providerLabel} 已返回响应，但结果不可用: ${message}`;
    }

    return `${providerLabel} 请求处理失败: ${message}`;
}

const NON_RETRYABLE_CLIENT_ERROR_PATTERN = /invalid[_\s-]?api[_\s-]?key|authentication[_\s-]?error|unauthorized|permission[_\s-]?denied|forbidden|model[_\s-]?not[_\s-]?found|insufficient[_\s-]?quota|billing|context[_\s-]?length[_\s-]?exceeded|invalid[_\s-]?request[_\s-]?error|密钥无效|未授权|余额不足|无权访问|模型不存在/i;

const TRANSIENT_UPSTREAM_ERROR_PATTERN = /server[_\s-]?error|internal[_\s-]?error|overloaded|service[_\s-]?unavailable|rate[_\s-]?limit|too[_\s-]?many[_\s-]?requests|temporarily[_\s-]?unavailable|try[_\s-]?again|bad[_\s-]?gateway|busy|Failed to fetch|NetworkError|Load failed|socket hang up|terminated|繁忙|限流|过载|拥堵|请稍后重试|稍后再试|并发超限|系统异常|服务不可用/i;

export function isRetryableTransportError(error) {
    const code = normalizeLlmErrorCode(error?.code);
    if (code === LLM_ERROR_CODES.streamInterrupted || code === LLM_ERROR_CODES.timeout) {
        return true;
    }
    if (code !== LLM_ERROR_CODES.transport) {
        return false;
    }

    const status = Number(error?.status);
    if (status === 401 || status === 403 || status === 404) {
        return false;
    }
    if (status === 408 || status === 429 || (status >= 500 && status <= 599)) {
        return true;
    }

    const message = `${error?.message || ''}`;
    const upstreamCode = `${error?.upstreamCode || ''}`;
    const combined = `${upstreamCode} ${message}`;
    if (NON_RETRYABLE_CLIENT_ERROR_PATTERN.test(combined)) {
        return false;
    }
    if (error?.inStreamError === true && status !== 400 && status !== 422) {
        return true;
    }

    return (
        message.includes('请求超时')
        || message.includes('流式响应超时')
        || message.includes('网络请求失败')
        || message.includes('上游流式连接中断')
        || message.includes('流式连接中断')
        || message.includes('代理流中断')
        || message.includes('429')
        || message.includes('500')
        || message.includes('502')
        || message.includes('503')
        || message.includes('504')
        || message.includes('520')
        || message.includes('521')
        || message.includes('522')
        || message.includes('523')
        || message.includes('524')
        || message.includes('Gateway')
        || message.includes('ECONNRESET')
        || message.includes('ECONNABORTED')
        || message.includes('ETIMEDOUT')
        || message.includes('UND_ERR')
        || message.includes('ERR_HTTP2')
        || TRANSIENT_UPSTREAM_ERROR_PATTERN.test(combined)
    );
}

export function isDecisionOutputError(error) {
    const code = normalizeLlmErrorCode(error?.code);
    return (
        code === LLM_ERROR_CODES.missingFinalContent
        || code === LLM_ERROR_CODES.emptyResponse
        || code === LLM_ERROR_CODES.invalidOutput
    );
}

export function shouldRetryGenerationError(error) {
    return isDecisionOutputError(error) || isRetryableTransportError(error);
}

export function extractHttpErrorMessage(response, data, rawText) {
    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html') || /^\s*<!DOCTYPE html>/i.test(rawText || '');

    if (isHtml) {
        if ((rawText || '').includes('Gateway time-out') || response.status === 504 || response.status === 524) {
            return `上游服务返回 ${response.status} Gateway Timeout。更像是目标服务或其网关超时，不是浏览器 CORS 问题。`;
        }

        if (response.status === 404) {
            return '目标接口返回 404。请确认 Base URL 是否正确，OpenAI-compatible 通常应填写到 `/v1`。';
        }

        return `目标服务返回了 HTML 错误页（HTTP ${response.status}）。请检查接口地址和上游网关状态。`;
    }

    const baseMessage = data?.error?.message
        || (typeof data?.error === 'string' ? data.error : '')
        || data?.message
        || rawText
        || `HTTP ${response.status}`;

    const partialPreview = data?.error?.partialContentPreview;
    if (partialPreview) {
        return `${baseMessage}\n\n已收到的部分内容预览:\n${partialPreview}`;
    }

    return baseMessage;
}
