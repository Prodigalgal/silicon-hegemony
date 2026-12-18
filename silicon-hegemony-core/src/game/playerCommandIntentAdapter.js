import { ACTION_TYPES } from './constants.js';
import { normalizeProductionFocusPreset } from './productionFocusSystem.js';
import { COMMAND_INTENT_TYPES } from './totalWarSandboxSchema.js';
import { readAutonomyGoalCommand } from './battlefield/autonomy/autonomyGoalPolicy.js';

const BUILDING_TYPE_BY_PLAYER_ACTION = Object.freeze({
    [ACTION_TYPES.BUILD_FACTORY]: 'military_factory',
    [ACTION_TYPES.BUILD_CIVILIAN_FACTORY]: 'civilian_factory',
    [ACTION_TYPES.BUILD_FORTIFICATION]: 'fortification',
    [ACTION_TYPES.BUILD_SUPPLY_DEPOT]: 'supply_depot',
    [ACTION_TYPES.BUILD_AIRBASE]: 'airbase',
    [ACTION_TYPES.BUILD_NAVAL_BASE]: 'naval_base',
});

export function buildCommandIntentFromPlayerAction(action = {}, factionId, metadata = {}) {
    if (!action?.type || !factionId) {
        return null;
    }

    if (BUILDING_TYPE_BY_PLAYER_ACTION[action.type]) {
        return {
            type: COMMAND_INTENT_TYPES.BUILD,
            factionId,
            territoryId: action.territory_id,
            buildingType: BUILDING_TYPE_BY_PLAYER_ACTION[action.type],
            createdBy: 'player',
            reason: metadata.reason ?? `玩家下达建造指令：${action.type}`,
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.MOVE) {
        return {
            type: COMMAND_INTENT_TYPES.MOVE,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达移动指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.ATTACK) {
        return {
            type: COMMAND_INTENT_TYPES.ASSAULT,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达进攻指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.AMPHIBIOUS_ASSAULT) {
        return {
            type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达跨海两栖登陆指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.AIRBORNE_DROP) {
        return {
            type: COMMAND_INTENT_TYPES.AIRBORNE_DROP,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id ?? action.target_territory_id,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达敌后空降破袭指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.AIR_SORTIE) {
        return {
            type: COMMAND_INTENT_TYPES.AIR_SORTIE,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id ?? action.target_territory_id,
            airMission: normalizeString(action.air_mission ?? action.airMission),
            ...(action.air_station_id || action.airStationId ? { airStationId: normalizeString(action.air_station_id ?? action.airStationId) } : {}),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达空军出击指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.NAVAL_OPERATION) {
        return {
            type: COMMAND_INTENT_TYPES.NAVAL_OP,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id ?? action.target_territory_id,
            navalMission: normalizeString(action.naval_mission ?? action.navalMission),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达海军巡弋/封锁指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.STRATEGIC_STRIKE) {
        return {
            type: COMMAND_INTENT_TYPES.STRIKE,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id ?? action.target_territory_id,
            targetEntityId: normalizeString(action.target_entity_id ?? action.targetEntityId),
            interceptionPolicy: normalizeInterceptionPolicy(action.interception_policy),
            salvoSize: normalizeSalvoSize(action.salvo_size),
            weaponType: action.weapon_type ?? null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达战略打击指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.MOVE_SUPPLY) {
        return {
            type: COMMAND_INTENT_TYPES.SUPPLY,
            factionId,
            sourceTerritories: [action.from_territory_id].filter(Boolean),
            targetTerritory: action.to_territory_id,
            amount: normalizeCargoAmount(action.amount ?? action.cargo_amount ?? action.requested_supply_amount),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达补给运输指令。',
            originalActionType: action.type,
            resourceType: normalizeString(action.resource_type ?? action.resourceType),
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    if (action.type === ACTION_TYPES.SCOUT) {
        const sourceTerritories = action.from_territory_id ? [action.from_territory_id] : undefined;
        return {
            type: COMMAND_INTENT_TYPES.RECON,
            factionId,
            ...(sourceTerritories ? { sourceTerritories } : {}),
            targetTerritory: action.territory_id,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达侦察指令。',
            originalActionType: action.type,
            entityPolicy: normalizeEntityPolicy(action.entityPolicy),
        };
    }

    return null;
}

export function buildDirectPlayerAction(action = {}, factionId, metadata = {}) {
    if (action?.type === ACTION_TYPES.SANDBOX_AUTONOMY_GOAL && factionId) {
        return { ...readAutonomyGoalCommand(action), type: action.type, factionId, createdBy: 'player' };
    }
    if (!action?.type || !factionId) {
        return null;
    }

    if (action.type === ACTION_TYPES.DEPLOY_ENTITY) {
        return {
            type: ACTION_TYPES.DEPLOY_ENTITY,
            factionId,
            territoryId: normalizeString(action.territory_id),
            tileId: normalizeString(action.tile_id ?? action.tileId),
            entityType: normalizeString(action.entity_type),
            branch: normalizeString(action.branch ?? action.formation_branch),
            count: action.count ?? action.entityCount ?? 1,
            chargeMoney: Boolean(action.chargeMoney),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家直接投放实体。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.USE_BOARD_PIECE_CHARGE || action.type === ACTION_TYPES.RESUPPLY_BOARD_PIECE_CHARGE) {
        return { type: action.type, factionId, unitId: normalizeString(action.unit_id),
            territoryId: normalizeString(action.territory_id), producedAtMs: action.produced_at_ms, chargeVersion: action.charge_version,
            createdBy: 'player', originalActionType: action.type };
    }

    if (action.type === ACTION_TYPES.PRODUCE_FORMATION) {
        return {
            type: ACTION_TYPES.PRODUCE_FORMATION,
            factionId,
            territoryId: normalizeString(action.territory_id ?? action.territoryId),
            tileId: normalizeString(action.tile_id ?? action.tileId),
            branch: normalizeString(action.branch ?? action.formation_branch),
            entityType: normalizeString(action.entity_type ?? action.entityType),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达兵团整训生产订单。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.CANCEL_FORMATION_PRODUCTION) {
        return {
            type: ACTION_TYPES.CANCEL_FORMATION_PRODUCTION,
            factionId,
            orderId: normalizeString(action.order_id ?? action.orderId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家取消在训兵团订单。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.ADJUST_PRODUCTION_FOCUS || action.type === ACTION_TYPES.SANDBOX_SET_CIVIC_PRODUCTION_FOCUS) {
        return {
            type: action.type,
            factionId,
            territoryId: normalizeString(action.territory_id),
            focusPreset: normalizeProductionFocusPreset(action.focus_preset ?? action.production_focus_preset),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家调整城市生产线取向。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SPLIT_FORMATION) {
        return {
            type: ACTION_TYPES.SPLIT_FORMATION,
            factionId,
            formationId: normalizeString(action.formation_id ?? action.formationId),
            ratio: Number.isFinite(Number(action.ratio)) ? Number(action.ratio) : 0.5,
            territoryId: normalizeString(action.territory_id ?? action.territoryId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家拆分编制。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.MERGE_FORMATIONS) {
        const rawIds = action.formation_ids ?? action.formationIds ?? [];
        const formationIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        return {
            type: ACTION_TYPES.MERGE_FORMATIONS,
            factionId,
            formationIds,
            territoryId: normalizeString(action.territory_id ?? action.territoryId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家合并同地兵团（突破 10K 编制上限）。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SET_FORMATION_STANCE) {
        const rawIds = action.formation_ids ?? action.formationIds ?? [];
        const formationIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        const formationId = normalizeString(action.formation_id ?? action.formationId);
        return {
            type: ACTION_TYPES.SET_FORMATION_STANCE,
            factionId,
            formationId,
            formationIds,
            stance: normalizeString(action.stance) ?? 'defend',
            territoryId: normalizeString(action.territory_id ?? action.territoryId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家调整兵团战术姿态。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.CANCEL_MISSION) {
        return {
            type: ACTION_TYPES.CANCEL_MISSION,
            factionId,
            missionId: normalizeString(action.mission_id ?? action.missionId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家撤回行军/作战指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.DECLARE_WAR) {
        return {
            type: ACTION_TYPES.DECLARE_WAR,
            factionId,
            targetFactionId: normalizeString(action.to_faction_id ?? action.target_faction_id ?? action.targetFactionId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家正式宣战。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.PROPOSE_CEASEFIRE) {
        return {
            type: ACTION_TYPES.PROPOSE_CEASEFIRE,
            factionId,
            targetFactionId: normalizeString(action.to_faction_id ?? action.target_faction_id ?? action.targetFactionId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家提议停火休战。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.PROPOSE_ALLIANCE) {
        return {
            type: ACTION_TYPES.PROPOSE_ALLIANCE,
            factionId,
            targetFactionId: normalizeString(action.to_faction_id ?? action.target_faction_id ?? action.targetFactionId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家提议缔结军事同盟。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.RESPOND_DIPLOMACY) {
        return {
            type: ACTION_TYPES.RESPOND_DIPLOMACY,
            factionId,
            fromFactionId: normalizeString(action.from_faction_id ?? action.fromFactionId),
            proposalType: normalizeString(action.proposal_type ?? action.proposalType) ?? '',
            response: String(action.response || 'REJECT').trim().toUpperCase(),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家回应外交提案。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SEND_DIPLOMATIC_CABLE) {
        const rawRecipients = action.to_faction_ids ?? action.toFactionIds ?? (action.to_faction_id ? [action.to_faction_id] : []);
        const toFactionIds = Array.isArray(rawRecipients) ? rawRecipients.map(normalizeString).filter(Boolean) : [];
        return {
            type: ACTION_TYPES.SEND_DIPLOMATIC_CABLE,
            factionId,
            toFactionIds,
            subject: typeof action.subject === 'string' ? action.subject.trim() : '',
            message: typeof action.message === 'string' ? action.message.trim() : '',
            stance: normalizeString(action.stance) ?? 'neutral',
            replyToId: normalizeString(action.reply_to_id ?? action.replyToId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家发送秘密外交电报。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.COGNITIVE_DECOY) {
        return {
            type: ACTION_TYPES.COGNITIVE_DECOY,
            factionId,
            territoryId: normalizeString(action.target_territory_id ?? action.territory_id ?? action.territoryId),
            targetFactionId: normalizeString(action.target_faction_id ?? action.targetFactionId),
            fakeDefenders: Number.isFinite(Number(action.fake_defenders ?? action.fakeDefenders))
                ? Number(action.fake_defenders ?? action.fakeDefenders)
                : 3,
            fakeBranch: normalizeString(action.fake_branch ?? action.fakeBranch) ?? 'armored_division',
            createdBy: 'player',
            reason: metadata.reason ?? '玩家部署认知战幽灵假情报。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SCORCHED_EARTH) {
        return {
            type: ACTION_TYPES.SCORCHED_EARTH,
            factionId,
            territoryId: normalizeString(action.territory_id ?? action.territoryId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家执行焦土撤退。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.CONFIGURE_THEATER_STAFF) {
        return {
            type: ACTION_TYPES.CONFIGURE_THEATER_STAFF,
            factionId,
            enabled: Boolean(action.enabled),
            posture: normalizeString(action.posture) ?? 'defend_line',
            directive: typeof action.directive === 'string' ? action.directive.trim() : '',
            managedTerritoryIds: Array.isArray(action.managed_territory_ids ?? action.managedTerritoryIds)
                ? (action.managed_territory_ids ?? action.managedTerritoryIds).map(normalizeString).filter(Boolean)
                : null,
            endpointPlanScopes: Array.isArray(action.endpointPlanScopes) ? action.endpointPlanScopes : undefined,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家配置 AI 战区参谋长。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.APPLY_FACTION_PLAN) {
        return {
            type: ACTION_TYPES.APPLY_FACTION_PLAN,
            factionId,
            selection: action.selection,
            endpoint: action.endpoint === true,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家采用阵营候选方案。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.RESOLVE_THEATER_EVENT) {
        return {
            type: ACTION_TYPES.RESOLVE_THEATER_EVENT,
            factionId,
            eventId: normalizeString(action.event_id ?? action.eventId),
            optionId: normalizeString(action.option_id ?? action.optionId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家做出战区地缘事件抉择。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.MOVE_TO_POINT || action.type === ACTION_TYPES.ADVANCE_TO_POINT) {
        const rawIds = action.entity_ids ?? action.entityIds ?? action.formation_ids ?? action.formationIds ?? action.entityPolicy?.entityIds ?? [];
        const entityIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        return {
            type: action.type,
            factionId,
            entityIds,
            targetPlaneX: Number(action.target_plane_x ?? action.targetPlaneX ?? action.target_x ?? action.planeX),
            targetPlaneY: Number(action.target_plane_y ?? action.targetPlaneY ?? action.target_y ?? action.planeY),
            createdBy: 'player',
            reason: metadata.reason ?? (action.type === ACTION_TYPES.MOVE_TO_POINT ? '玩家下达自由坐标行军指令。' : '玩家下达自由坐标推进指令。'),
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.BUILD_AT_POINT) {
        return {
            type: ACTION_TYPES.BUILD_AT_POINT,
            factionId,
            kind: normalizeString(action.kind ?? action.site_kind ?? action.siteKind ?? action.building_type ?? action.buildingType),
            planeX: Number(action.plane_x ?? action.planeX ?? action.target_x ?? action.x),
            planeY: Number(action.plane_y ?? action.planeY ?? action.target_y ?? action.y),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家按坐标建设设施。',
            originalActionType: action.type,
        };
    }

    if (
        action.type === ACTION_TYPES.MOVE_TO_TILE
        || action.type === ACTION_TYPES.ASSAULT_TILE
        || action.type === ACTION_TYPES.FRONTLINE_ADVANCE
    ) {
        const rawIds = action.entity_ids ?? action.entityIds ?? action.formation_ids ?? action.formationIds ?? action.entityPolicy?.entityIds ?? [];
        const entityIds = Array.isArray(rawIds) ? rawIds.map(normalizeString).filter(Boolean) : [];
        return {
            type: action.type,
            factionId,
            entityIds,
            targetTileId: normalizeString(action.target_tile_id ?? action.targetTileId ?? action.tile_id ?? action.tileId),
            targetStateId: normalizeString(action.target_state_id ?? action.targetStateId ?? action.to_territory_id ?? action.targetTerritoryId),
            targetPlaneX: Number.isFinite(Number(action.target_plane_x ?? action.targetPlaneX))
                ? Number(action.target_plane_x ?? action.targetPlaneX)
                : null,
            targetPlaneY: Number.isFinite(Number(action.target_plane_y ?? action.targetPlaneY))
                ? Number(action.target_plane_y ?? action.targetPlaneY)
                : null,
            createdBy: 'player',
            reason: metadata.reason ?? (
                action.type === ACTION_TYPES.MOVE_TO_TILE
                    ? '玩家下达战术微地块机动指令。'
                    : (action.type === ACTION_TYPES.FRONTLINE_ADVANCE ? '玩家下达集团军多角度战线推进指令。' : '玩家下达战术微地块突击指令。')
            ),
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.BUILD_TILE_DEFENSE) {
        return {
            type: ACTION_TYPES.BUILD_TILE_DEFENSE,
            factionId,
            kind: normalizeString(action.kind ?? action.defense_kind ?? action.defenseKind ?? action.site_kind) ?? 'fortification',
            tileId: normalizeString(action.tile_id ?? action.tileId ?? action.target_tile_id),
            autoConnectCorridor: Boolean(action.auto_connect_corridor ?? action.autoConnectCorridor),
            planeX: Number.isFinite(Number(action.plane_x ?? action.planeX)) ? Number(action.plane_x ?? action.planeX) : null,
            planeY: Number.isFinite(Number(action.plane_y ?? action.planeY)) ? Number(action.plane_y ?? action.planeY) : null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家在战术微地块修筑前线设施。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.BUILD_RAILWAY) {
        return {
            type: ACTION_TYPES.BUILD_RAILWAY,
            factionId,
            tileId: normalizeString(action.tile_id ?? action.tileId ?? action.target_tile_id),
            stateId: normalizeString(action.state_id ?? action.stateId ?? action.territory_id),
            autoConnectCorridor: Boolean(action.auto_connect_corridor ?? action.autoConnectCorridor),
            repairAllInState: Boolean(action.repair_all_in_state ?? action.repairAllInState),
            planeX: Number.isFinite(Number(action.plane_x ?? action.planeX)) ? Number(action.plane_x ?? action.planeX) : null,
            planeY: Number.isFinite(Number(action.plane_y ?? action.planeY)) ? Number(action.plane_y ?? action.planeY) : null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家修筑/抢修六角格铁路。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.FOUND_PROVINCE) {
        return {
            type: ACTION_TYPES.FOUND_PROVINCE,
            factionId,
            targetTileId: normalizeString(action.target_tile_id ?? action.targetTileId ?? action.tile_id ?? action.tileId),
            planeX: Number.isFinite(Number(action.plane_x ?? action.planeX)) ? Number(action.plane_x ?? action.planeX) : null,
            planeY: Number.isFinite(Number(action.plane_y ?? action.planeY)) ? Number(action.plane_y ?? action.planeY) : null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家派出工兵开拓队建立新行省。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.DISPATCH_RAIL_SUPPLY) {
        const rawMode = normalizeString(action.transport_mode ?? action.transportMode);
        const transportMode = (rawMode === 'rail' || rawMode === 'road' || rawMode === 'air' || rawMode === 'auto')
            ? rawMode
            : 'auto';
        const rawScale = Number(action.cargo_scale ?? action.cargoScale);
        const cargoScale = Number.isFinite(rawScale) && rawScale > 0
            ? Math.max(0.4, Math.min(2.5, rawScale))
            : null;
        return {
            type: ACTION_TYPES.DISPATCH_RAIL_SUPPLY,
            factionId,
            originTileId: normalizeString(action.origin_tile_id ?? action.originTileId),
            targetTileId: normalizeString(action.target_tile_id ?? action.targetTileId ?? action.tile_id ?? action.tileId),
            transportMode,
            cargoScale,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家签发战略物资运输指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_ASSAULT_SECTOR) {
        return {
            type: ACTION_TYPES.SANDBOX_ASSAULT_SECTOR,
            factionId,
            targetPlaneX: Number(action.target_plane_x ?? action.targetPlaneX ?? action.planeX ?? action.x),
            targetPlaneY: Number(action.target_plane_y ?? action.targetPlaneY ?? action.planeY ?? action.y),
            forceRatio: Number.isFinite(Number(action.force_ratio ?? action.forceRatio))
                ? Number(action.force_ratio ?? action.forceRatio)
                : 0.65,
            corpsId: Number.isInteger(Number(action.corps_id ?? action.corpsId))
                ? Number(action.corps_id ?? action.corpsId)
                : null,
            name: normalizeString(action.name),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达混编军团集结突击指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_GARRISON_LINE) {
        return {
            type: ACTION_TYPES.SANDBOX_GARRISON_LINE,
            factionId,
            fromPlaneX: Number(action.from_plane_x ?? action.fromPlaneX ?? action.from?.[0]),
            fromPlaneY: Number(action.from_plane_y ?? action.fromPlaneY ?? action.from?.[1]),
            toPlaneX: Number(action.to_plane_x ?? action.toPlaneX ?? action.to?.[0]),
            toPlaneY: Number(action.to_plane_y ?? action.toPlaneY ?? action.to?.[1]),
            forceRatio: Number.isFinite(Number(action.force_ratio ?? action.forceRatio))
                ? Number(action.force_ratio ?? action.forceRatio)
                : 0.5,
            name: normalizeString(action.name),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达防线驻守指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_RETREAT_CORPS) {
        return {
            type: ACTION_TYPES.SANDBOX_RETREAT_CORPS,
            factionId,
            corpsId: Number(action.corps_id ?? action.corpsId),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达军团回撤重整指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_PATROL_AREA) {
        return {
            type: ACTION_TYPES.SANDBOX_PATROL_AREA,
            factionId,
            centerPlaneX: Number(action.center_plane_x ?? action.centerPlaneX ?? action.planeX ?? action.x),
            centerPlaneY: Number(action.center_plane_y ?? action.centerPlaneY ?? action.planeY ?? action.y),
            radius: Number.isFinite(Number(action.radius)) ? Number(action.radius) : 0.042,
            forceRatio: Number.isFinite(Number(action.force_ratio ?? action.forceRatio))
                ? Number(action.force_ratio ?? action.forceRatio)
                : 0.35,
            name: normalizeString(action.name),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达区域巡逻警戒指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_FOUND_CITY) {
        return {
            type: ACTION_TYPES.SANDBOX_FOUND_CITY,
            factionId,
            targetPlaneX: Number(action.target_plane_x ?? action.targetPlaneX ?? action.planeX ?? action.x),
            targetPlaneY: Number(action.target_plane_y ?? action.targetPlaneY ?? action.planeY ?? action.y),
            createdBy: 'player',
            reason: metadata.reason ?? '玩家派出工兵前往荒野坐标建立新主城。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS) {
        return {
            type: ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS,
            factionId,
            targetTerritory: normalizeString(action.target_territory_id ?? action.targetTerritory),
            originTerritory: normalizeString(action.origin_territory_id ?? action.originTerritory),
            resource: normalizeString(action.resource),
            amount: action.amount ?? null,
            targetPlaneX: Number.isFinite(Number(action.target_plane_x ?? action.targetPlaneX ?? action.planeX))
                ? Number(action.target_plane_x ?? action.targetPlaneX ?? action.planeX)
                : null,
            targetPlaneY: Number.isFinite(Number(action.target_plane_y ?? action.targetPlaneY ?? action.planeY))
                ? Number(action.target_plane_y ?? action.targetPlaneY ?? action.planeY)
                : null,
            corpsId: Number.isInteger(Number(action.corps_id ?? action.corpsId))
                ? Number(action.corps_id ?? action.corpsId)
                : null,
            mode: normalizeString(action.mode ?? action.transport_mode ?? action.transportMode) ?? 'auto',
            cargoScale: Number.isFinite(Number(action.cargo_scale ?? action.cargoScale))
                ? Number(action.cargo_scale ?? action.cargoScale)
                : 1.0,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家签发前线三栖弹药补给指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_BUILD_VEHICLE) {
        return {
            type: ACTION_TYPES.SANDBOX_BUILD_VEHICLE,
            factionId,
            mode: normalizeString(action.mode ?? action.vehicle_mode ?? action.vehicleMode ?? action.transport_mode) ?? 'road',
            count: Math.max(1, Math.min(5, Math.floor(Number(action.count) || 1))),
            siteId: normalizeString(action.site_id ?? action.siteId) ?? null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下单建造交通工具。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_USE_SMOKE_ITEM) {
        return { type: action.type, factionId, territoryId: action.territory_id,
            expectedRevision: action.expectedRevision, originalActionType: action.type };
    }
    if (action.type===ACTION_TYPES.SANDBOX_CIVIC_SHUTTLE) {
        return {type:action.type,factionId,originId:normalizeString(action.origin_site_id)??'',
            destinationId:normalizeString(action.destination_site_id)??'',withAssistant:action.withAssistant===true,
            requestId:normalizeString(action.requestId)??'',createdBy:'player',originalActionType:action.type};
    }
    if (action.type===ACTION_TYPES.SANDBOX_SET_CIVIC_TRADE) {
        return {type:action.type,factionId,targetFactionId:normalizeString(action.target_faction_id)??'',mode:action.mode,
            expectedRevision:action.expectedRevision,createdBy:'player',originalActionType:action.type};
    }
    if (action.type===ACTION_TYPES.SANDBOX_SET_CIVIL_FACTORY_MODE) {
        return {type:action.type,factionId,siteId:normalizeString(action.site_id)??'',mode:action.mode,
            expectedRevision:action.expectedRevision,createdBy:'player',originalActionType:action.type};
    }
    if (action.type === ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH) {
        return { type:ACTION_TYPES.SANDBOX_SELECT_CIVILIAN_TECH, factionId,
            technologyId: normalizeString(action.technology_id) ?? '',
            createdBy:'player', reason:metadata.reason ?? '玩家选定民生科研。', originalActionType:action.type };
    }

    if (action.type === ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN) {
        return {
            type: ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN,
            factionId,
            planId: normalizeString(action.plan_id ?? action.planId) ?? '',
            createdBy: 'player',
            reason: metadata.reason ?? '玩家切换时代科研策略计划。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_MEDICAL_AID) {
        return { type: ACTION_TYPES.SANDBOX_MEDICAL_AID, factionId,
            unitUid: Number(action.unit_uid ?? action.unitUid), self: action.self === true,
            originalActionType: action.type };
    }
    if (action.type === ACTION_TYPES.SANDBOX_CHARIOT_CREW) {
        return { type: action.type, factionId, mode: action.mode, unitUid: action.unit_uid ?? action.unitUid,
            memberUid: action.member_uid ?? action.memberUid, originalActionType: action.type };
    }
    if (action.type === ACTION_TYPES.SANDBOX_REPAIR_VEHICLE) {
        return { type: ACTION_TYPES.SANDBOX_REPAIR_VEHICLE, factionId,
            unitUid: Number(action.unit_uid ?? action.unitUid), originalActionType: action.type };
    }
    if (action.type === ACTION_TYPES.SANDBOX_ROAD_TROOP_TRANSFER) {
        const tx = Number(action.target_plane_x ?? action.targetPlaneX);
        const ty = Number(action.target_plane_y ?? action.targetPlaneY);
        return {
            type: action.type,
            factionId,
            targetPlaneX: Number.isFinite(tx) ? tx : null,
            targetPlaneY: Number.isFinite(ty) ? ty : null,
            originSiteId: normalizeString(action.origin_site_id ?? action.originSiteId) ?? null,
            maxTroops: Number(action.max_troops ?? action.maxTroops) || null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达陆路运兵指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_AIRDROP_TROOPS) {
        const tx = Number(action.target_plane_x ?? action.targetPlaneX ?? action.planeX ?? action.plane_x);
        const ty = Number(action.target_plane_y ?? action.targetPlaneY ?? action.planeY ?? action.plane_y);
        return {
            type: ACTION_TYPES.SANDBOX_AIRDROP_TROOPS,
            factionId,
            targetPlaneX: Number.isFinite(tx) ? tx : null,
            targetPlaneY: Number.isFinite(ty) ? ty : null,
            maxTroops: Math.max(2, Math.min(14, Math.floor(Number(action.max_troops ?? action.maxTroops) || 10))),
            minBatch: Math.max(2, Math.min(10, Math.floor(Number(action.min_batch ?? action.minBatch) || 4))),
            airbaseSiteId: normalizeString(action.airbase_site_id ?? action.airbaseSiteId) ?? null,
            createdBy: 'player',
            reason: metadata.reason ?? '玩家下达空降突击兵空投指令。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_TRIGGER_REBELLION) {
        return {
            type: ACTION_TYPES.SANDBOX_TRIGGER_REBELLION,
            factionId,
            targetFactionId: normalizeString(action.target_faction_id ?? action.targetFactionId) ?? factionId,
            rebellionType: normalizeString(action.rebellion_type ?? action.rebellionType) ?? null,
            cause: normalizeString(action.cause ?? action.reason) ?? null,
            createdBy: 'player',
            reason: metadata.reason ?? '触发势力叛变/分裂事件。',
            originalActionType: action.type,
        };
    }

    if (action.type === ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK) {
        const ratio = Number(action.ratio);
        const minCount = Number(action.min_count ?? action.minCount);
        const maxCount = Number(action.max_count ?? action.maxCount);
        return {
            type: ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK,
            factionId,
            ratio: Number.isFinite(ratio) ? Math.max(0.05, Math.min(0.6, ratio)) : 0.14,
            minCount: Number.isFinite(minCount) ? Math.max(1, Math.min(40, Math.floor(minCount))) : 6,
            maxCount: Number.isFinite(maxCount) ? Math.max(1, Math.min(60, Math.floor(maxCount))) : 24,
            createdBy: 'player',
            reason: metadata.reason ?? '爆发全球丧尸感染事件！',
            originalActionType: action.type,
        };
    }

    return null;
}

function normalizeEntityPolicy(entityPolicy = {}) {
    const count = Number(entityPolicy?.count);
    const entityIds = Array.isArray(entityPolicy?.entityIds)
        ? entityPolicy.entityIds.filter((id) => typeof id === 'string' && id.trim())
        : [];
    const base = !Number.isFinite(count) || count <= 0
        ? { count: 1, assignment: 'auto' }
        : { count: Math.max(1, Math.floor(count)), assignment: 'auto' };

    return entityIds.length > 0 ? { ...base, entityIds, assignment: 'explicit' } : base;
}

function normalizeInterceptionPolicy(value) {
    const normalized = normalizeString(value);
    return normalized === 'force_intercept' || normalized === 'force_impact'
        ? normalized
        : null;
}

function normalizeSalvoSize(value) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue)
        ? Math.max(1, Math.min(8, Math.floor(numericValue)))
        : 1;
}

function normalizeCargoAmount(value) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue) && numericValue > 0
        ? Math.max(1, Math.floor(numericValue))
        : null;
}

function normalizeString(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function splitPlayerActionsByCommandIntent(actions = [], factionId, metadata = {}) {
    const directActions = [];
    const missionActions = [];
    const legacyActions = [];

    (Array.isArray(actions) ? actions : []).forEach((action, index) => {
        const directAction = buildDirectPlayerAction(action, factionId, metadata);
        if (directAction) {
            directActions.push({
                action,
                index,
                directAction,
            });
            return;
        }

        const intent = buildCommandIntentFromPlayerAction(action, factionId, metadata);
        if (intent) {
            missionActions.push({
                action,
                index,
                intent,
            });
        } else {
            legacyActions.push(action);
        }
    });

    return {
        directActions,
        legacyActions,
        missionActions,
    };
}
