/**
 * @file Lobby.jsx
 * @description 联机战备大厅：
 * - 房主可在房间内随时完整配置地图（随机战役素板 / 世界地图素板 / 单国战区素板、地貌构型、战区规模、随机种子、指定国家/领土）并实时预览战区地图
 * - 所有配置即时同步给房间内等待的其他玩家，待成员加入、认领势力/托管 AI 并准备就绪后由房主一键开局
 * - API Key 仅保存于玩家本机浏览器 localStorage，绝不上传服务端
 */

import { useGameClient } from '../../hooks/useGameClient.js';
import { useDispatch, useSelector } from 'react-redux';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { selectRoom } from '@silicon-hegemony/core/store/roomSlice.js';
import { selectUser } from '@silicon-hegemony/core/store/userSlice.js';
import { useTerritoryGeometryContext } from '../../context/TerritoryGeometryContext.jsx';
import { normalizeAiControlSwitches } from '@silicon-hegemony/core/game/aiControlSwitches.js';
import { useEffect, useMemo, useState } from 'react';
import {
    normalizeStartLocationConfig,
    START_LOCATION_MODE,
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    START_MAP_SCOPE,
} from '@silicon-hegemony/core/game/utils.js';
import { buildCountrySelectionOptionsFromCatalog, buildTerritorySelectionOptionsFromCatalog } from '@silicon-hegemony/core/game/mapUtils.js';
import { localizeCountryName } from '@silicon-hegemony/core/game/campaignMap/earthLocaleNames.js';
import { LobbyMapSettings } from './lobby/LobbyMapSettings.jsx';
import { pickDefaultTheaterCountry } from './lobby/lobbyMapDefaults.js';
import { setTerritoryCatalog } from '@silicon-hegemony/core/game/territoryCatalog.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { generateRandomSeedCode } from '@silicon-hegemony/core/game/campaignMap/campaignMapPrng.js';
import { readLocalPlayerAiSecrets } from '@silicon-hegemony/core/services/client/OnlineGameClient.js';
import { AI_EXECUTION_MODES } from '@silicon-hegemony/core/services/aiProviders.js';
import { COMMANDER_OPTIONS, LobbyFactionDialog } from './lobby/LobbyFactionDialog.jsx';
import { createMcpTokenSession, rotateMcpFactionToken } from '@silicon-hegemony/core/services/mcpFactionBridge.js';
import {
    Box,
    Button,
    Chip,
    CircularProgress,
    Container,
    FormControlLabel,
    Grid,
    IconButton,
    Paper,
    Stack,
    Switch,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import LinkIcon from '@mui/icons-material/Link';
import VisibilityIcon from '@mui/icons-material/Visibility';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import PersonIcon from '@mui/icons-material/Person';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import EditIcon from '@mui/icons-material/Edit';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import OnlineChatBox from './OnlineChatBox.jsx';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';

export default function Lobby() {
    const gameClient = useGameClient();
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const room = useSelector(selectRoom);
    const { id: myId } = useSelector(selectUser);
    const { error: mapDataError, territoryCatalog } = useTerritoryGeometryContext();

    const {
        roomCode,
        roomId,
        roomName,
        isPublic = true,
        hostPlayerId,
        players = [],
        factionsConfig = {},
        factionCount = 4,
        startLocationConfig = {},
        aiControls: rawAiControls = {},
    } = room;

    const myPlayerInfo = players.find((p) => p.id === myId) || null;
    const isHost = Boolean(myId && hostPlayerId && myId === hostPlayerId);
    const aiControls = normalizeAiControlSwitches(rawAiControls);
    const connectedOthers = players.filter((p) => p.connected && p.id !== hostPlayerId);
    const allOthersReady = connectedOthers.every((p) => p.isReady);

    const normalizedMap = useMemo(
        () => normalizeStartLocationConfig(startLocationConfig || {}),
        [startLocationConfig],
    );
    const activeMapBoardMode = normalizedMap.startMode === START_LOCATION_MODE.PROCEDURAL_CAMPAIGN
        ? 'PROCEDURAL'
        : (normalizedMap.mapScope === START_MAP_SCOPE.COUNTRY ? 'COUNTRY' : 'WORLD');
    const isProceduralMode = activeMapBoardMode === 'PROCEDURAL';
    const isMapCatalogReady = isProceduralMode || Boolean(territoryCatalog);

    const startLocationOptions = useMemo(() => {
        if (!territoryCatalog) return { countries: [], territories: [] };
        return {
            countries: buildCountrySelectionOptionsFromCatalog(territoryCatalog),
            territories: buildTerritorySelectionOptionsFromCatalog(territoryCatalog),
        };
    }, [territoryCatalog]);

    const formatCountryOptionLabel = (option) => {
        if (language === 'en') return option.label || option.countryName;
        const zh = localizeCountryName(option.countryName);
        return zh && zh !== option.countryName ? `${zh} (${option.countryName})` : (option.label || option.countryName);
    };

    const multiProvinceCountries = useMemo(() => {
        const all = [...(startLocationOptions.countries || [])];
        const multi = all.filter((c) => (c.territoryCount || 0) >= 2);
        const base = multi.length > 0 ? multi : all;
        return base.sort((a, b) => (b.territoryCount || 0) - (a.territoryCount || 0) || a.label.localeCompare(b.label));
    }, [startLocationOptions.countries]);

    const countryOptionSet = useMemo(
        () => new Set(startLocationOptions.countries.map((option) => option.countryName)),
        [startLocationOptions.countries],
    );
    const multiCountryOptionSet = useMemo(
        () => new Set(multiProvinceCountries.map((option) => option.countryName)),
        [multiProvinceCountries],
    );
    const selectedCountryValue = countryOptionSet.has(normalizedMap.countryName)
        ? normalizedMap.countryName
        : (startLocationOptions.countries[0]?.countryName || '');
    const selectedMapCountryValue = multiCountryOptionSet.has(normalizedMap.mapCountryName)
        ? normalizedMap.mapCountryName
        : pickDefaultTheaterCountry(multiProvinceCountries.length > 0 ? multiProvinceCountries : startLocationOptions.countries);

    const filteredTerritories = useMemo(() => {
        if (activeMapBoardMode === 'COUNTRY' && selectedMapCountryValue) {
            const scoped = startLocationOptions.territories.filter((o) => o.countryName === selectedMapCountryValue);
            if (scoped.length > 0) return scoped;
        }
        return startLocationOptions.territories;
    }, [activeMapBoardMode, selectedMapCountryValue, startLocationOptions.territories]);

    const filteredTerritorySet = useMemo(
        () => new Set(filteredTerritories.map((o) => o.territoryId)),
        [filteredTerritories],
    );
    const selectedTerritoryValue = filteredTerritorySet.has(normalizedMap.territoryId)
        ? normalizedMap.territoryId
        : (filteredTerritories[0]?.territoryId || '');

    const [copiedCode, setCopiedCode] = useState(false);
    const [copiedLink, setCopiedLink] = useState(false);
    const [isStarting, setIsStarting] = useState(false);
    const [editingFactionId, setEditingFactionId] = useState(null);
    const [editDraft, setEditDraft] = useState({});
    const [isSavingFaction, setIsSavingFaction] = useState(false);
    const [isMintingMcp, setIsMintingMcp] = useState(false);
    const [seedDraft, setSeedDraft] = useState(normalizedMap.mapSeed || '');
    const [roomNameDraft, setRoomNameDraft] = useState(roomName || '');

    useEffect(() => {
        setSeedDraft(normalizedMap.mapSeed || '');
    }, [normalizedMap.mapSeed]);

    useEffect(() => {
        setRoomNameDraft(roomName || '');
    }, [roomName]);

    useEffect(() => {
        if (!isProceduralMode && territoryCatalog) {
            setTerritoryCatalog(territoryCatalog);
        }
    }, [isProceduralMode, territoryCatalog]);

    const factionIds = Array.from({ length: factionCount }, (_, idx) => `faction_${idx + 1}`);
    const playerByFactionId = new Map();
    players.forEach((p) => {
        if (p.factionId) playerByFactionId.set(p.factionId, p);
    });

    const handleCopyCode = () => {
        if (!roomCode) return;
        navigator.clipboard?.writeText(roomCode).then(() => {
            setCopiedCode(true);
            setTimeout(() => setCopiedCode(false), 1800);
        }).catch(() => {});
    };

    const handleCopyInviteLink = () => {
        if (typeof window === 'undefined' || !roomCode) return;
        const url = new URL(window.location.href);
        url.searchParams.set('room', roomCode);
        navigator.clipboard?.writeText(url.toString()).then(() => {
            setCopiedLink(true);
            dispatch(showSnackbar({ message: t('online.inviteLinkCopied'), severity: 'success' }));
            setTimeout(() => setCopiedLink(false), 1800);
        }).catch(() => {});
    };

    const runAction = async (fn) => {
        try {
            const res = await fn();
            if (res && res.ok === false && res.error) {
                dispatch(showSnackbar({ message: res.error, severity: 'warning' }));
            }
        } catch (err) {
            dispatch(showSnackbar({ message: err?.message || '操作失败。', severity: 'error' }));
        }
    };

    const pushMapPatch = (patch) => {
        if (!isHost) return;
        const merged = normalizeStartLocationConfig({ ...normalizedMap, ...patch });
        void runAction(() => gameClient.updateRoomSettings({ startLocationConfig: merged }));
    };

    const commitSeedDraft = () => {
        if (!isHost) return;
        const trimmed = seedDraft.trim();
        if (trimmed !== (normalizedMap.mapSeed || '')) {
            pushMapPatch({ mapSeed: trimmed });
        }
    };

    const commitRoomNameDraft = () => {
        if (!isHost) return;
        const trimmed = roomNameDraft.trim();
        if (trimmed && trimmed !== roomName) {
            void runAction(() => gameClient.updateRoomSettings({ name: trimmed }));
        }
    };

    const resolveStartConfigForLaunch = () => {
        if (activeMapBoardMode === 'COUNTRY') {
            return normalizeStartLocationConfig({
                ...normalizedMap,
                startMode: START_LOCATION_MODE.WORLD_EARTH,
                useStrategicBoard: true,
                mapScope: START_MAP_SCOPE.COUNTRY,
                startScope: START_LOCATION_SCOPE.TERRITORY,
                mapCountryName: selectedMapCountryValue,
                territoryId: normalizedMap.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC
                    ? selectedTerritoryValue
                    : normalizedMap.territoryId,
            });
        }
        if (activeMapBoardMode === 'WORLD') {
            return normalizeStartLocationConfig({
                ...normalizedMap,
                startMode: START_LOCATION_MODE.WORLD_EARTH,
                useStrategicBoard: true,
                mapScope: START_MAP_SCOPE.WORLD,
                countryName: normalizedMap.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC && normalizedMap.startScope === START_LOCATION_SCOPE.COUNTRY
                    ? selectedCountryValue
                    : normalizedMap.countryName,
                territoryId: normalizedMap.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC && normalizedMap.startScope === START_LOCATION_SCOPE.TERRITORY
                    ? selectedTerritoryValue
                    : normalizedMap.territoryId,
            });
        }
        return normalizeStartLocationConfig({
            ...normalizedMap,
            startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            useStrategicBoard: true,
            mapSeed: seedDraft.trim() || normalizedMap.mapSeed || generateRandomSeedCode(),
        });
    };

    const handleStartGame = async () => {
        if (!isHost) return;
        if (!allOthersReady) {
            dispatch(showSnackbar({ message: t('online.startBlocked'), severity: 'warning' }));
            return;
        }
        if (!isMapCatalogReady) {
            dispatch(showSnackbar({
                message: mapDataError ? t('setup.mapDataError') : t('setup.mapDataLoading'),
                severity: mapDataError ? 'error' : 'info',
            }));
            return;
        }
        setIsStarting(true);
        try {
            if (!isProceduralMode && territoryCatalog) {
                setTerritoryCatalog(territoryCatalog);
            }
            const resolvedConfig = resolveStartConfigForLaunch();
            const ack = await gameClient.startGame({ startLocationConfig: resolvedConfig });
            if (ack && ack.ok === false) {
                dispatch(showSnackbar({ message: ack.error || t('online.startBlocked'), severity: 'warning' }));
            }
        } catch (err) {
            dispatch(showSnackbar({ message: err?.message || '开局失败。', severity: 'error' }));
        } finally {
            setIsStarting(false);
        }
    };

    const openEditFaction = (fid) => {
        const cfg = factionsConfig[fid] || {};
        const localSecrets = readLocalPlayerAiSecrets();
        const localFaction = localSecrets.byFactionId?.[fid] || {};
        const localDefault = localSecrets.defaultConfig || {};
        const aiExecutionMode = localFaction.aiExecutionMode
            || cfg.aiExecutionMode
            || (cfg.llmEnabled ? AI_EXECUTION_MODES.LLM : AI_EXECUTION_MODES.LOCAL_RULES);
        setEditingFactionId(fid);
        setEditDraft({
            name: cfg.name || fid,
            commanderName: cfg.commanderName || COMMANDER_OPTIONS[0],
            supplementalStrategy: cfg.supplementalStrategy || '',
            aiExecutionMode,
            llmEnabled: aiExecutionMode === AI_EXECUTION_MODES.LLM,
            model: localFaction.model || cfg.model || localDefault.model || '',
            baseUrl: localFaction.baseUrl || cfg.baseUrl || localDefault.baseUrl || '',
            apiKey: localFaction.apiKey || '',
            mcpToken: localFaction.mcpToken || '',
            mcpBridgeId: localFaction.mcpBridgeId || '',
            mcpBridgeSecret: localFaction.mcpBridgeSecret || '',
            mcpExpiresAtMs: localFaction.mcpExpiresAtMs || 0,
            reasoningEffort: localFaction.reasoningEffort || cfg.reasoningEffort || 'medium',
        });
    };

    const handleMintLobbyMcpToken = async () => {
        if (!editingFactionId) return;
        setIsMintingMcp(true);
        try {
            const localSecrets = readLocalPlayerAiSecrets();
            let sharedBridgeId = editDraft.mcpBridgeId || '';
            let sharedBridgeSecret = editDraft.mcpBridgeSecret || '';
            if (!sharedBridgeId || !sharedBridgeSecret) {
                for (const item of Object.values(localSecrets.byFactionId || {})) {
                    if (item?.mcpBridgeId && item?.mcpBridgeSecret) {
                        sharedBridgeId = item.mcpBridgeId;
                        sharedBridgeSecret = item.mcpBridgeSecret;
                        break;
                    }
                }
            }
            const session = editDraft.mcpToken && sharedBridgeId && sharedBridgeSecret
                ? await rotateMcpFactionToken({
                    bridgeId: sharedBridgeId,
                    bridgeSecret: sharedBridgeSecret,
                    factionId: editingFactionId,
                    factionName: editDraft.name || editingFactionId,
                })
                : await createMcpTokenSession({
                    factions: [{ factionId: editingFactionId, factionName: editDraft.name || editingFactionId }],
                    bridgeId: sharedBridgeId,
                    bridgeSecret: sharedBridgeSecret,
                    matchLabel: roomName || roomCode || 'Online Match',
                });
            const issued = session.tokensByFactionId?.[editingFactionId];
            if (!issued?.token) throw new Error('未能签发临时 MCP Token');
            setEditDraft((prev) => ({
                ...prev,
                aiExecutionMode: AI_EXECUTION_MODES.MCP_TOKEN,
                llmEnabled: false,
                mcpToken: issued.token,
                mcpBridgeId: session.bridgeId,
                mcpBridgeSecret: session.bridgeSecret,
                mcpExpiresAtMs: session.expiresAtMs || 0,
            }));
            dispatch(showSnackbar({
                message: language === 'en' ? 'Temporary MCP token ready!' : '临时 MCP Token 已生成！',
                severity: 'success',
            }));
        } catch (err) {
            dispatch(showSnackbar({ message: err?.message || '生成 MCP Token 失败', severity: 'error' }));
        } finally {
            setIsMintingMcp(false);
        }
    };

    const handleSaveFactionEdit = async () => {
        if (!editingFactionId) return;
        setIsSavingFaction(true);
        try {
            const mode = editDraft.aiExecutionMode || (editDraft.llmEnabled ? AI_EXECUTION_MODES.LLM : AI_EXECUTION_MODES.LOCAL_RULES);
            gameClient.saveLocalAiConfig?.(editingFactionId, {
                aiExecutionMode: mode,
                model: editDraft.model || '',
                baseUrl: editDraft.baseUrl || '',
                apiKey: editDraft.apiKey || '',
                mcpToken: editDraft.mcpToken || '',
                mcpBridgeId: editDraft.mcpBridgeId || '',
                mcpBridgeSecret: editDraft.mcpBridgeSecret || '',
                mcpExpiresAtMs: editDraft.mcpExpiresAtMs || 0,
                reasoningEffort: editDraft.reasoningEffort || 'medium',
            });
            const patch = {
                name: editDraft.name,
                commanderName: editDraft.commanderName,
                supplementalStrategy: editDraft.supplementalStrategy,
                aiExecutionMode: mode,
                llmEnabled: mode === AI_EXECUTION_MODES.LLM,
                reasoningEffort: editDraft.reasoningEffort,
            };
            if (editDraft.model?.trim()) patch.model = editDraft.model.trim();
            await runAction(() => gameClient.sendFactionConfig(editingFactionId, patch));
            setEditingFactionId(null);
        } finally {
            setIsSavingFaction(false);
        }
    };

    const isSpecificStart = normalizedMap.selectionMode === START_LOCATION_SELECTION_MODE.SPECIFIC;
    const isCountryStart = normalizedMap.startScope === START_LOCATION_SCOPE.COUNTRY;

    return (
        <Box className="sh-backdrop-stage" sx={{ py: { xs: 2, md: 3.5 }, px: 2 }}>
            <Box className="sh-backdrop-grid" />
            <Container maxWidth="xl" sx={{ position: 'relative', zIndex: 2 }}>
                <Box className="sh-hero-card" sx={{ p: { xs: 2, md: 3 } }}>
                    {/* Lobby Top Header */}
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1.5}
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ pb: 2, mb: 2.5, borderBottom: '1px solid rgba(217, 168, 78, 0.22)' }}
                    >
                        <Box>
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                {isHost ? (
                                    <TextField
                                        size="small"
                                        variant="standard"
                                        value={roomNameDraft}
                                        onChange={(e) => setRoomNameDraft(e.target.value)}
                                        onBlur={commitRoomNameDraft}
                                        onKeyDown={(e) => { if (e.key === 'Enter') commitRoomNameDraft(); }}
                                        inputProps={{ maxLength: 48, style: { fontWeight: 900, fontSize: '1.25rem' } }}
                                        sx={{ minWidth: 200 }}
                                    />
                                ) : (
                                    <Typography variant="h5" className="sh-display" fontWeight={900}>
                                        {roomName}
                                    </Typography>
                                )}
                                <Chip
                                    size="small"
                                    label={`${t('online.inviteCode')}: ${roomCode || roomId}`}
                                    color="primary"
                                    variant="outlined"
                                    className="sh-mono"
                                    sx={{ fontWeight: 800, fontSize: '0.82rem' }}
                                    data-testid="lobby-invite-code"
                                />
                                <Tooltip title={copiedCode ? t('online.copied') : t('online.copyId')}>
                                    <IconButton size="small" onClick={handleCopyCode}>
                                        <ContentCopyIcon fontSize="small" />
                                    </IconButton>
                                </Tooltip>
                                <Button
                                    size="small"
                                    variant="outlined"
                                    color="secondary"
                                    startIcon={<LinkIcon fontSize="small" />}
                                    onClick={handleCopyInviteLink}
                                >
                                    {copiedLink ? t('online.copied') : t('online.copyInviteLink')}
                                </Button>
                                {isHost && (
                                    <FormControlLabel
                                        sx={{ ml: 0.5 }}
                                        control={(
                                            <Switch
                                                size="small"
                                                checked={Boolean(isPublic)}
                                                onChange={(_, checked) => runAction(() => gameClient.updateRoomSettings({ isPublic: checked }))}
                                            />
                                        )}
                                        label={(
                                            <Typography variant="caption" color="text.secondary">
                                                {isPublic ? t('online.publicRoom') : t('online.privateRoom')}
                                            </Typography>
                                        )}
                                    />
                                )}
                            </Stack>
                        </Box>

                        <Stack direction="row" spacing={1} alignItems="center">
                            {myPlayerInfo?.factionId && (
                                <Button
                                    size="small"
                                    variant="outlined"
                                    startIcon={<VisibilityIcon fontSize="small" />}
                                    onClick={() => runAction(() => gameClient.claimFaction(null))}
                                >
                                    {t('online.spectateBtn')}
                                </Button>
                            )}
                            <Button
                                size="small"
                                variant="outlined"
                                color="error"
                                startIcon={<ExitToAppIcon fontSize="small" />}
                                onClick={() => gameClient.leaveRoom()}
                                data-testid="lobby-leave-room-btn"
                            >
                                {t('online.leaveRoom')}
                            </Button>
                        </Stack>
                    </Stack>

                    <Grid container spacing={2.5}>
                        {/* Left/Main Column: Faction Seats (2-8) + Full Host Map Setup & Live Preview */}
                        <Grid size={{ xs: 12, lg: 8 }}>
                            <Typography variant="subtitle2" className="sh-display" fontWeight={800} sx={{ mb: 1.25, color: 'primary.light' }}>
                                {t('online.slotsTitle')} ({factionCount})
                            </Typography>

                            <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
                                {factionIds.map((fid) => {
                                    const cfg = factionsConfig[fid] || {};
                                    const occupant = playerByFactionId.get(fid) || null;
                                    const isMine = occupant?.id === myId;
                                    const aiOwner = cfg.aiOwnerPlayerId ? players.find((p) => p.id === cfg.aiOwnerPlayerId) : null;
                                    const isMyAiSponsor = Boolean(!occupant && cfg.aiOwnerPlayerId && cfg.aiOwnerPlayerId === myId);
                                    const canEdit = isHost || isMine || isMyAiSponsor;
                                    const aiRunnerLabel = aiOwner
                                        ? (language === 'en' ? `AI by ${aiOwner.name}` : `AI 托管：${aiOwner.name}`)
                                        : (language === 'en' ? 'AI by Host browser' : 'AI 托管：房主本机');
                                    return (
                                        <Grid size={{ xs: 12, sm: 6 }} key={fid}>
                                            <Paper
                                                variant="outlined"
                                                sx={{
                                                    p: 1.5,
                                                    bgcolor: isMine ? 'rgba(217, 168, 78, 0.1)' : 'rgba(8, 13, 22, 0.78)',
                                                    borderColor: isMine ? 'primary.main' : 'rgba(148, 163, 184, 0.22)',
                                                    borderLeft: `4px solid ${cfg.color || '#38bdf8'}`,
                                                }}
                                            >
                                                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                                                    <Box sx={{ minWidth: 0 }}>
                                                        <Stack direction="row" spacing={0.75} alignItems="center">
                                                            {occupant ? (
                                                                <PersonIcon sx={{ fontSize: 16, color: 'primary.light' }} />
                                                            ) : (
                                                                <SmartToyIcon sx={{ fontSize: 16, color: 'secondary.light' }} />
                                                            )}
                                                            <Typography variant="body2" fontWeight={800} noWrap>
                                                                {cfg.name || fid}
                                                            </Typography>
                                                        </Stack>
                                                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.35 }}>
                                                            {occupant
                                                                ? `${t('online.claimedBy', { name: occupant.name })}${occupant.connected ? '' : ` (${t('online.offlineTag')})`}`
                                                                : `${t('online.aiSlot')} · ${cfg.commanderName || 'AI'}`}
                                                        </Typography>
                                                    </Box>
                                                    <Stack direction="row" spacing={0.5} alignItems="center">
                                                        {!occupant && (
                                                            <Chip
                                                                size="small"
                                                                variant="outlined"
                                                                color={cfg.llmEnabled ? 'secondary' : 'default'}
                                                                label={cfg.llmEnabled ? t('online.factionLlmOn') : t('online.factionRuleOn')}
                                                                sx={{ height: 19, fontSize: '0.62rem' }}
                                                            />
                                                        )}
                                                        {canEdit && (
                                                            <IconButton size="small" onClick={() => openEditFaction(fid)}>
                                                                <EditIcon sx={{ fontSize: 16 }} />
                                                            </IconButton>
                                                        )}
                                                    </Stack>
                                                </Stack>

                                                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.75} sx={{ mt: 1.25 }}>
                                                    <Typography variant="caption" className="sh-mono" color="text.secondary" noWrap>
                                                        {occupant
                                                            ? (occupant.isReady ? t('common.ready') : t('common.unready'))
                                                            : `${aiRunnerLabel}${cfg.model ? ` · ${cfg.model}` : ''}`}
                                                    </Typography>
                                                    {isMine ? (
                                                        <Chip size="small" color="primary" label={t('online.claimed', { name: '' }).replace(/[:：\s]+$/, '')} sx={{ height: 22 }} />
                                                    ) : !occupant ? (
                                                        <Stack direction="row" spacing={0.5}>
                                                            <Button
                                                                size="small"
                                                                variant={isMyAiSponsor ? 'contained' : 'text'}
                                                                color="secondary"
                                                                onClick={() => runAction(() => gameClient.claimAiRunner(fid, !isMyAiSponsor))}
                                                                sx={{ minWidth: 'auto', px: 1, fontSize: '0.72rem' }}
                                                            >
                                                                {isMyAiSponsor
                                                                    ? (language === 'en' ? 'Release AI' : '取消托管')
                                                                    : (language === 'en' ? 'Run AI' : '托管AI')}
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                variant="outlined"
                                                                onClick={() => runAction(() => gameClient.claimFaction(fid))}
                                                                data-testid={`claim-${fid}-btn`}
                                                            >
                                                                {t('online.claimBtn')}
                                                            </Button>
                                                        </Stack>
                                                    ) : null}
                                                </Stack>
                                            </Paper>
                                        </Grid>
                                    );
                                })}
                            </Grid>

                            {/* Host Theater Map Settings + Live Map Preview + AI Control Panel */}
                            <LobbyMapSettings
                                language={language}
                                isHost={isHost}
                                t={t}
                                factionCount={factionCount}
                                runAction={runAction}
                                gameClient={gameClient}
                                activeMapBoardMode={activeMapBoardMode}
                                pushMapPatch={pushMapPatch}
                                normalizedMap={normalizedMap}
                                selectedMapCountryValue={selectedMapCountryValue}
                                startLocationOptions={startLocationOptions}
                                isProceduralMode={isProceduralMode}
                                isMapCatalogReady={isMapCatalogReady}
                                mapDataError={mapDataError}
                                seedDraft={seedDraft}
                                setSeedDraft={setSeedDraft}
                                commitSeedDraft={commitSeedDraft}
                                isSpecificStart={isSpecificStart}
                                isCountryStart={isCountryStart}
                                selectedCountryValue={selectedCountryValue}
                                formatCountryOptionLabel={formatCountryOptionLabel}
                                selectedTerritoryValue={selectedTerritoryValue}
                                filteredTerritories={filteredTerritories}
                                multiProvinceCountries={multiProvinceCountries}
                                territoryCatalog={territoryCatalog}
                                aiControls={aiControls}
                            />
                        </Grid>

                        {/* Right Column: Players Roster + Live Chat + Launch Actions */}
                        <Grid size={{ xs: 12, lg: 4 }}>
                            <Stack spacing={2}>
                                <Paper
                                    variant="outlined"
                                    sx={{
                                        p: 1.5,
                                        bgcolor: 'rgba(8, 13, 22, 0.78)',
                                        borderColor: 'rgba(148, 163, 184, 0.2)',
                                    }}
                                >
                                    <Typography variant="subtitle2" className="sh-display" fontWeight={800} sx={{ mb: 1 }}>
                                        {t('online.playerList', { count: players.length })}
                                    </Typography>
                                    <Stack spacing={0.75}>
                                        {players.map((p) => (
                                            <Stack
                                                key={p.id}
                                                direction="row"
                                                alignItems="center"
                                                justifyContent="space-between"
                                                sx={{
                                                    px: 1,
                                                    py: 0.7,
                                                    borderRadius: 1,
                                                    bgcolor: p.id === myId ? 'rgba(217, 168, 78, 0.12)' : 'rgba(15, 23, 42, 0.5)',
                                                }}
                                            >
                                                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                                                    {p.isReady ? (
                                                        <CheckCircleIcon sx={{ fontSize: 16, color: 'success.main' }} />
                                                    ) : (
                                                        <CancelIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
                                                    )}
                                                    <Box sx={{ minWidth: 0 }}>
                                                        <Typography variant="body2" fontWeight={700} noWrap>
                                                            {p.name} {p.id === hostPlayerId ? '👑' : ''}
                                                        </Typography>
                                                        <Typography variant="caption" color="text.secondary" noWrap>
                                                            {p.factionId ? (factionsConfig[p.factionId]?.name || p.factionId) : t('online.spectating')}
                                                            {!p.connected ? ` · ${t('online.offlineTag')}` : ''}
                                                        </Typography>
                                                    </Box>
                                                </Stack>
                                                <Chip
                                                    size="small"
                                                    color={p.isReady ? 'success' : 'default'}
                                                    label={p.isReady ? t('common.ready') : t('common.unready')}
                                                    sx={{ height: 20, fontSize: '0.65rem' }}
                                                />
                                            </Stack>
                                        ))}
                                    </Stack>
                                </Paper>

                                <OnlineChatBox maxHeight={260} />

                                <Stack spacing={1}>
                                    {!isHost && (
                                        <Button
                                            fullWidth
                                            size="large"
                                            variant="contained"
                                            color={myPlayerInfo?.isReady ? 'warning' : 'primary'}
                                            onClick={() => runAction(() => gameClient.setReady(!myPlayerInfo?.isReady))}
                                            data-testid="lobby-ready-btn"
                                        >
                                            {myPlayerInfo?.isReady ? t('online.cancelReady') : t('online.readyUp')}
                                        </Button>
                                    )}
                                    {isHost && (
                                        <>
                                            <Button
                                                fullWidth
                                                size="large"
                                                variant="contained"
                                                color="success"
                                                disabled={!allOthersReady || isStarting || !isMapCatalogReady}
                                                startIcon={isStarting ? <CircularProgress size={18} color="inherit" /> : <PlayArrowIcon />}
                                                onClick={handleStartGame}
                                                data-testid="lobby-start-game-btn"
                                                sx={{ fontWeight: 800 }}
                                            >
                                                {t('online.startGame')}
                                            </Button>
                                            <Typography variant="caption" color="text.secondary" textAlign="center">
                                                {connectedOthers.length === 0
                                                    ? (language === 'en'
                                                        ? 'Waiting for other players to join via invite code or room list (or launch solo with AI).'
                                                        : '可复制邀请码等待队友进入并准备，或直接单人携带 AI 开局。')
                                                    : (allOthersReady
                                                        ? (language === 'en' ? 'All players are ready! Launch whenever you want.' : '所有在线玩家已准备就绪，随时可以开局！')
                                                        : (language === 'en' ? 'Waiting for all connected players to click Ready...' : '等待所有在线玩家点击准备后即可开始...'))}
                                            </Typography>
                                        </>
                                    )}
                                </Stack>
                            </Stack>
                        </Grid>
                    </Grid>
                </Box>
            </Container>

            {/* Faction / AI Config Dialog */}
            <LobbyFactionDialog
                editingFactionId={editingFactionId}
                setEditingFactionId={setEditingFactionId}
                t={t}
                editDraft={editDraft}
                setEditDraft={setEditDraft}
                language={language}
                isMintingMcp={isMintingMcp}
                handleMintLobbyMcpToken={handleMintLobbyMcpToken}
                dispatch={dispatch}
                isSavingFaction={isSavingFaction}
                handleSaveFactionEdit={handleSaveFactionEdit}
            />
        </Box>
    );
}
