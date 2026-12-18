import { ACTION_POINT_COSTS, COSTS, RECRUITMENT_POLICIES, TAX_RATES, TECH_DOCTRINES } from '../../game/constants.js';
import { AI_MISSION_INTENT_AP_COST } from '../../game/aiCommandIntentAdapter.js';
import { FREIGHT_RESOURCE_TYPES, RESOURCE_TYPE_VALUES } from '../../game/economyResourceCatalog.js';
import { INDUSTRY_SITE_PROFILES } from '../../game/industryCatalog.js';
import { FORMATION_AP_COSTS } from '../../game/formations/formationApRules.js';
import { FORMATION_BRANCH_PROFILES, isFormationUnlockedInEra } from '../../game/formations/formationCatalog.js';
import { hasUnitProductionResearch, listUnitProductionPlans } from '../../game/eras/unitProductionResearch.js';
import { getFactionEraIndex } from '../../game/eras/eraIndex.js';
import { isPixelFormationProfile } from '../../game/formations/pixelFormationRules.js';

const BUILDING_COSTS = {
    civilian_factory: COSTS.BUILD_CIVILIAN_FACTORY,
    military_factory: COSTS.BUILD_FACTORY,
    fortification: COSTS.BUILD_FORTIFICATION,
    supply_depot: COSTS.BUILD_SUPPLY_DEPOT,
    airbase: COSTS.BUILD_AIRBASE,
    naval_base: COSTS.BUILD_NAVAL_BASE,
};

const intentFields = {
    BUILD: 'territoryId, buildingType',
    BUILD_RAILWAY: 'tileId (or stateId with repairAllInState: true), autoConnectCorridor (optional boolean)',
    DISPATCH_RAIL_SUPPLY: 'targetTileId (or targetTerritory), transportMode ("auto"|"road"|"rail"|"air"), cargoScale (0.5-2.2, optional; scales load & vehicle size/length), originTileId (optional)',
    FOUND_PROVINCE: 'targetTileId (unclaimed wilderness hex from Board.logistics.wildernessFoundTargets)',
    PRODUCE_FORMATION: 'territoryId, branch ("infantry_division"|"armored_division"|"artillery_brigade"|"air_defense_brigade"|"fighter_wing"|"strike_wing"|"naval_fleet")',
    MOVE: 'sourceTerritories, targetTerritory, entityPolicy',
    ASSAULT: 'sourceTerritories, targetTerritory, entityPolicy',
    AMPHIBIOUS_ASSAULT: 'sourceTerritories (coastal with navalBase or warship), targetTerritory (coastal), entityPolicy',
    AIRBORNE_DROP: 'sourceTerritories (owned with airbase or stationed air wing), targetTerritory (non-owned within air range without hostile air_superiority), entityPolicy',
    AIR_SORTIE: 'sourceTerritories (with air units), targetTerritory, airMission ("air_superiority"|"cas"|"strategic_bombing"|"transfer"), entityPolicy. Only for transfer, set airStationId to a friendly stationary carrier ID or airfield ID and select a carrier_fighter.',
    NAVAL_OP: 'sourceTerritories (coastal with warship), targetTerritory (coastal), navalMission ("sea_control"|"shore_bombardment"|"blockade"), entityPolicy',
    STRIKE: 'sourceTerritories, targetTerritory, weaponType, entityPolicy',
    SUPPLY: 'sourceTerritories, targetTerritory, entityPolicy, resourceType, amount',
    RECON: 'targetTerritory, entityPolicy; sourceTerritories optional',
    SET_STANCE: 'formationId (or formationIds), stance ("defend"|"counterattack"|"attack")',
    SPLIT_FORMATION: 'formationId, ratio (0.25-0.75)',
    MERGE_FORMATIONS: 'formationIds (2+ idle same-territory same-domain formation IDs; 10K cap lifted)',
    ASSAULT_SECTOR: 'target ([x, y] in [0..1] or siteId/territoryId), forceRatio (0.25-0.9), corpsId (optional to redirect existing corps)',
    GARRISON_FRONTLINE: 'from ([x1, y1]), to ([x2, y2]), forceRatio (0.25-0.8)',
    PATROL_AREA: 'center ([x, y]), radius (0.02-0.08), forceRatio (0.2-0.6)',
    RETREAT_REGROUP: 'corpsId (optional; defaults to lowest-ammo corps)',
    FOUND_CITY: 'target ([x, y] unclaimed passable wilderness from Board.pixelSandbox.suggestedFoundCityCoord)',
    DISPATCH_LOGISTICS: `target ([x, y]) or corpsId for frontline ammo. For city freight pass targetTerritory, optional originTerritory, resource (${FREIGHT_RESOURCE_TYPES.join('|')}), amount (optional per-trip load limit), and mode (auto|road|rail|sea|air).`,
    BUILD_AT_POINT: `kind (${['residential_block', 'farmstead', 'granary', 'material_warehouse', 'ammo_depot', 'fuel_depot', 'barracks', 'military_factory', 'civilian_factory', 'supply_depot', 'fortification', 'airbase', 'naval_base', ...Object.keys(INDUSTRY_SITE_PROFILES)].join('|')}), planeX, planeY (owned passable land). Factories require completed research and consume local construction materials.`,
};

const legacyParams = {
    RECRUIT: 'territory_id, policy',
    SET_TAX_RATE: 'rate',
    PROPAGANDA: 'territory_id',
    LOBBYING: 'territory_id',
    BUILD_PROPAGANDA_TOWER: 'territory_id',
    CHOOSE_DOCTRINE: 'doctrine ("INDUSTRIAL_WARFARE"|"TECHNOCRACY"|"CYBER_INSURGENCY")',
    RESEARCH_DOCTRINE: '(none; upgrades chosen doctrine Lv1-Lv4)',
    RECRUIT_GENERAL: 'territory_id',
    MOVE_GENERAL: 'general_id, to_territory_id',
    CYBER_ATTACK_BLACKOUT: 'target_territory_id',
    CYBER_ATTACK_HEIST: 'target_faction_id',
    COGNITIVE_DECOY: 'target_territory_id, target_faction_id (optional), fake_defenders (1-6; injects phantom troops into enemy AI view for 75s)',
    SCORCHED_EARTH: 'territory_id (owned; destroys local industry & slows enemy push by 30% for 90s)',
    ESPIONAGE: 'subtype ("SABOTAGE"|"INCITE_UNREST"|"STEAL_FUNDS"), target_territory_id or target_faction_id',
    PROPOSE_NON_AGGRESSION_PACT: 'to_faction_id',
    PROPOSE_TRADE_AGREEMENT: 'to_faction_id',
    PROPOSE_CEASEFIRE: 'to_faction_id',
    DECLARE_WAR: 'to_faction_id',
};

const policies = {
    zh: [
        '你控制 Board.faction。以成为最后仍有领地的势力为目标。实时指令在后台推进，已在执行的任务继续运行。',
        '开局优先争夺守备薄弱的相邻中立地块，并保住首都和补给线。守住有风险的前线，集中健康主力推进一处；谨防在同一地块过度堆叠大军团（留意 territory.supplyLoadRatio > 1.0），超载会引发高额应急军费赤字、AP 停滞、非战斗饥饿减员与前后线战斗力暴跌，应通过分散兵力、建设补给站（BUILD_SUPPLY_DEPOT）或发起 SUPPLY 补给来缓解。部队随军携带有一定随军补给（fieldSupply 0-100），刚登陆的滩头或刚夺取的飞地不会立刻断补，但断线后会逐步消耗至归零再陷入彻底断补惩罚；沿海可通过未遭封锁的军港（navalBase）或制海权建立海上补给线（supplySource: "sea"）。',
        '首选 commandIntents。按优先级从高到低提交少量互不冲突的指令。每条消耗势力 AP 和一个队列空位；编制 AP 是另一项独立消耗。累计检查预算、空闲部队和队列，避免重复进行中的任务。没有合适行动可返回空数组。',
        '仅使用 Board 中的地块 ID 和相邻关系（严格沿物理陆地接壤边界连通；被海洋隔开且未陆路接壤的地块无法直接发起地面 ASSAULT、MOVE 或 SUPPLY，跨海地面登陆必须使用 AMPHIBIOUS_ASSAULT，远程炮火可用 STRIKE / AIR_SORTIE / NAVAL_OP）。战争迷雾默认开放己方领土向外 3 格（hopDistance: 1~3）与已侦察地块的情报：其中仅直接相邻的 hopDistance: 1（即 ownTerritories.adjacentNonOwned）可发起陆地 ASSAULT，hopDistance: 2~3 用于洞察敌方纵深守备、薄弱侧翼与推进通道以积极策划攻势。未见地块和缺项均视为未知。',
        '空海与两栖联合作战：从拥有战机联队的己方地块对航程内目标下达 AIR_SORTIE（air_superiority 夺取制空权+15%战力 / cas 近距空袭杀伤守军并降韧性+22%战力 / strategic_bombing 炸毁敌厂触发停电）；从拥有军舰的己方沿海地块对航程内敌对/中立沿海下达 NAVAL_OP（sea_control 夺制海护航 / shore_bombardment 拆海岸工事+16%支援 / blockade 截断敌港 -35% 税收、补给与海上补给线）。跨海登陆敌方/中立沿海（isCoast: true）必须从拥有军港(navalBase)或驻有舰队的己方沿海发起 AMPHIBIOUS_ASSAULT，且 NAVAL_OP 与 AMPHIBIOUS_ASSAULT 的航线必须走开阔海域、严禁横穿中间陆地地块或替代陆邻接壤地块；两栖登陆需要更长装船渡海时间且抢滩战斗远比普通陆战艰难伤亡更高，务必先以 NAVAL_OP 护航/岸轰并配合 AIR_SORTIE 近距支援，登陆后随军补给逐步消耗、需及时建立军港或维持制海权打通海上补给。',
        'BUILD 只能建在己方非山脉地块并支付表中费用，且不同地形微地块提供差异化生产加成（平原产粮/宜建机场、沙漠产燃油、都市产税收与算力、森林产建材与伏击加成、沿海宜建军港与贸易）。注意：山脉微地块（MOUNTAINS）属于天然不可通行障碍，无法占领、建筑、铺轨或建省，所有陆军、工兵、公路车队与铁路必须绕山通行；空军出击与空运运输机可飞越山脉。新兵团需使用 PRODUCE_FORMATION 排队整训，消耗真实时间与资金/建材/燃油/口粮/人力，战前应提前扩军。',
        '三栖物流与基建抢修（勿局限于单一铁路！）：物资补给可通过 DISPATCH_RAIL_SUPPLY 灵活选择三种运输方式，且 cargoScale（0.5-2.2）按实际需求动态调节单次运量（火车挂车长度、卡车体型/辆数与运输机大小均随运量动态变化）：1) road（公路车队）：无需铁轨，只要存在己方/盟友连通陆路即可直接发车，速度较慢但随发随用，适合新拓行省、无轨前线与断轨应急；2) rail（铁路专列）：运力最大、速度较快且使部队获 2.25x 移速与省 50% AP，但铺轨属于耗费资金+建材+工期的重战略投资，且战略轰炸会摧毁铁轨与建筑，发现 Board.logistics.damagedRailTileIds 时用 BUILD_RAILWAY 及时抢修；3) air（空中运输机）：速度最快且可飞越山脉/敌占区/海峡/合围圈实施紧急空运，但严格要求出发地与目的地均建有空军基地（airbase），拥有多座行省时应规划至少 2 座空军基地以开通战区空运快线！',
        '开拓建省（FOUND_PROVINCE）：在拓荒开局模式下各势力初始仅 1 座核心行省，可从 Board.logistics.wildernessFoundTargets 选择距现有枢纽 >=2 格的非山脉荒野格派出工兵开拓队建立新行省，落成时将自动在中心格产出一座默认主城（main_city，不占常规经济槽位）并纳管周边可通行微地块。建省需一次性投入资金+工业建材+口粮+燃油+移民人口（随已拥有行省数与地形递增），且新省初始无免费工厂，务必先看 Board.logistics.nextProvinceFoundCost.affordable 与后勤承载力，量力稳步扩张。',
        'ASSAULT 只能打相邻的非己方地块，各出发地应有可出击的空闲部队。攻击其他势力会触发战争。若在交战中（atWar: true）发现相邻敌方地块无人把守（undefended: true 或 estimatedDefenders: [0, 0]）或守备显著薄弱，应果断下达 ASSAULT 长驱直入抢占地盘并威胁敌后补给枢纽，不要因多余侦察或基建错过战机；预算与空闲部队允许时可同时从不同出发地并行推进多个缺口。对比守备、己方编制战备、补给和外交态势，避免让低血量残编强攻有守军防线。',
        '交战期间若己方后方（不与敌方接壤的地块）留有空闲健康主力，使用 MOVE 将其向敌我前线地块调动增援。RECON 用于会影响近期决策的情报缺口，跳过已确认无人守备的空城与正在侦察的目标。世界地图上的建造、运输和侦察需要可分派单位，程序战役模式由工程或后勤系统直接承接这些任务。',
        'researchSelection 仅在没有 currentResearch 时使用，从 availableTechnologyIds 选一个。未迁移的经济、政治、外交、战略学说、将领与赛博行动通过 proposals 提交；diplomaticResponses 只回应已有提议。',
        '善用国家战略(CHOOSE_DOCTRINE -> RESEARCH_DOCTRINE)、将领(RECRUIT_GENERAL/MOVE_GENERAL)与军团姿态(SET_STANCE)：开局无战略路线时，通过 proposals 提交 { operationType: "CHOOSE_DOCTRINE", params: { doctrine: "<精确ID>" } } 择一契合局势的路线（doctrine 必须严格从 Board.strategy.availableDoctrines 或 Rules.doctrineCatalog 原样复制，例如 TECHNOCRACY 注意拼写含 N 勿写成 TECHOCRACY，已选择后不可重复提交）；此后按财政用 RESEARCH_DOCTRINE 升级 Lv1-Lv4。前线重镇招募或调动将领；交战时可把健康前线师设成 attack/counterattack，或用 MERGE_FORMATIONS 合成超越 10K 的主力集团军突穿要塞。注意 warExhaustion 过高会拖累攻击与税收。',
        '统筹财政收支与治安稳定：所有军事编组与战略设施（军工/要塞/补给站/算力节点/防空/导弹井/宣传塔）均按周期收取维护费；若国库归零且持续赤字(economy.bankrupt: true)，将触发满意度暴跌、AP 回复减半、战力下滑与持续逃兵。密切监控低满意度领土（rebellionRisk: true 或 satisfaction < 20）：无驻军弹压将连续动荡并独立叛变，可用 SET_TAX_RATE("LOW")、PROPAGANDA、BUILD_PROPAGANDA_TOWER 或调兵驻防稳控；留意铁路与季节气候(Winter)对补给上限的影响。',
        '秘密外交电报、认知战与大纵深战术：留意 Board.diplomacy.inboxCables（来自其他势力或玩家的加密电报/多国密谈），可通过 output.diplomaticCables 主动回电、秘密拉拢第三方围剿强敌、或发阳奉阴违(stance: "deceptive")的迷惑电报；可通过 proposals 发起 COGNITIVE_DECOY 消耗算力向敌方 AI 视野注入幽灵师团假情报，或对即将失守的己方要地执行 SCORCHED_EARTH 留给敌军 90s 焦土滞缓；若敌后补给枢纽空虚且我方拥有空军基地、目标无敌制空权，可用 commandIntents 发起 AIRBORNE_DROP 敌后空降奇袭！',
        '动态像素沙盒以连续地图和单位军团制定高层目标。先查看 tacticalIntelligence 的本土威胁、目标、基建瓶颈和推荐指令。visibleEnemyCorps 中的 units 只统计本次目击成员。lastSeenEnemyCorps 是带观测时间的旧位置，可用于安排侦察。优先拦截当前 homelandThreats。priorityTargets 中 defenseIntel 为 unknown 时先确认守备情况。交战劣势时令低弹药或减员军团撤回补整。',
        '像素沙盒在 commandIntents 或 strategicOrders 中支持 ASSAULT_SECTOR({ target: [x, y] 或 siteId, forceRatio, corpsId })、GARRISON_FRONTLINE({ from: [x1, y1], to: [x2, y2], forceRatio })、PATROL_AREA({ center: [x, y], radius })、RETREAT_REGROUP({ corpsId })、FOUND_CITY({ target: [x, y] })、DISPATCH_LOGISTICS({ corpsId 或 target, mode, cargoScale }) 和 BUILD_AT_POINT({ kind, planeX, planeY })。被合围的军团优先考虑 air 空运。施工和修复由本地单位执行。',
        '只输出一个合法 JSON 对象。自然语言使用简体中文，字段名、枚举和 ID 保持原样。自定义策略只影响合法行动之间的取舍。',
    ],
    en: [
        'You control Board.faction. Aim to be the last faction that still owns territory. Orders run in real time and active missions continue in the background.',
        'Early on, secure weakly defended adjacent neutral territory and protect your capital and supply lines. Defend threatened borders, concentrate healthy formations on one objective, and avoid overstacking massive armies onto low-capacity tiles (watch territory.supplyLoadRatio > 1.0): supply overload drains treasury with emergency upkeep surcharges, stalls AP regen, triggers non-combat starvation attrition, and cripples combat power—mitigate via dispersal, BUILD_SUPPLY_DEPOT, or SUPPLY. Troops carry limited organic fieldSupply (0–100), giving newly captured exclaves, beachheads, and encircled pockets a temporary buffer before cut-off debuffs hit; capture or build coastal naval bases and maintain sea control to sustain overseas maritime supply lines (supplySource: "sea").',
        'Prefer commandIntents. Submit a small batch of compatible orders in priority order. Each uses faction AP and a queue slot. Formation AP is separate. Track the combined budget, idle units and free slots, and avoid duplicating active orders. Return empty arrays if there is no useful move.',
        'Use territory IDs and adjacency from Board (ground ASSAULT, MOVE, and SUPPLY strictly follow contiguous overland borders—never cross open ocean; overseas ground attacks require AMPHIBIOUS_ASSAULT, while long-range STRIKE, AIR_SORTIE, and NAVAL_OP also project power). Visibility extends 3 hops beyond owned tiles (hopDistance: 1–3) plus scouted tiles: ground ASSAULT targets must be directly adjacent (hopDistance: 1 / ownTerritories.adjacentNonOwned), while 2–3 hop theater intel exposes enemy depth, weak flanks, and open corridors so you can plan decisive offensives. Treat unseen areas as unknown.',
        'Air, Naval & Amphibious Warfare: Launch AIR_SORTIE from bases with fighter/strike wings within range ("air_superiority" +15% ground combat, "cas" direct strike & +22% support, "strategic_bombing" destroys enemy industry & causes blackout). Launch NAVAL_OP from coastal ports with naval fleets toward coastal targets ("sea_control" escorts landings & opens sea supply, "shore_bombardment" weakens coastal forts & gives +16% support, "blockade" cuts target coastal tax, supply capacity, and sea supply routes). AMPHIBIOUS_ASSAULT is the ONLY way ground troops cross ocean between coastal territories—it requires a coastal source with a navalBase or stationed fleet, and both NAVAL_OP and AMPHIBIOUS_ASSAULT must traverse open water without cutting overland across intervening territories. Amphibious assaults require longer embarkation and sea-transit time and fight at severe beachhead penalties compared to land assaults—always precede them with NAVAL_OP ("shore_bombardment"/"sea_control") and CAS air support.',
        'BUILD on owned non-mountain land and match facilities to terrain production bonuses (plains: food/airbase, desert: fuel, urban: tax/compute, forest: materials/ambush, coast: naval/trade). Mountain hexes (MOUNTAINS) are impassable natural obstacles: they cannot be built on, owned, or crossed by ground units/pioneers/trucks/railways (land traffic must route around mountain ridges, while air wings and cargo airlift fly over them). Use PRODUCE_FORMATION to queue new army formations ahead of wars (requires real training time plus money, materials, fuel, food, and manpower). MOVE routes idle units through friendly land; SUPPLY transfers specific settlement resources.',
        'Tri-Modal Logistics & Infrastructure Repair (do NOT rely only on rail!): Use DISPATCH_RAIL_SUPPLY with transportMode ("road"|"rail"|"air"|"auto") and optional cargoScale (0.5–2.2, dynamically scaling train car length, truck convoy size, and cargo aircraft size): 1) "road" (truck convoy): works immediately over any connected friendly land WITHOUT railways—slower, medium capacity, ideal for newly founded provinces, off-rail fronts, and bombed corridors; 2) "rail" (supply train): fast, highest capacity, and grants 2.25x troop speed & -50% AP—laying/repairing railways via BUILD_RAILWAY is a major investment in money, materials, and build time, and strategic bombing can destroy tracks and buildings (repair Board.logistics.damagedRailTileIds promptly); 3) "air" (cargo airlift): fastest mode and flies over mountain ridges, enemy territory, water, or encirclements, but strictly requires operational airbases at BOTH origin and destination—build at least 2 airbases across key provinces to unlock rapid theater airlift.',
        'Frontier Province Founding (FOUND_PROVINCE): In frontier mode each faction starts with 1 core capital province. Dispatch Engineer Pioneers via FOUND_PROVINCE toward eligible non-mountain unclaimed hexes in Board.logistics.wildernessFoundTargets (>=2 hexes from existing hubs) to found a new province—completion automatically spawns a default Main City landmark (main_city, slot-free) on the center tile and auto-claims nearby passable micro-tiles. Founding consumes escalating 5-resource costs (money + materials + food + fuel + emigrating population) plus real travel & build time, and new provinces spawn with 0 free factories—check Board.logistics.nextProvinceFoundCost before expanding.',
        'ASSAULT an adjacent non-owned tile from owned sources with idle, assault-ready forces. Attacking another faction triggers war. During an active war (atWar: true), if an adjacent enemy tile is undefended (undefended: true or estimatedDefenders: [0, 0]) or clearly weak, decisively issue ASSAULT to exploit the gap and push toward deeper enemy logistics instead of stalling on redundant recon or peacetime building; issue multiple parallel ASSAULT orders across separate sources when AP, slots, and forces allow. Avoid sending shattered formations against defended lines.',
        'During war, use MOVE to redeploy idle rear formations forward toward frontline provinces bordering the enemy. Use RECON only for genuine uncertainty that affects an upcoming decision, skipping owned tiles, confirmed undefended gaps, and active recon targets. Construction, convoys and reconnaissance need idle units on the world map; campaign mode infrastructure handles them directly.',
        'Set researchSelection to one availableTechnologyIds entry only when no currentResearch is active. Use proposals for economic, political, diplomatic, doctrine, general, and cyber actions. Respond only to existing offers.',
        'Actively develop Doctrines (CHOOSE_DOCTRINE -> RESEARCH_DOCTRINE), Generals (RECRUIT_GENERAL/MOVE_GENERAL), and Formation Stances (SET_STANCE, MERGE_FORMATIONS to exceed 10K cap): if Board.strategy.doctrine is null, submit a proposal { operationType: "CHOOSE_DOCTRINE", params: { doctrine: "<EXACT_ID>" } } copying the exact uppercase ID from Board.strategy.availableDoctrines or Rules.doctrineCatalog (note exact spelling TECHNOCRACY, not TECHOCRACY; pick only once per game), then upgrade via RESEARCH_DOCTRINE. Station generals on contested borders or capitals, set healthy frontline spearheads to attack/counterattack during war, and watch warExhaustion.',
        'Balance fiscal upkeep and domestic stability: active formations and facilities (factories, forts, depots, server nodes, propaganda towers, air defense, silos) incur per-tick upkeep. Running out of treasury with a deficit (economy.bankrupt: true) halves AP regen, lowers morale, drops satisfaction, and causes desertion attrition. Watch rebellionRisk (satisfaction < 20 without garrison suppression risks territory secession)—mitigate with SET_TAX_RATE("LOW"), PROPAGANDA, BUILD_PROPAGANDA_TOWER, or garrisoning troops, and account for Winter supply reductions.',
        'Secret Diplomatic Cables, Cognitive Warfare & Deep Operations: Check Board.diplomacy.inboxCables for private messages or multi-party summits from rival factions or human players, and reply or plot via output.diplomaticCables (including stance: "deceptive" for feints). You may propose COGNITIVE_DECOY (spends CP to inject phantom defenders into an enemy AI view for 75s) or SCORCHED_EARTH (destroys local industry on an owned tile to slow enemy advance by 30% for 90s), and launch AIRBORNE_DROP commandIntents from airbase-equipped tiles against undefended rear enemy hubs within air range when enemy air_superiority is absent.',
        'In the Dynamic Pixel Sandbox, plan objectives for corps on continuous terrain. Check tacticalIntelligence for homeland threats, targets, infrastructure bottlenecks, and recommended directives. The units field in visibleEnemyCorps counts observed members only. Entries in lastSeenEnemyCorps are timestamped past positions for scouting. Prioritize current homelandThreats, verify defenses when a priorityTarget has defenseIntel set to unknown, and regroup depleted corps.',
        'Pixel Sandbox commandIntents and strategicOrders support ASSAULT_SECTOR({ target: [x, y] or siteId, forceRatio, corpsId }), GARRISON_FRONTLINE({ from, to, forceRatio }), PATROL_AREA({ center, radius }), RETREAT_REGROUP({ corpsId }), FOUND_CITY({ target: [x, y] }), DISPATCH_LOGISTICS({ corpsId or target, mode: "auto"|"road"|"rail"|"air", cargoScale }), and BUILD_AT_POINT({ kind, planeX, planeY }). Consider air supply for encircled troops. Local units execute construction and repairs.',
        'Return one valid JSON object. Write natural-language fields in English. Preserve keys, enums and IDs. Custom strategy only guides choices among legal actions.',
    ],
};

const PIXEL_PROFILES = Object.values(FORMATION_BRANCH_PROFILES).filter(isPixelFormationProfile);

export function buildAiDecisionRules(language, { pixelSandbox = false, strategicCommand = false, faction } = {}) {
    if (pixelSandbox || strategicCommand) {
        const english = language === 'en';
        return {
            commandIntentFields: {
                AUTONOMY_GOAL: ['kind', 'territoryId or regionIds', 'priority (1–3)', 'deadlineSeconds',
                    'moneyBudget', 'cargoBudget', 'siteKind', 'count', 'resourceType', 'targetOutput or outputDelta',
                    'allowNewCapacity', 'equipmentKind', 'foodTarget', 'stockTarget', 'holdSeconds', 'operation', 'goalId', 'expectedRevision', 'requestId'],
            },
            equipmentKinds: PIXEL_PROFILES.filter(profile => isFormationUnlockedInEra(profile, getFactionEraIndex(faction)))
                .map(profile => profile.id),
            unitProductionResearch: listUnitProductionPlans(getFactionEraIndex(faction)).map(plan => ({
                key: plan.productionKey, researchId: plan.id, researched: hasUnitProductionResearch(faction, plan.productionKey),
            })),
            goalKinds: ['build_structures', 'fortify_region', 'demolish_structures', 'production_target',
                'hold_region', 'patrol_region', 'restore_settlement', 'stockpile_target', 'assault_region', 'withdraw_region',
                'found_settlement', 'equipment_target', 'connect_rail', 'air_patrol_region', 'naval_patrol_region', 'recon_region'],
            instructions: english
                ? ['Set strategic outcomes by region. Assign staffing, routes, and work locations to the simulation.',
                    'Read action options, active goals and receipts before ordering. Output only goals and authorized faction policies.']
                : ['按区域设定战略目标，由本地仿真安排人员、路线、工地和驻防岗位。',
                    '下令前读取候选、在执行目标和回执。只输出战略目标与已授权的势力政策。'],
            output: { commandIntents: [{ type: 'AUTONOMY_GOAL', kind: 'hold_region', territoryId: 'visible territory ID' }],
                researchSelection: 'available technology ID or null', reasoningSummary: 'short sentence' },
        };
    }
    const localized = policies[language === 'en' ? 'en' : 'zh'];
    return {
        instructions: localized,
        factionActionPointsPerIntent: AI_MISSION_INTENT_AP_COST,
        formationActionPointCosts: FORMATION_AP_COSTS,
        buildingMoneyCosts: BUILDING_COSTS,
        supplyResourceTypes: RESOURCE_TYPE_VALUES,
        recruitmentPolicies: Object.keys(RECRUITMENT_POLICIES),
        taxRates: Object.keys(TAX_RATES),
        commandIntentFields: intentFields,
        doctrineCatalog: Object.fromEntries(Object.entries(TECH_DOCTRINES).map(([id, cfg]) => [
            id,
            {
                exactId: id,
                name: cfg.name,
                summary: cfg.description,
                levels: (cfg.levels || []).map((lvl, idx) => `Lv${idx + 1}: ${lvl.name} (${lvl.effect})`),
            },
        ])),
        legacyProposals: Object.fromEntries(Object.entries(legacyParams)
            .map(([type, params]) => [type, { params, actionPoints: ACTION_POINT_COSTS[type], money: COSTS[type] }])),
        output: {
            commandIntents: 'Array. Each item has type, priority (0–100), reason, and only the fields listed in commandIntentFields for its type. sourceTerritories is an array of territory IDs. entityPolicy is {count: positive integer, assignment: "auto"}.',
            proposals: [{ operationType: 'legacyProposals key', priority: '0-100', params: {}, reason: 'short sentence' }],
            researchSelection: 'available technology ID or null',
            diplomaticResponses: [{ from_faction_id: 'faction ID', proposal_type: 'incoming offer type', response: 'ACCEPT | REJECT' }],
            diplomaticCables: 'Optional array (max 2) of secret cables/summits: [{ toFactionIds: ["factionId"], subject: "short title", message: "natural-language diplomatic message", stance: "friendly|alliance|ceasefire|threat|deceptive|neutral" }]',
            memoryPatch: { longTermGoal: 'optional', shortTermObjective: 'optional', notes: ['up to 3 brief notes'] },
            reasoningSummary: 'short sentence',
        },
    };
}
