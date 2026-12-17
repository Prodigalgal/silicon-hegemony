import React, { useState } from 'react';
import { useDispatch } from 'react-redux';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    FormControl,
    IconButton,
    InputAdornment,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import KeyIcon from '@mui/icons-material/Key';
import RefreshIcon from '@mui/icons-material/Refresh';
import CodeIcon from '@mui/icons-material/Code';
import AiModelField from './AiModelField.jsx';
import { canUseAiEndpoint, getAiSetupIssue } from '@silicon-hegemony/core/services/aiModelDiscovery.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { testAIConnection } from '@silicon-hegemony/core/ai/endpoint';
import {
    AI_EXECUTION_MODES,
    DEFAULT_AI_REASONING_EFFORT,
    DEFAULT_AI_TIMEOUT_SEC,
    MAX_AI_TIMEOUT_SEC,
    MIN_AI_TIMEOUT_SEC,
    allowsServerDefaultCredential,
    hasExplicitAiCredential,
    getProviderById,
    normalizeAiConfig,
} from '@silicon-hegemony/core/services/aiProviders.js';
import {
    buildMcpClientConfigJson,
    createMcpTokenSession,
    getPublicMcpEndpointUrl,
    rotateMcpFactionToken,
} from '@silicon-hegemony/core/services/mcpFactionBridge.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

const REASONING_EFFORT_OPTIONS = Object.freeze([
    { value: 'max', labelZh: '极限深度 (max)', labelEn: 'Max (max)' },
    { value: 'xhigh', labelZh: '超高深度 (xhigh · 默认)', labelEn: 'Extra High (xhigh · Default)' },
    { value: 'high', labelZh: '高强度 (high)', labelEn: 'High (high)' },
    { value: 'medium', labelZh: '中等强度 (medium)', labelEn: 'Medium (medium)' },
    { value: 'low', labelZh: '轻度思考 (low)', labelEn: 'Low (low)' },
    { value: 'off', labelZh: '关闭思考 (off · 最快)', labelEn: 'Off (Fastest)' },
]);

export default function AiEngineStep({
    factionsConfig,
    onConfigChange,
    onBatchConfigPatch,
    onApplyAiConfigToAll,
    hasServerDefaultKey = false,
}) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const aiFactions = Object.entries(factionsConfig).filter(([, config]) => !config.isHuman);
    const [testingById, setTestingById] = useState({});
    const [testResultById, setTestResultById] = useState({});
    const [showKeyById, setShowKeyById] = useState({});
    const [mintingById, setMintingById] = useState({});
    const [mintingAll, setMintingAll] = useState(false);

    if (aiFactions.length === 0) {
        return (
            <Box className="game-command-module" sx={{ textAlign: 'center', py: 4 }}>
                <Typography color="text.secondary">{t('setup.noAiFactions')}</Typography>
            </Box>
        );
    }

    const findSharedBridgeCreds = () => {
        for (const [, cfg] of aiFactions) {
            if (cfg?.mcpBridgeId && cfg?.mcpBridgeSecret) {
                return { bridgeId: cfg.mcpBridgeId, bridgeSecret: cfg.mcpBridgeSecret };
            }
        }
        return { bridgeId: '', bridgeSecret: '' };
    };

    const copyText = (text, label) => {
        if (!text) return;
        navigator.clipboard?.writeText(text)
            .then(() => dispatch(showSnackbar({
                message: language === 'en' ? `Copied ${label}` : `已复制${label}`,
                severity: 'success',
            })))
            .catch(() => dispatch(showSnackbar({
                message: language === 'en' ? 'Clipboard unavailable; copy manually.' : '剪贴板不可用，请手动选择复制。',
                severity: 'warning',
            })));
    };

    const handleMintFactionMcpToken = async (id, { rotate = false } = {}) => {
        const rawConfig = factionsConfig[id] || {};
        const name = rawConfig.name || id;
        setMintingById((prev) => ({ ...prev, [id]: true }));
        try {
            const shared = findSharedBridgeCreds();
            let session;
            if (rotate && rawConfig.mcpBridgeId && rawConfig.mcpBridgeSecret) {
                session = await rotateMcpFactionToken({
                    bridgeId: rawConfig.mcpBridgeId,
                    bridgeSecret: rawConfig.mcpBridgeSecret,
                    factionId: id,
                    factionName: name,
                });
            } else {
                session = await createMcpTokenSession({
                    factions: [{ factionId: id, factionName: name }],
                    bridgeId: rawConfig.mcpBridgeId || shared.bridgeId,
                    bridgeSecret: rawConfig.mcpBridgeSecret || shared.bridgeSecret,
                    matchLabel: 'Silicon Hegemony Setup',
                });
            }
            const issued = session.tokensByFactionId?.[id];
            if (!issued?.token) {
                throw new Error('后端未返回有效的临时 MCP Token。');
            }
            onConfigChange(id, {
                ...rawConfig,
                aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
                llmEnabled: false,
                mcpBridgeId: session.bridgeId,
                mcpBridgeSecret: session.bridgeSecret,
                mcpToken: issued.token,
                mcpExpiresAtMs: session.expiresAtMs || 0,
            });
            dispatch(showSnackbar({
                message: language === 'en'
                    ? `Temporary MCP token generated for ${name}`
                    : `已为 ${name} 生成独立临时 MCP Token`,
                severity: 'success',
            }));
        } catch (err) {
            dispatch(showSnackbar({
                message: err?.message || '生成临时 MCP Token 失败',
                severity: 'error',
            }));
        } finally {
            setMintingById((prev) => ({ ...prev, [id]: false }));
        }
    };

    const handleMintAllMcpTokens = async () => {
        setMintingAll(true);
        try {
            const shared = findSharedBridgeCreds();
            const session = await createMcpTokenSession({
                factions: aiFactions.map(([id, cfg]) => ({
                    factionId: id,
                    factionName: cfg?.name || id,
                })),
                bridgeId: shared.bridgeId,
                bridgeSecret: shared.bridgeSecret,
                matchLabel: 'Silicon Hegemony Setup',
            });
            const patchesById = {};
            aiFactions.forEach(([id]) => {
                const issued = session.tokensByFactionId?.[id];
                if (!issued?.token) return;
                patchesById[id] = {
                    aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
                    llmEnabled: false,
                    mcpBridgeId: session.bridgeId,
                    mcpBridgeSecret: session.bridgeSecret,
                    mcpToken: issued.token,
                    mcpExpiresAtMs: session.expiresAtMs || 0,
                };
            });
            if (typeof onBatchConfigPatch === 'function') {
                onBatchConfigPatch(patchesById);
            } else {
                Object.entries(patchesById).forEach(([id, patch]) => onConfigChange(id, patch));
            }
            dispatch(showSnackbar({
                message: language === 'en'
                    ? `Generated temporary MCP tokens for all ${aiFactions.length} AI factions!`
                    : `已为全部 ${aiFactions.length} 个 AI 势力切换 MCP 模式并生成各自独立的临时 Token！`,
                severity: 'success',
            }));
        } catch (err) {
            dispatch(showSnackbar({
                message: err?.message || '批量生成 MCP Token 失败',
                severity: 'error',
            }));
        } finally {
            setMintingAll(false);
        }
    };

    const handleModeSwitch = (id, nextMode) => {
        if (!nextMode) return;
        const rawConfig = factionsConfig[id] || {};
        onConfigChange(id, {
            ...rawConfig,
            aiExecutionMode: nextMode,
            llmEnabled: nextMode === AI_EXECUTION_MODES.LLM,
        });
    };

    const handleTestConnection = async (id) => {
        const rawConfig = factionsConfig[id] || {};
        const config = normalizeAiConfig(rawConfig);
        const provider = getProviderById();

        if (config.aiExecutionMode !== AI_EXECUTION_MODES.LLM) {
            dispatch(showSnackbar({ message: t('setup.localRulesActive', { name: config.name }), severity: 'info' }));
            return;
        }
        const issue = getAiSetupIssue(rawConfig, hasServerDefaultKey);
        if (issue) {
            dispatch(showSnackbar({ message: t(issue, { name: config.name, label: provider.apiKeyLabel }), severity: 'warning' }));
            return;
        }

        setTestingById((prev) => ({ ...prev, [id]: true }));
        setTestResultById((prev) => ({ ...prev, [id]: null }));
        try {
            const result = await testAIConnection(config);
            const successMessage = t('setup.connectionOk', {
                model: result.model,
                name: config.name,
                provider: result.providerLabel,
            });
            setTestResultById((prev) => ({
                ...prev,
                [id]: { severity: 'success', message: successMessage, detail: result.preview },
            }));
            dispatch(showSnackbar({ message: successMessage, severity: 'success' }));
        } catch (error) {
            setTestResultById((prev) => ({
                ...prev,
                [id]: { severity: 'error', message: error.message },
            }));
            dispatch(showSnackbar({ message: error.message, severity: 'error' }));
        } finally {
            setTestingById((prev) => ({ ...prev, [id]: false }));
        }
    };

    return (
        <Stack spacing={2}>
            <Alert
                severity="info"
                sx={{ py: 0.75 }}
                action={(
                    <Button
                        size="small"
                        variant="outlined"
                        color="info"
                        disabled={mintingAll}
                        startIcon={mintingAll ? <CircularProgress size={14} color="inherit" /> : <KeyIcon fontSize="small" />}
                        onClick={handleMintAllMcpTokens}
                        data-testid="setup-mint-all-mcp-btn"
                        sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}
                    >
                        {language === 'en' ? 'Batch Mint MCP Tokens' : '全部一键生成临时 MCP Token'}
                    </Button>
                )}
            >
                <Typography variant="caption" fontWeight={600} sx={{ display: 'block' }}>
                    {language === 'en'
                        ? `Configure each AI faction independently: connect an OpenAI-compatible API endpoint/key, generate a temporary MCP token for external AI agents (no API key required!), or use built-in Local Rules.`
                        : `每个 AI 势力均可自由选择驱动方式：① 填写 OpenAI-compatible 端点与 Key；② 免填 Key 生成临时 MCP Token 丢给外部 AI（Claude Code / Codex / Cursor / OpenClaw 等）直接接入指挥；③ 使用内置本地规则引擎。`}
                </Typography>
            </Alert>

            {aiFactions.map(([id, rawConfig]) => {
                const provider = getProviderById();
                const testResult = testResultById[id];
                const isTesting = Boolean(testingById[id]);
                const isMinting = Boolean(mintingById[id]);
                const normalizedConfig = normalizeAiConfig(rawConfig);
                const mode = normalizedConfig.aiExecutionMode;
                const llmEnabled = mode === AI_EXECUTION_MODES.LLM;
                const isMcpMode = mode === AI_EXECUTION_MODES.MCP_TOKEN;
                const hasCustomKey = hasExplicitAiCredential(rawConfig?.apiKey);
                const visibleApiKey = hasCustomKey ? `${rawConfig.apiKey}` : '';
                const showKey = Boolean(showKeyById[id]);
                const hasDefaultKeyForEndpoint = hasServerDefaultKey && allowsServerDefaultCredential(normalizedConfig.baseUrl);
                const keyMissing = llmEnabled && !canUseAiEndpoint(rawConfig, hasServerDefaultKey);
                const mcpToken = normalizedConfig.mcpToken || '';
                const mcpEndpointUrl = getPublicMcpEndpointUrl(mcpToken);
                const mcpClientJson = mcpToken
                    ? buildMcpClientConfigJson({
                        endpointUrl: getPublicMcpEndpointUrl(''),
                        token: mcpToken,
                        factionId: id,
                        factionName: normalizedConfig.name,
                    })
                    : '';

                return (
                    <Box key={id} className="sh-faction-card" sx={{ p: 2 }} data-testid={`ai-engine-card-${id}`}>
                        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                <Typography variant="subtitle1" fontWeight={800}>
                                    {t('setup.aiServiceTitle', { name: normalizedConfig.name })}
                                </Typography>
                                {llmEnabled && (
                                    <Chip
                                        size="small"
                                        color={hasCustomKey ? 'success' : (hasDefaultKeyForEndpoint ? 'info' : 'warning')}
                                        variant="outlined"
                                        label={
                                            hasCustomKey
                                                ? (language === 'en' ? 'Custom Key Ready' : '已配置密钥')
                                                : (hasDefaultKeyForEndpoint
                                                    ? (language === 'en' ? 'Server Default Key' : '服务端默认密钥')
                                                    : (language === 'en' ? 'API Key Required' : '需填写 API Key'))
                                        }
                                    />
                                )}
                                {isMcpMode && (
                                    <Chip
                                        size="small"
                                        color={mcpToken ? 'success' : 'secondary'}
                                        label={
                                            mcpToken
                                                ? (language === 'en' ? 'MCP Token Ready' : '临时 MCP Token 已就绪')
                                                : (language === 'en' ? 'MCP Mode (Auto-mint on Launch)' : 'MCP 外部托管（待生成或开局自动签发）')
                                        }
                                    />
                                )}
                                {mode === AI_EXECUTION_MODES.LOCAL_RULES && (
                                    <Chip
                                        size="small"
                                        color="success"
                                        variant="outlined"
                                        label={t('setup.localRulesMode')}
                                    />
                                )}
                            </Stack>

                            <ToggleButtonGroup
                                size="small"
                                exclusive
                                value={mode}
                                onChange={(_, val) => handleModeSwitch(id, val)}
                                aria-label="AI Execution Mode"
                                data-testid={`ai-mode-toggle-${id}`}
                            >
                                <ToggleButton value={AI_EXECUTION_MODES.LLM} sx={{ px: 1.25, py: 0.35, fontSize: '0.72rem', fontWeight: 700 }}>
                                    {language === 'en' ? 'API Endpoint' : '填写 API 端点'}
                                </ToggleButton>
                                <ToggleButton value={AI_EXECUTION_MODES.MCP_TOKEN} sx={{ px: 1.25, py: 0.35, fontSize: '0.72rem', fontWeight: 700 }}>
                                    {language === 'en' ? 'Temp MCP Token' : '临时 MCP Token'}
                                </ToggleButton>
                                <ToggleButton value={AI_EXECUTION_MODES.LOCAL_RULES} sx={{ px: 1.25, py: 0.35, fontSize: '0.72rem', fontWeight: 700 }}>
                                    {language === 'en' ? 'Local Rules' : '本地规则'}
                                </ToggleButton>
                            </ToggleButtonGroup>
                        </Stack>

                        {isMcpMode ? (
                            <Stack spacing={1.25} data-testid={`mcp-config-panel-${id}`}>
                                <Box
                                    sx={{
                                        p: 1.5,
                                        borderRadius: 1.5,
                                        border: '1px solid rgba(168, 85, 247, 0.35)',
                                        bgcolor: 'rgba(88, 28, 135, 0.14)',
                                    }}
                                >
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>
                                        {language === 'en'
                                            ? 'No LLM endpoint or API key needed! Generate a temporary MCP token (6h TTL) bound exclusively to this faction with strict Fog-of-War isolation, then paste the MCP URL or JSON config into any external MCP AI agent.'
                                            : '无需填写任何 LLM 端点或 API Key！为该势力生成 6 小时有效的专属临时 MCP Token（严格受战争迷雾隔离，只能操纵本势力），直接丢给 Claude Code / Codex / Cursor / OpenClaw 等任意支持 MCP 的外部 AI 接入指挥。'}
                                    </Typography>

                                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: mcpToken ? 1.25 : 0 }}>
                                        <Button
                                            size="small"
                                            variant="contained"
                                            color="secondary"
                                            disabled={isMinting}
                                            startIcon={isMinting ? <CircularProgress size={14} color="inherit" /> : (mcpToken ? <RefreshIcon fontSize="small" /> : <KeyIcon fontSize="small" />)}
                                            onClick={() => handleMintFactionMcpToken(id, { rotate: Boolean(mcpToken) })}
                                            data-testid={`mcp-mint-btn-${id}`}
                                        >
                                            {mcpToken
                                                ? (language === 'en' ? 'Regenerate Token' : '刷新临时 Token')
                                                : (language === 'en' ? 'Generate Temporary MCP Token' : '生成临时 MCP Token')}
                                        </Button>
                                        {mcpToken && (
                                            <>
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    startIcon={<ContentCopyIcon fontSize="small" />}
                                                    onClick={() => copyText(mcpToken, '临时 MCP Token')}
                                                >
                                                    {language === 'en' ? 'Copy Token' : '复制 Token'}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    startIcon={<ContentCopyIcon fontSize="small" />}
                                                    onClick={() => copyText(mcpEndpointUrl, 'MCP 端点地址')}
                                                >
                                                    {language === 'en' ? 'Copy MCP URL' : '复制 MCP 地址'}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    color="info"
                                                    startIcon={<CodeIcon fontSize="small" />}
                                                    onClick={() => copyText(mcpClientJson, 'MCP 客户端配置 JSON')}
                                                >
                                                    {language === 'en' ? 'Copy mcpServers JSON' : '复制 mcpServers JSON'}
                                                </Button>
                                            </>
                                        )}
                                    </Stack>

                                    {mcpToken && (
                                        <Stack spacing={0.85}>
                                            <TextField
                                                label={language === 'en' ? 'Temporary MCP Token (Faction-Scoped)' : '专属临时 MCP Token（仅限操纵当前势力）'}
                                                value={mcpToken}
                                                size="small"
                                                fullWidth
                                                InputProps={{ readOnly: true, className: 'sh-mono' }}
                                            />
                                            <TextField
                                                label={language === 'en' ? 'MCP Streamable HTTP Endpoint URL' : 'MCP Streamable HTTP 接入地址（可直接丢给外部 AI）'}
                                                value={mcpEndpointUrl}
                                                size="small"
                                                fullWidth
                                                InputProps={{ readOnly: true, className: 'sh-mono' }}
                                                helperText={language === 'en'
                                                    ? 'Supports POST JSON-RPC 2.0 (Authorization: Bearer <token> or ?token=...) and direct REST (/api/mcp/state, /api/mcp/command).'
                                                    : '支持标准 MCP Streamable HTTP JSON-RPC 2.0（Bearer 头或 ?token= 查询参数均可鉴权），进入战局后还可在右侧「AI 情报」面板随时查看实时连接状态与复制令牌。'}
                                            />
                                        </Stack>
                                    )}
                                </Box>
                            </Stack>
                        ) : llmEnabled ? (
                            <Stack spacing={1.5}>
                                <TextField
                                    label={t('setup.baseUrl')}
                                    value={rawConfig.baseUrl}
                                    onChange={(e) => onConfigChange(id, 'baseUrl', e.target.value)}
                                    size="small"
                                    placeholder={provider.baseUrlPlaceholder}
                                    helperText={provider.baseUrlHelperText}
                                />
                                <TextField
                                    required={!hasDefaultKeyForEndpoint}
                                    error={keyMissing}
                                    label={provider.apiKeyLabel}
                                    type={showKey ? 'text' : 'password'}
                                    value={visibleApiKey}
                                    placeholder={
                                        hasDefaultKeyForEndpoint
                                            ? (language === 'en' ? 'Optional (server default key configured)' : '留空将使用服务端环境变量默认凭据')
                                            : (language === 'en' ? 'Paste your OpenAI-compatible API Key here' : '请粘贴你的 OpenAI-compatible API Key')
                                    }
                                    onChange={(e) => onConfigChange(id, 'apiKey', e.target.value)}
                                    size="small"
                                    helperText={
                                        keyMissing
                                            ? (language === 'en'
                                                ? 'No key entered. Paste an API key, switch to "Temp MCP Token" (no key needed), or use Local Rules.'
                                                : '未填写 API Key：可在此粘贴密钥，或直接切到上方「临时 MCP Token」免填密钥丢给外部 AI，或使用「本地规则」。')
                                            : t('setup.apiKeyHelper')
                                    }
                                    InputProps={{
                                        endAdornment: (
                                            <InputAdornment position="end">
                                                <IconButton
                                                    aria-label={showKey ? 'Hide API Key' : 'Show API Key'}
                                                    size="small"
                                                    onClick={() => setShowKeyById((prev) => ({ ...prev, [id]: !prev[id] }))}
                                                    edge="end"
                                                >
                                                    {showKey ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                                                </IconButton>
                                            </InputAdornment>
                                        ),
                                    }}
                                />
                                <AiModelField
                                    config={rawConfig}
                                    canDiscover={canUseAiEndpoint(rawConfig, hasServerDefaultKey)}
                                    onChange={(value) => onConfigChange(id, 'model', value)}
                                />
                                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                                    <FormControl size="small" sx={{ flex: 1 }}>
                                        <InputLabel id={`reasoning-effort-label-${id}`}>
                                            {language === 'en' ? 'Thinking Intensity' : 'AI 思考强度'}
                                        </InputLabel>
                                        <Select
                                            labelId={`reasoning-effort-label-${id}`}
                                            label={language === 'en' ? 'Thinking Intensity' : 'AI 思考强度'}
                                            value={normalizedConfig.reasoningEffort || DEFAULT_AI_REASONING_EFFORT}
                                            onChange={(e) => onConfigChange(id, 'reasoningEffort', e.target.value)}
                                            data-testid={`ai-reasoning-effort-${id}`}
                                        >
                                            {REASONING_EFFORT_OPTIONS.map((opt) => (
                                                <MenuItem key={opt.value} value={opt.value}>
                                                    {language === 'en' ? opt.labelEn : opt.labelZh}
                                                </MenuItem>
                                            ))}
                                        </Select>
                                    </FormControl>
                                    <TextField
                                        label={language === 'en' ? 'Request Timeout (sec)' : '请求超时时间 (秒)'}
                                        type="number"
                                        size="small"
                                        sx={{ width: { xs: '100%', sm: 190 } }}
                                        value={normalizedConfig.timeoutSec ?? DEFAULT_AI_TIMEOUT_SEC}
                                        onChange={(e) => {
                                            const val = Number(e.target.value);
                                            onConfigChange(id, 'timeoutSec', Number.isFinite(val) && val > 0 ? val : DEFAULT_AI_TIMEOUT_SEC);
                                        }}
                                        inputProps={{ min: MIN_AI_TIMEOUT_SEC, max: MAX_AI_TIMEOUT_SEC, step: 10 }}
                                        InputProps={{
                                            endAdornment: <InputAdornment position="end">s</InputAdornment>,
                                        }}
                                        helperText={language === 'en' ? `Default ${DEFAULT_AI_TIMEOUT_SEC}s` : `默认 ${DEFAULT_AI_TIMEOUT_SEC} 秒`}
                                    />
                                </Stack>
                                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        onClick={() => handleTestConnection(id)}
                                        disabled={isTesting}
                                        startIcon={isTesting ? <CircularProgress size={16} color="inherit" /> : null}
                                    >
                                        {isTesting ? t('setup.testing') : t('setup.testConnection')}
                                    </Button>
                                    {aiFactions.length > 1 && onApplyAiConfigToAll && (
                                        <Button
                                            variant="text"
                                            size="small"
                                            startIcon={<ContentCopyIcon fontSize="small" />}
                                            onClick={() => onApplyAiConfigToAll(id)}
                                        >
                                            {language === 'en' ? 'Apply to All AI Factions' : '同步到全部 AI 势力'}
                                        </Button>
                                    )}
                                </Stack>
                                {testResult && (
                                    <Alert severity={testResult.severity}>
                                        <Typography variant="body2">{testResult.message}</Typography>
                                        {testResult.detail && (
                                            <Typography variant="caption" sx={{ display: 'block', mt: 0.5, opacity: 0.85 }}>
                                                {t('setup.preview', { detail: testResult.detail })}
                                            </Typography>
                                        )}
                                    </Alert>
                                )}
                            </Stack>
                        ) : (
                            <Typography variant="caption" color="text.secondary">
                                {language === 'en'
                                    ? 'This faction uses the built-in utility AI engine (zero API latency, zero cost). You can also switch it to Temp MCP Token mode mid-match at any time.'
                                    : '当前使用内置本地效用规则引擎（零延迟、免密钥）；进入战局后亦可在「AI 情报」面板随时切为临时 MCP Token 交由外部 AI 接管。'}
                            </Typography>
                        )}
                    </Box>
                );
            })}
        </Stack>
    );
}
