/**
 * @file PlayerActionPanel.jsx
 * @description 实时制玩家手动指挥面板。玩家提交 proposal，由实时准入控制写入 operation/job 队列。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { playerActionDraftCleared, submitPlayerOperations } from '../store/gameSlice';
import { showSnackbar } from '../store/uiSlice';
import { selectPrimaryHumanFaction } from '../store/selectors.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import {
    ACTION_TYPES,
    ACTION_POINT_COSTS,
    RECRUITMENT_POLICIES,
    TAX_RATES,
    ESPIONAGE_SUBTYPES,
    TECH_DOCTRINES,
    COSTS,
} from '../game/constants';
import { PLAYER_ACTION_GROUPS } from '../game/playerActionCatalog.js';
import { getAdjacentTerritories } from '../game/mapUtils';
import { actionValidationRules } from '../game/actionValidation.js';
import {
    Alert,
    Box,
    Button,
    Chip,
    Divider,
    FormControl,
    IconButton,
    InputLabel,
    List,
    ListItem,
    ListItemText,
    MenuItem,
    Paper,
    Select,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import AddCircleIcon from '@mui/icons-material/AddCircle';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import BoltIcon from '@mui/icons-material/Bolt';
import DeleteIcon from '@mui/icons-material/Delete';
import MemoryIcon from '@mui/icons-material/Memory';
import QueueIcon from '@mui/icons-material/Queue';
import SendIcon from '@mui/icons-material/Send';

const DEFAULT_ACTION_TYPE = ACTION_TYPES.BUILD_CIVILIAN_FACTORY;

function getActionPointCost(actionType) {
    return ACTION_POINT_COSTS[actionType] ?? 1;
}

function getCyberCost(actionType) {
    if (actionType === ACTION_TYPES.CYBER_ATTACK_BLACKOUT) return COSTS.CYBER_BLACKOUT ?? 0;
    if (actionType === ACTION_TYPES.CYBER_ATTACK_HEIST) return COSTS.CYBER_HEIST ?? 0;
    if (actionType === ACTION_TYPES.CYBER_ATTACK_DEEPFAKE) return COSTS.CYBER_DEEPFAKE ?? 0;
    return 0;
}

function getTerritoryName(territory) {
    return territory?.name ?? territory?.id ?? '';
}

const PlayerActionPanel = () => {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const gameData = useSelector((state) => state.game.game);
    const humanFaction = useSelector(selectPrimaryHumanFaction);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const playerActionDraft = useSelector((state) => state.game.view.playerActionDraft);
    const {
        factions = {},
        territories = {},
        operations = {},
        turn = {},
        mapDisplayTerritoryIds = [],
        playerOperationFeedback = null,
    } = gameData || {};

    const activeFactionId = humanFaction?.id ?? null;
    const activeFaction = activeFactionId && factions[activeFactionId]?.isHuman ? factions[activeFactionId] : null;

    const visibleTerritorySet = useMemo(() => {
        if (!Array.isArray(mapDisplayTerritoryIds) || mapDisplayTerritoryIds.length === 0) {
            return null;
        }
        const worldTerritoryCount = Object.keys(territories).length;
        if (mapDisplayTerritoryIds.length >= worldTerritoryCount) {
            return null;
        }
        return new Set(mapDisplayTerritoryIds);
    }, [mapDisplayTerritoryIds, territories]);

    const isVisibleTerritory = (territoryId) => !visibleTerritorySet || visibleTerritorySet.has(territoryId);
    const territoryList = useMemo(
        () => Object.values(territories).filter((territory) => !visibleTerritorySet || visibleTerritorySet.has(territory.id)),
        [territories, visibleTerritorySet],
    );
    const playerTerritories = useMemo(
        () => territoryList.filter((territory) => territory.owner === activeFactionId),
        [territoryList, activeFactionId],
    );
    const enemyTerritories = useMemo(
        () => territoryList.filter((territory) => territory.owner && territory.owner !== activeFactionId),
        [territoryList, activeFactionId],
    );
    const otherFactions = useMemo(
        () => Object.values(factions).filter((faction) => faction.id !== activeFactionId),
        [factions, activeFactionId],
    );

    const [stagedActions, setStagedActions] = useState([]);
    const [currentActionType, setCurrentActionType] = useState(DEFAULT_ACTION_TYPE);
    const [currentParams, setCurrentParams] = useState({});
    const [lastSubmission, setLastSubmission] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const actionGroups = useMemo(() => PLAYER_ACTION_GROUPS.map((group) => ({
        ...group,
        label: t(group.labelKey),
    })), [t]);

    useEffect(() => {
        setStagedActions([]);
        setCurrentParams({});
        setLastSubmission(null);
        setCurrentActionType(DEFAULT_ACTION_TYPE);
    }, [activeFactionId]);

    useEffect(() => {
        if (!playerActionDraft?.type) {
            if (!activeFactionId && playerActionDraft) {
                dispatch(playerActionDraftCleared());
            }
            return;
        }
        if (!activeFactionId) {
            dispatch(playerActionDraftCleared());
            return;
        }

        setCurrentActionType(playerActionDraft.type);
        setCurrentParams(playerActionDraft.params ?? {});
        dispatch(playerActionDraftCleared());
    }, [activeFactionId, dispatch, playerActionDraft]);

    const runningCount = useMemo(() => Object.values(operations).filter(
        (operation) => operation.factionId === activeFactionId && operation.status === 'running',
    ).length, [operations, activeFactionId]);
    const queuedCount = useMemo(() => Object.values(operations).filter(
        (operation) => operation.factionId === activeFactionId && operation.status === 'queued',
    ).length, [operations, activeFactionId]);

    const stagedApCost = useMemo(
        () => stagedActions.reduce((sum, action) => sum + getActionPointCost(action.type), 0),
        [stagedActions],
    );
    const remainingAP = Math.max(0, (activeFaction?.actionPoints ?? 0) - stagedApCost);

    const handleParamChange = (field, value) => {
        setCurrentParams((prev) => ({ ...prev, [field]: value }));
    };

    const getTerritoryLabel = (territoryId) => {
        const territory = territories[territoryId];
        if (!territory) return territoryId;
        return `${getTerritoryName(territory)} · ${territory.id}`;
    };

    const buildParamsFromSelectedTerritory = (actionType) => {
        if (!activeFactionId) return {};
        const selectedTerritory = territories[selectedTerritoryId];
        if (!selectedTerritory) return {};

        const isOwned = selectedTerritory.owner === activeFactionId;
        const adjacentOwned = getAdjacentTerritories(selectedTerritory.id)
            .map((territoryId) => territories[territoryId])
            .find((territory) => territory?.owner === activeFactionId);

        if (isOwned && [
            ACTION_TYPES.RECRUIT,
            ACTION_TYPES.BUILD_FACTORY,
            ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
            ACTION_TYPES.BUILD_FORTIFICATION,
            ACTION_TYPES.BUILD_PROPAGANDA_TOWER,
            ACTION_TYPES.BUILD_SUPPLY_DEPOT,
            ACTION_TYPES.PROPAGANDA,
            ACTION_TYPES.LOBBYING,
            ACTION_TYPES.RECRUIT_GENERAL,
        ].includes(actionType)) {
            return { territory_id: selectedTerritory.id };
        }

        if (isOwned && [ACTION_TYPES.ATTACK, ACTION_TYPES.MOVE, ACTION_TYPES.MOVE_SUPPLY].includes(actionType)) {
            return { from_territory_id: selectedTerritory.id };
        }

        if (!isOwned && actionType === ACTION_TYPES.ATTACK && adjacentOwned) {
            const regulars = Math.min(adjacentOwned.army?.regulars ?? 0, 1000);
            const militia = regulars > 0 ? 0 : Math.min(adjacentOwned.army?.militia ?? 0, 1000);
            return {
                from_territory_id: adjacentOwned.id,
                to_territory_id: selectedTerritory.id,
                army_to_send: { regulars, militia },
            };
        }

        if (!isOwned && actionType === ACTION_TYPES.SCOUT) {
            return { territory_id: selectedTerritory.id };
        }

        if (!isOwned && [
            ACTION_TYPES.ESPIONAGE,
            ACTION_TYPES.CYBER_ATTACK_BLACKOUT,
            ACTION_TYPES.CYBER_ATTACK_DEEPFAKE,
        ].includes(actionType)) {
            return { target_territory_id: selectedTerritory.id };
        }

        return {};
    };

    const selectActionType = (type) => {
        setCurrentActionType(type);
        setCurrentParams(buildParamsFromSelectedTerritory(type));
    };

    const handleAddAction = () => {
        if (!activeFaction?.isHuman) {
            dispatch(showSnackbar({ message: t('actions.noHumanFaction'), severity: 'warning' }));
            return;
        }

        const validationRule = actionValidationRules[currentActionType];
        if (validationRule) {
            const errorMessage = validationRule(currentParams, { ...gameData, territories });
            if (errorMessage) {
                dispatch(showSnackbar({ message: t('actions.invalid', { message: errorMessage }), severity: 'warning' }));
                return;
            }
        }

        const cost = getActionPointCost(currentActionType);
        if (remainingAP < cost) {
            dispatch(showSnackbar({ message: t('actions.notEnoughAp'), severity: 'error' }));
            return;
        }

        const cpCost = getCyberCost(currentActionType);
        if (cpCost > 0 && (activeFaction?.computing_power ?? 0) < cpCost) {
            dispatch(showSnackbar({ message: t('actions.notEnoughCp', { cost: cpCost }), severity: 'error' }));
            return;
        }

        const newAction = { type: currentActionType, ...currentParams };
        setStagedActions((prev) => [...prev, newAction]);
        dispatch(showSnackbar({ message: t('actions.added', { type: currentActionType }), severity: 'success' }));
        setCurrentParams({});
    };

    const handleRemoveAction = (index) => {
        setStagedActions((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
    };

    const handleSubmitOperations = async () => {
        if (!activeFaction?.isHuman) {
            dispatch(showSnackbar({ message: t('actions.noHumanFaction'), severity: 'warning' }));
            return;
        }

        if (!activeFactionId || stagedActions.length === 0) {
            dispatch(showSnackbar({ message: t('actions.noOrdersToSubmit'), severity: 'warning' }));
            return;
        }

        setIsSubmitting(true);
        try {
            const newState = await dispatch(submitPlayerOperations({
                factionId: activeFactionId,
                actions: stagedActions,
                metadata: {
                    reasoningSummary: t('actions.playerSubmissionSummary', { count: stagedActions.length }),
                    reason: t('actions.playerJustification'),
                    objective: t('actions.playerObjective'),
                    riskSummary: t('actions.playerRiskSummary'),
                },
            })).unwrap();
            const feedback = newState?.playerOperationFeedback ?? playerOperationFeedback;
            setLastSubmission(feedback ?? null);
            if ((feedback?.accepted ?? 0) > 0) {
                setStagedActions([]);
            }
            dispatch(showSnackbar({
                message: t('actions.submitted', {
                    accepted: feedback?.accepted ?? 0,
                    deferred: feedback?.deferred ?? 0,
                    rejected: feedback?.rejected ?? 0,
                }),
                severity: (feedback?.rejected ?? 0) > 0 ? 'warning' : 'success',
            }));
        } catch (error) {
            dispatch(showSnackbar({ message: t('actions.submitFailed', { message: error }), severity: 'error' }));
        } finally {
            setIsSubmitting(false);
        }
    };

    const formatAction = (action) => {
        const details = [];
        if (action.from_territory_id) details.push(t('actions.detail.from', { territory: getTerritoryLabel(action.from_territory_id) }));
        if (action.to_territory_id) details.push(t('actions.detail.toTerritory', { territory: getTerritoryLabel(action.to_territory_id) }));
        if (action.territory_id) details.push(t('actions.detail.atTerritory', { territory: getTerritoryLabel(action.territory_id) }));
        if (action.target_territory_id) details.push(t('actions.detail.againstTerritory', { territory: getTerritoryLabel(action.target_territory_id) }));
        if (action.target_faction_id) details.push(t('actions.detail.toFaction', { faction: factions[action.target_faction_id]?.name ?? action.target_faction_id }));
        if (action.army_to_send) details.push(t('actions.detail.sendArmy', { regulars: action.army_to_send.regulars || 0, militia: action.army_to_send.militia || 0 }));
        if (action.army_amount) details.push(t('actions.detail.moveRegulars', { amount: action.army_amount }));
        if (action.supply_amount) details.push(t('actions.detail.transportSupply', { amount: action.supply_amount }));
        if (action.policy) details.push(t('actions.detail.policy', { policy: action.policy }));
        if (action.rate) details.push(t('actions.detail.taxRate', { rate: action.rate }));
        if (action.subtype) details.push(t('actions.detail.subtype', { subtype: action.subtype }));
        if (action.doctrine) details.push(t('actions.detail.doctrine', { doctrine: TECH_DOCTRINES[action.doctrine]?.name ?? action.doctrine }));
        if (action.general_id) {
            const gen = (activeFaction?.generals ?? []).find((general) => general.id === action.general_id);
            details.push(t('actions.detail.general', { general: gen ? gen.name : t('common.unknown') }));
        }

        const groupInfo = actionGroups.find((group) => group.actions.includes(action.type));

        return (
            <Stack spacing={0.5}>
                <Stack direction="row" spacing={1} alignItems="center">
                    <Chip label={action.type} color={groupInfo?.color || 'default'} size="small" />
                    <Chip label={`AP ${getActionPointCost(action.type)}`} size="small" variant="outlined" />
                </Stack>
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    {details.length > 0 ? details.join(' · ') : t('actions.noExtraParams')}
                </Typography>
            </Stack>
        );
    };

    const renderTerritoryOptions = (list) => list.map((territory) => (
        <MenuItem key={territory.id} value={territory.id}>
            {getTerritoryLabel(territory.id)}
        </MenuItem>
    ));

    const renderParamInputs = () => {
        const fromTerritory = territories[currentParams.from_territory_id];
        const adjacentTerritories = fromTerritory
            ? getAdjacentTerritories(fromTerritory.id).filter((territoryId) => territories[territoryId] && isVisibleTerritory(territoryId))
            : [];

        switch (currentActionType) {
            case ACTION_TYPES.ATTACK:
                return (
                    <Stack spacing={1.5}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.from')}</InputLabel>
                            <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                                {playerTerritories.filter((territory) => (territory.army?.regulars ?? 0) > 0 || (territory.army?.militia ?? 0) > 0).map((territory) => (
                                    <MenuItem key={territory.id} value={territory.id}>
                                        {`${getTerritoryLabel(territory.id)} (R:${territory.army?.regulars ?? 0}, M:${territory.army?.militia ?? 0})`}
                                    </MenuItem>
                                ))}
                            </Select>
                        </FormControl>
                        <FormControl size="small" fullWidth disabled={!fromTerritory}>
                            <InputLabel>{t('actions.destination')}</InputLabel>
                            <Select value={currentParams.to_territory_id || ''} label={t('actions.destination')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                                {adjacentTerritories.filter((id) => territories[id]?.owner !== activeFactionId).map((id) => (
                                    <MenuItem key={id} value={id}>{getTerritoryLabel(id)}</MenuItem>
                                ))}
                            </Select>
                        </FormControl>
                        <Stack direction="row" spacing={1}>
                            <TextField size="small" type="number" label={t('actions.regulars')} value={currentParams.army_to_send?.regulars || ''} onChange={(e) => handleParamChange('army_to_send', { ...currentParams.army_to_send, regulars: parseInt(e.target.value, 10) || 0 })} disabled={!fromTerritory} inputProps={{ min: 0, max: fromTerritory?.army?.regulars || 0 }} />
                            <TextField size="small" type="number" label={t('actions.militia')} value={currentParams.army_to_send?.militia || ''} onChange={(e) => handleParamChange('army_to_send', { ...currentParams.army_to_send, militia: parseInt(e.target.value, 10) || 0 })} disabled={!fromTerritory} inputProps={{ min: 0, max: fromTerritory?.army?.militia || 0 }} />
                        </Stack>
                    </Stack>
                );
            case ACTION_TYPES.MOVE:
                return (
                    <Stack spacing={1.5}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.from')}</InputLabel>
                            <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                                {playerTerritories.filter((territory) => (territory.army?.regulars ?? 0) > 0).map((territory) => (
                                    <MenuItem key={territory.id} value={territory.id}>{`${getTerritoryLabel(territory.id)} (R:${territory.army?.regulars ?? 0})`}</MenuItem>
                                ))}
                            </Select>
                        </FormControl>
                        <FormControl size="small" fullWidth disabled={!fromTerritory}>
                            <InputLabel>{t('actions.destination')}</InputLabel>
                            <Select value={currentParams.to_territory_id || ''} label={t('actions.destination')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                                {adjacentTerritories.filter((id) => territories[id]?.owner === activeFactionId).map((id) => (
                                    <MenuItem key={id} value={id}>{getTerritoryLabel(id)}</MenuItem>
                                ))}
                            </Select>
                        </FormControl>
                        <TextField size="small" type="number" label={t('actions.moveAmount')} value={currentParams.army_amount || ''} onChange={(e) => handleParamChange('army_amount', parseInt(e.target.value, 10) || 0)} disabled={!fromTerritory} inputProps={{ min: 0, max: fromTerritory?.army?.regulars || 0 }} />
                    </Stack>
                );
            case ACTION_TYPES.MOVE_SUPPLY:
                return (
                    <Stack spacing={1.5}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.from')}</InputLabel>
                            <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                                {playerTerritories.filter((territory) => (territory.supply ?? 0) > 0).map((territory) => (
                                    <MenuItem key={territory.id} value={territory.id}>{`${getTerritoryLabel(territory.id)} (${t('actions.detail.supply')}:${territory.supply ?? 0})`}</MenuItem>
                                ))}
                            </Select>
                        </FormControl>
                        <FormControl size="small" fullWidth disabled={!fromTerritory}>
                            <InputLabel>{t('actions.destination')}</InputLabel>
                            <Select value={currentParams.to_territory_id || ''} label={t('actions.destination')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                                {adjacentTerritories.filter((id) => territories[id]?.owner === activeFactionId).map((id) => (
                                    <MenuItem key={id} value={id}>{getTerritoryLabel(id)}</MenuItem>
                                ))}
                            </Select>
                        </FormControl>
                        <TextField size="small" type="number" label={t('actions.transportAmount')} value={currentParams.supply_amount || ''} onChange={(e) => handleParamChange('supply_amount', parseInt(e.target.value, 10) || 0)} disabled={!fromTerritory} inputProps={{ min: 0, max: fromTerritory?.supply || 0 }} />
                    </Stack>
                );
            case ACTION_TYPES.RECRUIT:
                return (
                    <Stack spacing={1.5}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                            <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                                {renderTerritoryOptions(playerTerritories)}
                            </Select>
                        </FormControl>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.recruitPolicy')}</InputLabel>
                            <Select value={currentParams.policy || ''} label={t('actions.recruitPolicy')} onChange={(e) => handleParamChange('policy', e.target.value)}>
                                {Object.keys(RECRUITMENT_POLICIES).map((policy) => <MenuItem key={policy} value={policy}>{policy}</MenuItem>)}
                            </Select>
                        </FormControl>
                    </Stack>
                );
            case ACTION_TYPES.SET_TAX_RATE:
                return (
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.taxRate')}</InputLabel>
                        <Select value={currentParams.rate || ''} label={t('actions.taxRate')} onChange={(e) => handleParamChange('rate', e.target.value)}>
                            {Object.keys(TAX_RATES).map((rate) => <MenuItem key={rate} value={rate}>{rate}</MenuItem>)}
                        </Select>
                    </FormControl>
                );
            case ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT:
            case ACTION_TYPES.PROPOSE_TRADE_AGREEMENT:
                return (
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetFaction')}</InputLabel>
                        <Select value={currentParams.to_faction_id || ''} label={t('actions.targetFaction')} onChange={(e) => handleParamChange('to_faction_id', e.target.value)}>
                            {otherFactions.map((faction) => <MenuItem key={faction.id} value={faction.id}>{faction.name}</MenuItem>)}
                        </Select>
                    </FormControl>
                );
            case ACTION_TYPES.ESPIONAGE:
                return (
                    <Stack spacing={1.5}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.actionType')}</InputLabel>
                            <Select value={currentParams.subtype || ''} label={t('actions.actionType')} onChange={(e) => handleParamChange('subtype', e.target.value)}>
                                {Object.values(ESPIONAGE_SUBTYPES).map((subtype) => <MenuItem key={subtype} value={subtype}>{subtype}</MenuItem>)}
                            </Select>
                        </FormControl>
                        {currentParams.subtype === ESPIONAGE_SUBTYPES.STEAL_FUNDS ? (
                            <FormControl size="small" fullWidth>
                                <InputLabel>{t('actions.targetFaction')}</InputLabel>
                                <Select value={currentParams.target_faction_id || ''} label={t('actions.targetFaction')} onChange={(e) => handleParamChange('target_faction_id', e.target.value)}>
                                    {otherFactions.map((faction) => <MenuItem key={faction.id} value={faction.id}>{faction.name}</MenuItem>)}
                                </Select>
                            </FormControl>
                        ) : (
                            <FormControl size="small" fullWidth>
                                <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                                <Select value={currentParams.target_territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('target_territory_id', e.target.value)}>
                                    {renderTerritoryOptions(enemyTerritories)}
                                </Select>
                            </FormControl>
                        )}
                    </Stack>
                );
            case ACTION_TYPES.CHOOSE_DOCTRINE:
                if (activeFaction?.doctrine) {
                    return <Alert severity="info">{t('actions.doctrineChosen', { name: TECH_DOCTRINES[activeFaction.doctrine]?.name ?? activeFaction.doctrine })}</Alert>;
                }
                return (
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.doctrine')}</InputLabel>
                        <Select value={currentParams.doctrine || ''} label={t('actions.doctrine')} onChange={(e) => handleParamChange('doctrine', e.target.value)}>
                            {Object.entries(TECH_DOCTRINES).map(([key, doc]) => (
                                <MenuItem key={key} value={key}>
                                    <Box>
                                        <Typography variant="subtitle2">{doc.name}</Typography>
                                        <Typography variant="caption" color="text.secondary">{doc.description}</Typography>
                                    </Box>
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                );
            case ACTION_TYPES.RESEARCH_DOCTRINE: {
                if (!activeFaction?.doctrine) return <Alert severity="warning">{t('actions.needDoctrine')}</Alert>;
                const techLevel = activeFaction.techLevel ?? 0;
                const nextLevel = techLevel + 1;
                const docConfig = TECH_DOCTRINES[activeFaction.doctrine];
                if (!docConfig || nextLevel > docConfig.levels.length) return <Alert severity="success">{t('actions.maxTech')}</Alert>;

                let resCost = (COSTS.DOCTRINE_LEVEL_BASE ?? 1000) * nextLevel;
                if (activeFaction.doctrine === 'TECHNOCRACY' && techLevel >= 1) resCost = Math.floor(resCost * 0.85);

                return (
                    <Box>
                        <Typography variant="body2" gutterBottom>{t('actions.currentLevel', { level: techLevel, max: docConfig.levels.length })}</Typography>
                        <Typography variant="body2" sx={{ fontWeight: 'bold' }}>{t('actions.nextLevel', { name: docConfig.levels[nextLevel - 1].name })}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block" gutterBottom>{t('actions.effect', { effect: docConfig.levels[nextLevel - 1].effect })}</Typography>
                        <Chip label={t('actions.costMoney', { cost: resCost })} color={(activeFaction.money ?? 0) >= resCost ? 'success' : 'error'} variant="outlined" size="small" />
                    </Box>
                );
            }
            case ACTION_TYPES.RESEARCH_ATTACK: {
                const researchCost = Math.floor((COSTS.RESEARCH_ATTACK_BASE ?? 0) * (1 + (activeFaction?.attack_bonus ?? 0) * 10));
                return (
                    <Box>
                        <Typography variant="body2" color="text.secondary" gutterBottom>
                            {t('actions.researchAttackDesc')}
                        </Typography>
                        <Chip label={t('actions.costMoney', { cost: researchCost })} color={(activeFaction?.money ?? 0) >= researchCost ? 'success' : 'error'} variant="outlined" size="small" />
                    </Box>
                );
            }
            case ACTION_TYPES.RECRUIT_GENERAL: {
                let genCost = COSTS.RECRUIT_GENERAL ?? 0;
                if (activeFaction?.doctrine === 'TECHNOCRACY' && (activeFaction?.techLevel ?? 0) >= 1) genCost = Math.floor(genCost * 0.85);
                return (
                    <Stack spacing={2}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.assignTerritory')}</InputLabel>
                            <Select value={currentParams.territory_id || ''} label={t('actions.assignTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                                {renderTerritoryOptions(playerTerritories.filter((territory) => !territory.generalId))}
                            </Select>
                        </FormControl>
                        <Chip label={t('actions.costMoney', { cost: genCost })} color={(activeFaction?.money ?? 0) >= genCost ? 'success' : 'error'} variant="outlined" size="small" />
                    </Stack>
                );
            }
            case ACTION_TYPES.MOVE_GENERAL: {
                const generals = activeFaction?.generals ?? [];
                if (generals.length === 0) return <Alert severity="warning">{t('actions.noGenerals')}</Alert>;
                const selectedGen = generals.find((general) => general.id === currentParams.general_id);
                const validDestinations = playerTerritories.filter((territory) => !territory.generalId || territory.generalId === selectedGen?.id);
                return (
                    <Stack spacing={2}>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.selectGeneral')}</InputLabel>
                            <Select value={currentParams.general_id || ''} label={t('actions.selectGeneral')} onChange={(e) => handleParamChange('general_id', e.target.value)}>
                                {generals.map((general) => <MenuItem key={general.id} value={general.id}>{general.name} @ {general.location}</MenuItem>)}
                            </Select>
                        </FormControl>
                        <FormControl size="small" fullWidth disabled={!selectedGen}>
                            <InputLabel>{t('actions.reassignTo')}</InputLabel>
                            <Select value={currentParams.to_territory_id || ''} label={t('actions.reassignTo')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                                {renderTerritoryOptions(validDestinations)}
                            </Select>
                        </FormControl>
                    </Stack>
                );
            }
            case ACTION_TYPES.CYBER_ATTACK_BLACKOUT:
            case ACTION_TYPES.CYBER_ATTACK_DEEPFAKE:
                return (
                    <Stack spacing={1.5}>
                        <Typography variant="body2" color="text.secondary">
                            {currentActionType === ACTION_TYPES.CYBER_ATTACK_BLACKOUT ? t('actions.blackoutDesc') : t('actions.deepfakeDesc')}
                        </Typography>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                            <Select value={currentParams.target_territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('target_territory_id', e.target.value)}>
                                {renderTerritoryOptions(enemyTerritories)}
                            </Select>
                        </FormControl>
                        <Chip label={t('actions.costCp', { cost: getCyberCost(currentActionType) })} color={(activeFaction?.computing_power ?? 0) >= getCyberCost(currentActionType) ? 'success' : 'error'} variant="outlined" size="small" />
                    </Stack>
                );
            case ACTION_TYPES.CYBER_ATTACK_HEIST:
                return (
                    <Stack spacing={1.5}>
                        <Typography variant="body2" color="text.secondary">{t('actions.heistDesc')}</Typography>
                        <FormControl size="small" fullWidth>
                            <InputLabel>{t('actions.targetFaction')}</InputLabel>
                            <Select value={currentParams.target_faction_id || ''} label={t('actions.targetFaction')} onChange={(e) => handleParamChange('target_faction_id', e.target.value)}>
                                {otherFactions.map((faction) => <MenuItem key={faction.id} value={faction.id}>{faction.name}</MenuItem>)}
                            </Select>
                        </FormControl>
                        <Chip label={t('actions.costCp', { cost: COSTS.CYBER_HEIST ?? 0 })} color={(activeFaction?.computing_power ?? 0) >= (COSTS.CYBER_HEIST ?? 0) ? 'success' : 'error'} variant="outlined" size="small" />
                    </Stack>
                );
            case ACTION_TYPES.SCOUT:
                return (
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(enemyTerritories)}
                        </Select>
                    </FormControl>
                );
            default:
                return (
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(playerTerritories)}
                        </Select>
                    </FormControl>
                );
        }
    };

    if (!gameData) {
        return null;
    }

    if (!activeFaction) {
        return null;
    }

    const latestFeedback = lastSubmission ?? playerOperationFeedback;

    return (
        <Box data-testid="player-action-panel" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, minHeight: 0 }}>
            <Box>
                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                    <Box>
                        <Typography variant="h6" component="h3" color="primary">
                            {t('actions.realtimeTitle', { name: activeFaction.name })}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            {t('actions.realtimeHint', { day: turn.number ?? 1 })}
                        </Typography>
                    </Box>
                    <Chip size="small" color="info" variant="outlined" label={t('actions.realtimeBadge')} />
                </Stack>
            </Box>

            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'rgba(2,10,18,0.72)', borderColor: 'rgba(125,248,255,0.18)' }}>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
                    <Stack spacing={0.25}>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                            <BoltIcon fontSize="small" color={remainingAP > 0 ? 'primary' : 'disabled'} />
                            <Typography variant="caption" color="text.secondary">AP</Typography>
                        </Stack>
                        <Typography variant="body2">{t('actions.resourceAp', { remaining: remainingAP, current: activeFaction.actionPoints ?? 0 })}</Typography>
                    </Stack>
                    <Stack spacing={0.25}>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                            <QueueIcon fontSize="small" color="primary" />
                            <Typography variant="caption" color="text.secondary">{t('actions.queue')}</Typography>
                        </Stack>
                        <Typography variant="body2">{t('actions.runningQueue', { running: runningCount, queued: queuedCount, cap: activeFaction.commandQueueCap ?? 4 })}</Typography>
                    </Stack>
                    <Stack spacing={0.25}>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                            <AccountBalanceWalletIcon fontSize="small" color="success" />
                            <Typography variant="caption" color="text.secondary">{t('actions.money')}</Typography>
                        </Stack>
                        <Typography variant="body2">{t('actions.resourceMoney', { money: activeFaction.money ?? 0 })}</Typography>
                    </Stack>
                    <Stack spacing={0.25}>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                            <MemoryIcon fontSize="small" color="secondary" />
                            <Typography variant="caption" color="text.secondary">{t('actions.compute')}</Typography>
                        </Stack>
                        <Typography variant="body2">{t('actions.resourceCompute', { compute: activeFaction.computing_power ?? 0 })}</Typography>
                    </Stack>
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                    {t('actions.resourceReserved', {
                        money: activeFaction.reservedMoney ?? 0,
                        compute: activeFaction.reservedComputingPower ?? 0,
                    })}
                </Typography>
            </Paper>

            {latestFeedback ? (
                <Alert severity={(latestFeedback.rejected ?? 0) > 0 ? 'warning' : 'info'} sx={{ py: 0.5 }}>
                    <Typography variant="caption" sx={{ display: 'block' }}>
                        {t('actions.admissionLine', {
                            accepted: latestFeedback.accepted ?? 0,
                            deferred: latestFeedback.deferred ?? 0,
                            rejected: latestFeedback.rejected ?? 0,
                        })}
                    </Typography>
                    {[...(latestFeedback.deferredReasons ?? []), ...(latestFeedback.rejectedReasons ?? [])].slice(0, 2).map((reason, index) => (
                        <Typography key={`${reason}-${index}`} variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                            {reason}
                        </Typography>
                    ))}
                </Alert>
            ) : null}

            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'rgba(4,12,22,0.74)' }}>
                <Typography variant="subtitle2" gutterBottom>{t('actions.step1')}</Typography>
                {actionGroups.map((group) => (
                    <Box key={group.labelKey} sx={{ mb: 1.25 }}>
                        <Typography variant="caption" sx={{ color: `${group.color}.main`, fontWeight: 700 }}>{group.label}</Typography>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                            {group.actions.map((actionKey) => (
                                <Chip
                                    key={actionKey}
                                    data-testid={`player-action-${actionKey}`}
                                    label={actionKey}
                                    onClick={() => selectActionType(actionKey)}
                                    variant={currentActionType === actionKey ? 'filled' : 'outlined'}
                                    color={currentActionType === actionKey ? group.color : 'default'}
                                    size="small"
                                    sx={{ maxWidth: '100%' }}
                                />
                            ))}
                        </Box>
                    </Box>
                ))}
            </Paper>

            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'rgba(4,12,22,0.74)' }}>
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                    <Typography variant="subtitle2">{t('actions.step2')}</Typography>
                    <Chip size="small" variant="outlined" label={`${currentActionType} · AP ${getActionPointCost(currentActionType)}`} />
                </Stack>
                {renderParamInputs()}
                <Button
                    variant="outlined"
                    startIcon={<AddCircleIcon />}
                    onClick={handleAddAction}
                    sx={{ mt: 1.5 }}
                    size="small"
                    fullWidth
                >
                    {t('actions.add')}
                </Button>
            </Paper>

            <Paper variant="outlined" sx={{ p: 1, display: 'flex', flexDirection: 'column', minHeight: 160, bgcolor: 'rgba(4,12,22,0.74)' }}>
                <Typography variant="subtitle2" sx={{ px: 0.5, mb: 0.75 }}>{t('actions.step3')}</Typography>
                <List dense sx={{ flexGrow: 1, overflowY: 'auto', bgcolor: 'rgba(0,0,0,0.24)', borderRadius: 1, p: 0.75 }}>
                    {stagedActions.length === 0 && (
                        <ListItem>
                            <ListItemText primary={t('actions.noPlan')} sx={{ textAlign: 'center', color: 'text.secondary' }} />
                        </ListItem>
                    )}
                    {stagedActions.map((action, index) => (
                        <ListItem
                            key={`${action.type}-${index}`}
                            secondaryAction={<IconButton edge="end" aria-label={t('common.delete')} onClick={() => handleRemoveAction(index)}><DeleteIcon fontSize="small" /></IconButton>}
                            sx={{ bgcolor: 'rgba(255,255,255,0.04)', mb: 0.5, borderRadius: 1, py: 0.5, px: 1 }}
                        >
                            <ListItemText primary={formatAction(action)} />
                        </ListItem>
                    ))}
                </List>
                <Divider sx={{ my: 1 }} />
                <Typography variant="caption" color={remainingAP <= 0 ? 'warning.light' : 'text.secondary'}>
                    {t('actions.plannedCost', { count: stagedActions.length, ap: stagedApCost })}
                </Typography>
            </Paper>

            <Button
                data-testid="player-submit-operations"
                variant="contained"
                color="primary"
                size="large"
                startIcon={<SendIcon />}
                onClick={handleSubmitOperations}
                disabled={isSubmitting || stagedActions.length === 0}
                sx={{ flexShrink: 0, fontWeight: 800, letterSpacing: 0 }}
            >
                {t('actions.submitOrders')}
            </Button>
        </Box>
    );
};

export default PlayerActionPanel;
