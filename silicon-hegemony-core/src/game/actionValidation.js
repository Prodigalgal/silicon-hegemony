/**
 * @file actionValidation.js
 * @description [v1.6] 赛博行动验证。
 */

import { ACTION_TYPES, ESPIONAGE_SUBTYPES } from './constants.js';
import { isKnownProductionFocusPreset } from './productionFocusSystem.js';
import { resolveEntityCategory } from './totalWarSandboxSchema.js';
import { isKnownTechnologyId } from './technologyCatalog.js';

export const actionValidationRules = {
    [ACTION_TYPES.ATTACK]: (params, context) => {
        if (!params.from_territory_id) return "必须选择出发地。";
        if (!params.to_territory_id) return "必须选择目的地。";

        const fromTerritory = context.territories[params.from_territory_id];
        if (!fromTerritory) return "出发地不存在。";

        return null;
    },

    [ACTION_TYPES.AMPHIBIOUS_ASSAULT]: (params, context) => {
        if (!params.from_territory_id) return "必须选择沿海出发基地。";
        if (!params.to_territory_id) return "必须选择沿海登陆目标。";
        if (!context.territories[params.from_territory_id]) return "出发地不存在。";
        if (!context.territories[params.to_territory_id]) return "登陆目标不存在。";
        return null;
    },

    [ACTION_TYPES.AIR_SORTIE]: (params, context) => {
        if (!params.from_territory_id) return "必须选择空军起飞基地。";
        if (!params.to_territory_id && !params.target_territory_id) return "必须选择目标空域。";
        if (!context.territories[params.from_territory_id]) return "起飞基地不存在。";
        return null;
    },

    [ACTION_TYPES.NAVAL_OPERATION]: (params, context) => {
        if (!params.from_territory_id) return "必须选择出发军港/沿海领地。";
        if (!params.to_territory_id && !params.target_territory_id) return "必须选择目标近海领地。";
        if (!context.territories[params.from_territory_id]) return "出发沿海领地不存在。";
        return null;
    },

    [ACTION_TYPES.STRATEGIC_STRIKE]: (params, context) => {
        if (!params.from_territory_id) return "必须选择发射地。";
        if (!params.to_territory_id && !params.target_territory_id) return "必须选择打击目标。";

        const fromTerritory = context.territories[params.from_territory_id];
        if (!fromTerritory) return "发射地不存在。";

        return null;
    },

    [ACTION_TYPES.MOVE]: (params, context) => {
        if (!params.from_territory_id) return "必须选择出发地。";
        if (!params.to_territory_id) return "必须选择目的地。";

        const fromTerritory = context.territories[params.from_territory_id];
        if (!fromTerritory) return "出发地不存在。";
        // [v1.6] 停电检查: 停电地区无法作为移动出发地
        if (fromTerritory.is_blackout) return `出发地 ${params.from_territory_id} 正处于停电状态，无法移动军队！`;

        return null;
    },

    [ACTION_TYPES.MOVE_SUPPLY]: (params, context) => {
        if (!params.from_territory_id) return "必须选择出发地。";
        if (!params.to_territory_id) return "必须选择目的地。";

        const fromTerritory = context.territories[params.from_territory_id];
        if (!fromTerritory) return "出发地不存在。";

        return null;
    },

    [ACTION_TYPES.DEPLOY_ENTITY]: (params, context) => {
        if (!params.territory_id) return "必须选择投放领土。";
        if (!context.territories[params.territory_id]) return "投放领土不存在。";
        if (!params.entity_type) return "必须选择实体类型。";
        if (!resolveEntityCategory(params.entity_type)) return "实体类型不支持。";
        return null;
    },
    [ACTION_TYPES.SPLIT_FORMATION]: (params) => {
        const formationId = params.formation_id ?? params.formationId;
        if (!formationId) return "必须指定待拆分的兵团。";
        return null;
    },
    [ACTION_TYPES.MERGE_FORMATIONS]: (params) => {
        const formationIds = params.formation_ids ?? params.formationIds;
        if (!Array.isArray(formationIds) || formationIds.length < 2) {
            return "至少选择 2 支兵团才能合并。";
        }
        return null;
    },
    [ACTION_TYPES.SET_FORMATION_STANCE]: (params) => {
        const stance = String(params.stance || '').trim().toLowerCase();
        if (!['defend', 'counterattack', 'attack'].includes(stance)) {
            return "无效的兵团姿态（需为 defend / counterattack / attack）。";
        }
        const formationId = params.formation_id ?? params.formationId;
        const formationIds = params.formation_ids ?? params.formationIds;
        if (!formationId && (!Array.isArray(formationIds) || formationIds.length === 0)) {
            return "必须指定调整姿态的兵团。";
        }
        return null;
    },

    [ACTION_TYPES.RECRUIT]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.BUILD_FACTORY]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.BUILD_CIVILIAN_FACTORY]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.BUILD_FORTIFICATION]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.BUILD_AIRBASE]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.BUILD_NAVAL_BASE]: (params, context) => {
        if (!params.territory_id) return "必须选择沿海领土。";
        const t = context?.territories?.[params.territory_id];
        if (t && t.isCoast === false) return "军港只能建设在沿海领土上。";
        return null;
    },
    [ACTION_TYPES.BUILD_PROPAGANDA_TOWER]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.BUILD_SUPPLY_DEPOT]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.ADJUST_PRODUCTION_FOCUS]: (params, context) => {
        if (!params.territory_id) return "必须选择领土。";
        if (!context.territories[params.territory_id]) return "领土不存在。";
        if (!params.focus_preset && !params.production_focus_preset) return "必须选择生产线取向。";
        if (!isKnownProductionFocusPreset(params.focus_preset ?? params.production_focus_preset)) return "生产线取向不支持。";
        return null;
    },
    [ACTION_TYPES.PROPAGANDA]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.LOBBYING]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.SCOUT]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.SET_TAX_RATE]: (params) => !params.rate ? "必须选择税率。" : null,
    [ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT]: (params) => !params.to_faction_id ? "必须选择目标势力。" : null,
    [ACTION_TYPES.PROPOSE_TRADE_AGREEMENT]: (params) => !params.to_faction_id ? "必须选择目标势力。" : null,
    [ACTION_TYPES.ESPIONAGE]: (params) => {
        if (!params.subtype) return "必须选择间谍行动类型。";
        if (params.subtype === ESPIONAGE_SUBTYPES.STEAL_FUNDS) {
            if (!params.target_faction_id) return "必须选择目标势力。";
        } else {
            if (!params.target_territory_id) return "必须选择目标领土。";
        }
        return null;
    },
    [ACTION_TYPES.RESEARCH_ATTACK]: () => null,
    [ACTION_TYPES.RESEARCH_TECHNOLOGY]: (params) => {
        const technologyId = params.technology_id ?? params.technologyId;
        if (!technologyId) return "必须选择科技。";
        if (!isKnownTechnologyId(technologyId)) return "科技不存在。";
        return null;
    },
    [ACTION_TYPES.CHOOSE_DOCTRINE]: (params) => !params.doctrine ? "必须选择一个路线。" : null,
    [ACTION_TYPES.RESEARCH_DOCTRINE]: () => null,
    [ACTION_TYPES.RECRUIT_GENERAL]: (params) => !params.territory_id ? "必须选择领土。" : null,
    [ACTION_TYPES.MOVE_GENERAL]: (params) => {
        if (!params.general_id) return "必须选择将领。";
        if (!params.to_territory_id) return "必须选择目的地。";
        return null;
    },

    // [v1.6] 赛博
    [ACTION_TYPES.CYBER_ATTACK_BLACKOUT]: (params) => !params.target_territory_id ? "必须选择目标领土。" : null,
    [ACTION_TYPES.CYBER_ATTACK_HEIST]: (params) => !params.target_faction_id ? "必须选择目标势力。" : null,
    [ACTION_TYPES.CYBER_ATTACK_DEEPFAKE]: (params) => !params.target_territory_id ? "必须选择目标领土。" : null,
    [ACTION_TYPES.COGNITIVE_DECOY]: (params) => (!params.target_territory_id && !params.territory_id) ? "必须选择注入假情报的目标领土。" : null,
    [ACTION_TYPES.AIRBORNE_DROP]: (params, context) => {
        if (!params.from_territory_id) return "必须选择含空军基地的出发地。";
        if (!params.to_territory_id && !params.target_territory_id) return "必须选择空降破袭目标领土。";
        if (!context.territories?.[params.from_territory_id]) return "出发地不存在。";
        return null;
    },
    [ACTION_TYPES.SCORCHED_EARTH]: (params) => !params.territory_id ? "必须选择执行焦土撤退的己方领土。" : null,
    [ACTION_TYPES.CANCEL_MISSION]: (params) => (!params.mission_id && !params.missionId) ? "必须指定待撤回的任务 ID。" : null,
    [ACTION_TYPES.DECLARE_WAR]: (params) => (!params.to_faction_id && !params.target_faction_id) ? "必须选择宣战目标势力。" : null,
    [ACTION_TYPES.PROPOSE_CEASEFIRE]: (params) => (!params.to_faction_id && !params.target_faction_id) ? "必须选择求和停火目标势力。" : null,
    [ACTION_TYPES.PROPOSE_ALLIANCE]: (params) => (!params.to_faction_id && !params.target_faction_id) ? "必须选择结盟目标势力。" : null,
    [ACTION_TYPES.RESPOND_DIPLOMACY]: (params) => (!params.from_faction_id || !params.response) ? "必须提供外交回应参数。" : null,
    [ACTION_TYPES.SEND_DIPLOMATIC_CABLE]: (params) => (!params.message || !String(params.message).trim()) ? "外交电报正文不能为空。" : null,
    [ACTION_TYPES.CONFIGURE_THEATER_STAFF]: () => null,
    [ACTION_TYPES.RESOLVE_THEATER_EVENT]: (params) => (!params.option_id && !params.optionId) ? "必须选择地缘事件应对方案。" : null,
};
