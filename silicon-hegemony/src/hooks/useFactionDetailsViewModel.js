/**
 * @file useFactionDetailsViewModel.js
 * @description 将势力详情展示格式化收敛到单一 selector 快照，避免 faction tab 订阅完整游戏状态。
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
        state => selectFactionDetails(state, factionId),
        areFactionDetailsViewModelsEqual,
    );

    return useMemo(() => {
        if (!rawViewModel) return null;

        let doctrineName = t('faction.noDoctrine');
        let techInfo = "Tech Level 0";
        if (rawViewModel.doctrine && TECH_DOCTRINES[rawViewModel.doctrine]) {
            doctrineName = TECH_DOCTRINES[rawViewModel.doctrine].name;
            techInfo = `Lv.${rawViewModel.techLevel}`;
        }

        const generals = (rawViewModel.generals || []).map(g => ({
            id: g.id,
            name: g.name,
            location: g.location,
            traitName: GENERAL_TRAITS[g.trait]?.name || g.trait,
            traitDesc: GENERAL_TRAITS[g.trait]?.description || "",
        }));

        const stats = [
            { label: t('faction.stat.money'), value: rawViewModel.money.toLocaleString() },
            { label: t('faction.stat.compute'), value: rawViewModel.computingPower.toLocaleString() },
            { label: t('faction.stat.supply'), value: rawViewModel.stats.totalSupply.toLocaleString() },
            { label: t('faction.stat.territories'), value: rawViewModel.stats.territoryCount },
            { label: t('faction.stat.population'), value: rawViewModel.totalPopulation.toLocaleString() },
            { label: t('faction.stat.satisfaction'), value: `${rawViewModel.avgSatisfaction}%` },
            { label: t('faction.stat.doctrine'), value: doctrineName },
            { label: t('faction.stat.tech'), value: techInfo },
        ];

        const formattedTerritories = rawViewModel.controlledTerritories.map(territory => {
            const entitySummary = territory.entitySummary || {};
            return {
                id: territory.id,
                name: `${territory.id}`,
                isCapital: territory.isCapital,
                hasGeneral: !!territory.generalId,
                chips: [
                    ...(territory.population == null ? [] : [{ title: t('faction.chip.population'), label: `👥 ${territory.population.toLocaleString()}`, color: "default" }]),
                    { title: t('faction.chip.entities'), label: `⚔️ ${(entitySummary.total ?? 0).toLocaleString()}`, color: "default" },
                    { title: t('faction.chip.units'), label: `👥 ${(entitySummary.units ?? 0).toLocaleString()}`, color: "default" },
                    { title: t('faction.chip.vehicles'), label: `🚙 ${(entitySummary.vehicles ?? 0).toLocaleString()}`, color: "default" },
                    { title: t('faction.chip.buildings'), label: `🏠 ${(entitySummary.buildings ?? 0).toLocaleString()}`, color: "default" },
                    { title: t('faction.chip.satisfaction'), label: `😊 ${territory.satisfaction}`, color: "default" },
                    { title: t('faction.chip.localSupply'), label: `📦 ${territory.supply || 0}`, color: "default" },
                    { title: t('faction.chip.node'), label: `📡 Lv.${territory.serverNodeLevel}`, color: "info" },
                    { title: t('faction.chip.factory'), label: `🏭 ${territory.factories}`, color: "default" },
                    { title: t('faction.chip.fort'), label: `🛡️ ${territory.fortLevel}`, color: "default" },
                    ...(entitySummary.activeMissions > 0 ? [{ title: t('faction.chip.activeMissions'), label: `🎯 ${entitySummary.activeMissions}`, color: 'info', variant: 'outlined' }] : []),
                    ...(territory.hasSupplyShortage ? [{ title: t('faction.chip.shortage'), label: t('faction.chip.shortage'), color: 'warning', variant: 'outlined' }] : []),
                    ...(territory.sabotagedTurns > 0 ? [{ title: t('faction.chip.sabotaged'), label: `${t('faction.chip.sabotaged')} (${territory.sabotagedTurns})`, color: 'error', variant: 'outlined' }] : []),
                    ...(territory.isBlackout ? [{ title: t('faction.chip.blackout'), label: `🚫 ${t('faction.chip.blackout')}`, color: 'error', variant: 'filled' }] : [])
                ]
            };
        });

        return {
            name: rawViewModel.name,
            color: rawViewModel.color,
            commanderName: rawViewModel.isHuman ? t('common.player') : (rawViewModel.commanderName || t('common.unknown')),
            stats,
            armyBreakdown: rawViewModel.armyBreakdown,
            controlledTerritories: formattedTerritories,
            generals,
        };
    }, [rawViewModel, t]);
}
