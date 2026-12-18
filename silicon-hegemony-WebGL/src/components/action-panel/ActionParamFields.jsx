import React from 'react';
import { useSelector } from 'react-redux';
import {
    Alert,
    Box,
    Chip,
    FormControl,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    Typography,
} from '@mui/material';
import {
    ACTION_TYPES,
    COSTS,
    ESPIONAGE_SUBTYPES,
    RECRUITMENT_POLICIES,
    TAX_RATES,
    TECH_DOCTRINES,
} from '@silicon-hegemony/core/game/constants.js';
import { summarizeTerritoryFormations } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import {
    PRODUCTION_FOCUS_PRESETS,
    PRODUCTION_FOCUS_VALUES,
} from '@silicon-hegemony/core/game/productionFocusSystem.js';
import { getAdjacentTerritories } from '@silicon-hegemony/core/game/mapUtils.js';
import {
    AIR_MISSION_MODES,
    NAVAL_MISSION_MODES,
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    territoryHasNavalBaseOrFleet,
} from '@silicon-hegemony/core/game/missions/airNavalMission.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

function translateSafe(t, key, fallback) {
    const val = t(key);
    return val !== key ? val : fallback;
}

export default function ActionParamFields({
    activeFaction,
    activeFactionId,
    allTerritories,
    currentActionType,
    currentParams,
    deployableEntityTypes,
    enemyTerritories,
    getCyberCost,
    getEntityTypeLabel,
    getProductionFocusLabel,
    getTerritoryLabel,
    getWeaponTypeLabel,
    handleParamChange,
    otherFactions,
    playerTerritories,
    strategicWeaponOptions,
    strikeTargetTerritories,
    technologyOptions,
    territories,
}) {
    const { language, t } = useI18n();
    const totalWarSandbox = useSelector((state) => state.game?.game?.totalWarSandbox);
    const campaignMap = useSelector((state) => state.game?.game?.campaignMap);
    const simStateLite = { territories, campaignMap, totalWarSandbox };

    const renderTerritoryOptions = (list) => list.map((territory) => (
        <MenuItem key={territory.id} value={territory.id}>
            {getTerritoryLabel(territory.id)}
        </MenuItem>
    ));

    const fromTerritory = territories[currentParams.from_territory_id];
    const adjacentTerritories = fromTerritory
        ? getAdjacentTerritories(fromTerritory.id).filter((territoryId) => territories[territoryId])
        : [];

    const renderFormationPicker = (sourceTerritoryId, fallbackHintKey = null) => {
        const stationed = sourceTerritoryId
            ? summarizeTerritoryFormations(totalWarSandbox, sourceTerritoryId).filter((f) => f.factionId === activeFactionId)
            : [];
        const idleCorps = stationed.filter((f) => !f.missionId && f.state === 'idle');
        const chosenIds = Array.isArray(currentParams.entityPolicy?.entityIds)
            ? currentParams.entityPolicy.entityIds.filter((id) => stationed.some((f) => f.id === id))
            : [];

        if (stationed.length === 0) {
            return fallbackHintKey ? <Alert severity="info" sx={{ py: 0.5 }}>{t(fallbackHintKey)}</Alert> : null;
        }

        const setSelectedIds = (nextIds) => {
            handleParamChange(
                'entityPolicy',
                nextIds.length > 0 ? { count: nextIds.length, entityIds: nextIds } : undefined,
            );
        };

        return (
            <Box
                data-testid="action-panel-formation-picker"
                sx={{
                    p: 1,
                    borderRadius: '8px',
                    border: '1px solid rgba(56, 189, 248, 0.25)',
                    bgcolor: 'rgba(15, 23, 42, 0.56)',
                }}
            >
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }}>
                    <Typography variant="caption" color="primary.light" fontWeight={700}>
                        {t('formations.pickerTitle', {
                            selected: chosenIds.length > 0
                                ? t('formations.pickerSelectedCount', { count: chosenIds.length })
                                : t('formations.pickerAuto'),
                        })}
                    </Typography>
                    <Stack direction="row" spacing={0.5}>
                        {idleCorps.length > 1 && (
                            <Chip
                                size="small"
                                clickable
                                label={t('formations.allShort')}
                                onClick={() => setSelectedIds(idleCorps.map((f) => f.id))}
                                sx={{ height: 18, fontSize: '0.64rem' }}
                            />
                        )}
                        {chosenIds.length > 0 && (
                            <Chip
                                size="small"
                                clickable
                                label={t('formations.autoShort')}
                                onClick={() => setSelectedIds([])}
                                sx={{ height: 18, fontSize: '0.64rem' }}
                            />
                        )}
                    </Stack>
                </Stack>
                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5 }}>
                    {stationed.map((f) => {
                        const isBusy = Boolean(f.missionId) || f.state !== 'idle';
                        const isPicked = chosenIds.includes(f.id);
                        const name = language === 'en' ? f.formationEnName : f.formationName;
                        const label = isBusy
                            ? `${name} (${t('formations.busyTag')})`
                            : `${isPicked ? '✓ ' : ''}${name} ${(f.strength / 1000).toFixed(1)}k · AP${Math.floor(f.ap)}`;
                        return (
                            <Chip
                                key={f.id}
                                size="small"
                                clickable={!isBusy}
                                disabled={isBusy}
                                color={isPicked ? 'warning' : 'default'}
                                variant={isPicked ? 'filled' : 'outlined'}
                                label={label}
                                onClick={() => {
                                    if (isBusy) return;
                                    const next = isPicked
                                        ? chosenIds.filter((id) => id !== f.id)
                                        : [...chosenIds, f.id];
                                    setSelectedIds(next);
                                }}
                                sx={{ fontSize: '0.67rem', height: 22 }}
                            />
                        );
                    })}
                </Stack>
            </Box>
        );
    };

    switch (currentActionType) {
        case ACTION_TYPES.DEPLOY_ENTITY:
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(allTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.entityType')}</InputLabel>
                        <Select value={currentParams.entity_type || ''} label={t('actions.entityType')} onChange={(e) => handleParamChange('entity_type', e.target.value)}>
                            {deployableEntityTypes.map((entityType) => (
                                <MenuItem key={entityType} value={entityType}>{getEntityTypeLabel(entityType)}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <Alert severity="info" sx={{ py: 0.5 }}>{t('actions.deployEntityHint')}</Alert>
                </Stack>
            );
        case ACTION_TYPES.STRATEGIC_STRIKE:
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.launchFrom')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('actions.launchFrom')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {renderTerritoryOptions(playerTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.strikeTarget')}</InputLabel>
                        <Select value={currentParams.to_territory_id || ''} label={t('actions.strikeTarget')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                            {renderTerritoryOptions(strikeTargetTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.weaponType')}</InputLabel>
                        <Select value={currentParams.weapon_type || ''} label={t('actions.weaponType')} onChange={(e) => handleParamChange('weapon_type', e.target.value)}>
                            {strategicWeaponOptions.map((profile) => (
                                <MenuItem key={profile.id} value={profile.id}>{getWeaponTypeLabel(profile.id)}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <Alert severity="warning" sx={{ py: 0.5 }}>{t('actions.strategicStrikeHint')}</Alert>
                </Stack>
            );
        case ACTION_TYPES.ATTACK:
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.from')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {playerTerritories.map((territory) => (
                                <MenuItem key={territory.id} value={territory.id}>{getTerritoryLabel(territory.id)}</MenuItem>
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
                    {renderFormationPicker(currentParams.from_territory_id, 'actions.autoAssignAttackHint')}
                </Stack>
            );
        case ACTION_TYPES.AIR_SORTIE: {
            const airTargets = fromTerritory
                ? allTerritories.filter((terr) => (
                    terr.id !== fromTerritory.id
                    && isWithinAirRange(simStateLite, fromTerritory.id, terr.id)
                ))
                : allTerritories;
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.from')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {renderTerritoryOptions(playerTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth disabled={!fromTerritory}>
                        <InputLabel>{t('actions.destination')}</InputLabel>
                        <Select value={currentParams.to_territory_id || ''} label={t('actions.destination')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                            {renderTerritoryOptions(airTargets)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.airMissionType')}</InputLabel>
                        <Select value={currentParams.air_mission || AIR_MISSION_MODES.CAS} label={t('actions.airMissionType')} onChange={(e) => handleParamChange('air_mission', e.target.value)}>
                            {Object.values(AIR_MISSION_MODES).filter((mode) => mode !== AIR_MISSION_MODES.TRANSFER).map((mode) => (
                                <MenuItem key={mode} value={mode}>{translateSafe(t, `airMissions.${mode}`, mode)}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    {renderFormationPicker(currentParams.from_territory_id, 'actions.airSortieHint')}
                </Stack>
            );
        }
        case ACTION_TYPES.NAVAL_OPERATION: {
            const coastalOwned = playerTerritories.filter((terr) => isTerritoryCoastal(simStateLite, terr.id));
            const navalTargets = fromTerritory
                ? allTerritories.filter((terr) => (
                    terr.id !== fromTerritory.id
                    && isTerritoryCoastal(simStateLite, terr.id)
                    && isWithinNavalRange(simStateLite, fromTerritory.id, terr.id)
                ))
                : [];
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.from')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {renderTerritoryOptions(coastalOwned)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth disabled={!fromTerritory}>
                        <InputLabel>{t('actions.destination')}</InputLabel>
                        <Select value={currentParams.to_territory_id || ''} label={t('actions.destination')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                            {renderTerritoryOptions(navalTargets)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.navalMissionType')}</InputLabel>
                        <Select value={currentParams.naval_mission || NAVAL_MISSION_MODES.BLOCKADE} label={t('actions.navalMissionType')} onChange={(e) => handleParamChange('naval_mission', e.target.value)}>
                            {Object.values(NAVAL_MISSION_MODES).map((mode) => (
                                <MenuItem key={mode} value={mode}>{translateSafe(t, `navalMissions.${mode}`, mode)}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    {renderFormationPicker(currentParams.from_territory_id, 'actions.navalOpHint')}
                </Stack>
            );
        }
        case ACTION_TYPES.AMPHIBIOUS_ASSAULT: {
            const portOwned = playerTerritories.filter((terr) => territoryHasNavalBaseOrFleet(simStateLite, activeFactionId, terr.id));
            const fallbackCoast = portOwned.length > 0
                ? portOwned
                : playerTerritories.filter((terr) => isTerritoryCoastal(simStateLite, terr.id));
            const landingTargets = fromTerritory
                ? allTerritories.filter((terr) => (
                    terr.owner !== activeFactionId
                    && isTerritoryCoastal(simStateLite, terr.id)
                    && isWithinAmphibiousRange(simStateLite, fromTerritory.id, terr.id)
                ))
                : [];
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.from')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {renderTerritoryOptions(fallbackCoast)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth disabled={!fromTerritory}>
                        <InputLabel>{t('actions.destination')}</InputLabel>
                        <Select value={currentParams.to_territory_id || ''} label={t('actions.destination')} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                            {renderTerritoryOptions(landingTargets)}
                        </Select>
                    </FormControl>
                    {renderFormationPicker(currentParams.from_territory_id, 'actions.amphibiousHint')}
                </Stack>
            );
        }
        case ACTION_TYPES.MOVE:
        case ACTION_TYPES.MOVE_SUPPLY: {
            const hintKey = currentActionType === ACTION_TYPES.MOVE
                ? 'actions.autoAssignMoveHint'
                : 'actions.autoAssignSupplyHint';
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.from')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('actions.from')} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {playerTerritories.map((territory) => (
                                <MenuItem key={territory.id} value={territory.id}>{getTerritoryLabel(territory.id)}</MenuItem>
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
                    {renderFormationPicker(currentParams.from_territory_id, hintKey)}
                </Stack>
            );
        }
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
                            {Object.keys(RECRUITMENT_POLICIES).map((policy) => (
                                <MenuItem key={policy} value={policy}>{translateSafe(t, `policies.${policy}`, policy)}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                </Stack>
            );
        case ACTION_TYPES.SET_TAX_RATE:
            return (
                <FormControl size="small" fullWidth>
                    <InputLabel>{t('actions.taxRate')}</InputLabel>
                    <Select value={currentParams.rate || ''} label={t('actions.taxRate')} onChange={(e) => handleParamChange('rate', e.target.value)}>
                        {Object.keys(TAX_RATES).map((rate) => (
                            <MenuItem key={rate} value={rate}>{translateSafe(t, `taxRates.${rate}`, rate)}</MenuItem>
                        ))}
                    </Select>
                </FormControl>
            );
        case ACTION_TYPES.ADJUST_PRODUCTION_FOCUS:
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(playerTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.productionFocus')}</InputLabel>
                        <Select
                            value={currentParams.focus_preset || PRODUCTION_FOCUS_PRESETS.BALANCED}
                            label={t('actions.productionFocus')}
                            onChange={(e) => handleParamChange('focus_preset', e.target.value)}
                        >
                            {PRODUCTION_FOCUS_VALUES.map((preset) => (
                                <MenuItem key={preset} value={preset}>
                                    <Box>
                                        <Typography variant="subtitle2">{getProductionFocusLabel(preset)}</Typography>
                                        <Typography variant="caption" color="text.secondary">{t(`productionFocus.${preset}.description`)}</Typography>
                                    </Box>
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                </Stack>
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
                            {Object.values(ESPIONAGE_SUBTYPES).map((subtype) => (
                                <MenuItem key={subtype} value={subtype}>{translateSafe(t, `espionage.${subtype}`, subtype)}</MenuItem>
                            ))}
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
                return (
                    <Alert severity="info">
                        {t('actions.doctrineChosen', {
                            name: translateSafe(t, `doctrines.${activeFaction.doctrine}.name`, TECH_DOCTRINES[activeFaction.doctrine]?.name ?? activeFaction.doctrine),
                        })}
                    </Alert>
                );
            }
            return (
                <FormControl size="small" fullWidth>
                    <InputLabel>{t('actions.doctrine')}</InputLabel>
                    <Select value={currentParams.doctrine || ''} label={t('actions.doctrine')} onChange={(e) => handleParamChange('doctrine', e.target.value)}>
                        {Object.entries(TECH_DOCTRINES).map(([key, doc]) => (
                            <MenuItem key={key} value={key}>
                                <Box>
                                    <Typography variant="subtitle2">{translateSafe(t, `doctrines.${key}.name`, doc.name)}</Typography>
                                    <Typography variant="caption" color="text.secondary">{translateSafe(t, `doctrines.${key}.description`, doc.description)}</Typography>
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
            const lvlIndex = nextLevel - 1;
            const nextName = translateSafe(t, `doctrines.${activeFaction.doctrine}.level${lvlIndex}.name`, docConfig.levels[lvlIndex].name);
            const nextEffect = translateSafe(t, `doctrines.${activeFaction.doctrine}.level${lvlIndex}.effect`, docConfig.levels[lvlIndex].effect);
            return (
                <Box>
                    <Typography variant="body2" gutterBottom>{t('actions.currentLevel', { level: techLevel, max: docConfig.levels.length })}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 'bold' }}>{t('actions.nextLevel', { name: nextName })}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block" gutterBottom>{t('actions.effect', { effect: nextEffect })}</Typography>
                    <Chip label={t('actions.costMoney', { cost: resCost })} color={(activeFaction.money ?? 0) >= resCost ? 'success' : 'error'} variant="outlined" size="small" />
                </Box>
            );
        }
        case ACTION_TYPES.RESEARCH_TECHNOLOGY: {
            const selectedTech = technologyOptions.find((technology) => technology.id === currentParams.technology_id);
            const currentResearch = activeFaction?.technology?.researching;
            return (
                <Stack spacing={1.5}>
                    {currentResearch ? (
                        <Alert severity="info">
                            {t('technology.currentResearch', {
                                name: t(`technology.${currentResearch.technologyId}.name`),
                                progress: Math.round(((currentResearch.progress ?? 0) / Math.max(1, currentResearch.cost ?? 1)) * 100),
                            })}
                        </Alert>
                    ) : null}
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('technology.select')}</InputLabel>
                        <Select
                            value={currentParams.technology_id || ''}
                            label={t('technology.select')}
                            onChange={(event) => handleParamChange('technology_id', event.target.value)}
                        >
                            {technologyOptions.map((technology) => {
                                const disabled = technology.completed || (!technology.available && !technology.researching);
                                const status = technology.completed
                                    ? t('technology.status.completed')
                                    : technology.researching
                                        ? t('technology.status.researching')
                                        : technology.available
                                            ? t('technology.status.available')
                                            : t('technology.status.locked');
                                return (
                                    <MenuItem key={technology.id} value={technology.id} disabled={disabled}>
                                        <Box>
                                            <Typography variant="subtitle2">{t(technology.nameKey)} · T{technology.tier}</Typography>
                                            <Typography variant="caption" color="text.secondary">
                                                {status} · {Math.round(technology.progressPercent)}%
                                            </Typography>
                                        </Box>
                                    </MenuItem>
                                );
                            })}
                        </Select>
                    </FormControl>
                    {selectedTech && (
                        <Box>
                            <Typography variant="body2" color="text.secondary">{t(selectedTech.descriptionKey)}</Typography>
                            <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mt: 1 }}>
                                <Chip size="small" variant="outlined" label={t('technology.cost', { cost: selectedTech.cost })} />
                                <Chip size="small" variant="outlined" color={selectedTech.available || selectedTech.researching ? 'success' : 'warning'} label={t(`technology.domain.${selectedTech.domain}`)} />
                            </Stack>
                        </Box>
                    )}
                </Stack>
            );
        }
        case ACTION_TYPES.RESEARCH_ATTACK: {
            const researchCost = Math.floor((COSTS.RESEARCH_ATTACK_BASE ?? 0) * (1 + (activeFaction?.attack_bonus ?? 0) * 10));
            return (
                <Box>
                    <Typography variant="body2" color="text.secondary" gutterBottom>{t('actions.researchAttackDesc')}</Typography>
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
        case ACTION_TYPES.COGNITIVE_DECOY:
            return (
                <Stack spacing={1.5}>
                    <Alert severity="info" sx={{ py: 0.5 }}>
                        {language === 'en'
                            ? 'Inject 3 phantom armored divisions into a rival AI\'s tactical view for 120s to bluff their defense or divert assaults.'
                            : '消耗算力向敌方 AI 视野注入 3 支虚拟重装师团假情报（持续 120s），诱导敌方误判兵力、抽调精锐或放弃进攻！'}
                    </Alert>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.target_territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('target_territory_id', e.target.value)}>
                            {renderTerritoryOptions(allTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{language === 'en' ? 'Target Rival AI (Optional)' : '欺骗目标势力（可选）'}</InputLabel>
                        <Select value={currentParams.target_faction_id || ''} label={language === 'en' ? 'Target Rival AI (Optional)' : '欺骗目标势力（可选）'} onChange={(e) => handleParamChange('target_faction_id', e.target.value)}>
                            <MenuItem value="">{language === 'en' ? 'Auto-pick rival' : '自动选择敌对/邻近势力'}</MenuItem>
                            {otherFactions.map((faction) => <MenuItem key={faction.id} value={faction.id}>{faction.name}</MenuItem>)}
                        </Select>
                    </FormControl>
                    <Chip label={t('actions.costCp', { cost: getCyberCost(currentActionType) })} color={(activeFaction?.computing_power ?? 0) >= getCyberCost(currentActionType) ? 'success' : 'error'} variant="outlined" size="small" />
                </Stack>
            );
        case ACTION_TYPES.AIRBORNE_DROP: {
            const airbaseSources = playerTerritories.filter((terr) => (
                (terr.airbases ?? terr.facilities?.airbase ?? 0) > 0
                || summarizeTerritoryFormations(totalWarSandbox, terr.id).some((f) => f.factionId === activeFactionId && (f.branch === 'fighter_wing' || f.branch === 'strike_wing'))
            ));
            const dropTargets = currentParams.from_territory_id
                ? enemyTerritories.filter((terr) => isWithinAirRange(simStateLite, currentParams.from_territory_id, terr.id))
                : enemyTerritories;
            return (
                <Stack spacing={1.5}>
                    <Alert severity="warning" sx={{ py: 0.5 }}>
                        {language === 'en'
                            ? 'Launch paratroopers from an airbase behind enemy lines (blocked if target has hostile air superiority).'
                            : '从拥有空军基地或战机联队的己方省空降步兵突袭敌后（目标无敌方制空权时生效，可闪电占领空虚枢纽并断敌后勤）。'}
                    </Alert>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{language === 'en' ? 'Airbase Launchpad' : '空降起飞基地'}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={language === 'en' ? 'Airbase Launchpad' : '空降起飞基地'} onChange={(e) => handleParamChange('from_territory_id', e.target.value)}>
                            {renderTerritoryOptions(airbaseSources.length > 0 ? airbaseSources : playerTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth disabled={!currentParams.from_territory_id}>
                        <InputLabel>{language === 'en' ? 'Drop Zone' : '敌后空降目标'}</InputLabel>
                        <Select value={currentParams.to_territory_id || ''} label={language === 'en' ? 'Drop Zone' : '敌后空降目标'} onChange={(e) => handleParamChange('to_territory_id', e.target.value)}>
                            {renderTerritoryOptions(dropTargets)}
                        </Select>
                    </FormControl>
                    {currentParams.from_territory_id && renderFormationPicker(currentParams.from_territory_id)}
                </Stack>
            );
        }
        case ACTION_TYPES.SCORCHED_EARTH:
            return (
                <Stack spacing={1.5}>
                    <Alert severity="warning" sx={{ py: 0.5 }}>
                        {language === 'en'
                            ? 'Demolish 50% of local factories & depots on an owned tile to slow enemy advance by 30% for 180s.'
                            : '主动爆破己方濒危要地的半数工厂与补给库，使敌军强攻该地时推进速度骤降 30%（持续 180s）。'}
                    </Alert>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(playerTerritories)}
                        </Select>
                    </FormControl>
                </Stack>
            );
        case ACTION_TYPES.DECLARE_WAR:
        case ACTION_TYPES.PROPOSE_CEASEFIRE:
        case ACTION_TYPES.PROPOSE_ALLIANCE:
            return (
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetFaction')}</InputLabel>
                        <Select value={currentParams.to_faction_id || ''} label={t('actions.targetFaction')} onChange={(e) => handleParamChange('to_faction_id', e.target.value)}>
                            {otherFactions.map((faction) => <MenuItem key={faction.id} value={faction.id}>{faction.name}</MenuItem>)}
                        </Select>
                    </FormControl>
                </Stack>
            );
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
                <Stack spacing={1.5}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(enemyTerritories)}
                        </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('formations.reconOriginOptional')}</InputLabel>
                        <Select value={currentParams.from_territory_id || ''} label={t('formations.reconOriginOptional')} onChange={(e) => handleParamChange('from_territory_id', e.target.value || undefined)}>
                            <MenuItem value="">{t('formations.autoSelectOption')}</MenuItem>
                            {renderTerritoryOptions(playerTerritories)}
                        </Select>
                    </FormControl>
                    {currentParams.from_territory_id && renderFormationPicker(currentParams.from_territory_id)}
                </Stack>
            );
        default: {
            const isNavalBaseBuild = currentActionType === ACTION_TYPES.BUILD_NAVAL_BASE;
            const buildTargets = isNavalBaseBuild
                ? playerTerritories.filter((terr) => isTerritoryCoastal(simStateLite, terr.id))
                : playerTerritories;
            return (
                <Stack spacing={1}>
                    <FormControl size="small" fullWidth>
                        <InputLabel>{t('actions.targetTerritory')}</InputLabel>
                        <Select value={currentParams.territory_id || ''} label={t('actions.targetTerritory')} onChange={(e) => handleParamChange('territory_id', e.target.value)}>
                            {renderTerritoryOptions(buildTargets)}
                        </Select>
                    </FormControl>
                    {isNavalBaseBuild && <Alert severity="info" sx={{ py: 0.4 }}>{t('actions.navalBaseCoastHint')}</Alert>}
                </Stack>
            );
        }
    }
}
