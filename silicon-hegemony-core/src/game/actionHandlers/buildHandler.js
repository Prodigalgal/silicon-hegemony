/**
 * @file buildHandler.js
 * @description 包含了所有与“建造”相关的行动处理器。
 * 通过一个通用的建造函数来减少重复代码。
 */

import { COSTS } from '../constants.js';
import { resolveEconomyModifiers } from '../unifiedModifiers.js';
import {
    buildTerritoryFacilitiesSnapshot,
    syncSettlementIndustryFromFacilities,
    syncTerritoryFieldsFromFacilities,
} from '../formations/territoryFacilities.js';
import {
    addOrUpgradeTileBuildingInMap,
    cloneTacticalTilesForMutation,
    hasTacticalTileMap,
    pickSpreadTileForBuilding,
} from '../tactical/tacticalTileState.js';
import { ensureWorldSiteForTerritoryBuilding } from '../sovereignty/worldSites.js';

const ACTION_TO_TILE_BUILDING = Object.freeze({
    BUILD_FACTORY: { kind: 'military_factory', mode: 'building', maxLevel: 3 },
    BUILD_CIVILIAN_FACTORY: { kind: 'civilian_factory', mode: 'building', maxLevel: 3 },
    BUILD_FORTIFICATION: { kind: 'fortification', field: 'fortByTileId', maxLevel: 3 },
    BUILD_SUPPLY_DEPOT: { kind: 'supply_depot', field: 'depotByTileId', maxLevel: 2 },
    BUILD_PROPAGANDA_TOWER: { kind: 'propaganda_tower', mode: 'building', maxLevel: 2 },
});

/**
 * 通用的建造/升级逻辑处理器。
 * @param {object} state - 游戏状态。
 * @param {string} factionId - 执行行动的派系ID。
 * @param {object} payload - 行动参数，必须包含 territory_id。
 * @param {string} actionType - 建造的行动类型 (用于日志)。
 * @param {number} cost - 建造所需的金钱。
 * @param {function} updateTerritory - 一个用于更新领土属性的函数。
 * @param {string} successMessage - 成功后记录到日志的消息。
 */
function handleBuildAction(state, factionId, payload, actionType, cost, updateTerritory, successMessage) {
    const { territory_id } = payload;
    const faction = state.factions[factionId];
    const territory = state.territories[territory_id];

    // --- 前置条件检查 ---
    if (!territory) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `${actionType} 失败：无效的领土ID。` });
        return;
    }
    if (territory.owner !== factionId) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `${actionType} 失败：不能在不属于你的领土 ${territory_id} 上执行此行动。` });
        return;
    }
    const effectiveCost = Math.round(cost * resolveEconomyModifiers(state, factionId, territory_id).buildCostMult);
    if (faction.money < effectiveCost) {
        state.log.unshift({ turn: state.turn.number, factionId, message: `${actionType} 失败：资金不足，需要 ${effectiveCost}。` });
        return;
    }

    // --- 执行行动 ---
    faction.money -= effectiveCost;
    updateTerritory(territory);
    const facilities = buildTerritoryFacilitiesSnapshot({
        ...territory,
        facilities: {
            ...(territory.facilities || {}),
            militaryFactory: territory.factories ?? 0,
            civilianFactory: territory.civilian_factories ?? 0,
            supplyDepot: territory.supply_depots ?? 0,
            fortification: territory.fort_level ?? 0,
            propagandaTower: territory.propaganda_towers ?? 0,
        },
    });
    syncTerritoryFieldsFromFacilities(territory, facilities);
    const settlementId = state.totalWarSandbox?.settlements?.byTerritoryId?.[territory.id];
    const settlement = settlementId ? state.totalWarSandbox?.settlements?.byId?.[settlementId] : null;
    if (settlement) {
        syncSettlementIndustryFromFacilities(settlement, facilities);
    }

    // 若启用了动态像素沙盒，同步落成真实 worldSites 3D 建筑并扩张领土；否则在战术微地块图上分散落位
    const tileMapSpec = ACTION_TO_TILE_BUILDING[actionType];
    if (tileMapSpec && state.pixelSandboxEnabled) {
        ensureWorldSiteForTerritoryBuilding(state, {
            territoryId: territory.id,
            factionId,
            kind: tileMapSpec.kind,
            nowMs: state.simulationTimeMs ?? 0,
            immediateOperational: true,
        });
    } else if (tileMapSpec && hasTacticalTileMap(state)) {
        const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
        const chosenTileId = (payload.tile_id && tt.ownerByTileId?.[payload.tile_id] === factionId)
            ? payload.tile_id
            : pickSpreadTileForBuilding(state.campaignMap, tt, territory.id, tileMapSpec.kind, factionId);
        if (chosenTileId) {
            if (tileMapSpec.mode === 'building') {
                addOrUpgradeTileBuildingInMap(tt.buildingsByTileId, chosenTileId, tileMapSpec.kind, tileMapSpec.maxLevel);
            } else {
                const map = tt[tileMapSpec.field] || {};
                map[chosenTileId] = Math.min(tileMapSpec.maxLevel, (Number(map[chosenTileId]) || 0) + 1);
                tt[tileMapSpec.field] = map;
            }
            tt.revision = (Number(tt.revision) || 0) + 1;
            tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
            state.tacticalTiles = tt;
        }
    }

    // 记录成功日志
    state.log.unshift({ turn: state.turn.number, factionId, message: successMessage });
}

// --- 导出的具体行动处理器 ---

export const handleBuildFactory = (state, factionId, payload) =>
    handleBuildAction(state, factionId, payload, 'BUILD_FACTORY', COSTS.BUILD_FACTORY,
        (t) => { t.factories = (t.factories || 0) + 1; },
        `在 ${payload.territory_id} 建造了一座军事工厂。`);

export const handleBuildCivilianFactory = (state, factionId, payload) =>
    handleBuildAction(state, factionId, payload, 'BUILD_CIVILIAN_FACTORY', COSTS.BUILD_CIVILIAN_FACTORY,
        (t) => { t.civilian_factories = (t.civilian_factories || 0) + 1; },
        `在 ${payload.territory_id} 建造了一座民用工厂。`);

export const handleBuildFortification = (state, factionId, payload) =>
    handleBuildAction(state, factionId, payload, 'BUILD_FORTIFICATION', COSTS.BUILD_FORTIFICATION,
        (t) => { t.fort_level = (t.fort_level || 0) + 1; },
        `在 ${payload.territory_id} 升级了防御工事。`);

export const handleBuildPropagandaTower = (state, factionId, payload) =>
    handleBuildAction(state, factionId, payload, 'BUILD_PROPAGANDA_TOWER', COSTS.BUILD_PROPAGANDA_TOWER,
        (t) => { t.propaganda_towers = (t.propaganda_towers || 0) + 1; },
        `在 ${payload.territory_id} 建造了一座宣传塔。`);

export const handleBuildSupplyDepot = (state, factionId, payload) =>
    handleBuildAction(state, factionId, payload, 'BUILD_SUPPLY_DEPOT', COSTS.BUILD_SUPPLY_DEPOT,
        (t) => { t.supply_depots = (t.supply_depots || 0) + 1; },
        `在 ${payload.territory_id} 建造了一座补给站。`);
