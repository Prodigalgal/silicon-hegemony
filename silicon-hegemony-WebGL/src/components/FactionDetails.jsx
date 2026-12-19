/**
 * @file FactionDetails.jsx
 * @description 新版实时国力面板：覆盖实时兵力、财政收支、现代物资库存、国家战略(Doctrine)、现代科技树与统帅部将领调度。
 */

import React, { useState } from 'react';
import { AMMUNITION_RESOURCE_TYPES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { useDispatch, useSelector } from 'react-redux';
import {
    Box,
    Button,
    Chip,
    CircularProgress,
    Grid,
    LinearProgress,
    List,
    ListItem,
    MenuItem,
    Paper,
    Select,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import CellTowerIcon from '@mui/icons-material/CellTower';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import DomainIcon from '@mui/icons-material/Domain';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import FactoryIcon from '@mui/icons-material/Factory';
import FortIcon from '@mui/icons-material/Fort';
import GpsFixedIcon from '@mui/icons-material/GpsFixed';
import GroupsIcon from '@mui/icons-material/Groups';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import MemoryIcon from '@mui/icons-material/Memory';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import MoodIcon from '@mui/icons-material/Mood';
import PowerOffIcon from '@mui/icons-material/PowerOff';
import PublicIcon from '@mui/icons-material/Public';
import ScienceIcon from '@mui/icons-material/Science';
import ShieldIcon from '@mui/icons-material/Shield';
import StarIcon from '@mui/icons-material/Star';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { ACTION_TYPES, SEASONS, TECH_DOCTRINES } from '@silicon-hegemony/core/game/constants.js';
import { useFactionDetailsViewModel } from '../hooks/useFactionDetailsViewModel';
import CivilianTechnologyTree from './hud/CivilianTechnologyTree.jsx';
import { useI18n } from '../i18n/I18nContext.jsx';
import TacticalStat from './ui/TacticalStat.jsx';
import TacticalSubTabs from './ui/TacticalSubTabs.jsx';
import ResourceLedgerPanel from './hud/ResourceLedgerPanel.jsx';
import { FactionProductionOverview, FactionResearchOverview } from './hud/FactionResearchAndProduction.jsx';

const ICON_COMPONENTS = {
    money: AttachMoneyIcon,
    compute: MemoryIcon,
    supply: Inventory2Icon,
    territories: PublicIcon,
    population: GroupsIcon,
    satisfaction: MoodIcon,
    doctrine: ScienceIcon,
    tech: TrendingUpIcon,
    army: MilitaryTechIcon,
    entities: ShieldIcon,
    units: GroupsIcon,
    vehicles: DirectionsCarIcon,
    buildings: DomainIcon,
    node: CellTowerIcon,
    factory: FactoryIcon,
    fort: FortIcon,
    missions: GpsFixedIcon,
    shortage: WarningAmberIcon,
    sabotaged: WarningAmberIcon,
    blackout: PowerOffIcon,
};

function renderIcon(iconKey, size = 14) {
    const IconComp = ICON_COMPONENTS[iconKey];
    if (!IconComp) return null;
    return <IconComp sx={{ fontSize: size }} />;
}

function FactionDetails({ selectedFactionId, initialSubTab = 'summary' }) {
    const dispatch = useDispatch();
    const pixelSandbox = useSelector(state => Boolean(state.game?.game?.pixelSandboxEnabled));
    const viewModel = useFactionDetailsViewModel(selectedFactionId);
    const { t, language } = useI18n();
    const [factionSubTab, setFactionSubTab] = useState(initialSubTab);
    const [recruitTerritoryId, setRecruitTerritoryId] = useState('');
    const [submitting, setSubmitting] = useState(false);

    if (!selectedFactionId) {
        return (
            <Paper sx={{ p: 3, textAlign: 'center', color: 'text.secondary', bgcolor: 'background.default' }}>
                {t('faction.pickPrompt')}
            </Paper>
        );
    }

    if (!viewModel) {
        return (
            <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                <CircularProgress />
                <Typography sx={{ ml: 2 }}>{t('faction.loading')}</Typography>
            </Box>
        );
    }

    const {
        activeCrisis,
        attackBonus,
        canPlayerCommand,
        factionId,
        isCoalitionTarget,
        isHuman,
        name,
        color,
        commanderName,
        diplomacy,
        reputationPenalty,
        stats,
        armyBreakdown,
        economyBreakdown,
        modernResources,
        resourceLedger,
        productionLines,
        manufacturingOrders,
        eraResearch,
        strategy,
        taxRate,
        technology,
        controlledTerritories,
        generals,
    } = viewModel;
    const canCommand = canPlayerCommand ?? isHuman;
    const visibleSubTab = factionSubTab === 'research' && !(pixelSandbox && canCommand) ? 'summary' : factionSubTab;

    const submitPlayerAction = async (action, summaryText) => {
        if (!canCommand || submitting) return;
        setSubmitting(true);
        try {
            const res = await dispatch(submitPlayerOperations({
                factionId,
                actions: [action],
                metadata: { reason: summaryText },
            }));
            const feedback = res?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('formations.orderNotApproved'), severity: 'warning' }));
            } else {
                dispatch(showSnackbar({ message: summaryText, severity: 'success' }));
            }
        } finally {
            setSubmitting(false);
        }
    };

    const freeRecruitTerritories = controlledTerritories.filter((territory) => !territory.hasGeneral);
    const effectiveRecruitTerritoryId = freeRecruitTerritories.some((tItem) => tItem.id === recruitTerritoryId)
        ? recruitTerritoryId
        : (freeRecruitTerritories[0]?.id || '');

    const doctrineConfig = strategy?.doctrine ? TECH_DOCTRINES[strategy.doctrine] : null;
    const doctrineLevel = strategy?.doctrineLevel ?? 0;
    const seasonEntry = SEASONS[strategy?.season ?? 0] ?? SEASONS[0];

    const ledgerByRes = resourceLedger?.byResource || {};
    const resourceEntries = [
        { key: 'food', label: t('resources.food'), val: modernResources?.food ?? 0, row: ledgerByRes.food },
        ...(modernResources?.grainInTransit == null ? [] : [
            { key: 'grain', label: t('resources.grain'), val: modernResources.grain, row: ledgerByRes.grain },
        ]),
        { key: 'power', label: t('resources.power'), val: modernResources?.power ?? 0, row: ledgerByRes.power },
        { key: 'fuel', label: t('resources.fuel'), val: modernResources?.fuel ?? 0, row: ledgerByRes.fuel },
        { key: 'industrial_materials', label: t('resources.industrial_materials'), val: modernResources?.industrial_materials ?? 0, row: ledgerByRes.industrial_materials },
        ...AMMUNITION_RESOURCE_TYPES.map(key => ({
            key, label: t('resources.' + key), val: modernResources?.[key] ?? 0, row: ledgerByRes[key],
        })),
        { key: 'medicine', label: t('resources.medicine'), val: modernResources?.medicine ?? 0, row: ledgerByRes.medicine },
        { key: 'chips', label: t('resources.chips'), val: modernResources?.chips ?? 0, row: ledgerByRes.chips },
        { key: 'compute', label: t('resources.compute'), val: modernResources?.compute ?? 0, row: ledgerByRes.compute },
    ];

    return (
        <Stack spacing={1.5}>
            <Box>
                <Typography variant="h5" component="h2" className="sh-display" sx={{ color, borderBottom: `2px solid ${color}`, pb: 0.75, mb: 0.5 }}>
                    {name}
                </Typography>
                <Stack direction="row" spacing={0.65} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography variant="caption" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
                        {t('faction.commander', { name: commanderName })}
                    </Typography>
                    <Chip
                        size="small"
                        variant="outlined"
                        color={(strategy?.warExhaustion ?? 0) >= 40 ? 'warning' : 'default'}
                        label={`${t('faction.warExhaustion')}: ${strategy?.warExhaustion ?? 0}%`}
                        sx={{ height: 18, fontSize: '0.62rem' }}
                    />
                    <Chip
                        size="small"
                        variant="outlined"
                        label={seasonEntry?.name || ''}
                        sx={{ height: 18, fontSize: '0.62rem' }}
                    />
                    {attackBonus > 0 && (
                        <Chip
                            size="small"
                            variant="outlined"
                            color="success"
                            label={`${t('faction.attackBonus')}: +${Math.round(attackBonus * 100)}%`}
                            sx={{ height: 18, fontSize: '0.62rem' }}
                        />
                    )}
                    {reputationPenalty && (
                        <Chip
                            size="small"
                            color="warning"
                            variant="outlined"
                            label={t('faction.reputationPenalty', { val: reputationPenalty.value, turns: reputationPenalty.turns })}
                            sx={{ height: 18, fontSize: '0.62rem' }}
                        />
                    )}
                    {isCoalitionTarget && (
                        <Chip
                            size="small"
                            color="error"
                            variant="filled"
                            label={t('faction.coalitionTarget')}
                            sx={{ height: 18, fontSize: '0.62rem', fontWeight: 700 }}
                        />
                    )}
                    {activeCrisis && (
                        <Chip
                            size="small"
                            color="error"
                            variant="outlined"
                            label={t('faction.activeCrisisLabel', { name: activeCrisis.name, turns: activeCrisis.turnsLeft })}
                            sx={{ height: 18, fontSize: '0.62rem' }}
                        />
                    )}
                </Stack>
            </Box>

            <TacticalSubTabs
                value={visibleSubTab}
                onChange={setFactionSubTab}
                ariaLabel={name}
                testIdPrefix="faction-subtab"
                scrollable
                items={[
                    { value: 'summary', label: t('info.subtab.faction.summary') },
                    { value: 'resources', label: t('info.subtab.faction.resources') },
                    { value: 'production', label: t('info.subtab.faction.production') },
                    { value: 'strategy', label: t('info.subtab.faction.strategy') },
                    ...(pixelSandbox && canCommand ? [{ value: 'research', label: language === 'en' ? 'Research' : '科研' }] : []),
                    { value: 'command', label: t('info.subtab.faction.command', { count: generals.length }) },
                    { value: 'territories', label: t('info.subtab.faction.territories', { count: controlledTerritories.length }) },
                ]}
            />

            {visibleSubTab === 'summary' && (
                <Stack spacing={1.5}>
                    <Grid container spacing={1}>
                        {stats.map((stat) => (
                            <Grid size={{ xs: 6, sm: 4, md: 6 }} key={stat.label}>
                                <TacticalStat
                                    compact
                                    icon={renderIcon(stat.iconKey, 15)}
                                    label={stat.label}
                                    value={stat.value}
                                    tone={stat.tone || (stat.iconKey === 'money' ? 'success' : stat.iconKey === 'compute' ? 'cyan' : 'default')}
                                />
                            </Grid>
                        ))}
                    </Grid>

                    <FactionResearchOverview technology={technology} eraResearch={eraResearch} />

                    {economyBreakdown && (
                        <Box sx={{ p: 1, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.56)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }} flexWrap="wrap" gap={0.5}>
                                <Typography variant="caption" color="primary.light" fontWeight={700}>
                                    {t('faction.economyBreakdownTitle')}
                                </Typography>
                                <Stack direction="row" spacing={0.45} alignItems="center">
                                    {economyBreakdown.bankrupt && (
                                        <Chip size="small" color="error" variant="filled" label={t('faction.econ.bankrupt')} sx={{ height: 18, fontSize: '0.6rem', fontWeight: 700 }} />
                                    )}
                                    {canCommand ? (
                                        ['LOW', 'MEDIUM', 'HIGH'].map((rateKey) => {
                                            const labelKey = rateKey === 'LOW' ? 'faction.taxLow' : (rateKey === 'HIGH' ? 'faction.taxHigh' : 'faction.taxMedium');
                                            const active = taxRate === rateKey;
                                            return (
                                                <Chip
                                                    key={rateKey}
                                                    size="small"
                                                    clickable
                                                    disabled={submitting || active}
                                                    color={active ? 'primary' : 'default'}
                                                    variant={active ? 'filled' : 'outlined'}
                                                    label={t(labelKey)}
                                                    onClick={() => submitPlayerAction(
                                                        { type: ACTION_TYPES.SET_TAX_RATE, rate: rateKey },
                                                        t('actions.setTaxSuccess', { rate: t(labelKey) }),
                                                    )}
                                                    sx={{ height: 18, fontSize: '0.6rem' }}
                                                />
                                            );
                                        })
                                    ) : (
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            label={`${t('faction.taxRate')}: ${t(taxRate === 'LOW' ? 'faction.taxLow' : (taxRate === 'HIGH' ? 'faction.taxHigh' : 'faction.taxMedium'))}`}
                                            sx={{ height: 18, fontSize: '0.6rem' }}
                                        />
                                    )}
                                </Stack>
                            </Stack>
                            <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.6 }}>
                                <Chip size="small" className="sh-mono" label={`${t('faction.econ.taxIncome')}: +${economyBreakdown.taxIncome ?? economyBreakdown.grossIncome}`} color="success" variant="outlined" sx={{ fontSize: '0.66rem', height: 20 }} />
                                {economyBreakdown.tradeBonus > 0 && (
                                    <Chip size="small" className="sh-mono" label={`${t('faction.econ.trade')}: +${economyBreakdown.tradeBonus}`} color="info" variant="outlined" sx={{ fontSize: '0.66rem', height: 20 }} />
                                )}
                                <Chip size="small" className="sh-mono" label={`${t('faction.econ.armyUpkeep')}: -${economyBreakdown.militaryUpkeep}`} color="warning" variant="outlined" sx={{ fontSize: '0.66rem', height: 20 }} />
                                {(economyBreakdown.supplyOverloadUpkeep ?? 0) > 0 && (
                                    <Chip size="small" className="sh-mono" label={`${t('faction.econ.overloadUpkeep')}: -${economyBreakdown.supplyOverloadUpkeep}`} color="error" variant="outlined" sx={{ fontSize: '0.66rem', height: 20 }} />
                                )}
                                <Chip size="small" className="sh-mono" label={`${t('faction.econ.facilityUpkeep')}: -${economyBreakdown.facilityUpkeep}`} variant="outlined" sx={{ fontSize: '0.66rem', height: 20 }} />
                                <Chip
                                    size="small"
                                    className="sh-mono"
                                    color={(economyBreakdown.upkeepDeficit ?? 0) > 0 ? 'error' : 'success'}
                                    variant="filled"
                                    label={(economyBreakdown.upkeepDeficit ?? 0) > 0
                                        ? `${t('faction.econ.netDeficit')}: -${economyBreakdown.upkeepDeficit}`
                                        : `${t('faction.econ.netSurplus')}: +${economyBreakdown.netIncome}`}
                                    sx={{ fontSize: '0.66rem', height: 20, fontWeight: 700 }}
                                />
                            </Stack>
                        </Box>
                    )}

                    {((diplomacy?.atWarWith?.length ?? 0) > 0 || (diplomacy?.activePacts?.length ?? 0) > 0) && (
                        <Box sx={{ p: 0.9, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.56)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                            <Typography variant="caption" color="primary.light" fontWeight={700} sx={{ display: 'block', mb: 0.5 }}>
                                {t('faction.diplomacySummary')}
                            </Typography>
                            <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5 }}>
                                {(diplomacy.atWarWith || []).map((w) => (
                                    <Chip key={`war-${w.factionId}`} size="small" color="error" variant="outlined" label={t('faction.atWarBadge', { name: w.factionName })} sx={{ height: 19, fontSize: '0.62rem' }} />
                                ))}
                                {(diplomacy.activePacts || []).map((p) => (
                                    <Chip
                                        key={`pact-${p.factionId}-${p.type}`}
                                        size="small"
                                        color={p.type === 'TRADE_AGREEMENT' ? 'info' : 'success'}
                                        variant="outlined"
                                        label={p.type === 'TRADE_AGREEMENT'
                                            ? t('faction.pactTrade', { name: p.factionName })
                                            : (Number.isFinite(p.turnsLeft) ? t('faction.pactNap', { name: p.factionName, turns: p.turnsLeft }) : t('faction.pactNapForever', { name: p.factionName }))}
                                        sx={{ height: 19, fontSize: '0.62rem' }}
                                    />
                                ))}
                            </Stack>
                        </Box>
                    )}

                    <Box sx={{ p: 1, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.56)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.6 }}>
                            <Typography variant="caption" color="primary.light" fontWeight={700}>
                                {t('faction.modernResourcesTitle')}
                            </Typography>
                            <Chip
                                size="small"
                                clickable
                                variant="outlined"
                                color="info"
                                label={t('info.subtab.faction.resources')}
                                onClick={() => setFactionSubTab('resources')}
                                sx={{ height: 18, fontSize: '0.58rem' }}
                            />
                        </Stack>
                        <Grid container spacing={0.65}>
                            {resourceEntries.map((item) => {
                                const net = Number(item.row?.netRate ?? 0);
                                const hasRow = Boolean(item.row);
                                const isShort = (item.row?.maxShortageSeverity ?? 0) > 0.01;
                                return (
                                    <Grid size={{ xs: 6, sm: 3 }} key={item.key}>
                                        <Box
                                            onClick={() => setFactionSubTab('resources')}
                                            sx={{
                                                px: 0.75,
                                                py: 0.5,
                                                borderRadius: '6px',
                                                cursor: 'pointer',
                                                bgcolor: isShort ? 'rgba(127, 29, 29, 0.28)' : 'rgba(6, 10, 16, 0.55)',
                                                border: isShort ? '1px solid rgba(239, 68, 68, 0.42)' : '1px solid transparent',
                                            }}
                                        >
                                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.6rem' }} noWrap>
                                                {item.label}
                                            </Typography>
                                            <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={0.4}>
                                                <Typography variant="caption" className="sh-mono" fontWeight={700} sx={{ fontSize: '0.7rem' }}>
                                                    {Math.round(item.val).toLocaleString()}
                                                </Typography>
                                                {item.key === 'grain' ? (
                                                    <Typography variant="caption" color="info.light" sx={{ fontSize: '0.58rem' }}>
                                                        {t('faction.grainCarried')} {modernResources.grainInTransit}
                                                    </Typography>
                                                ) : hasRow && (
                                                    <Typography
                                                        variant="caption"
                                                        className="sh-mono"
                                                        sx={{
                                                            fontSize: '0.58rem',
                                                            fontWeight: 700,
                                                            color: net > 0.05 ? '#4ade80' : (net < -0.05 ? '#f87171' : 'text.secondary'),
                                                        }}
                                                    >
                                                        {net >= 0 ? `+${Math.round(net)}` : Math.round(net)}
                                                    </Typography>
                                                )}
                                            </Stack>
                                        </Box>
                                    </Grid>
                                );
                            })}
                        </Grid>
                    </Box>

                    <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                        <TacticalStat
                            icon={renderIcon('army', 16)}
                            label={t('faction.totalArmy')}
                            value={armyBreakdown.total.toLocaleString()}
                            tone="gold"
                        />

                        {armyBreakdown.total > 0 && (
                            <Tooltip title={`${t('faction.regulars')}: ${armyBreakdown.regulars.toLocaleString()} (${armyBreakdown.regularPercent.toFixed(1)}%) | ${t('faction.militia')}: ${armyBreakdown.militia.toLocaleString()} (${armyBreakdown.militiaPercent.toFixed(1)}%)`}>
                                <Box sx={{ mt: 1 }}>
                                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.4, px: 0.5 }}>
                                        <Typography variant="caption" sx={{ color: 'error.main', fontWeight: 'bold' }}>{t('faction.regulars')}</Typography>
                                        <Typography variant="caption" sx={{ color: 'info.main', fontWeight: 'bold' }}>{t('faction.militia')}</Typography>
                                    </Box>
                                    <Box sx={{ height: 10, width: '100%', bgcolor: 'rgba(255, 255, 255, 0.1)', borderRadius: 4, display: 'flex', overflow: 'hidden' }}>
                                        <Box sx={{ width: `${armyBreakdown.regularPercent}%`, bgcolor: 'error.main', height: '100%', transition: 'width 0.5s ease', borderRight: armyBreakdown.militiaPercent > 0 ? '1px solid rgba(0,0,0,0.5)' : 'none' }} />
                                        <Box sx={{ width: `${armyBreakdown.militiaPercent}%`, bgcolor: 'info.main', height: '100%', transition: 'width 0.5s ease' }} />
                                    </Box>
                                </Box>
                            </Tooltip>
                        )}
                    </Box>
                </Stack>
            )}

            {visibleSubTab === 'resources' && (
                <Box sx={{ p: 1, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.56)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                    <ResourceLedgerPanel ledger={resourceLedger} />
                </Box>
            )}

            {visibleSubTab === 'production' && <FactionProductionOverview key={factionId} lines={productionLines} orders={manufacturingOrders} />}

            {visibleSubTab === 'strategy' && (
                <Stack spacing={1.5}>
                    <Box sx={{ p: 1.1, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
                            <Typography variant="subtitle2" className="sh-display">
                                {t('faction.stat.doctrine')}
                            </Typography>
                            <Chip
                                size="small"
                                color={doctrineConfig ? 'primary' : 'default'}
                                label={doctrineConfig ? `${t(`doctrines.${strategy.doctrine}.name`)} · Lv.${doctrineLevel}/4` : t('faction.noDoctrine')}
                                sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                            />
                        </Stack>

                        {!doctrineConfig ? (
                            <Stack spacing={0.75}>
                                {Object.keys(TECH_DOCTRINES).map((docId) => (
                                    <Paper key={docId} sx={{ p: 0.85, bgcolor: 'rgba(6, 10, 16, 0.55)', border: '1px solid rgba(148, 163, 184, 0.16)' }}>
                                        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                                            <Box sx={{ minWidth: 0 }}>
                                                <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>
                                                    {t(`doctrines.${docId}.name`)}
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>
                                                    {t(`doctrines.${docId}.description`)}
                                                </Typography>
                                            </Box>
                                            {canCommand && (
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    disabled={submitting}
                                                    onClick={() => submitPlayerAction(
                                                        { type: ACTION_TYPES.CHOOSE_DOCTRINE, doctrine: docId },
                                                        t('faction.chooseDoctrineSuccess', { name: t(`doctrines.${docId}.name`) }),
                                                    )}
                                                    sx={{ flexShrink: 0, fontSize: '0.66rem', py: 0.25 }}
                                                >
                                                    {t('faction.chooseBtn')}
                                                </Button>
                                            )}
                                        </Stack>
                                    </Paper>
                                ))}
                            </Stack>
                        ) : (
                            <Stack spacing={0.55}>
                                {doctrineConfig.levels.map((lv, idx) => {
                                    const unlocked = doctrineLevel >= idx + 1;
                                    return (
                                        <Box
                                            key={lv.name}
                                            sx={{
                                                px: 0.9,
                                                py: 0.55,
                                                borderRadius: '6px',
                                                border: '1px solid',
                                                borderColor: unlocked ? 'rgba(56, 189, 248, 0.45)' : 'rgba(148, 163, 184, 0.15)',
                                                bgcolor: unlocked ? 'rgba(56, 189, 248, 0.10)' : 'rgba(6, 10, 16, 0.4)',
                                            }}
                                        >
                                            <Stack direction="row" justifyContent="space-between" alignItems="center">
                                                <Typography variant="caption" fontWeight={700} color={unlocked ? 'primary.light' : 'text.secondary'}>
                                                    Lv.{idx + 1} · {t(`doctrines.${strategy.doctrine}.level${idx}.name`)}
                                                </Typography>
                                                <Chip size="small" label={unlocked ? t('faction.unlocked') : t('faction.locked')} color={unlocked ? 'success' : 'default'} sx={{ height: 16, fontSize: '0.58rem' }} />
                                            </Stack>
                                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
                                                {t(`doctrines.${strategy.doctrine}.level${idx}.effect`)}
                                            </Typography>
                                        </Box>
                                    );
                                })}
                                {canCommand && doctrineLevel < 4 && (
                                    <Button
                                        size="small"
                                        variant="contained"
                                        color="primary"
                                        disabled={submitting || (viewModel.money ?? 0) < (strategy.nextDoctrineCost ?? 0)}
                                        onClick={() => submitPlayerAction(
                                            { type: ACTION_TYPES.RESEARCH_DOCTRINE },
                                            t('faction.upgradeDoctrineSuccess', { level: doctrineLevel + 1 }),
                                        )}
                                        sx={{ mt: 0.5, fontSize: '0.72rem' }}
                                    >
                                        {t('faction.upgradeDoctrineBtn', { level: doctrineLevel + 1, cost: strategy.nextDoctrineCost })}
                                    </Button>
                                )}
                            </Stack>
                        )}
                    </Box>

                    {!pixelSandbox && (
                    <Box sx={{ p: 1.1, borderRadius: '8px', bgcolor: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(148, 163, 184, 0.2)' }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.75 }}>
                            <Typography variant="subtitle2" className="sh-display">
                                {t('faction.techTreeTitle')}
                            </Typography>
                            <Chip
                                size="small"
                                color="info"
                                label={`${(technology?.completedIds || []).length}/${technology?.catalog?.length ?? 0}`}
                                sx={{ height: 20, fontSize: '0.66rem' }}
                            />
                        </Stack>

                        {technology?.researching && (
                            <Box sx={{ mb: 1, p: 0.8, borderRadius: '6px', bgcolor: 'rgba(56, 189, 248, 0.10)', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.35 }}>
                                    <Typography variant="caption" fontWeight={700} color="primary.light">
                                        {t('faction.researchingNow', { name: t(`technology.${technology.researching.id}.name`) !== `technology.${technology.researching.id}.name` ? t(`technology.${technology.researching.id}.name`) : technology.researching.id })}
                                    </Typography>
                                    <Typography variant="caption" className="sh-mono">{Math.round(technology.researching.progressPercent)}%</Typography>
                                </Stack>
                                <LinearProgress variant="determinate" value={Math.min(100, technology.researching.progressPercent)} sx={{ height: 5, borderRadius: 3 }} />
                            </Box>
                        )}

                        {technology?.availableIds?.length > 0 && (
                            <Box sx={{ mb: 1 }}>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.45 }}>
                                    {t('faction.availableTechs')}
                                </Typography>
                                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.5 }}>
                                    {technology.availableIds.map((techId) => {
                                        const labelKey = `technology.${techId}.name`;
                                        const label = t(labelKey) !== labelKey ? t(labelKey) : techId;
                                        return (
                                            <Chip
                                                key={techId}
                                                size="small"
                                                clickable={canCommand && !submitting}
                                                color="info"
                                                variant="outlined"
                                                label={label}
                                                onClick={canCommand ? () => submitPlayerAction(
                                                    { type: ACTION_TYPES.RESEARCH_TECHNOLOGY, technology_id: techId },
                                                    t('faction.startResearchSuccess', { name: label }),
                                                ) : undefined}
                                                sx={{ fontSize: '0.66rem', height: 22 }}
                                            />
                                        );
                                    })}
                                </Stack>
                            </Box>
                        )}

                        {technology?.completedIds?.length > 0 && (
                            <Box>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.4 }}>
                                    {t('faction.completedTechs')}
                                </Typography>
                                <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.45 }}>
                                    {technology.completedIds.map((techId) => (
                                        <Chip
                                            key={techId}
                                            size="small"
                                            color="success"
                                            variant="filled"
                                            label={t(`technology.${techId}.name`) !== `technology.${techId}.name` ? t(`technology.${techId}.name`) : techId}
                                            sx={{ fontSize: '0.62rem', height: 18 }}
                                        />
                                    ))}
                                </Stack>
                            </Box>
                        )}
                    </Box>
                    )}
                </Stack>
            )}

            {visibleSubTab === 'research' && pixelSandbox && canCommand && (
                <CivilianTechnologyTree key={factionId} catalog={technology?.catalog} researching={technology?.researching}
                    submitting={submitting} isEn={language === 'en'} t={t} onStart={(id,label) => submitPlayerAction(
                        { type: ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH, technology_id:id },
                        t('faction.startResearchSuccess', { name: label }))} />
            )}

            {visibleSubTab === 'command' && (
                <Stack spacing={1.25}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="subtitle2" className="sh-display">
                            {t('faction.highCommand')}
                        </Typography>
                        {canCommand && freeRecruitTerritories.length > 0 && (
                            <Stack direction="row" spacing={0.75} alignItems="center">
                                <Select
                                    size="small"
                                    value={effectiveRecruitTerritoryId}
                                    onChange={(e) => setRecruitTerritoryId(e.target.value)}
                                    sx={{ fontSize: '0.7rem', height: 26, minWidth: 110 }}
                                >
                                    {freeRecruitTerritories.map((territory) => (
                                        <MenuItem key={territory.id} value={territory.id} sx={{ fontSize: '0.74rem' }}>
                                            {territory.name}
                                        </MenuItem>
                                    ))}
                                </Select>
                                <Button
                                    size="small"
                                    variant="contained"
                                    disabled={submitting || !effectiveRecruitTerritoryId || (viewModel.money ?? 0) < (strategy?.recruitGeneralCost ?? 1000)}
                                    onClick={() => submitPlayerAction(
                                        { type: ACTION_TYPES.RECRUIT_GENERAL, territory_id: effectiveRecruitTerritoryId },
                                        t('faction.recruitGeneralSuccess', { target: effectiveRecruitTerritoryId }),
                                    )}
                                    sx={{ fontSize: '0.68rem', py: 0.3 }}
                                >
                                    {t('faction.recruitGeneralBtn', { cost: strategy?.recruitGeneralCost ?? 1000 })}
                                </Button>
                            </Stack>
                        )}
                    </Stack>

                    {generals.length > 0 ? (
                        <List dense sx={{ bgcolor: 'rgba(6, 10, 16, 0.55)', borderRadius: '4px', p: 0.75 }}>
                            {generals.map((gen) => (
                                <ListItem key={gen.id} sx={{ bgcolor: 'rgba(14, 20, 31, 0.85)', mb: 0.6, borderRadius: '4px', flexDirection: 'column', alignItems: 'stretch' }}>
                                    <Stack direction="row" alignItems="center" spacing={1} width="100%">
                                        <StarIcon color="warning" fontSize="small" />
                                        <Box flexGrow={1} minWidth={0}>
                                            <Typography variant="body2" fontWeight="bold" noWrap>{gen.name}</Typography>
                                            <Typography variant="caption" color="text.secondary">
                                                {t('faction.stationed', { location: gen.locationName })}
                                            </Typography>
                                        </Box>
                                        <Tooltip title={gen.traitDesc}>
                                            <Chip label={gen.traitName} size="small" color="secondary" variant="outlined" />
                                        </Tooltip>
                                    </Stack>
                                    {canCommand && freeRecruitTerritories.length > 0 && (
                                        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.65, pl: 3.5 }}>
                                            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem' }}>
                                                {t('faction.relocateGeneral')}:
                                            </Typography>
                                            <Select
                                                size="small"
                                                value=""
                                                displayEmpty
                                                disabled={submitting}
                                                onChange={(e) => {
                                                    const destId = e.target.value;
                                                    if (!destId) return;
                                                    submitPlayerAction(
                                                        { type: ACTION_TYPES.MOVE_GENERAL, general_id: gen.id, to_territory_id: destId },
                                                        t('faction.moveGeneralSuccess', { name: gen.name, target: destId }),
                                                    );
                                                }}
                                                sx={{ fontSize: '0.66rem', height: 22, minWidth: 120 }}
                                            >
                                                <MenuItem value="" disabled sx={{ fontSize: '0.68rem' }}>{t('faction.pickDestination')}</MenuItem>
                                                {freeRecruitTerritories.map((territory) => (
                                                    <MenuItem key={territory.id} value={territory.id} sx={{ fontSize: '0.7rem' }}>
                                                        {territory.name}
                                                    </MenuItem>
                                                ))}
                                            </Select>
                                        </Stack>
                                    )}
                                </ListItem>
                            ))}
                        </List>
                    ) : (
                        <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                            {t('faction.noGenerals')}
                        </Typography>
                    )}
                </Stack>
            )}

            {visibleSubTab === 'territories' && (
                <Box>
                    <Typography variant="subtitle2" className="sh-display" gutterBottom>
                        {t('faction.controlledTerritories', { count: controlledTerritories.length })}
                    </Typography>
                    <List sx={{ maxHeight: 380, overflowY: 'auto', bgcolor: 'rgba(6, 10, 16, 0.55)', p: 0.75, borderRadius: '4px' }}>
                        {controlledTerritories.length > 0 ? (
                            controlledTerritories.map((territory) => (
                                <ListItem
                                    key={territory.id}
                                    sx={{
                                        bgcolor: 'rgba(14, 20, 31, 0.85)',
                                        border: '1px solid rgba(148, 163, 184, 0.14)',
                                        mb: 0.75,
                                        borderRadius: '4px',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'flex-start',
                                        p: 1.25,
                                    }}
                                >
                                    <Stack direction="row" spacing={0.75} alignItems="center">
                                        <Typography variant="body2" className="sh-display" sx={{ fontWeight: 700 }}>
                                            {territory.name}
                                        </Typography>
                                        {territory.isCapital && (
                                            <EmojiEventsIcon sx={{ fontSize: 15, color: 'primary.light' }} />
                                        )}
                                        {territory.hasGeneral && (
                                            <StarIcon sx={{ fontSize: 15, color: 'warning.light' }} />
                                        )}
                                    </Stack>
                                    <Stack direction="row" spacing={0.65} useFlexGap flexWrap="wrap" sx={{ mt: 0.85 }}>
                                        {territory.chips.map((chip) => (
                                            <Chip
                                                key={chip.title}
                                                size="small"
                                                icon={renderIcon(chip.iconKey, 13)}
                                                label={chip.label}
                                                title={chip.title}
                                                color={chip.color}
                                                variant={chip.variant || 'outlined'}
                                                sx={{ fontFamily: 'var(--sh-font-mono)', fontSize: '0.68rem', height: 22 }}
                                            />
                                        ))}
                                    </Stack>
                                </ListItem>
                            ))
                        ) : (
                            <ListItem>
                                <Typography color="text.secondary">{t('common.none')}</Typography>
                            </ListItem>
                        )}
                    </List>
                </Box>
            )}
        </Stack>
    );
}

export default FactionDetails;
