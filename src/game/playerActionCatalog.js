/**
 * @file playerActionCatalog.js
 * @description 玩家实时操作面板的行动分组。
 */

import { ACTION_TYPES } from './constants.js';

export const PLAYER_ACTION_GROUPS = [
    { labelKey: 'actions.group.military', actions: [ACTION_TYPES.ATTACK, ACTION_TYPES.MOVE, ACTION_TYPES.RECRUIT, ACTION_TYPES.MOVE_SUPPLY], color: 'error' },
    { labelKey: 'actions.group.command', actions: [ACTION_TYPES.CHOOSE_DOCTRINE, ACTION_TYPES.RESEARCH_DOCTRINE, ACTION_TYPES.RESEARCH_ATTACK, ACTION_TYPES.RECRUIT_GENERAL, ACTION_TYPES.MOVE_GENERAL], color: 'secondary' },
    { labelKey: 'actions.group.economy', actions: [ACTION_TYPES.BUILD_FACTORY, ACTION_TYPES.BUILD_CIVILIAN_FACTORY, ACTION_TYPES.BUILD_SUPPLY_DEPOT, ACTION_TYPES.BUILD_FORTIFICATION, ACTION_TYPES.SET_TAX_RATE], color: 'success' },
    { labelKey: 'actions.group.cyber', actions: [ACTION_TYPES.CYBER_ATTACK_BLACKOUT, ACTION_TYPES.CYBER_ATTACK_HEIST, ACTION_TYPES.CYBER_ATTACK_DEEPFAKE], color: 'primary' },
    { labelKey: 'actions.group.domestic', actions: [ACTION_TYPES.BUILD_PROPAGANDA_TOWER, ACTION_TYPES.PROPAGANDA, ACTION_TYPES.LOBBYING], color: 'info' },
    { labelKey: 'actions.group.diplomacy', actions: [ACTION_TYPES.PROPOSE_NON_AGGRESSION_PACT, ACTION_TYPES.PROPOSE_TRADE_AGREEMENT, ACTION_TYPES.SCOUT, ACTION_TYPES.ESPIONAGE], color: 'warning' },
];
