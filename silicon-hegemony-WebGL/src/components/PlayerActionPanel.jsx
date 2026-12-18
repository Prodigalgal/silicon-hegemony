/**
 * @file PlayerActionPanel.jsx
 * @description 实时制玩家手动指挥面板。玩家提交 proposal，由实时准入控制写入 operation/job 队列。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { playerActionDraftCleared, submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import {
    arePlayerActionPanelViewModelsEqual,
    selectPlayerActionPanelViewModel,
} from '@silicon-hegemony/core/store/playerActionPanelSelectors.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import {
    buildStrategicWeaponsIaSummary,
    translateUi,
} from '../i18n/translations.js';
import { tacticalAudio } from '../services/tacticalAudio.js';
import {
    ACTION_POINT_COSTS,
    ACTION_TYPES,
    COSTS,
    TECH_DOCTRINES,
} from '@silicon-hegemony/core/game/constants.js';
import { PLAYER_ACTION_GROUPS } from '@silicon-hegemony/core/game/playerActionCatalog.js';
import { isRetiredGroundAction } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { isStrategicFactionPolicy, usesStrategicCommand } from '@silicon-hegemony/core/game/battlefield/autonomy/strategicCommandPolicy.js';
import { AutonomyGoalsMenu } from './hud/AutonomyGoalsControls.jsx';
import { getAdjacentTerritories } from '@silicon-hegemony/core/game/mapUtils.js';
import { resolveDiplomacyAndCyberModifiers } from '@silicon-hegemony/core/game/unifiedModifiers.js';
import { actionValidationRules } from '@silicon-hegemony/core/game/actionValidation.js';
import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import {
    STRATEGIC_WEAPON_TYPES,
    listStrategicWeaponProfiles,
} from '@silicon-hegemony/core/game/strategicWeaponCatalog.js';
import { getTechnologyProgressView } from '@silicon-hegemony/core/game/technologySystem.js';
import { PRODUCTION_FOCUS_PRESETS } from '@silicon-hegemony/core/game/productionFocusSystem.js';
import {
    Alert,
    Box,
    Button,
    Chip,
    Divider,
    IconButton,
    LinearProgress,
    List,
    ListItem,
    ListItemText,
    Paper,
    Stack,
    Typography,
} from '@mui/material';
import AddCircleIcon from '@mui/icons-material/AddCircle';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import BoltIcon from '@mui/icons-material/Bolt';
import DeleteIcon from '@mui/icons-material/Delete';
import MemoryIcon from '@mui/icons-material/Memory';
import QueueIcon from '@mui/icons-material/Queue';
import SendIcon from '@mui/icons-material/Send';
import ActionParamFields from './action-panel/ActionParamFields.jsx';

const DEFAULT_ACTION_TYPE = ACTION_TYPES.BUILD_CIVILIAN_FACTORY;
const PLAYER_DEPLOYABLE_ENTITY_TYPES = Object.freeze([
    UNIT_ENTITY_TYPES.INFANTRY,
    UNIT_ENTITY_TYPES.MILITIA,
    UNIT_ENTITY_TYPES.ENGINEER,
    UNIT_ENTITY_TYPES.RECON,
    VEHICLE_ENTITY_TYPES.ARMORED_CAR,
    VEHICLE_ENTITY_TYPES.TANK,
    VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
    VEHICLE_ENTITY_TYPES.DRONE,
    VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
    VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT,
    VEHICLE_ENTITY_TYPES.CARRIER_FIGHTER,
    VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT,
    VEHICLE_ENTITY_TYPES.WARSHIP,
    BUILDING_ENTITY_TYPES.MISSILE_SILO,
    BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
    BUILDING_ENTITY_TYPES.FORTIFICATION,
    BUILDING_ENTITY_TYPES.AIRBASE,
    BUILDING_ENTITY_TYPES.NAVAL_BASE,
]);
const STRATEGIC_WEAPON_OPTIONS = listStrategicWeaponProfiles();

function getActionPointCost(actionType) {
    return ACTION_POINT_COSTS[actionType] ?? 1;
}

function getCyberCost(actionType, faction = null) {
    let base = 0;
    if (actionType === ACTION_TYPES.CYBER_ATTACK_BLACKOUT) base = COSTS.CYBER_BLACKOUT ?? 0;
    else if (actionType === ACTION_TYPES.CYBER_ATTACK_HEIST) base = COSTS.CYBER_HEIST ?? 0;
    else if (actionType === ACTION_TYPES.CYBER_ATTACK_DEEPFAKE) base = COSTS.CYBER_DEEPFAKE ?? 0;
    else if (actionType === ACTION_TYPES.COGNITIVE_DECOY) base = COSTS.COGNITIVE_DECOY ?? 80;
    if (base <= 0) return 0;
    const cyberMult = faction?.id
        ? resolveDiplomacyAndCyberModifiers({ factions: { [faction.id]: faction } }, faction.id).cyberCostMult
        : 1.0;
    return Math.round(base * cyberMult);
}

function getTerritoryName(territory) {
    return territory?.name ?? territory?.id ?? '';
}

export default function PlayerActionPanel() {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const liveGame = useSelector((state) => state.game?.game);
    const viewModel = useSelector(selectPlayerActionPanelViewModel, arePlayerActionPanelViewModelsEqual);
    const {
        activeFaction,
        activeFactionId,
        enemyTerritories,
        factions = {},
        gameAvailable,
        otherFactions,
        playerActionDraft,
        playerOperationFeedback = null,
        playerTerritories,
        queuedCount,
        runningCount,
        selectedTerritoryId,
        territories = {},
        turnNumber,
    } = viewModel;

    const strategic = useSelector(state => usesStrategicCommand(state.game?.game));
    const defaultAction = strategic ? ACTION_TYPES.RESEARCH_TECHNOLOGY : DEFAULT_ACTION_TYPE;
    const [stagedActions, setStagedActions] = useState([]);
    const [currentActionType, setCurrentActionType] = useState(defaultAction);
    const [currentParams, setCurrentParams] = useState({});
    const [lastSubmission, setLastSubmission] = useState(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const pixelSandboxEnabled = useSelector((state) => Boolean(state.game?.game?.pixelSandboxEnabled));
    const actionGroups = useMemo(() => PLAYER_ACTION_GROUPS.map((group) => ({
        ...group,
        actions: group.actions.filter(action => strategic ? isStrategicFactionPolicy({ type: action })
            : !pixelSandboxEnabled || !isRetiredGroundAction(action)),
        label: t(group.labelKey),
    })).filter(group => group.actions.length), [pixelSandboxEnabled, strategic, t]);
    const allTerritories = useMemo(
        () => Object.values(territories || {}).sort((left, right) => left.id.localeCompare(right.id)),
        [territories],
    );
    const strikeTargetTerritories = useMemo(
        () => allTerritories.filter((territory) => territory.owner !== activeFactionId),
        [activeFactionId, allTerritories],
    );
    const worldSites = useSelector(state => state.game?.game?.worldSites);
    const technologyOptions = useMemo(
        () => (activeFaction ? getTechnologyProgressView(activeFaction, { worldSites, territories, pixelSandboxEnabled }) : []),
        [activeFaction, worldSites, territories, pixelSandboxEnabled],
    );
    const strategicSummary = useMemo(() => buildStrategicWeaponsIaSummary(liveGame, activeFactionId, {
        language,
        weaponType: currentParams.weapon_type || STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
        targetTerritoryId: currentParams.to_territory_id || null,
    }), [liveGame, activeFactionId, language, currentParams.weapon_type, currentParams.to_territory_id]);

    useEffect(() => {
        setStagedActions([]);
        setCurrentParams({});
        setLastSubmission(null);
        setCurrentActionType(defaultAction);
    }, [activeFactionId, defaultAction]);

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
        if (strategic && !isStrategicFactionPolicy(playerActionDraft)) {
            dispatch(playerActionDraftCleared());
            return;
        }
        setCurrentActionType(playerActionDraft.type);
        setCurrentParams(playerActionDraft.params ?? {});
        dispatch(playerActionDraftCleared());
    }, [activeFactionId, dispatch, playerActionDraft, strategic]);

    const stagedApCost = useMemo(
        () => stagedActions.reduce((sum, action) => sum + getActionPointCost(action.type), 0),
        [stagedActions],
    );
    const remainingAP = Math.max(0, (activeFaction?.actionPoints ?? 0) - stagedApCost);

    const handleParamChange = (field, value) => {
        setCurrentParams((prev) => ({
            ...prev,
            [field]: value,
            ...(field === 'from_territory_id' ? { entityPolicy: undefined } : {}),
        }));
    };

    const getTerritoryLabel = (territoryId) => {
        const territory = territories[territoryId];
        if (!territory) return territoryId;
        return `${getTerritoryName(territory)} · ${territory.id}`;
    };
    const getEntityTypeLabel = (entityType) => t(`entities.${entityType}`);
    const getWeaponTypeLabel = (weaponType) => t(`weapons.${weaponType}`);
    const getActionTypeLabel = (actionType) => t(`actions.type.${actionType}`);
    const getProductionFocusLabel = (preset) => t(`productionFocus.${preset}.name`);

    const buildParamsFromSelectedTerritory = (actionType) => {
        if (!activeFactionId) return {};
        const selectedTerritory = territories[selectedTerritoryId];
        if (!selectedTerritory) return {};

        const isOwned = selectedTerritory.owner === activeFactionId;
        const adjacentOwned = getAdjacentTerritories(selectedTerritory.id)
            .map((territoryId) => territories[territoryId])
            .find((territory) => territory?.owner === activeFactionId);

        if (actionType === ACTION_TYPES.DEPLOY_ENTITY) {
            return { territory_id: selectedTerritory.id, entity_type: UNIT_ENTITY_TYPES.INFANTRY };
        }
        if (actionType === ACTION_TYPES.STRATEGIC_STRIKE) {
            return {
                from_territory_id: isOwned ? selectedTerritory.id : playerTerritories[0]?.id,
                to_territory_id: isOwned ? '' : selectedTerritory.id,
                weapon_type: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
            };
        }
        if (isOwned && [
            ACTION_TYPES.RECRUIT,
            ACTION_TYPES.BUILD_FACTORY,
            ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
            ACTION_TYPES.BUILD_FORTIFICATION,
            ACTION_TYPES.BUILD_AIRBASE,
            ACTION_TYPES.BUILD_NAVAL_BASE,
            ACTION_TYPES.BUILD_PROPAGANDA_TOWER,
            ACTION_TYPES.BUILD_SUPPLY_DEPOT,
            ACTION_TYPES.ADJUST_PRODUCTION_FOCUS,
            ACTION_TYPES.PROPAGANDA,
            ACTION_TYPES.LOBBYING,
            ACTION_TYPES.RECRUIT_GENERAL,
        ].includes(actionType)) {
            return {
                territory_id: selectedTerritory.id,
                focus_preset: actionType === ACTION_TYPES.ADJUST_PRODUCTION_FOCUS
                    ? PRODUCTION_FOCUS_PRESETS.BALANCED
                    : undefined,
            };
        }
        if (isOwned && [
            ACTION_TYPES.ATTACK,
            ACTION_TYPES.AMPHIBIOUS_ASSAULT,
            ACTION_TYPES.AIR_SORTIE,
            ACTION_TYPES.NAVAL_OPERATION,
            ACTION_TYPES.MOVE,
            ACTION_TYPES.MOVE_SUPPLY,
        ].includes(actionType)) {
            return { from_territory_id: selectedTerritory.id };
        }
        if (!isOwned && [ACTION_TYPES.AIR_SORTIE, ACTION_TYPES.NAVAL_OPERATION, ACTION_TYPES.AMPHIBIOUS_ASSAULT].includes(actionType)) {
            return {
                from_territory_id: playerTerritories[0]?.id || '',
                to_territory_id: selectedTerritory.id,
            };
        }
        if (!isOwned && actionType === ACTION_TYPES.ATTACK && adjacentOwned) {
            return { from_territory_id: adjacentOwned.id, to_territory_id: selectedTerritory.id };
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
        tacticalAudio.playSelect();
        setCurrentActionType(type);
        setCurrentParams(buildParamsFromSelectedTerritory(type));
    };

    const handleAddAction = () => {
        if (!activeFaction?.isHuman) {
            tacticalAudio.playCivicDenial();
            dispatch(showSnackbar({ message: t('actions.noHumanFaction'), severity: 'warning' }));
            return;
        }
        const validationRule = actionValidationRules[currentActionType];
        if (validationRule) {
            const errorMessage = validationRule(currentParams, { territories });
            if (errorMessage) {
                tacticalAudio.playCivicDenial();
                dispatch(showSnackbar({ message: t('actions.invalid', { message: errorMessage }), severity: 'warning' }));
                return;
            }
        }
        const cost = getActionPointCost(currentActionType);
        if (remainingAP < cost) {
            tacticalAudio.playCivicDenial();
            dispatch(showSnackbar({ message: t('actions.notEnoughAp'), severity: 'error' }));
            return;
        }
        const cpCost = getCyberCost(currentActionType, activeFaction);
        if (cpCost > 0 && (activeFaction?.computing_power ?? 0) < cpCost) {
            tacticalAudio.playCivicDenial();
            dispatch(showSnackbar({ message: t('actions.notEnoughCp', { cost: cpCost }), severity: 'error' }));
            return;
        }
        tacticalAudio.playClick();
        setStagedActions((prev) => [...prev, { type: currentActionType, ...currentParams }]);
        dispatch(showSnackbar({ message: t('actions.added', { type: getActionTypeLabel(currentActionType) }), severity: 'success' }));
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
                const types = stagedActions.map((a) => a.type);
                if (types.includes(ACTION_TYPES.STRATEGIC_STRIKE)) {
                    tacticalAudio.playMissileLaunch({ allowUnlock: true, pauseSensitive: false });
                } else if (types.includes(ACTION_TYPES.DECLARE_WAR)) {
                    tacticalAudio.playDiplomacyEvent('war', { allowUnlock: true, pauseSensitive: false });
                } else if (types.includes(ACTION_TYPES.PROPOSE_CEASEFIRE)) {
                    tacticalAudio.playDiplomacyEvent('ceasefire', { allowUnlock: true, pauseSensitive: false });
                } else if (types.includes(ACTION_TYPES.PROPOSE_ALLIANCE)) {
                    tacticalAudio.playDiplomacyEvent('alliance', { allowUnlock: true, pauseSensitive: false });
                } else if (types.some((tp) => [
                    ACTION_TYPES.CYBER_ATTACK_BLACKOUT,
                    ACTION_TYPES.CYBER_ATTACK_HEIST,
                    ACTION_TYPES.CYBER_ATTACK_DEEPFAKE,
                    ACTION_TYPES.COGNITIVE_DECOY,
                ].includes(tp))) {
                    tacticalAudio.playCyberEvent(
                        types.includes(ACTION_TYPES.COGNITIVE_DECOY) ? 'decoy' : 'attack',
                        { allowUnlock: true, pauseSensitive: false },
                    );
                } else {
                    tacticalAudio.playOrder();
                }
                setStagedActions([]);
            } else if ((feedback?.rejected ?? 0) > 0) {
                tacticalAudio.playCivicDenial();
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
        if ([
            ACTION_TYPES.ATTACK,
            ACTION_TYPES.AMPHIBIOUS_ASSAULT,
            ACTION_TYPES.AIR_SORTIE,
            ACTION_TYPES.NAVAL_OPERATION,
            ACTION_TYPES.MOVE,
            ACTION_TYPES.MOVE_SUPPLY,
            ACTION_TYPES.STRATEGIC_STRIKE,
            ACTION_TYPES.SCOUT,
        ].includes(action.type)) {
            const explicitCount = action.entityPolicy?.entityIds?.length || 0;
            details.push(
                explicitCount > 0
                    ? t('actions.detail.selectedCorps', { count: explicitCount })
                    : t('actions.detail.autoAssignEntities'),
            );
        }
        if (action.entity_type) details.push(t('actions.detail.entityType', { type: getEntityTypeLabel(action.entity_type) }));
        if (action.weapon_type) details.push(t('actions.detail.weaponType', { type: getWeaponTypeLabel(action.weapon_type) }));
        if (action.policy) {
            const pKey = `policies.${action.policy}`;
            const pVal = t(pKey);
            details.push(t('actions.detail.policy', { policy: pVal !== pKey ? pVal : action.policy }));
        }
        if (action.rate) {
            const rKey = `taxRates.${action.rate}`;
            const rVal = t(rKey);
            details.push(t('actions.detail.taxRate', { rate: rVal !== rKey ? rVal : action.rate }));
        }
        if (action.focus_preset) details.push(t('actions.detail.productionFocus', { focus: getProductionFocusLabel(action.focus_preset) }));
        if (action.subtype) {
            const sKey = `espionage.${action.subtype}`;
            const sVal = t(sKey);
            details.push(t('actions.detail.subtype', { subtype: sVal !== sKey ? sVal : action.subtype }));
        }
        if (action.doctrine) {
            const dKey = `doctrines.${action.doctrine}.name`;
            const dVal = t(dKey);
            details.push(t('actions.detail.doctrine', { doctrine: dVal !== dKey ? dVal : (TECH_DOCTRINES[action.doctrine]?.name ?? action.doctrine) }));
        }
        if (action.technology_id) details.push(t('actions.detail.technology', { technology: t(`technology.${action.technology_id}.name`) }));
        if (action.general_id) {
            const gen = (activeFaction?.generals ?? []).find((general) => general.id === action.general_id);
            details.push(t('actions.detail.general', { general: gen ? gen.name : t('common.unknown') }));
        }
        const groupInfo = actionGroups.find((group) => group.actions.includes(action.type));
        return (
            <Stack spacing={0.5}>
                <Stack direction="row" spacing={1} alignItems="center">
                    <Chip label={getActionTypeLabel(action.type)} color={groupInfo?.color || 'default'} size="small" />
                    <Chip label={`AP ${getActionPointCost(action.type)}`} size="small" variant="outlined" />
                </Stack>
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    {details.length > 0 ? details.join(' · ') : t('actions.noExtraParams')}
                </Typography>
            </Stack>
        );
    };

    if (!gameAvailable || !activeFaction) return null;
    const latestFeedback = lastSubmission ?? playerOperationFeedback;

    return (
        <Box data-testid="player-action-panel" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, minHeight: 0 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                <Box>
                    <Typography variant="h6" component="h3" color="primary">
                        {t('actions.realtimeTitle', { name: activeFaction.name })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        {t('actions.realtimeHint', { day: turnNumber ?? 1 })}
                    </Typography>
                </Box>
                <Chip size="small" color="info" variant="outlined" label={t('actions.realtimeBadge')} />
            </Stack>

            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'rgba(15, 23, 42, 0.56)' }}>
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
                    {t('actions.resourceReserved', { money: activeFaction.reservedMoney ?? 0, compute: activeFaction.reservedComputingPower ?? 0 })}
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

            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'rgba(15, 23, 42, 0.48)' }}>
                <Typography variant="subtitle2" gutterBottom>{t('actions.step1')}</Typography>
                {strategic && <AutonomyGoalsMenu factionId={activeFactionId} initialTerritoryId={selectedTerritoryId} />}
                {actionGroups.map((group) => (
                    <Box key={group.labelKey} sx={{ mb: 1.15 }}>
                        <Typography variant="caption" sx={{ color: `${group.color}.main`, fontWeight: 700 }}>{group.label}</Typography>
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.45 }}>
                            {group.actions.map((actionKey) => (
                                <Chip
                                    key={actionKey}
                                    data-testid={`player-action-${actionKey}`}
                                    label={getActionTypeLabel(actionKey)}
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

            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: 'rgba(15, 23, 42, 0.48)' }}>
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                    <Typography variant="subtitle2">{t('actions.step2')}</Typography>
                    <Chip size="small" variant="outlined" label={`${getActionTypeLabel(currentActionType)} · AP ${getActionPointCost(currentActionType)}`} />
                </Stack>
                {currentActionType === ACTION_TYPES.STRATEGIC_STRIKE && (
                    <Box
                        data-testid="strategic-strike-readiness"
                        sx={{
                            mb: 1.25,
                            p: 0.9,
                            borderRadius: 1,
                            bgcolor: 'rgba(8, 15, 29, 0.78)',
                            border: '1px solid rgba(56, 189, 248, 0.28)',
                        }}
                    >
                        <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={0.5} sx={{ mb: 0.6 }}>
                            <Typography variant="caption" color="primary.light" fontWeight={800}>
                                {translateUi(language, 'strategic.readinessTitle')}
                            </Typography>
                            <Stack direction="row" spacing={0.45} flexWrap="wrap">
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    color={strategicSummary.launchers.ready > 0 ? 'info' : 'warning'}
                                    label={`${translateUi(language, 'strategic.launchers')} ${strategicSummary.launchers.ready}/${strategicSummary.launchers.total}`}
                                    sx={{ height: 18, fontSize: '0.6rem' }}
                                />
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    label={translateUi(language, 'strategic.missilesReady', { count: strategicSummary.stockpile.totalMissiles })}
                                    sx={{ height: 18, fontSize: '0.6rem' }}
                                />
                                <Chip
                                    size="small"
                                    variant="outlined"
                                    label={`${translateUi(language, 'strategic.silosCount', { count: strategicSummary.launchers.silos })} · ${translateUi(language, 'strategic.mobileCount', { count: strategicSummary.launchers.mobile })}`}
                                    sx={{ height: 18, fontSize: '0.6rem' }}
                                />
                            </Stack>
                        </Stack>
                        <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45, mb: 0.65 }}>
                            {strategicSummary.availableWeapons.map((weapon) => {
                                const selected = (currentParams.weapon_type || STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE) === weapon.id;
                                return (
                                    <Chip
                                        key={weapon.id}
                                        size="small"
                                        clickable={weapon.available}
                                        color={selected ? 'primary' : weapon.readyCount > 0 ? 'info' : 'default'}
                                        variant={selected ? 'filled' : 'outlined'}
                                        label={`${getWeaponTypeLabel(weapon.id)} (${weapon.readyCount})`}
                                        onClick={weapon.available ? () => {
                                            tacticalAudio.playSelect();
                                            handleParamChange('weapon_type', weapon.id);
                                        } : undefined}
                                        sx={{ height: 20, fontSize: '0.62rem', opacity: weapon.available ? 1 : 0.5 }}
                                    />
                                );
                            })}
                        </Stack>
                        {strategicSummary.selectedTargetAssessment ? (
                            <Box sx={{ pt: 0.5, borderTop: '1px solid rgba(148,163,184,0.16)' }}>
                                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={0.45}>
                                    <Typography variant="caption" fontWeight={700} noWrap>
                                        {strategicSummary.selectedTargetAssessment.targetName}
                                    </Typography>
                                    <Stack direction="row" spacing={0.4} flexWrap="wrap">
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            label={translateUi(language, 'strategic.airDefenseSites', { count: strategicSummary.selectedTargetAssessment.interceptorCount })}
                                            sx={{ height: 17, fontSize: '0.58rem' }}
                                        />
                                        <Chip
                                            size="small"
                                            color={strategicSummary.selectedTargetAssessment.riskBand === 'high' ? 'error' : strategicSummary.selectedTargetAssessment.riskBand === 'medium' ? 'warning' : 'success'}
                                            label={`${translateUi(language, 'strategic.interceptPct', { percent: strategicSummary.selectedTargetAssessment.estimatedInterceptPct })} · ${strategicSummary.selectedTargetAssessment.riskLabel}`}
                                            sx={{ height: 17, fontSize: '0.58rem', fontWeight: 700 }}
                                        />
                                        {strategicSummary.selectedTargetAssessment.powerDegraded && (
                                            <Chip
                                                size="small"
                                                color="info"
                                                variant="outlined"
                                                label={`${translateUi(language, 'strategic.powerDegraded')} (${translateUi(language, 'strategic.interceptBase', { percent: strategicSummary.selectedTargetAssessment.baseInterceptPct })})`}
                                                sx={{ height: 17, fontSize: '0.58rem' }}
                                            />
                                        )}
                                        {strategicSummary.selectedTargetAssessment.interceptorCount > 0 && (
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                label={translateUi(language, strategicSummary.selectedTargetAssessment.radarDetected ? 'strategic.radarTracked' : 'strategic.radarUnassisted')}
                                                sx={{ height: 17, fontSize: '0.56rem' }}
                                            />
                                        )}
                                    </Stack>
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={strategicSummary.selectedTargetAssessment.estimatedInterceptPct}
                                    color={strategicSummary.selectedTargetAssessment.riskBand === 'high' ? 'error' : strategicSummary.selectedTargetAssessment.riskBand === 'medium' ? 'warning' : 'success'}
                                    sx={{ height: 4, borderRadius: 2, mt: 0.45 }}
                                />
                            </Box>
                        ) : null}
                        {!currentParams.to_territory_id && strategicSummary.targetAssessments.length > 0 && (
                            <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.4, mt: 0.6 }}>
                                {strategicSummary.targetAssessments.slice(0, 3).map((cand) => (
                                    <Chip
                                        key={cand.targetTerritoryId}
                                        size="small"
                                        clickable
                                        variant="outlined"
                                        color={cand.riskBand === 'high' ? 'error' : cand.riskBand === 'medium' ? 'warning' : 'success'}
                                        label={`${cand.targetName} · ${cand.estimatedInterceptPct}%`}
                                        onClick={() => {
                                            tacticalAudio.playSelect();
                                            if (!currentParams.from_territory_id && (cand.fromTerritoryId || playerTerritories[0]?.id)) {
                                                handleParamChange('from_territory_id', cand.fromTerritoryId || playerTerritories[0].id);
                                            }
                                            handleParamChange('to_territory_id', cand.targetTerritoryId);
                                        }}
                                        sx={{ height: 20, fontSize: '0.6rem' }}
                                    />
                                ))}
                            </Stack>
                        )}
                    </Box>
                )}
                <ActionParamFields
                    activeFaction={activeFaction}
                    activeFactionId={activeFactionId}
                    allTerritories={allTerritories}
                    currentActionType={currentActionType}
                    currentParams={currentParams}
                    deployableEntityTypes={PLAYER_DEPLOYABLE_ENTITY_TYPES}
                    enemyTerritories={enemyTerritories}
                    getCyberCost={(type) => getCyberCost(type, activeFaction)}
                    getEntityTypeLabel={getEntityTypeLabel}
                    getProductionFocusLabel={getProductionFocusLabel}
                    getTerritoryLabel={getTerritoryLabel}
                    getWeaponTypeLabel={getWeaponTypeLabel}
                    handleParamChange={handleParamChange}
                    otherFactions={otherFactions}
                    playerTerritories={playerTerritories}
                    strategicWeaponOptions={STRATEGIC_WEAPON_OPTIONS}
                    strikeTargetTerritories={strikeTargetTerritories}
                    technologyOptions={technologyOptions}
                    territories={territories}
                />
                <Button variant="outlined" startIcon={<AddCircleIcon />} onClick={handleAddAction} sx={{ mt: 1.5 }} size="small" fullWidth>
                    {t('actions.add')}
                </Button>
            </Paper>

            <Paper variant="outlined" sx={{ p: 1, display: 'flex', flexDirection: 'column', minHeight: 150, bgcolor: 'rgba(15, 23, 42, 0.48)' }}>
                <Typography variant="subtitle2" sx={{ px: 0.5, mb: 0.75 }}>{t('actions.step3')}</Typography>
                <List dense sx={{ flexGrow: 1, overflowY: 'auto', bgcolor: 'rgba(6, 10, 18, 0.42)', borderRadius: 1, p: 0.75 }}>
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
}
