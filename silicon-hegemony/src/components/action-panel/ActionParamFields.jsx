import React from 'react';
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
import {
    PRODUCTION_FOCUS_PRESETS,
    PRODUCTION_FOCUS_VALUES,
} from '@silicon-hegemony/core/game/productionFocusSystem.js';
import { getAdjacentTerritories } from '@silicon-hegemony/core/game/mapUtils.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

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
    const { t } = useI18n();

    const renderTerritoryOptions = (list) => list.map((territory) => (
        <MenuItem key={territory.id} value={territory.id}>
            {getTerritoryLabel(territory.id)}
        </MenuItem>
    ));

    const fromTerritory = territories[currentParams.from_territory_id];
    const adjacentTerritories = fromTerritory
        ? getAdjacentTerritories(fromTerritory.id).filter((territoryId) => territories[territoryId])
        : [];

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
                    <Alert severity="info" sx={{ py: 0.5 }}>{t('actions.autoAssignAttackHint')}</Alert>
                </Stack>
            );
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
                    <Alert severity="info" sx={{ py: 0.5 }}>{t(hintKey)}</Alert>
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
}
