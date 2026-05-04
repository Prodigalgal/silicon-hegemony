/**
 * @file useFactionDetailsViewModel.js
 * @description (重构 v1.6.1) 修复控制领土数据返回错误的 Bug。
 */

import { useMemo } from 'react';
import { useSelector } from 'react-redux';
import { useI18n } from '../i18n/I18nContext.jsx';
import {
    selectFactionById,
    selectControlledTerritories,
    selectFactionStats,
    selectAiConfigById
} from '../store/selectors';
import { TECH_DOCTRINES, GENERAL_TRAITS } from '../game/constants';

export function useFactionDetailsViewModel(factionId) {
    const { t } = useI18n();
    const faction = useSelector(state => selectFactionById(state, factionId));
    const controlledTerritories = useSelector(state => selectControlledTerritories(state, factionId));
    const factionStats = useSelector(state => selectFactionStats(state, factionId));
    const rawAiConfig = useSelector(state => selectAiConfigById(state, factionId));

    return useMemo(() => {
        const aiConfig = rawAiConfig || (faction ? { isHuman: faction.isHuman, commanderName: faction.name } : null);
        if (!faction || !factionStats || !aiConfig) return null;

        const { regulars, militia } = faction.totalArmy;
        const totalArmyCount = regulars + militia;

        let doctrineName = t('faction.noDoctrine');
        let techInfo = "Tech Level 0";
        if (faction.doctrine && TECH_DOCTRINES[faction.doctrine]) {
            doctrineName = TECH_DOCTRINES[faction.doctrine].name;
            techInfo = `Lv.${faction.techLevel}`;
        }

        const generals = (faction.generals || []).map(g => ({
            id: g.id,
            name: g.name,
            location: g.location,
            traitName: GENERAL_TRAITS[g.trait]?.name || g.trait,
            traitDesc: GENERAL_TRAITS[g.trait]?.description || "",
        }));

        const stats = [
            { label: t('faction.stat.money'), value: faction.money.toLocaleString() },
            { label: t('faction.stat.compute'), value: faction.computing_power.toLocaleString() },
            { label: t('faction.stat.supply'), value: factionStats.totalSupply.toLocaleString() },
            { label: t('faction.stat.territories'), value: factionStats.territoryCount },
            { label: t('faction.stat.population'), value: faction.totalPopulation.toLocaleString() },
            { label: t('faction.stat.satisfaction'), value: `${faction.avgSatisfaction}%` },
            { label: t('faction.stat.doctrine'), value: doctrineName },
            { label: t('faction.stat.tech'), value: techInfo },
        ];

        const armyBreakdown = {
            total: totalArmyCount,
            regulars: regulars,
            militia: militia,
            regularPercent: totalArmyCount > 0 ? (regulars / totalArmyCount) * 100 : 0,
            militiaPercent: totalArmyCount > 0 ? (militia / totalArmyCount) * 100 : 0,
        };

        // 创建一个副本进行排序，避免修改 Redux 状态（虽然 filter 返回的是新数组，但为了严谨）
        const formattedTerritories = [...controlledTerritories]
            .sort((a, b) => b.is_capital - a.is_capital)
            .map(territory => ({
                id: territory.id,
                name: `${territory.id}`,
                isCapital: territory.is_capital,
                hasGeneral: !!territory.generalId,
                chips: [
                    { title: t('faction.chip.population'), label: `👥 ${territory.population.toLocaleString()}`, color: "default" },
                    { title: t('faction.chip.garrison'), label: `⚔️ ${(territory.army.regulars + territory.army.militia).toLocaleString()}`, color: "default" },
                    { title: t('faction.chip.satisfaction'), label: `😊 ${territory.satisfaction}`, color: "default" },
                    { title: t('faction.chip.localSupply'), label: `📦 ${territory.supply || 0}`, color: "default" },
                    { title: t('faction.chip.node'), label: `📡 Lv.${territory.server_node_level}`, color: "info" },
                    { title: t('faction.chip.factory'), label: `🏭 ${territory.factories}`, color: "default" },
                    { title: t('faction.chip.fort'), label: `🛡️ ${territory.fort_level}`, color: "default" },
                    ...(territory.has_supply_shortage ? [{ title: t('faction.chip.shortage'), label: t('faction.chip.shortage'), color: 'warning', variant: 'outlined' }] : []),
                    ...(territory.sabotaged_turns > 0 ? [{ title: t('faction.chip.sabotaged'), label: `${t('faction.chip.sabotaged')} (${territory.sabotaged_turns})`, color: 'error', variant: 'outlined' }] : []),
                    ...(territory.is_blackout ? [{ title: t('faction.chip.blackout'), label: `🚫 ${t('faction.chip.blackout')}`, color: 'error', variant: 'filled' }] : [])
                ]
            }));

        return {
            name: faction.name,
            color: faction.color,
            commanderName: aiConfig.isHuman ? t('common.player') : (aiConfig.commanderName || t('common.unknown')),
            stats,
            armyBreakdown,
            // [修复] 这里必须返回 formattedTerritories，而不是原始的 controlledTerritories
            controlledTerritories: formattedTerritories,
            generals,
        };
    }, [faction, controlledTerritories, factionStats, rawAiConfig, t]);
}
