import { COMMANDER_ARCHETYPES } from '@silicon-hegemony/core/store/prompt.js';
import {
    Alert,
    Button,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    FormControl,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from '@mui/material';
import { AI_EXECUTION_MODES } from '@silicon-hegemony/core/services/aiProviders.js';
import KeyIcon from '@mui/icons-material/Key';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { buildMcpClientConfigJson, getPublicMcpEndpointUrl } from '@silicon-hegemony/core/services/mcpFactionBridge.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import CodeIcon from '@mui/icons-material/Code';

export const COMMANDER_OPTIONS = Object.values(COMMANDER_ARCHETYPES).map((item) => item.name);

export function LobbyFactionDialog({ editingFactionId, setEditingFactionId, t, editDraft, setEditDraft, language, isMintingMcp, handleMintLobbyMcpToken, dispatch, isSavingFaction, handleSaveFactionEdit }) {
    return (
        <Dialog open={Boolean(editingFactionId)} onClose={() => setEditingFactionId(null)} maxWidth="sm" fullWidth>
            <DialogTitle>{t('setup.singleFactionTitle', { name: editDraft.name || editingFactionId || '' })}</DialogTitle>
            <DialogContent>
                <Stack spacing={1.75} sx={{ mt: 1 }}>
                    <TextField
                        size="small"
                        fullWidth
                        label={t('setup.factionName')}
                        value={editDraft.name || ''}
                        onChange={(e) => setEditDraft((prev) => ({ ...prev, name: e.target.value }))}
                    />
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('setup.commanderArchetype')}</InputLabel>
                        <Select
                            label={t('setup.commanderArchetype')}
                            value={editDraft.commanderName || COMMANDER_OPTIONS[0]}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, commanderName: e.target.value }))}
                        >
                            {COMMANDER_OPTIONS.map((name) => (
                                <MenuItem key={name} value={name}>{name}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <ToggleButtonGroup
                        size="small"
                        fullWidth
                        exclusive
                        value={editDraft.aiExecutionMode || (editDraft.llmEnabled ? AI_EXECUTION_MODES.LLM : AI_EXECUTION_MODES.LOCAL_RULES)}
                        onChange={(_, val) => {
                            if (!val) return;
                            setEditDraft((prev) => ({
                                ...prev,
                                aiExecutionMode: val,
                                llmEnabled: val === AI_EXECUTION_MODES.LLM,
                            }));
                        }}
                    >
                        <ToggleButton value={AI_EXECUTION_MODES.LLM} sx={{ fontWeight: 700, fontSize: '0.75rem' }}>
                            {language === 'en' ? 'API Endpoint' : '填写端点/Key'}
                        </ToggleButton>
                        <ToggleButton value={AI_EXECUTION_MODES.MCP_TOKEN} sx={{ fontWeight: 700, fontSize: '0.75rem' }}>
                            {language === 'en' ? 'Temp MCP Token' : '临时 MCP Token'}
                        </ToggleButton>
                        <ToggleButton value={AI_EXECUTION_MODES.LOCAL_RULES} sx={{ fontWeight: 700, fontSize: '0.75rem' }}>
                            {language === 'en' ? 'Local Rules' : '本地规则'}
                        </ToggleButton>
                    </ToggleButtonGroup>
                    {editDraft.aiExecutionMode === AI_EXECUTION_MODES.MCP_TOKEN && (
                        <Stack spacing={1.1} sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid rgba(168, 85, 247, 0.35)', bgcolor: 'rgba(88, 28, 135, 0.14)' }}>
                            <Typography variant="caption" color="text.secondary">
                                {language === 'en'
                                    ? 'No API key required! Mint a temporary MCP token for this faction and pass it to any external MCP AI agent.'
                                    : '无需填写 API 端点或 Key！生成本势力专属临时 MCP Token，即可交由任意外部 MCP AI 接入指挥。'}
                            </Typography>
                            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                                <Button
                                    size="small"
                                    variant="contained"
                                    color="secondary"
                                    disabled={isMintingMcp}
                                    startIcon={isMintingMcp ? <CircularProgress size={14} color="inherit" /> : <KeyIcon fontSize="small" />}
                                    onClick={handleMintLobbyMcpToken}
                                >
                                    {editDraft.mcpToken
                                        ? (language === 'en' ? 'Regenerate Token' : '刷新临时 Token')
                                        : (language === 'en' ? 'Generate MCP Token' : '生成临时 MCP Token')}
                                </Button>
                                {editDraft.mcpToken && (
                                    <>
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            startIcon={<ContentCopyIcon fontSize="small" />}
                                            onClick={() => {
                                                navigator.clipboard?.writeText(getPublicMcpEndpointUrl(editDraft.mcpToken)).catch(() => {});
                                                dispatch(showSnackbar({ message: '已复制 MCP 接入地址', severity: 'success' }));
                                            }}
                                        >
                                            {language === 'en' ? 'Copy MCP URL' : '复制 MCP 地址'}
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="outlined"
                                            color="info"
                                            startIcon={<CodeIcon fontSize="small" />}
                                            onClick={() => {
                                                const cfgJson = buildMcpClientConfigJson({
                                                    endpointUrl: getPublicMcpEndpointUrl(''),
                                                    token: editDraft.mcpToken,
                                                    factionId: editingFactionId,
                                                    factionName: editDraft.name || editingFactionId,
                                                });
                                                navigator.clipboard?.writeText(cfgJson).catch(() => {});
                                                dispatch(showSnackbar({ message: '已复制 mcpServers JSON', severity: 'success' }));
                                            }}
                                        >
                                            {language === 'en' ? 'Copy JSON' : '复制配置 JSON'}
                                        </Button>
                                    </>
                                )}
                            </Stack>
                            {editDraft.mcpToken && (
                                <TextField
                                    size="small"
                                    fullWidth
                                    label="MCP Token"
                                    value={editDraft.mcpToken}
                                    InputProps={{ readOnly: true, className: 'sh-mono' }}
                                />
                            )}
                        </Stack>
                    )}
                    {editDraft.aiExecutionMode === AI_EXECUTION_MODES.LLM && (
                        <>
                            <Alert severity="info" sx={{ py: 0.25 }}>
                                <Typography variant="caption">
                                    {language === 'en'
                                        ? 'API key & endpoint are stored strictly in this browser localStorage and never sent to the multiplayer server.'
                                        : 'API Key 与接口地址仅保存在你当前浏览器的 localStorage，由本机发起推理，绝不上传联机服务器。'}
                                </Typography>
                            </Alert>
                            <TextField
                                size="small"
                                fullWidth
                                label={t('setup.modelName')}
                                placeholder="e.g. gpt-4o-mini / deepseek-chat / claude-sonnet"
                                value={editDraft.model || ''}
                                onChange={(e) => setEditDraft((prev) => ({ ...prev, model: e.target.value }))}
                            />
                            <TextField
                                size="small"
                                fullWidth
                                label={t('setup.baseUrl')}
                                placeholder="https://api.openai.com/v1"
                                value={editDraft.baseUrl || ''}
                                onChange={(e) => setEditDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
                            />
                            <TextField
                                size="small"
                                fullWidth
                                type="password"
                                label={language === 'en' ? 'Local Browser API Key' : '本机浏览器 API Key（不上传服务器）'}
                                placeholder={language === 'en' ? 'Stored locally in your browser only' : '仅保存于本机浏览器；留空则自动回退本地规则 AI'}
                                value={editDraft.apiKey || ''}
                                onChange={(e) => setEditDraft((prev) => ({ ...prev, apiKey: e.target.value }))}
                            />
                        </>
                    )}
                    <TextField
                        size="small"
                        fullWidth
                        multiline
                        minRows={2}
                        label={t('setup.supplementalStrategy')}
                        value={editDraft.supplementalStrategy || ''}
                        onChange={(e) => setEditDraft((prev) => ({ ...prev, supplementalStrategy: e.target.value }))}
                    />
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button onClick={() => setEditingFactionId(null)} disabled={isSavingFaction}>{t('common.cancel')}</Button>
                <Button variant="contained" onClick={handleSaveFactionEdit} disabled={isSavingFaction}>
                    {isSavingFaction ? t('setup.saving') : t('setup.saveAndReturn')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}
