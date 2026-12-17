const MODEL_DISCOVERY_TIMEOUT_MS = 12_000;

export async function sendModelList(res, url, headers) {
    const response = await fetch(url, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS),
    });
    if (!response.ok) {
        res.status(response.status).json({ error: { message: `GET /models · HTTP ${response.status}` } });
        return;
    }

    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.data)) {
        res.status(502).json({ error: { message: 'GET /models returned an invalid model list.' } });
        return;
    }

    const modelIds = data.data
        .map((model) => typeof model?.id === 'string' ? model.id.trim() : '')
        .filter(Boolean);
    res.status(200).json({ models: [...new Set(modelIds)].sort() });
}
