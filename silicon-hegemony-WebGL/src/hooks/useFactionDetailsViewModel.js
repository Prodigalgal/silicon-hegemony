/**
 * @file useFactionDetailsViewModel.js
 * @description 将势力详情展示格式化收敛到单一 selector 快照，暴露最新实时国力、战略、科技树与将领面板状态。
 */

import { useMemo } from 'react';
import { useSelector } from 'react-redux';
import { useI18n } from '../i18n/I18nContext.jsx';
import {
    areFactionDetailsViewModelsEqual,
    makeSelectFactionDetailsViewModel,
} from '@silicon-hegemony/core/store/factionDetailsSelectors.js';
import { TECH_DOCTRINES, GENERAL_TRAITS } from '@silicon-hegemony/core/game/constants.js';

export function useFactionDetailsViewModel(factionId) {
    const { t } = useI18n();
    const selectFactionDetails = useMemo(() => makeSelectFactionDetailsViewModel(), []);
    const rawViewModel = useSelector(
        (state) => selectFactionDetails(state, factionId),
        areFactionDetailsViewModelsEqual,
    );

    return useMemo(() => {
        if (!rawViewModel) return null;

        const territoryNameById = Object.fromEntries(
            (rawViewModel.controlledTerritories || []).map((territory) => [territory.id, territory.name || territory.id]),
        );

        let doctrineName = t('faction.noDoctrine');
        const doctrineLevel = rawViewModel.strategy?.doctrineLevel ?? rawViewModel.doctrineLevel ?? 0;
        if (rawViewModel.doctrine && TECH_DOCTRINES[rawViewModel.doctrine]) {
            const docKey = `doctrines.${rawViewModel.doctrine}.name`;
            const docVal = t(docKey);
            doctrineName = docVal !== docKey ? docVal : TECH_DOCTRINES[rawViewModel.doctrine].name;
            doctrineName = `${doctrineName} · Lv.${doctrineLevel}/4`;
        }

        const generals = (rawViewModel.generals || []).map((g) => {
            const traitNameKey = `generalTraits.${g.trait}.name`;
            const traitDescKey = `generalTraits.${g.trait}.description`;
            const tName = t(traitNameKey);
            const tDesc = t(traitDescKey);
            return {
                id: g.id,
                name: g.name,
                trait: g.trait,
                location: g.location,
                locationName: territoryNameById[g.location] || g.location,
                traitName: tName !== traitNameKey ? tName : (GENERAL_TRAITS[g.trait]?.name || g.trait),
                traitDesc: tDesc !== traitDescKey ? tDesc : (GENERAL_TRAITS[g.trait]?.description || ''),
            };
        });

        const econ = rawViewModel.economyBreakdown || {};
        const signedNetIncome = (econ.upkeepDeficit ?? 0) > 0 ? -(econ.upkeepDeficit) : (econ.netIncome ?? 0);
        const stats = [
            {
                iconKey: 'money',
                label: t('faction.stat.money'),
                value: `${Math.round(rawViewModel.money).toLocaleString()} (${signedNetIncome >= 0 ? '+' : ''}${signedNetIncome})`,
                tone: econ.bankrupt ? 'danger' : (signedNetIncome < 0 ? 'warning' : 'success'),
            },
            ...(rawViewModel.computeActive ? [{ iconKey: 'compute', label: t('faction.stat.compute'), value: Math.round(rawViewModel.computingPower).toLocaleString() }] : []),
            ...(!rawViewModel.pixelSandboxEnabled ? [{ iconKey: 'supply', label: t('faction.stat.supply'), value: rawViewModel.stats.totalSupply.toLocaleString() }] : []),
            { iconKey: 'territories', label: t('faction.stat.territories'), value: rawViewModel.stats.territoryCount },
            { iconKey: 'population', label: t(rawViewModel.pixelSandboxEnabled ? 'faction.stat.livingPopulation' : 'faction.stat.population'), value: rawViewModel.totalPopulation.toLocaleString() },
            { iconKey: 'satisfaction', label: t('faction.stat.satisfaction'), value: `${rawViewModel.avgSatisfaction}%` },
            { iconKey: 'doctrine', label: t('faction.stat.doctrine'), value: doctrineName },
            { iconKey: 'tech', label: t('faction.researchOverview.completed'),
                value: (rawViewModel.technology.completedIds.length + rawViewModel.completedEraPlanCount).toLocaleString() },
        ];

        const formattedTerritories = rawViewModel.controlledTerritories.map((territory) => {
            const entitySummary = territory.entitySummary || {};
            const loadPct = Number.isFinite(Number(territory.supplyLoadRatio))
                ? Math.round(Number(territory.supplyLoadRatio) * 100)
                : null;
            return {
                id: territory.id,
                name: territory.name || territory.id,
                isCapital: territory.isCapital,
                hasGeneral: Boolean(territory.generalId),
                generalId: territory.generalId,
                isSupplied: territory.isSupplied,
                chips: [
                    ...(territory.population == null ? [] : [{ iconKey: 'population', title: t('faction.chip.population'), label: territory.population.toLocaleString(), color: 'default' }]),
                    { iconKey: 'entities', title: t('faction.chip.entities'), label: (entitySummary.total ?? 0).toLocaleString(), color: 'default' },
                    { iconKey: 'units', title: t('faction.chip.units'), label: (entitySummary.units ?? 0).toLocaleString(), color: 'default' },
                    { iconKey: 'vehicles', title: t('faction.chip.vehicles'), label: (entitySummary.vehicles ?? 0).toLocaleString(), color: 'default' },
                    { iconKey: 'buildings', title: t('faction.chip.buildings'), label: (entitySummary.buildings ?? 0).toLocaleString(), color: 'default' },
                    { iconKey: 'satisfaction', title: t('faction.chip.satisfaction'), label: `${territory.satisfaction}%`, color: territory.satisfaction < 40 ? 'warning' : 'default' },
                    { iconKey: 'supply', title: t('faction.chip.localSupply'), label: String(territory.supply || 0), color: territory.isSupplied ? 'success' : 'warning' },
                    ...(loadPct !== null ? [{ iconKey: 'supply', title: t('faction.chip.supplyLoad'), label: `${loadPct}%`, color: loadPct > 105 ? 'error' : (loadPct >= 85 ? 'warning' : 'default') }] : []),
                    { iconKey: 'node', title: t('faction.chip.node'), label: `Lv.${territory.serverNodeLevel}`, color: 'info' },
                    { iconKey: 'factory', title: t('faction.chip.factory'), label: `${territory.factories}/${territory.civilianFactories ?? 0}`, color: 'default' },
                    { iconKey: 'fort', title: t('faction.chip.fort'), label: String(territory.fortLevel), color: 'default' },
                    ...(territory.supplyDepots > 0 ? [{ iconKey: 'supply', title: t('faction.chip.depot'), label: `S${territory.supplyDepots}`, color: 'info' }] : []),
                    ...(territory.propagandaTowers > 0 ? [{ iconKey: 'doctrine', title: t('faction.chip.propaganda'), label: `P${territory.propagandaTowers}`, color: 'secondary' }] : []),
                    ...(territory.hasRail ? [{ iconKey: 'missions', title: t('faction.chip.rail'), label: t('faction.chip.rail'), color: 'success', variant: 'outlined' }] : []),
                    ...(entitySummary.activeMissions > 0 ? [{ iconKey: 'missions', title: t('faction.chip.activeMissions'), label: String(entitySummary.activeMissions), color: 'info', variant: 'outlined' }] : []),
                    ...(territory.hasSupplyShortage ? [{ iconKey: 'shortage', title: t('faction.chip.shortage'), label: t('faction.chip.shortage'), color: 'warning', variant: 'outlined' }] : []),
                    ...(territory.rebellionRisk ? [{ iconKey: 'shortage', title: t('faction.chip.rebellionRisk'), label: t('faction.chip.rebellionRisk'), color: 'error', variant: 'outlined' }] : []),
                    ...(territory.isSuppressed ? [{ iconKey: 'entities', title: t('faction.chip.suppressed'), label: t('faction.chip.suppressed'), color: 'warning', variant: 'filled' }] : []),
                    ...(territory.sabotagedTurns > 0 ? [{ iconKey: 'sabotaged', title: t('faction.chip.sabotaged'), label: `${t('faction.chip.sabotaged')} (${territory.sabotagedTurns})`, color: 'error', variant: 'outlined' }] : []),
                    ...(territory.isBlackout ? [{ iconKey: 'blackout', title: t('faction.chip.blackout'), label: t('faction.chip.blackout'), color: 'error', variant: 'filled' }] : []),
                ],
            };
        });

        return {
            activeCrisis: rawViewModel.activeCrisis,
            attackBonus: rawViewModel.attackBonus ?? 0,
            canPlayerCommand: rawViewModel.canPlayerCommand,
            factionId: rawViewModel.factionId,
            isCoalitionTarget: Boolean(rawViewModel.isCoalitionTarget),
            isHuman: rawViewModel.isHuman,
            name: rawViewModel.name,
            color: rawViewModel.color,
            money: rawViewModel.money,
            commanderName: rawViewModel.isHuman ? t('common.player') : (rawViewModel.commanderName || t('common.unknown')),
            diplomacy: rawViewModel.diplomacy || { atWarWith: [], activePacts: [] },
            reputationPenalty: rawViewModel.reputationPenalty || null,
            stats,
            armyBreakdown: rawViewModel.liveArmy || rawViewModel.armyBreakdown,
            economyBreakdown: { ...econ, signedNetIncome },
            modernResources: rawViewModel.modernResources,
            resourceLedger: rawViewModel.resourceLedger || null,
            productionLines: rawViewModel.productionLines,
            manufacturingOrders: rawViewModel.manufacturingOrders,
            eraResearch: rawViewModel.eraResearch,
            strategy: rawViewModel.strategy,
            taxRate: rawViewModel.taxRate || 'MEDIUM',
            technology: rawViewModel.technology,
            controlledTerritories: formattedTerritories,
            generals,
        };
    }, [rawViewModel, t]);
}
