import {
    ACTIVE_MISSION_STATUSES,
    BUILDING_TYPE_CODES,
    MISSION_STATUS_CODES,
    TERMINAL_ENTITY_STATES,
    compareDescriptorId,
} from './sandboxDescriptorSettings.js';
import {
    isMissionAllowed,
    isTerritoryAllowed,
    normalizeBuildingType,
    normalizeConstructionColor,
    normalizeFactionColor,
    normalizeMarchTrailColor,
    normalizeTrailPosition,
    resolveEntityPosition,
    resolveTerritoryPosition,
} from './sandboxDescriptorGeometry.js';
import { applyEntityLocalOffset, resolveEntityMovementDescriptor } from './sandboxEntityDescriptors.js';
import { MISSION_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';

export function buildMissionDescriptors(totalWarSandboxState, territories, factions, definitionsById, options) {
    const missions = Object.values(totalWarSandboxState?.missions?.byId || {});
    return missions
        .filter((mission) => mission?.id && ACTIVE_MISSION_STATUSES.has(mission.status))
        .filter((mission) => isMissionAllowed(mission, options.allowedTerritoryIds))
        .map((mission) => {
            const targetPosition = resolveTerritoryPosition(mission.targetTerritoryId, territories, definitionsById, options.radius);
            const sourcePositions = mission.sourceTerritoryIds
                .map((territoryId) => resolveTerritoryPosition(territoryId, territories, definitionsById, options.radius))
                .filter(Boolean);

            if (!targetPosition && sourcePositions.length === 0) {
                return null;
            }

            return {
                id: mission.id,
                type: mission.type,
                factionId: mission.factionId,
                status: mission.status,
                statusCode: MISSION_STATUS_CODES[mission.status] ?? -1,
                color: normalizeFactionColor(factions?.[mission.factionId]?.color),
                sourceTerritoryIds: [...mission.sourceTerritoryIds],
                targetTerritoryId: mission.targetTerritoryId,
                assignedEntityCount: mission.assignedEntityIds.length,
                progress: Math.max(0, Math.min(1, Number.isFinite(mission.progress) ? mission.progress : 0)),
                sourcePositions,
                targetPosition,
            };
        })
        .filter(Boolean)
        .sort((left, right) => compareDescriptorId(left.id, right.id));
}

export function buildMarchTrailDescriptors(entityDescriptors, factions, options) {
    return entityDescriptors
        .filter((entity) => entity?.movement?.fromPosition && entity?.movement?.targetPosition)
        .map((entity) => {
            const fromPosition = normalizeTrailPosition(entity.movement.fromPosition, options.radius);
            const currentPosition = normalizeTrailPosition(entity.position, options.radius);
            const targetPosition = normalizeTrailPosition(entity.movement.targetPosition, options.radius);
            if (!fromPosition || !currentPosition || !targetPosition) {
                return null;
            }

            return {
                color: normalizeMarchTrailColor(entity.color, factions?.[entity.factionId]?.color),
                currentPosition,
                entityId: entity.id,
                factionId: entity.factionId,
                fromPosition,
                id: `${entity.movement.missionId}:${entity.id}:march`,
                missionId: entity.movement.missionId,
                missionType: entity.movement.missionType,
                pathPositions: new Float32Array([
                    fromPosition[0],
                    fromPosition[1],
                    fromPosition[2],
                    currentPosition[0],
                    currentPosition[1],
                    currentPosition[2],
                    targetPosition[0],
                    targetPosition[1],
                    targetPosition[2],
                ]),
                progress: entity.movement.progress,
                status: entity.movement.status,
                targetPosition,
                targetTerritoryId: entity.movement.targetTerritoryId,
            };
        })
        .filter(Boolean)
        .sort((left, right) => compareDescriptorId(left.id, right.id));
}

/**
 * 直接产出 marchTrail 描述符，不物化 `entityDescriptors`。
 *
 * 动机（实测）：`buildEntityDescriptors` 会为全部实体（实测 1.8 万）构造描述符对象并对它们排序，
 * 其中位置解析（`resolveEntityPosition` + `applyEntityLocalOffset`）是最贵的一步。
 * 而 V3 地图**从不读取** `entityDescriptors`，只用 `marchTrailDescriptors`。
 * 在 1.8 万实体的合成负载下，「全量描述符」32.9ms → 本实现 6.9ms，且 trail 条目数一致。
 *
 * 语义等价的关键：
 * - 仍**全量扫描**实体。不能用 `mission.assignedEntityIds` 驱动——实测不等价：
 *   实体的 `missionId` 可能指向活跃任务却不在 `assignedEntityIds` 中，
 *   而全量路径仍会为它产出 trail（见 .codex/p3-marchtrail-direct.mjs 的反例）。
 * - 前置短路是安全的：`resolveEntityMovementDescriptor` 在 Mission 不存在或非活跃时返回 null，
 *   而 trail 的前提正是 `movement.fromPosition && movement.targetPosition`，
 *   所以「无活跃 Mission 的实体不产出 trail」，跳过其位置数学不改变结果。
 * - 其余（origin 解析、位置归一、颜色、排序、字段名）全部复用与全量路径相同的函数。
 */
export function buildMarchTrailDescriptorsDirect(totalWarSandboxState, territories, factions, definitionsById, options) {
    const missionsById = totalWarSandboxState?.missions?.byId || {};
    const activeMissionIds = new Set();
    for (const missionId in missionsById) {
        if (!Object.hasOwn(missionsById, missionId)) {
            continue;
        }
        const mission = missionsById[missionId];
        if (mission && ACTIVE_MISSION_STATUSES.has(mission.status)) {
            activeMissionIds.add(missionId);
        }
    }
    // 无活跃任务时 O(1) 返回，避免每帧扫描 1.8 万实体。
    if (activeMissionIds.size === 0) {
        return [];
    }

    const entitiesById = totalWarSandboxState?.entities?.byId || {};
    const allowedTerritoryIds = options.allowedTerritoryIds;
    const trails = [];

    for (const entityId in entitiesById) {
        if (!Object.hasOwn(entitiesById, entityId)) {
            continue;
        }
        const entity = entitiesById[entityId];
        if (!entity?.id || !entity.missionId || !activeMissionIds.has(entity.missionId) || TERMINAL_ENTITY_STATES.has(entity.state)) {
            continue;
        }
        if (!isTerritoryAllowed(entity.territoryId, allowedTerritoryIds)) {
            continue;
        }

        const mission = missionsById[entity.missionId];
        const movement = resolveEntityMovementDescriptor(entity, mission, territories, definitionsById, options.entityRadius);
        if (!movement) {
            continue;
        }

        const position = resolveEntityPosition(entity, territories, definitionsById, options.entityRadius);
        if (!position) {
            continue;
        }

        const fromPosition = normalizeTrailPosition(movement.fromPosition, options.radius);
        const currentPosition = normalizeTrailPosition(
            applyEntityLocalOffset(position, entity.position, options.entityRadius),
            options.radius,
        );
        const targetPosition = normalizeTrailPosition(movement.targetPosition, options.radius);
        if (!fromPosition || !currentPosition || !targetPosition) {
            continue;
        }

        trails.push({
            // 全量路径的等价链：normalizeMarchTrailColor(normalizeFactionColor(c), c)
            // —— c 合法时两者都返回 c；c 缺失/非法时 normalizeFactionColor 给出 '#dffbff'，
            // 它本身是合法色，于是最终也是 '#dffbff'。故等价于单次 normalizeFactionColor。
            color: normalizeFactionColor(factions?.[entity.factionId]?.color),
            currentPosition,
            entityId: entity.id,
            factionId: entity.factionId,
            fromPosition,
            id: `${movement.missionId}:${entity.id}:march`,
            missionId: movement.missionId,
            missionType: movement.missionType,
            pathPositions: new Float32Array([
                fromPosition[0],
                fromPosition[1],
                fromPosition[2],
                currentPosition[0],
                currentPosition[1],
                currentPosition[2],
                targetPosition[0],
                targetPosition[1],
                targetPosition[2],
            ]),
            progress: movement.progress,
            status: movement.status,
            targetPosition,
            targetTerritoryId: movement.targetTerritoryId,
        });
    }

    return trails.sort((left, right) => compareDescriptorId(left.id, right.id));
}

export function buildConstructionSiteDescriptors(totalWarSandboxState, territories, factions, definitionsById, options) {
    const missions = Object.values(totalWarSandboxState?.missions?.byId || {});
    return missions
        .filter((mission) => mission?.id && mission.type === MISSION_TYPES.CONSTRUCT_BUILDING)
        .filter((mission) => ACTIVE_MISSION_STATUSES.has(mission.status))
        .filter((mission) => isMissionAllowed(mission, options.allowedTerritoryIds))
        .map((mission) => {
            const position = resolveTerritoryPosition(mission.targetTerritoryId, territories, definitionsById, options.radius);
            if (!position) {
                return null;
            }

            const progress = Math.max(0, Math.min(1, Number.isFinite(mission.progress) ? mission.progress : 0));
            const buildingType = normalizeBuildingType(mission.metadata?.buildingType);
            return {
                assignedEntityCount: mission.assignedEntityIds.length,
                buildingType,
                buildingTypeCode: BUILDING_TYPE_CODES[buildingType] ?? -1,
                color: normalizeConstructionColor(factions?.[mission.factionId]?.color),
                factionId: mission.factionId,
                id: `${mission.id}:construction`,
                missionId: mission.id,
                position,
                progress,
                status: mission.status,
                statusCode: MISSION_STATUS_CODES[mission.status] ?? -1,
                targetTerritoryId: mission.targetTerritoryId,
            };
        })
        .filter(Boolean)
        .sort((left, right) => compareDescriptorId(left.id, right.id));
}
