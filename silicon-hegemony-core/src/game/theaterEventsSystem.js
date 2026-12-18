/**
 * @file theaterEventsSystem.js
 * @description 带分支抉择的动态战区地缘事件系统：
 *              周期性触发影响全局态势的地缘危机/军贸/算力事件，人类玩家与 AI 各自权衡利弊做出战略抉择。
 */

import { CHRONICLE_CATEGORIES, recordChronicleMilestone } from './matchChronicleAnalytics.js';
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';
import { VEHICLE_ENTITY_TYPES, createWorldEntity, updateWorldEntityInIndexes } from './totalWarSandboxSchema.js';
import { buildFormationDisplayLabel, getFormationProfile } from './formations/formationCatalog.js';
import { FORMATION_STANCES } from './formations/formationManagement.js';
import { syncTerritoryArmyFromLiveFormations } from './formations/formationApRules.js';
import { markPendingRenderEntityDelta } from '../engine/renderDeltaTracker.js';
import { ERA_IDS, getFactionEraIndex, resolveEraIndex } from './eraCatalog.js';
import { createSeededRng } from './campaignMap/campaignMapPrng.js';
import { pickWorldEventProfile, resolveWorldEventEra } from './worldEventEra.js';

export const THEATER_EVENT_INTERVAL_MS = 105_000;
export const THEATER_EVENT_DECISION_WINDOW_MS = 45_000;

export const THEATER_EVENT_CATALOG = Object.freeze([
    {
        id: 'river_overflow',
        eraId: ERA_IDS.PRIMITIVE,
        titleZh: '河谷涨水',
        titleEn: 'Rising Rivers',
        summaryZh: '接连降雨淹没低洼地的住处，各部落需要安排避险和物资回收。',
        summaryEn: 'Sustained rain floods lowland dwellings. Clans must find shelter and recover what they can.',
        options: [
            {
                id: 'build_shelters',
                labelZh: '搭建高地避难棚（-60 资金，+7 满意度）',
                labelEn: 'Build Hilltop Shelters (-60 Money, +7 Satisfaction)',
                effect: { money: -60, satisfactionDelta: 7 },
            },
            {
                id: 'salvage_stores',
                labelZh: '优先抢救物资（+45 资金，-2 满意度）',
                labelEn: 'Salvage Stores (+45 Money, -2 Satisfaction)',
                effect: { money: 45, satisfactionDelta: -2 },
            },
        ],
    },
    {
        id: 'herd_migration',
        eraId: ERA_IDS.PRIMITIVE,
        titleZh: '兽群跨境迁徙',
        titleEn: 'Great Herd Migration',
        summaryZh: '成群兽群经过各聚落之间的谷地，追踪者发现了通往未探索地区的路径。',
        summaryEn: 'Great herds pass through the valleys between settlements and reveal trails into unexplored lands.',
        options: [
            {
                id: 'follow_tracks',
                labelZh: '派人探路（-35 资金，侦察 2 处未知领地）',
                labelEn: 'Follow the Trails (-35 Money, Scout 2 Unseen Territories)',
                effect: { money: -35, scoutRandomForeign: 2 },
            },
            {
                id: 'share_provisions',
                labelZh: '分配补给（全境野战补给 +18，+1 行动点）',
                labelEn: 'Share Provisions (+18 Field Supply, +1 AP)',
                effect: { fieldSupplyBoost: 18, actionPoints: 1 },
            },
        ],
    },
    {
        id: 'caravan_fair',
        eraId: ERA_IDS.CLASSICAL,
        titleZh: '诸城通商集会',
        titleEn: 'Intercity Caravan Fair',
        summaryZh: '来自不同城邦的商队在边境会合，有人希望开辟长期驿路，也有人想先收市税。',
        summaryEn: 'Caravans from several city-states meet at the frontier. Some seek permanent trade roads, others immediate tolls.',
        options: [
            {
                id: 'fund_waystations',
                labelZh: '资助沿途驿站（-70 资金，全境野战补给 +25，+5 满意度）',
                labelEn: 'Fund Waystations (-70 Money, +25 Field Supply, +5 Satisfaction)',
                effect: { money: -70, fieldSupplyBoost: 25, satisfactionDelta: 5 },
            },
            {
                id: 'levy_market_tolls',
                labelZh: '征收集市税（+110 资金，-2 满意度）',
                labelEn: 'Collect Market Tolls (+110 Money, -2 Satisfaction)',
                effect: { money: 110, satisfactionDelta: -2 },
            },
        ],
    },
    {
        id: 'iron_scarcity',
        eraId: ERA_IDS.CLASSICAL,
        titleZh: '铁料短缺',
        titleEn: 'Iron Scarcity',
        summaryZh: '矿场供应减少。各城邦需要决定把剩余铁料用在守备还是农具修复上。',
        summaryEn: 'Mines cut shipments. City-states must decide whether defense or farming receives the available iron.',
        options: [
            {
                id: 'stock_guardhouses',
                labelZh: '调拨铁料给守备（-85 资金，+2 行动点，全境野战补给 +20）',
                labelEn: 'Stock Guardhouses (-85 Money, +2 AP, +20 Field Supply)',
                effect: { money: -85, actionPoints: 2, fieldSupplyBoost: 20 },
            },
            {
                id: 'repair_tools',
                labelZh: '优先修复农具（+5 满意度，+1 行动点）',
                labelEn: 'Repair Farm Tools (+5 Satisfaction, +1 AP)',
                effect: { satisfactionDelta: 5, actionPoints: 1 },
            },
        ],
    },
    {
        id: 'railway_exposition',
        eraId: ERA_IDS.INDUSTRIAL,
        titleZh: '洲际铁路博览会',
        titleEn: 'Railway Exposition',
        summaryZh: '铁路公司、车辆厂和工程师带来新的运输方案，各国可以投资试运或向承包商收取许可费。',
        summaryEn: 'Rail companies and engineers unveil new transport systems. Governments may fund trials or license the designs.',
        options: [
            {
                id: 'fund_rail_trials',
                labelZh: '资助货运试运行（-150 资金，全境野战补给 +34，+1 行动点）',
                labelEn: 'Fund Freight Trials (-150 Money, +34 Field Supply, +1 AP)',
                effect: { money: -150, fieldSupplyBoost: 34, actionPoints: 1 },
            },
            {
                id: 'license_rolling_stock',
                labelZh: '出售车辆生产许可（+130 资金）',
                labelEn: 'License Rolling Stock (+130 Money)',
                effect: { money: 130 },
            },
        ],
    },
    {
        id: 'mill_strikes',
        eraId: ERA_IDS.INDUSTRIAL,
        titleZh: '纺织与机床厂停工潮',
        titleEn: 'Mill and Machine Shop Strikes',
        summaryZh: '多个工业城镇同步停工。解决欠薪能恢复生产，缩短工时也能暂时缓和冲突。',
        summaryEn: 'Work stops in several industrial towns. Governments can settle wage arrears or reduce shifts to ease the dispute.',
        options: [
            {
                id: 'settle_back_pay',
                labelZh: '拨款补发工资（-110 资金，+10 满意度）',
                labelEn: 'Settle Wage Arrears (-110 Money, +10 Satisfaction)',
                effect: { money: -110, satisfactionDelta: 10 },
            },
            {
                id: 'shorten_shifts',
                labelZh: '缩短工时（+5 满意度，+1 行动点）',
                labelEn: 'Shorten Shifts (+5 Satisfaction, +1 AP)',
                effect: { satisfactionDelta: 5, actionPoints: 1 },
            },
        ],
    },
    {
        id: 'chip_embargo',
        eraId: ERA_IDS.SILICON,
        titleZh: '全球高端算力芯片禁运',
        titleEn: 'Global Compute Chip Embargo',
        summaryZh: '核心晶圆供应链骤然收紧，各方战区算力中心与 AI 指挥网面临断供风险。',
        summaryEn: 'Critical semiconductor supply tightens abruptly, threatening theater compute centers and command networks.',
        options: [
            {
                id: 'smuggle',
                labelZh: '高价灰色通道保算力（-350 资金，+180 算力）',
                labelEn: 'Black-Market Procurement (-350 Money, +180 CP)',
                effect: { money: -350, computingPower: 180 },
            },
            {
                id: 'indigenous',
                labelZh: '启动战时自主流片（+80 算力，+6 全境满意度）',
                labelEn: 'Wartime Domestic Fab (+80 CP, +6 Satisfaction)',
                effect: { computingPower: 80, satisfactionDelta: 6 },
            },
            {
                id: 'conserve',
                labelZh: '民用算力配给节流（+220 资金，-4 满意度）',
                labelEn: 'Ration Civilian Compute (+220 Money, -4 Satisfaction)',
                effect: { money: 220, satisfactionDelta: -4 },
            },
        ],
    },
    {
        id: 'arms_auction',
        eraId: ERA_IDS.MODERN,
        titleZh: '国际军火黑市重装拍卖',
        titleEn: 'Black-Market Heavy Armor Auction',
        summaryZh: '多家军火商正在中立港拍卖退役装甲装备与边境情报。',
        summaryEn: 'Several arms dealers auction surplus armor and border intelligence at a neutral port.',
        options: [
            {
                id: 'buy_armor',
                minEraId: ERA_IDS.MODERN,
                labelZh: '重金直购精锐装甲师（-480 资金，首都部署 1 支坦克师）',
                labelEn: 'Buy Armored Brigade (-480 Money, +1 Tank Division)',
                effect: { money: -480, spawnEntityType: VEHICLE_ENTITY_TYPES.TANK },
            },
            {
                id: 'buy_intel',
                labelZh: '收购军火商边境情报（-180 资金，点亮随机 3 块敌境）',
                labelEn: 'Buy Border Intel (-180 Money, Scout 3 Foreign Tiles)',
                effect: { money: -180, scoutRandomForeign: 3 },
            },
            {
                id: 'pass',
                labelZh: '严控军费暂不竞标（+2 行动点）',
                labelEn: 'Hold Fiscal Discipline (+2 AP)',
                effect: { actionPoints: 2 },
            },
        ],
    },
    {
        id: 'energy_corridor',
        eraId: ERA_IDS.MODERN,
        titleZh: '跨洲能源管线突发震荡',
        titleEn: 'Transcontinental Energy Corridor Shock',
        summaryZh: '高压骨干电网负荷逼近红线，工业运转与前线补给被迫二选一。',
        summaryEn: 'High-voltage trunk grids approach failure, forcing a hard choice between war industry and civilian stability.',
        options: [
            {
                id: 'emergency_repair',
                labelZh: '投入抢修保障军工与补给（-240 资金，全境补给 +30）',
                labelEn: 'Emergency Grid Repair (-240 Money, +30 Field Supply)',
                effect: { money: -240, fieldSupplyBoost: 30 },
            },
            {
                id: 'requisition',
                labelZh: '征用民用电力优先军工（+260 资金，+90 算力，-6 满意度）',
                labelEn: 'Requisition Civilian Grid (+260 Money, +90 CP, -6 Sat)',
                effect: { money: 260, computingPower: 90, satisfactionDelta: -6 },
            },
            {
                id: 'stabilize_public',
                labelZh: '优先保民生稳治安（+8 全境满意度，+1 行动点）',
                labelEn: 'Protect Civilian Power (+8 Satisfaction, +1 AP)',
                effect: { satisfactionDelta: 8, actionPoints: 1 },
            },
        ],
    },
    {
        id: 'orbital_window',
        eraId: ERA_IDS.MODERN,
        titleZh: '低轨商业卫星过境窗口',
        titleEn: 'LEO Reconnaissance Satellite Window',
        summaryZh: '高分辨率商业成像星座正飞掠战区上空，可短暂突破全战区战争迷雾。',
        summaryEn: 'A commercial high-res imaging constellation passes over the theater, offering temporary fog-piercing scans.',
        options: [
            {
                id: 'full_scan',
                labelZh: '租用全景成像（-200 资金，侦察 5 块未知地块）',
                labelEn: 'Rent Panoramic Pass (-200 Money, Scout 5 Tiles)',
                effect: { money: -200, scoutRandomForeign: 5 },
            },
            {
                id: 'jam_signal',
                labelZh: '定向链路压制（+140 算力，+1 行动点）',
                labelEn: 'Electronic Uplink Harvest (+140 CP, +1 AP)',
                effect: { computingPower: 140, actionPoints: 1 },
            },
        ],
    },
    {
        id: 'cyber_zero_day',
        eraId: ERA_IDS.SILICON,
        titleZh: '地下零日漏洞库流出',
        titleEn: 'Zero-Day Exploit Cache Leaked',
        summaryZh: '暗网流出针对军用指挥网的零日漏洞，可用于主动认知战或加固己方防火墙。',
        summaryEn: 'A military C4ISR zero-day cache surfaces online—weaponize it for cyber dominance or harden domestic defenses.',
        options: [
            {
                id: 'weaponize',
                labelZh: '收购武器化（-260 资金，+240 算力，+2 行动点）',
                labelEn: 'Weaponize Exploits (-260 Money, +240 CP, +2 AP)',
                effect: { money: -260, computingPower: 240, actionPoints: 2 },
            },
            {
                id: 'patch_defense',
                labelZh: '全民补丁稳固内政（+100 算力，+6 满意度）',
                labelEn: 'Patch National Grid (+100 CP, +6 Satisfaction)',
                effect: { computingPower: 100, satisfactionDelta: 6 },
            },
        ],
    },
]);

export function ensureTheaterEventsRoot(state) {
    if (!state || Object.isFrozen(state)) {
        return { activeEvent: null, history: [], nextEventAtMs: THEATER_EVENT_INTERVAL_MS };
    }
    const existing = state.theaterEvents;
    if (!existing || Object.isFrozen(existing)) {
        state.theaterEvents = {
            activeEvent: existing?.activeEvent ? {
                ...existing.activeEvent,
                choicesByFactionId: { ...(existing.activeEvent.choicesByFactionId || {}) },
            } : null,
            history: Array.isArray(existing?.history) ? [...existing.history] : [],
            nextEventAtMs: Number.isFinite(existing?.nextEventAtMs) ? existing.nextEventAtMs : THEATER_EVENT_INTERVAL_MS,
        };
        return state.theaterEvents;
    }
    if (existing.activeEvent && (
        Object.isFrozen(existing.activeEvent)
        || !existing.activeEvent.choicesByFactionId
        || Object.isFrozen(existing.activeEvent.choicesByFactionId)
    )) {
        existing.activeEvent = {
            ...existing.activeEvent,
            choicesByFactionId: { ...existing.activeEvent.choicesByFactionId },
        };
    }
    if (!Array.isArray(existing.history) || Object.isFrozen(existing.history)) {
        existing.history = Array.isArray(existing.history) ? [...existing.history] : [];
    }
    return existing;
}

export function isTheaterEventOptionAvailableForEra(faction, option) {
    const requiredEra = option?.minEraId
        ?? (option?.effect?.spawnEntityType === VEHICLE_ENTITY_TYPES.TANK ? ERA_IDS.MODERN : null);
    return !requiredEra || getFactionEraIndex(faction) >= resolveEraIndex(requiredEra);
}

// The legacy spawn reward writes a strategic division to the roster. The
// physical sandbox has no way to deploy that division on the ground.
function eventOptions(state, event) {
    const options = event?.options ?? [];
    return state.pixelSandboxEnabled ? options.filter(option => !option.effect?.spawnEntityType) : options;
}

function getAvailableMoney(faction) {
    return Math.max(0, (Number(faction?.money) || 0) - (Number(faction?.reservedMoney) || 0));
}

function normalizeEventTime(state, nowMs) {
    const time = Number(nowMs ?? state.simulationTimeMs);
    return Number.isFinite(time) ? time : 0;
}

function applyTheaterEventEffect(state, factionId, option, nowMs) {
    const faction = state.factions?.[factionId];
    if (!faction || !option?.effect) return;
    const eff = option.effect;
    if (Number.isFinite(eff.money)) {
        faction.money = Math.max(0, Math.round((faction.money ?? 0) + eff.money));
    }
    if (Number.isFinite(eff.computingPower)) {
        faction.computing_power = Math.max(0, Math.round((faction.computing_power ?? 0) + eff.computingPower));
    }
    if (Number.isFinite(eff.actionPoints)) {
        const cap = faction.actionPointCap ?? 16;
        faction.actionPoints = Math.min(cap, Math.max(0, (faction.actionPoints ?? 0) + eff.actionPoints));
    }
    const owned = Object.values(state.territories || {}).filter((t) => t && t.owner === factionId);
    if (Number.isFinite(eff.satisfactionDelta)) {
        owned.forEach((t) => {
            if (!Object.isFrozen(t)) {
                t.satisfaction = Math.max(5, Math.min(100, (t.satisfaction ?? 70) + eff.satisfactionDelta));
            }
        });
    }
    if (Number.isFinite(eff.fieldSupplyBoost)) {
        owned.forEach((t) => {
            if (!Object.isFrozen(t)) {
                t.field_supply = Math.min(100, Math.round((t.field_supply ?? 60) + eff.fieldSupplyBoost));
                t.has_supply_shortage = false;
            }
        });
    }
    if (Number.isFinite(eff.scoutRandomForeign) && eff.scoutRandomForeign > 0) {
        const existingScouted = new Set(Array.isArray(faction.scouted_territories) ? faction.scouted_territories : []);
        const candidates = Object.values(state.territories || {})
            .filter((t) => t && t.owner !== factionId && !existingScouted.has(t.id))
            .slice(0, eff.scoutRandomForeign);
        candidates.forEach((t) => existingScouted.add(t.id));
        faction.scouted_territories = [...existingScouted];
    }
    if (eff.spawnEntityType && owned.length > 0 && state.totalWarSandbox?.entities?.byId) {
        const capital = owned.find((t) => t.is_capital) || owned[0];
        const profile = state.campaignMap ? getFormationProfile(eff.spawnEntityType) : null;
        const existingCount = state.totalWarSandbox.entities.byTerritoryId?.[capital.id]?.length ?? 0;
        const ord = existingCount + 1;
        const entity = createWorldEntity({
            id: `event:${capital.id}:${eff.spawnEntityType}:${Math.round(nowMs)}_${ord}`,
            type: eff.spawnEntityType,
            factionId,
            territoryId: capital.id,
            ...(profile ? { hp: profile.hp, maxHp: profile.hp } : {}),
            position: {
                longitude: capital.longitude ?? 0,
                latitude: capital.latitude ?? 0,
                localX: 0.45,
                localY: 0.52,
            },
            createdAtMs: nowMs,
            metadata: {
                source: 'theater_event',
                ...(profile ? {
                    isFormation: true,
                    formationBranch: profile.id,
                    formationName: buildFormationDisplayLabel(ord, profile, 'zh'),
                    formationEnName: buildFormationDisplayLabel(ord, profile, 'en'),
                    formationCode: `${ord}${profile.codePrefix}`,
                    ap: profile.maxAp,
                    maxAp: profile.maxAp,
                    representedCount: profile.baseStrength,
                    role: profile.role,
                    stance: FORMATION_STANCES.DEFEND,
                } : {}),
            },
        });
        state.totalWarSandbox.entities.byId[entity.id] = entity;
        updateWorldEntityInIndexes(state.totalWarSandbox.entities, null, entity);
        markPendingRenderEntityDelta(state.totalWarSandbox.render, entity.id);
        if (state.campaignMap && !Object.isFrozen(capital)) {
            syncTerritoryArmyFromLiveFormations(state, capital.id);
        }
    }
    if (Array.isArray(state.log) && !Object.isFrozen(state.log)) {
        state.log.unshift({
            turn: Math.max(1, Math.floor(nowMs / 60000) + 1),
            factionId,
            message: `地缘态势抉择：${faction.name || factionId} 选择「${option.labelZh}」。`,
        });
    }
}

function pickAiOptionForEvent(faction, eventDef) {
    const money = getAvailableMoney(faction);
    const eligible = eventDef.options.filter((opt) => isTheaterEventOptionAvailableForEra(faction, opt));
    for (const opt of eligible) {
        const moneyCost = opt.effect?.money < 0 ? Math.abs(opt.effect.money) : 0;
        if (money >= moneyCost + 180) {
            return opt;
        }
    }
    return eligible.at(-1);
}

export function resolveTheaterEventChoice(state, factionId, { eventId = null, optionId, nowMs = null } = {}) {
    const faction = state?.factions?.[factionId];
    if (!faction || faction.isDefeated || Object.isFrozen(state)) {
        return { ok: false, error: '该势力无法参与当前地缘事件。' };
    }
    const root = ensureTheaterEventsRoot(state);
    const active = root.activeEvent;
    if (!active) {
        return { ok: false, error: '当前没有待抉择的地缘态势事件。' };
    }
    const timeMs = normalizeEventTime(state, nowMs);
    if ((eventId && active.id !== eventId) || (Number.isFinite(active.expiresAtMs) && timeMs >= active.expiresAtMs)) {
        return { ok: false, error: '该地缘事件已过期或已结算。' };
    }
    if (active.choicesByFactionId?.[factionId]) {
        return { ok: false, error: '你已对本次地缘事件作出抉择。' };
    }
    const option = eventOptions(state, active).find((o) => o.id === optionId);
    if (!option) {
        return { ok: false, error: '无效的事件抉择选项。' };
    }
    if (!isTheaterEventOptionAvailableForEra(faction, option)) {
        return { ok: false, error: '该选项需要势力先进入对应时代。' };
    }
    const moneyCost = option.effect?.money < 0 ? Math.abs(option.effect.money) : 0;
    if (moneyCost > getAvailableMoney(faction)) {
        return { ok: false, error: `资金不足，该选项需要 ${moneyCost} 资金。` };
    }

    applyTheaterEventEffect(state, factionId, option, timeMs);
    active.choicesByFactionId[factionId] = {
        optionId: option.id,
        labelZh: option.labelZh,
        labelEn: option.labelEn,
        chosenAtMs: timeMs,
    };

    const allHumansResolved = Object.values(state.factions || {})
        .filter((f) => f && f.isHuman && !f.isDefeated)
        .every((f) => Boolean(active.choicesByFactionId[f.id]));
    if (allHumansResolved) {
        archiveActiveTheaterEvent(root, timeMs);
    }
    return { ok: true, event: active, option };
}

function archiveActiveTheaterEvent(root, nowMs) {
    if (!root.activeEvent) return;
    const finished = { ...root.activeEvent, resolvedAtMs: nowMs };
    root.history = [finished, ...(root.history || [])].slice(0, 20);
    root.activeEvent = null;
}

export function processTheaterEventsTick(state, nowMs = null) {
    if (!state || Object.isFrozen(state) || state.gameStatus === 'finished') return null;
    const timeMs = normalizeEventTime(state, nowMs);
    const current = state.theaterEvents?.activeEvent;
    if (current) {
        if (timeMs < (current.expiresAtMs ?? 0)) return current;
        const root = ensureTheaterEventsRoot(state);
        const active = root.activeEvent;
        // 存档中的事件保留当时的选项，世界进入新时代后仍按原规则结算。
        for (const faction of Object.values(state.factions || {})) {
            if (!faction?.isHuman || faction.isDefeated || active.choicesByFactionId[faction.id]) continue;
            const fallbackOpt = eventOptions(state, active).findLast((option) => (
                isTheaterEventOptionAvailableForEra(faction, option) && (option.effect?.money ?? 0) >= 0
            ));
            if (!fallbackOpt) continue;
            applyTheaterEventEffect(state, faction.id, fallbackOpt, timeMs);
            active.choicesByFactionId[faction.id] = {
                optionId: fallbackOpt.id,
                labelZh: fallbackOpt.labelZh,
                labelEn: fallbackOpt.labelEn,
                chosenAtMs: timeMs,
                autoTimedOut: true,
            };
        }
        archiveActiveTheaterEvent(root, timeMs);
        return null;
    }

    const scheduledAtMs = Number.isFinite(state.theaterEvents?.nextEventAtMs)
        ? state.theaterEvents.nextEventAtMs
        : THEATER_EVENT_INTERVAL_MS;
    if (timeMs < scheduledAtMs) return null;

    const root = ensureTheaterEventsRoot(state);
    const worldEraId = resolveWorldEventEra(state);
    const pool = THEATER_EVENT_CATALOG.filter((event) => event.eraId === worldEraId);
    const rng = createSeededRng(`theater-event:${state.campaignMap?.seed ?? state.turnSeed ?? 'seed'}:${scheduledAtMs}`);
    const template = pickWorldEventProfile(pool, rng(), root.history[0]?.templateId);
    if (!template) return null;
    const day = Math.max(1, Math.floor(timeMs / 60000) + 1);
    const eventInstance = {
        id: `te_${template.id}_${Math.round(timeMs)}`,
        templateId: template.id,
        worldEraId,
        day,
        titleZh: template.titleZh,
        titleEn: template.titleEn,
        summaryZh: template.summaryZh,
        summaryEn: template.summaryEn,
        options: eventOptions(state, template).map((o) => ({ ...o, effect: { ...o.effect } })),
        startedAtMs: timeMs,
        expiresAtMs: timeMs + THEATER_EVENT_DECISION_WINDOW_MS,
        choicesByFactionId: {},
    };

    // AI 势力立即做出合理抉择；人类势力弹出分支抉择卡片
    let hasAliveHuman = false;
    Object.values(state.factions || {}).forEach((f) => {
        if (!f || f.isDefeated) return;
        if (f.isHuman) {
            hasAliveHuman = true;
            return;
        }
        const aiOpt = pickAiOptionForEvent(f, eventInstance);
        if (!aiOpt) return;
        applyTheaterEventEffect(state, f.id, aiOpt, timeMs);
        eventInstance.choicesByFactionId[f.id] = {
            optionId: aiOpt.id,
            labelZh: aiOpt.labelZh,
            labelEn: aiOpt.labelEn,
            chosenAtMs: timeMs,
        };
    });

    root.activeEvent = eventInstance;
    root.nextEventAtMs = timeMs + THEATER_EVENT_INTERVAL_MS;

    recordChronicleMilestone(state, {
        dedupeKey: `theater_event:${eventInstance.id}`,
        category: CHRONICLE_CATEGORIES.CRISIS,
        severity: 'warning',
        title: `地缘态势事件：${template.titleZh}`,
        summary: template.summaryZh,
        timeMs,
    });
    queueWorldEvent(state, {
        category: 'crisis',
        severity: 'important',
        dedupeKey: `theater_event:${eventInstance.id}`,
        watchPriority: 84,
        title: `⚡ ${template.titleZh}`,
        summary: template.summaryZh,
        occurredAtMs: timeMs,
    });

    if (!hasAliveHuman) {
        archiveActiveTheaterEvent(root, timeMs);
    }
    return root.activeEvent;
}
