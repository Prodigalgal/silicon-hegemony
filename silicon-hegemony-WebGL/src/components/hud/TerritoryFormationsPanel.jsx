import { FORMATION_BRANCH_PROFILES, FORMATION_BRANCHES, getFormationProfile, isAirFormation, isNavalFormation, isFormationUnlockedInEra } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { useDispatch, useSelector } from 'react-redux';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { useMemo, useState } from 'react';
import { selectPreferredAirMission, selectPreferredNavalMission, showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { summarizeTerritoryFormations } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import { summarizeFacilityIcons } from '@silicon-hegemony/core/game/formations/territoryFacilities.js';
import { resolveAllContestedOccupations } from '@silicon-hegemony/core/strategic/strategicMapFrontMath.js';
import { getAdjacentTerritories } from '@silicon-hegemony/core/game/mapUtils.js';
import { areFactionsAllied, canShareTerritoryAccess, hasTerritoryControlShare } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { BUILDING_ENTITY_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { isStrategicLauncherOperational } from '@silicon-hegemony/core/game/strategicLauncherSites.js';
import { isStrategicLauncherEntity, STRATEGIC_WEAPON_TYPES } from '@silicon-hegemony/core/game/strategicWeaponCatalog.js';
import {
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    supportsAirMission,
    supportsNavalMission,
    territoryHasNavalBaseOrFleet,
} from '@silicon-hegemony/core/game/missions/airNavalMission.js';
import { getStrategicLauncherStockpile, isStrategicLauncherReady } from '@silicon-hegemony/core/game/strategicCoverage.js';
import { listTerritoryProductionOrders } from '@silicon-hegemony/core/game/formations/armyProductionSystem.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { formationSelected, formationsSelected, submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { TerritoryProduction } from './territoryFormations/TerritoryProduction.jsx';
import { TerritoryCommitAxes, TerritoryFrontline } from './territoryFormations/TerritoryFrontline.jsx';
import { TerritoryFormationList, TerritoryFormationOrders } from './territoryFormations/TerritoryFormationCommands.jsx';
import { TerritoryPhysicalUnits } from './territoryFormations/TerritoryPhysicalUnits.jsx';
import { isPixelFormationProfile, summarizeTerritoryPhysicalUnits } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { recallPhysicalAirSortie } from '@silicon-hegemony/core/game/missions/airNaval/formationAirOperations.js';

const TRAINABLE_BRANCH_ORDER = Object.freeze([
    FORMATION_BRANCHES.INFANTRY_DIVISION,
    FORMATION_BRANCHES.ARMORED_DIVISION,
    FORMATION_BRANCHES.ARTILLERY_BRIGADE,
    FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE,
    FORMATION_BRANCHES.FIGHTER_WING,
    FORMATION_BRANCHES.CARRIER_FIGHTER,
    FORMATION_BRANCHES.STRIKE_WING,
    FORMATION_BRANCHES.NAVAL_FLEET,
    FORMATION_BRANCHES.MISSILE_BRIGADE,
    FORMATION_BRANCHES.HELICOPTER_WING,
    FORMATION_BRANCHES.DESTROYER,
    FORMATION_BRANCHES.SUBMARINE,
    FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP,
    FORMATION_BRANCHES.STRATEGIC_SHIP,
    FORMATION_BRANCHES.CARRIER,
    FORMATION_BRANCHES.LOGISTICS_CORPS,
    FORMATION_BRANCHES.RECON_WING,
]);

const AIR_QUICK_MODES = [
    { id: 'air_superiority', zh: '夺制空', en: 'Air Sup' },
    { id: 'cas', zh: '近距空袭', en: 'CAS' },
    { id: 'strategic_bombing', zh: '战略轰炸', en: 'Bomb' },
];

const NAVAL_QUICK_MODES = [
    { id: 'sea_control', zh: '夺制海', en: 'Sea Ctrl' },
    { id: 'shore_bombardment', zh: '岸炮轰击', en: 'Shore Fire' },
    { id: 'blockade', zh: '海上封锁', en: 'Blockade' },
];

export default function TerritoryFormationsPanel({ territory, territories = {}, factions, activeFaction, totalWarSandbox, strategicCommand = false }) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const isEn = language === 'en';
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const selectedFormationIdsRaw = useSelector((state) => state.game.view.selectedFormationIds);
    const selectedTileId = useSelector((state) => state.game?.view?.selectedTileId ?? null);
    const campaignMap = useSelector((state) => state.game?.game?.campaignMap ?? null);
    const tacticalTiles = useSelector((state) => state.game?.game?.tacticalTiles ?? null);
    const worldSites = useSelector((state) => state.game?.game?.worldSites ?? null);
    const pixelSandboxEnabled = useSelector((state) => Boolean(state.game?.game?.pixelSandboxEnabled));
    const diplomaticTies = useSelector((state) => state.game?.game?.diplomaticTies ?? null);
    const coalitionTarget = useSelector((state) => state.game?.game?.coalitionTarget ?? null);
    const [showAdvancedBranches, setShowAdvancedBranches] = useState(false);
    const diploCtx = useMemo(() => ({
        factions,
        territories,
        totalWarSandbox,
        diplomaticTies: diplomaticTies || {},
        coalitionTarget,
    }), [coalitionTarget, diplomaticTies, factions, territories, totalWarSandbox]);
    const preferredAirMission = useSelector(selectPreferredAirMission);
    const preferredNavalMission = useSelector(selectPreferredNavalMission);
    const [frontPickIds, setFrontPickIds] = useState([]);
    const [submittingFront, setSubmittingFront] = useState(false);

    const selectedIds = useMemo(() => {
        if (Array.isArray(selectedFormationIdsRaw) && selectedFormationIdsRaw.length > 0) {
            return selectedFormationIdsRaw;
        }
        return selectedFormationId ? [selectedFormationId] : [];
    }, [selectedFormationId, selectedFormationIdsRaw]);

    const formations = useMemo(() => pixelSandboxEnabled ? summarizeTerritoryPhysicalUnits(totalWarSandbox, territory?.id, campaignMap)
        : summarizeTerritoryFormations(totalWarSandbox, territory?.id),
    [totalWarSandbox, territory?.id, pixelSandboxEnabled, campaignMap]);
    const facilities = summarizeFacilityIcons(territory);
    const occupation = totalWarSandbox?.occupation?.byTerritoryId?.[territory?.id] || null;
    const allContested = resolveAllContestedOccupations(occupation, territory?.owner ?? null);
    const contested = allContested[0] ?? null;
    const showFrontline = !pixelSandboxEnabled && Boolean(contested || (occupation && (occupation.cohesion ?? 1) < 0.99));
    const missionsById = totalWarSandbox?.missions?.byId || {};

    const adjacentIds = useMemo(
        () => (territory?.id ? getAdjacentTerritories(territory.id).filter((id) => territories?.[id]) : []),
        [territories, territory?.id],
    );

    const isPlayerTerritory = Boolean(activeFaction?.isHuman && hasTerritoryControlShare(territory, activeFaction?.id));
    const isAlliedTerritory = Boolean(
        activeFaction?.isHuman
        && territory?.owner
        && territory.owner !== activeFaction.id
        && areFactionsAllied(diploCtx, activeFaction.id, territory.owner),
    );
    const adjacentCommitAxes = useMemo(() => {
        if (pixelSandboxEnabled || !activeFaction?.isHuman || !territory?.id || isPlayerTerritory || isAlliedTerritory) return [];
        return adjacentIds
            .filter((adjId) => canShareTerritoryAccess(diploCtx, activeFaction.id, territories?.[adjId]?.owner))
            .map((adjId) => {
                const corps = summarizeTerritoryFormations(totalWarSandbox, adjId)
                    .filter((f) => f.factionId === activeFaction.id && f.canAssault);
                return { fromTerritoryId: adjId, fromTerritory: territories[adjId], corps };
            })
            .filter((axis) => axis.corps.length > 0);
    }, [activeFaction?.id, activeFaction?.isHuman, adjacentIds, diploCtx, isAlliedTerritory, isPlayerTerritory, pixelSandboxEnabled, territories, territory?.id, totalWarSandbox]);

    const idleOwnedInTerritory = useMemo(() => (isPlayerTerritory || isAlliedTerritory)
        ? formations.filter((f) => f.factionId === activeFaction?.id && !f.missionId && f.state === 'idle')
        : [], [activeFaction?.id, formations, isAlliedTerritory, isPlayerTerritory]);
    const siloLaunchers = useMemo(() => {
        if (!isPlayerTerritory) return [];
        const entities = totalWarSandbox?.entities;
        return (entities?.byTerritoryId?.[territory?.id] ?? [])
            .map((id) => entities.byId[id])
            .filter((entity) => entity?.type === BUILDING_ENTITY_TYPES.MISSILE_SILO && entity.factionId === activeFaction?.id
                && isStrategicLauncherOperational({ worldSites, pixelSandboxEnabled }, entity));
    }, [activeFaction?.id, isPlayerTerritory, pixelSandboxEnabled, territory?.id, totalWarSandbox, worldSites]);
    const selectedSilo = siloLaunchers.find((silo) => selectedIds.includes(silo.id) && !silo.missionId);
    const selectedOwnedInTerritory = useMemo(() => selectedSilo
        ? [selectedSilo]
        : idleOwnedInTerritory.filter((formation) => selectedIds.includes(formation.id)), [idleOwnedInTerritory, selectedIds, selectedSilo]);
    const selectedAreAir = selectedOwnedInTerritory.length > 0 && selectedOwnedInTerritory.every((f) => isAirFormation(f));
    const selectedAreNaval = selectedOwnedInTerritory.length > 0 && selectedOwnedInTerritory.every((f) => isNavalFormation(f));
    const selectedCanStrike = selectedOwnedInTerritory.length === 1 && isStrategicLauncherEntity(selectedOwnedInTerritory[0]);
    const availableAirModes = selectedAreAir ? AIR_QUICK_MODES.filter((mode) => selectedOwnedInTerritory.every((formation) => supportsAirMission(formation, mode.id))) : [];
    const availableNavalModes = selectedAreNaval ? NAVAL_QUICK_MODES.filter((mode) => selectedOwnedInTerritory.every((formation) => supportsNavalMission(formation, mode.id))) : [];
    const effectiveAirMission = availableAirModes.find((mode) => mode.id === preferredAirMission)?.id ?? availableAirModes[0]?.id;
    const effectiveNavalMission = availableNavalModes.find((mode) => mode.id === preferredNavalMission)?.id ?? availableNavalModes[0]?.id;
    const strikeLauncher = selectedCanStrike ? totalWarSandbox?.entities?.byId?.[selectedOwnedInTerritory[0].id] : null;

    const quickTargetOptions = useMemo(() => {
        if (!activeFaction?.isHuman || !territory?.id || selectedOwnedInTerritory.length === 0) return [];
        const worldCtx = { territories, totalWarSandbox, campaignMap, pixelSandboxEnabled };
        if (selectedAreAir) {
            return Object.values(territories || {})
                .filter((cand) => cand && cand.id !== territory.id
                    && (effectiveAirMission !== 'strategic_bombing' || cand.owner !== activeFaction.id)
                    && selectedOwnedInTerritory.every((formation) => isWithinAirRange(worldCtx, territory.id, cand.id, formation)))
                .sort((a, b) => {
                    const aHostile = a.owner !== activeFaction.id ? 1 : 0;
                    const bHostile = b.owner !== activeFaction.id ? 1 : 0;
                    return bHostile - aHostile || String(a.id).localeCompare(String(b.id));
                })
                .slice(0, 6)
                .map((cand) => ({
                    targetId: cand.id,
                    targetName: cand.name || cand.id,
                    orderMode: 'AIR_SORTIE',
                    isFriendly: cand.owner === activeFaction.id,
                }));
        }
        if (selectedAreNaval) {
            return Object.values(territories || {})
                .filter((cand) => cand && cand.id !== territory.id
                    && (effectiveNavalMission === 'sea_control' || cand.owner !== activeFaction.id)
                    && isTerritoryCoastal(worldCtx, cand.id) && isWithinNavalRange(worldCtx, territory.id, cand.id))
                .sort((a, b) => {
                    const aHostile = a.owner !== activeFaction.id ? 1 : 0;
                    const bHostile = b.owner !== activeFaction.id ? 1 : 0;
                    return bHostile - aHostile || String(a.id).localeCompare(String(b.id));
                })
                .slice(0, 6)
                .map((cand) => ({
                    targetId: cand.id,
                    targetName: cand.name || cand.id,
                    orderMode: 'NAVAL_OPERATION',
                    isFriendly: cand.owner === activeFaction.id,
                }));
        }
        if (selectedOwnedInTerritory.some((formation) => isAirFormation(formation) || isNavalFormation(formation))) return [];
        const strikeOptions = strikeLauncher && isStrategicLauncherReady(strikeLauncher)
            ? Object.values(territories)
                .filter((candidate) => candidate?.id && candidate.id !== territory.id && !canShareTerritoryAccess(diploCtx, activeFaction.id, candidate.owner))
                .slice(0, 6)
                .map((candidate) => ({ targetId: candidate.id, targetName: candidate.name || candidate.id, orderMode: 'STRATEGIC_STRIKE', isFriendly: false }))
            : [];
        if (selectedSilo) return strikeOptions;
        const adjSet = new Set(adjacentIds);
        const landOptions = adjacentIds.map((adjId) => {
            const adjT = territories?.[adjId];
            const isFriendly = canShareTerritoryAccess(diploCtx, activeFaction.id, adjT?.owner);
            const isAllyTile = isFriendly && adjT?.owner !== activeFaction.id;
            return {
                targetId: adjId,
                targetName: isAllyTile ? `${adjT?.name || adjId} (${language === 'en' ? 'Ally' : '协防'})` : (adjT?.name || adjId),
                orderMode: isFriendly ? 'MOVE' : 'ATTACK',
                isFriendly,
            };
        });
        if (selectedCanStrike) return [...strikeOptions, ...landOptions.filter((option) => option.isFriendly)];
        const canLaunchAmphibious = isTerritoryCoastal(worldCtx, territory.id)
            && territoryHasNavalBaseOrFleet(worldCtx, activeFaction.id, territory.id);
        const amphibiousOptions = canLaunchAmphibious
            ? Object.values(territories || {})
                .filter((cand) => (
                    cand
                    && cand.id !== territory.id
                    && cand.owner !== activeFaction.id
                    && !adjSet.has(cand.id)
                    && isTerritoryCoastal(worldCtx, cand.id)
                    && isWithinAmphibiousRange(worldCtx, territory.id, cand.id)
                ))
                .slice(0, 4)
                .map((cand) => ({
                    targetId: cand.id,
                    targetName: cand.name || cand.id,
                    orderMode: 'AMPHIBIOUS_ASSAULT',
                    isFriendly: false,
                }))
            : [];
        return [...landOptions, ...amphibiousOptions];
    }, [
        activeFaction?.id,
        activeFaction?.isHuman,
        adjacentIds,
        campaignMap,
        diploCtx,
        effectiveAirMission,
        effectiveNavalMission,
        language,
        pixelSandboxEnabled,
        selectedAreAir,
        selectedAreNaval,
        selectedCanStrike,
        selectedOwnedInTerritory,
        selectedSilo,
        strikeLauncher,
        territories,
        territory,
        totalWarSandbox,
    ]);

    const territoryProdOrders = listTerritoryProductionOrders(totalWarSandbox, territory?.id);
    const canTrainHere = Boolean(activeFaction?.isHuman && territory?.owner === activeFaction.id && !territory?.isWilderness);

    if (
        formations.length === 0
        && facilities.length === 0
        && !showFrontline
        && adjacentCommitAxes.length === 0
        && !canTrainHere
        && territoryProdOrders.length === 0
    ) {
        return null;
    }

    const cohesionPct = Math.round((Number.isFinite(occupation?.cohesion) ? occupation.cohesion : 1) * 100);

    const ownerColor = territory?.owner ? (factions?.[territory.owner]?.color || '#3b82f6') : '#94a3b8';

    const trend = occupation?.frontTrend || 'holding';
    const trendKey = `formations.trend.${trend}`;
    const trendLabel = t(trendKey) !== trendKey ? t(trendKey) : t('formations.trend.advancing');

    const handleCommitFromHereToAxis = async (targetTerritoryId, orderMode = null) => {
        if (!activeFaction?.isHuman || selectedOwnedInTerritory.length === 0 || submittingFront) return;
        const targetT = territories?.[targetTerritoryId];
        const isFriendlyMove = canShareTerritoryAccess(diploCtx, activeFaction.id, targetT?.owner);
        const entityIds = selectedOwnedInTerritory.map((f) => f.id);
        const targetName = targetT?.name || targetTerritoryId;
        const resolvedMode = orderMode || (isFriendlyMove ? 'MOVE' : 'ATTACK');
        let actionPayload;
        let successKey = isFriendlyMove ? 'formations.moveAssigned' : 'formations.attackAssigned';
        if (resolvedMode === 'AIR_SORTIE') {
            actionPayload = {
                type: ACTION_TYPES.AIR_SORTIE,
                from_territory_id: territory.id,
                to_territory_id: targetTerritoryId,
                air_mission: effectiveAirMission,
                entityPolicy: { count: entityIds.length, entityIds },
            };
            successKey = 'formations.airSortieAssigned';
        } else if (resolvedMode === 'NAVAL_OPERATION') {
            actionPayload = {
                type: ACTION_TYPES.NAVAL_OPERATION,
                from_territory_id: territory.id,
                to_territory_id: targetTerritoryId,
                naval_mission: effectiveNavalMission,
                entityPolicy: { count: entityIds.length, entityIds },
            };
            successKey = 'formations.navalOpAssigned';
        } else if (resolvedMode === 'STRATEGIC_STRIKE') {
            actionPayload = {
                type: ACTION_TYPES.STRATEGIC_STRIKE,
                from_territory_id: territory.id,
                to_territory_id: targetTerritoryId,
                weapon_type: selectedSilo ? STRATEGIC_WEAPON_TYPES.STRATEGIC_ICBM : STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
                entityPolicy: { count: 1, entityIds },
            };
        } else if (resolvedMode === 'AMPHIBIOUS_ASSAULT') {
            actionPayload = {
                type: ACTION_TYPES.AMPHIBIOUS_ASSAULT,
                from_territory_id: territory.id,
                to_territory_id: targetTerritoryId,
                entityPolicy: { count: entityIds.length, entityIds },
            };
            successKey = 'formations.amphibiousAssigned';
        } else {
            actionPayload = {
                type: isFriendlyMove ? ACTION_TYPES.MOVE : ACTION_TYPES.ATTACK,
                from_territory_id: territory.id,
                to_territory_id: targetTerritoryId,
                entityPolicy: { count: entityIds.length, entityIds },
            };
        }
        setSubmittingFront(true);
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [actionPayload],
                metadata: {
                    reason: t('formations.reasonFrontAssign', { count: entityIds.length, target: targetName }),
                },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(formationSelected(null));
                dispatch(showSnackbar({
                    message: resolvedMode === 'STRATEGIC_STRIKE'
                        ? (isEn ? `Strategic strike assigned to ${targetName}.` : `已下达对「${targetName}」的战略打击指令。`)
                        : t(successKey, { target: targetName, count: entityIds.length }),
                    severity: 'success',
                }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleCancelMission = async (missionId) => {
        if (!activeFaction?.isHuman || !missionId || submittingFront) return;
        const outboundMission = missionsById[missionId];
        const shipWillReturn = outboundMission?.progress > 0 && outboundMission.metadata?.navalVoyagesById;
        const aircraftWillReturn = outboundMission && recallPhysicalAirSortie(outboundMission);
        setSubmittingFront(true);
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [{
                    type: ACTION_TYPES.CANCEL_MISSION,
                    mission_id: missionId,
                }],
                metadata: { reason: language === 'en' ? 'Recalled active mission' : '撤回前线作战/机动指令' },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({
                    message: aircraftWillReturn ? (isEn ? 'Sortie recalled. Aircraft are returning to base.' : '已撤回任务，飞机正在返场。')
                        : shipWillReturn ? (isEn ? 'Mission recalled. The ship is returning to port.' : '已撤回任务，舰船正在返港。')
                            : (isEn ? 'Mission recalled. Units are on standby.' : '已撤回任务，单位恢复待命。'),
                    severity: 'info',
                }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleSetStance = async (formationId, stance) => {
        if (!activeFaction?.isHuman || submittingFront) return;
        setSubmittingFront(true);
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [{
                    type: ACTION_TYPES.SET_FORMATION_STANCE,
                    formation_id: formationId,
                    territory_id: territory.id,
                    stance,
                }],
                metadata: { reason: t('formations.stanceChanged', { stance: t(`formations.stance.${stance}`) }) },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({ message: t('formations.stanceChanged', { stance: t(`formations.stance.${stance}`) }), severity: 'info' }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleSplitFormation = async (formationId) => {
        if (!activeFaction?.isHuman || submittingFront) return;
        setSubmittingFront(true);
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [{
                    type: ACTION_TYPES.SPLIT_FORMATION,
                    formation_id: formationId,
                    territory_id: territory.id,
                    ratio: 0.5,
                }],
                metadata: { reason: t('formations.splitSuccess') },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({ message: t('formations.splitSuccess'), severity: 'success' }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleMergeSelected = async () => {
        if (!activeFaction?.isHuman || selectedOwnedInTerritory.length < 2 || submittingFront) return;
        const formationIds = selectedOwnedInTerritory.map((f) => f.id);
        setSubmittingFront(true);
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [{
                    type: ACTION_TYPES.MERGE_FORMATIONS,
                    formation_ids: formationIds,
                    territory_id: territory.id,
                }],
                metadata: { reason: t('formations.mergedSuccess', { count: formationIds.length }) },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({ message: t('formations.mergedSuccess', { count: formationIds.length }), severity: 'success' }));
                dispatch(formationSelected(null));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleReinforceTargetFront = async () => {
        if (!activeFaction?.isHuman || submittingFront) return;
        const chosenSet = new Set(frontPickIds);
        const axisActions = adjacentCommitAxes
            .map((axis) => {
                const chosen = axis.corps.filter((c) => chosenSet.has(c.id)).map((c) => c.id);
                return chosen.length > 0
                    ? {
                        type: ACTION_TYPES.ATTACK,
                        from_territory_id: axis.fromTerritoryId,
                        to_territory_id: territory.id,
                        entityPolicy: { count: chosen.length, entityIds: chosen },
                    }
                    : null;
            })
            .filter(Boolean);
        if (axisActions.length === 0) return;

        setSubmittingFront(true);
        try {
            const totalUnits = axisActions.reduce((s, a) => s + a.entityPolicy.entityIds.length, 0);
            const targetName = territory.name || territory.id;
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: axisActions,
                metadata: {
                    reason: t('formations.reasonMultiAxis', { count: totalUnits, target: targetName }),
                },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                setFrontPickIds([]);
                dispatch(showSnackbar({
                    message: t('formations.frontReinforced', { count: totalUnits, target: targetName }),
                    severity: 'success',
                }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleProduceFormation = async (branchId) => {
        if (!canTrainHere || submittingFront) return;
        const prof = FORMATION_BRANCH_PROFILES[branchId];
        setSubmittingFront(true);
        tacticalAudio.playOrder();
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [{
                    type: ACTION_TYPES.PRODUCE_FORMATION,
                    territory_id: territory.id,
                    tile_id: selectedTileId || undefined,
                    branch: branchId,
                }],
                metadata: {
                    reason: isEn
                        ? `Queue ${prof?.enTitle || branchId} at ${territory.name || territory.id}`
                        : `在 ${territory.name || territory.id} 排产编练 ${prof?.zhTitle || branchId}`,
                },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({
                    message: isEn
                        ? `Started training ${prof?.enTitle || branchId}`
                        : `已开工整训「${prof?.zhTitle || branchId}」，整训完成后将自动部署到地图！`,
                    severity: 'success',
                }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const handleCancelProductionOrder = async (orderId) => {
        if (!activeFaction?.isHuman || !orderId || submittingFront) return;
        setSubmittingFront(true);
        tacticalAudio.playClick();
        try {
            const actionRes = await dispatch(submitPlayerOperations({
                factionId: activeFaction.id,
                actions: [{
                    type: ACTION_TYPES.CANCEL_FORMATION_PRODUCTION,
                    order_id: orderId,
                }],
                metadata: { reason: isEn ? 'Cancel army training order' : '取消军队整训订单' },
            }));
            const feedback = actionRes?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({
                    message: isEn ? 'Training cancelled (75% money & manpower refunded).' : '已取消整训，已返还 75% 资金与兵员。',
                    severity: 'info',
                }));
            }
        } finally {
            setSubmittingFront(false);
        }
    };

    const worldProductionState = {
        territories,
        factions,
        totalWarSandbox,
        campaignMap,
        tacticalTiles,
        worldSites,
        pixelSandboxEnabled,
    };
    const isProvinceCoastal = Boolean(
        territory?.id && isTerritoryCoastal({ territories, totalWarSandbox, campaignMap }, territory.id),
    );
    const productionEra = getFactionEraIndex(activeFaction);
    const visibleBranches = TRAINABLE_BRANCH_ORDER
        .filter((branchId) => pixelSandboxEnabled || branchId !== FORMATION_BRANCHES.CARRIER_FIGHTER)
        .filter((branchId) => !pixelSandboxEnabled || (isPixelFormationProfile(getFormationProfile(branchId))
            && isFormationUnlockedInEra(getFormationProfile(branchId), productionEra)))
        .filter((branchId, idx) => {
        if (getFormationProfile(branchId).domain === 'naval' && !isProvinceCoastal) return false;
        return showAdvancedBranches || idx < 6 || branchId === FORMATION_BRANCHES.NAVAL_FLEET;
    });

    return (
        <Box sx={{ mt: 1.1 }}>
            {!strategicCommand && ((canTrainHere && visibleBranches.length > 0) || territoryProdOrders.length > 0) && (
                <TerritoryProduction
                    isEn={isEn}
                    territoryProdOrders={territoryProdOrders}
                    canTrainHere={canTrainHere && visibleBranches.length > 0}
                    showAdvancedBranches={showAdvancedBranches}
                    setShowAdvancedBranches={setShowAdvancedBranches}
                    activeFaction={activeFaction}
                    submittingFront={submittingFront}
                    handleCancelProductionOrder={handleCancelProductionOrder}
                    visibleBranches={visibleBranches}
                    worldProductionState={worldProductionState}
                    territory={territory}
                    selectedTileId={selectedTileId}
                    handleProduceFormation={handleProduceFormation}
                />
            )}
            {showFrontline && (
                <TerritoryFrontline
                    cohesionPct={cohesionPct}
                    contested={contested}
                    t={t}
                    trendLabel={trendLabel}
                    occupation={occupation}
                    language={language}
                    allContested={allContested}
                    factions={factions}
                    ownerColor={ownerColor}
                    territory={territory}
                />
            )}

            {adjacentCommitAxes.length > 0 && (
                <TerritoryCommitAxes
                    t={t}
                    frontPickIds={frontPickIds}
                    submittingFront={submittingFront}
                    handleReinforceTargetFront={handleReinforceTargetFront}
                    adjacentCommitAxes={adjacentCommitAxes}
                    language={language}
                    setFrontPickIds={setFrontPickIds}
                />
            )}

            {facilities.length > 0 && (
                <Box sx={{ mb: 1.1 }}>
                    <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ display: 'block', mb: 0.5, letterSpacing: '0.06em' }}>
                        {t('formations.integratedFacilities')}
                    </Typography>
                    <Stack direction="row" spacing={0.6} flexWrap="wrap" sx={{ gap: 0.55 }}>
                        {facilities.map((fac) => (
                            <Chip
                                key={fac.key}
                                size="small"
                                variant="outlined"
                                label={`${fac.badge} ${language === 'en' ? fac.labelEn : fac.labelZh} Lv.${fac.level}`}
                                sx={{ fontSize: '0.68rem', height: 22, borderColor: 'rgba(56, 189, 248, 0.28)' }}
                            />
                        ))}
                    </Stack>
                </Box>
            )}

            {siloLaunchers.length > 0 && (
                <Stack direction="row" flexWrap="wrap" sx={{ mb: 0.9, gap: 0.55 }}>
                    {siloLaunchers.map((silo, index) => {
                        const stock = getStrategicLauncherStockpile(silo);
                        const label = isEn ? 'Missile silo' : '导弹发射井';
                        return (
                            <Button
                                key={silo.id}
                                size="small"
                                variant={selectedSilo?.id === silo.id ? 'contained' : 'outlined'}
                                aria-pressed={selectedSilo?.id === silo.id}
                                disabled={Boolean(silo.missionId) || stock <= 0}
                                onClick={() => dispatch(formationSelected(selectedSilo?.id === silo.id ? null : silo.id))}
                                sx={{ textTransform: 'none' }}
                            >
                                {`${label}${siloLaunchers.length > 1 ? ` ${index + 1}` : ''} · ${stock}${isEn ? ' missiles' : ' 枚'}`}
                            </Button>
                        );
                    })}
                </Stack>
            )}

            {(formations.length > 0 || selectedSilo) && (
                <Box>
                    {formations.length > 0 && <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5, gap: 0.5 }}>
                        <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ letterSpacing: '0.06em' }}>
                            {pixelSandboxEnabled ? t('formations.stationedSpecializedUnits') : t('formations.stationedFormations')} ({formations.length})
                        </Typography>
                        {idleOwnedInTerritory.length > 0 && (
                            <Stack direction="row" spacing={0.5} flexWrap="wrap" sx={{ gap: 0.4 }}>
                                {!pixelSandboxEnabled && selectedOwnedInTerritory.length >= 2 && (
                                    <Chip
                                        size="small"
                                        clickable
                                        color="warning"
                                        disabled={submittingFront}
                                        label={t('formations.mergeSelected', { count: selectedOwnedInTerritory.length })}
                                        onClick={handleMergeSelected}
                                        sx={{ height: 18, fontSize: '0.63rem', fontWeight: 700 }}
                                    />
                                )}
                                <Chip
                                    size="small"
                                    clickable
                                    label={t('formations.allIdle')}
                                    onClick={() => dispatch(formationsSelected(idleOwnedInTerritory.map((f) => f.id)))}
                                    sx={{ height: 18, fontSize: '0.63rem' }}
                                />
                                {selectedOwnedInTerritory.length > 0 && (
                                    <Chip
                                        size="small"
                                        clickable
                                        label={t('formations.clear')}
                                        onClick={() => dispatch(formationSelected(null))}
                                        sx={{ height: 18, fontSize: '0.63rem' }}
                                    />
                                )}
                            </Stack>
                        )}
                    </Stack>}
                    {!strategicCommand && selectedOwnedInTerritory.length > 0 && (quickTargetOptions.length > 0 || selectedAreAir || selectedAreNaval || selectedCanStrike) && (
                        <TerritoryFormationOrders
                            physicalUnits={pixelSandboxEnabled}
                            selectedCanStrike={selectedCanStrike}
                            isEn={isEn}
                            t={t}
                            selectedOwnedInTerritory={selectedOwnedInTerritory}
                            selectedAreAir={selectedAreAir}
                            availableAirModes={availableAirModes}
                            effectiveAirMission={effectiveAirMission}
                            language={language}
                            dispatch={dispatch}
                            selectedAreNaval={selectedAreNaval}
                            availableNavalModes={availableNavalModes}
                            effectiveNavalMission={effectiveNavalMission}
                            quickTargetOptions={quickTargetOptions}
                            strikeLauncher={strikeLauncher}
                            submittingFront={submittingFront}
                            handleCommitFromHereToAxis={handleCommitFromHereToAxis}
                        />
                    )}
                    {pixelSandboxEnabled ? <TerritoryPhysicalUnits units={formations} activeFaction={activeFaction}
                        entities={totalWarSandbox?.entities?.byId ?? {}} missions={missionsById} territories={territories}
                        selectedIds={selectedIds} language={language} t={t} dispatch={dispatch}
                        submitting={submittingFront} onRecall={strategicCommand ? null : handleCancelMission} /> : <TerritoryFormationList
                        formations={formations}
                        factions={factions}
                        totalWarSandbox={totalWarSandbox}
                        territory={territory}
                        activeFaction={activeFaction}
                        selectedIds={selectedIds}
                        missionsById={missionsById}
                        campaignMap={campaignMap}
                        language={language}
                        territories={territories}
                        t={t}
                        dispatch={dispatch}
                        submittingFront={submittingFront}
                        handleCancelMission={handleCancelMission}
                        handleSetStance={handleSetStance}
                        handleSplitFormation={handleSplitFormation}
                    />}
                </Box>
            )}
        </Box>
    );
}
