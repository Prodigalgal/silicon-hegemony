/**
 * @file CoordinateBuildBar.jsx
 * @description 自由坐标设施建设悬浮选择条（A2）：选中任意建筑类型后，点击己方真实领土上的任意坐标即可落点建厂/筑垒/设站。
 */

import React from 'react';
import {
    BUILDABLE_SITE_COST_MAP,
    BUILDABLE_SITE_MATERIAL_COST_MAP,
    SITE_KIND_LABELS,
    WORLD_SITE_KINDS,
} from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { FIELD_COVER_PROFILES } from '@silicon-hegemony/core/game/battlefield/fieldCoverProfiles.js';
import { getConstructionCargoTotal, getSiteConstructionPlan } from '@silicon-hegemony/core/game/sovereignty/siteConstructionProfiles.js';
import { INDUSTRY_SITE_PROFILES, getIndustryResearchStatus } from '@silicon-hegemony/core/game/industryCatalog.js';
import {
    getEraDefinition,
    getEraSiteLabel,
    getSiteUnlockEra,
    isSiteKindUnlockedForEra,
} from '@silicon-hegemony/core/game/eraCatalog.js';
import { TACTICAL_DEFENSE_CATALOG } from '@silicon-hegemony/core/game/tactical/tacticalTileOrders.js';
import {
    PROVINCE_FOUND_COST_FOOD,
    PROVINCE_FOUND_COST_FUEL,
    PROVINCE_FOUND_COST_MONEY,
    PROVINCE_FOUND_COST_POPULATION,
    PROVINCE_FOUND_COST_SUPPLIES,
} from '@silicon-hegemony/core/game/tactical/tacticalProvinceFounding.js';
import { RAIL_TILE_BUILD_SUPPLIES } from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';

const QUICK_BUILD_KINDS = [
    WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
    WORLD_SITE_KINDS.HOSPITAL,
    WORLD_SITE_KINDS.REPAIR_WORKSHOP,
    WORLD_SITE_KINDS.FARMSTEAD,
    WORLD_SITE_KINDS.GRANARY,
    WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    WORLD_SITE_KINDS.AMMO_DEPOT,
    WORLD_SITE_KINDS.FUEL_DEPOT,
    WORLD_SITE_KINDS.BARRACKS,
    WORLD_SITE_KINDS.MILITARY_FACTORY,
    WORLD_SITE_KINDS.CIVILIAN_FACTORY,
    WORLD_SITE_KINDS.SUPPLY_DEPOT,
    WORLD_SITE_KINDS.MOTOR_POOL,
    WORLD_SITE_KINDS.FORTIFICATION,
    WORLD_SITE_KINDS.CITY_WALL,
    WORLD_SITE_KINDS.TIMBER_BARRICADE,
    WORLD_SITE_KINDS.SANDBAG_WALL,
    WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT,
    WORLD_SITE_KINDS.CONCRETE_BUNKER,
    WORLD_SITE_KINDS.LANDMINE,
    WORLD_SITE_KINDS.SERVER_NODE,
    WORLD_SITE_KINDS.AIRBASE,
    WORLD_SITE_KINDS.NAVAL_BASE,
    WORLD_SITE_KINDS.AA_MG_TURRET,
    WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
    WORLD_SITE_KINDS.MISSILE_SILO,
    ...Object.keys(INDUSTRY_SITE_PROFILES),
];

const TACTICAL_TILE_KINDS = [
    'found_province',
    'railway',
    ...Object.keys(TACTICAL_DEFENSE_CATALOG).filter((k) => k !== 'railway'),
];

function CoordinateBuildBar({
    open = false,
    isTacticalTileMode = false,
    isPixelSandboxMode = false,
    armedKind = null,
    humanMoney = 0,
    humanMaterials = 0,
    humanEraIndex = 3,
    humanFaction = null,
    foundingQuote = null,
    onSelectKind,
    onClose,
}) {
    const { language, t } = useI18n();
    const isEn = language === 'en';
    if (!open) return null;

    const kinds = isTacticalTileMode ? TACTICAL_TILE_KINDS : QUICK_BUILD_KINDS;
    const fMoney = foundingQuote?.moneyCost ?? PROVINCE_FOUND_COST_MONEY;
    const fMat = foundingQuote?.materialsCost ?? PROVINCE_FOUND_COST_SUPPLIES;
    const fFood = foundingQuote?.foodCost ?? PROVINCE_FOUND_COST_FOOD;
    const fFuel = foundingQuote?.fuelCost ?? PROVINCE_FOUND_COST_FUEL;
    const fPop = foundingQuote?.populationCost ?? PROVINCE_FOUND_COST_POPULATION;
    const fAffordable = foundingQuote ? Boolean(foundingQuote.affordable) : (humanMoney >= fMoney);
    const fPopWan = (fPop / 10000).toFixed(1);

    const renderHint = () => {
        if (isPixelSandboxMode) {
            if (FIELD_COVER_PROFILES[armedKind]) {
                return isEn
                    ? 'Place cover on owned land (City Wall / Timber / Sandbags / Bunker): ALL friendly units can help build it; once complete, infantry take directional cover behind it.'
                    : '在己方空地放置掩体（城墙/木栅/沙包/碉堡）：所有己方单位均可协助修建，完工后附近步兵会按来敌方向寻找有保护的空位。';
            }
            if (armedKind === WORLD_SITE_KINDS.LANDMINE) {
                const mineMat = BUILDABLE_SITE_MATERIAL_COST_MAP[WORLD_SITE_KINDS.LANDMINE] ?? 25;
                return isEn
                    ? `Click owned land to lay a Landmine field (costs ${mineMat} materials, built by Workers only): Friendly units pass safely; hostile infantry, cavalry & armor detonate it for heavy AoE blast damage.`
                    : `点击己方空地埋设地雷阵（需消耗 ${mineMat} 物资，仅工人可修建）：友军安全通行，敌方步兵、骑兵与装甲踩踏即刻剧烈引爆并造成范围重创！`;
            }
            if (armedKind === WORLD_SITE_KINDS.NAVAL_BASE) {
                return isEn
                    ? 'Click owned coastline to build a Dock (auto-snaps to shore & faces the sea): Once completed by workers, unlocks cross-island ferry transport for troops, pioneers & supplies!'
                    : '点击己方海岸线修建码头（自动贴岸吸附并面向蓝海）：工人完工后即可开通士兵、工兵与物资跨岛轮渡运输！';
            }
            if (armedKind === WORLD_SITE_KINDS.MOTOR_POOL) {
                if (humanEraIndex < 2) {
                    return isEn
                        ? 'Place a cart yard on owned land. After the required research, order carts from the transport fleet panel. Carts park and depart here.'
                        : '在己方空地修建车马驿站。完成车马科研后，可在运输车队面板下单造车。马车在驿站停放和发车。';
                }
                return isEn
                    ? 'Place a motor pool on owned land. Freight vehicles park here and depart for the loading point.'
                    : '在己方空地修建货运停车场。公路货车在此停放、发车，再前往仓库装货。';
            }
            if (armedKind === WORLD_SITE_KINDS.AA_MG_TURRET) {
                return isEn
                    ? 'Click owned land to build an AA MG Turret bunker: Dedicated rapid-fire AA autocannon & flak against low-altitude drones & missiles.'
                    : '点击己方空地修建防空机枪阵地（独立建模）：专发防空机枪曳光子弹与高炮弹幕，拦截低空无人机与来袭导弹！';
            }
            if (armedKind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE) {
                return isEn
                    ? 'Click owned land to build a SAM Battery: Dedicated guided surface-to-air missiles (Era 4 + laser) against enemy drones, aircraft & missiles.'
                    : '点击己方空地修建防空导弹阵地：专发追踪防空导弹（硅基叠加激光），远程拦截敌方无人机、空降机与来袭导弹！';
            }
            return isEn
                ? 'Click owned land to build (never stacks): Workers haul crates from warehouses; build a Coastal Dock to unlock cross-island troop & supply ferries'
                : '点击己方空地规划建筑（严禁堆叠，可占用耕地）：工人自动搬料修建；沿海修建码头完工后解锁士兵与物资跨岛轮渡';
        }
        if (!isTacticalTileMode) return null;
        if (armedKind === 'found_province') {
            return isEn
                ? `Click non-mountain wilderness to dispatch pioneer ($${fMoney} · ${fMat} mat · ${fFood} food · ${fFuel} fuel · ${Math.round(fPop / 1000)}k pop · spawns Main City)`
                : `点击非山脉荒野派工兵建省（$${fMoney} · ${fMat}建材 · ${fFood}粮 · ${fFuel}油 · ${fPopWan}万移民，林地/沼泽略增 · 落成默认产出主城）`;
        }
        if (armedKind === 'railway') {
            return isEn
                ? `Click own hex to lay/repair rail (${RAIL_TILE_BUILD_SUPPLIES} mat + build time · 2.25x troop speed, -50% AP)`
                : `点击己方微地块铺轨或抢修（需${RAIL_TILE_BUILD_SUPPLIES}物资+工期 · 部队2.25x提速省50%AP，无铁轨仍可用公路/空运）`;
        }
        return isEn
            ? 'Click any owned micro-tile to place (max 2 buildings/tile, 3 on hub · build 2 Airbases to unlock Airlift)'
            : '点击己方任意微地块自由选址（每格上限2座建筑，省心3座 · 双省建空军基地即可开通极速空运）';
    };

    return (
        <div
            data-testid="coordinate-build-bar"
            className="sh-mono"
            style={{
                position: 'absolute',
                bottom: 58,
                left: 148,
                zIndex: 28,
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                maxWidth: 'min(800px, calc(100vw - 614px))',
                padding: '7px 11px',
                borderRadius: 6,
                background: 'rgba(11, 22, 39, 0.96)',
                border: '1px solid rgba(212, 169, 79, 0.52)',
                boxShadow: '0 12px 30px rgba(3, 10, 22, 0.62)',
            }}
        >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
                <span style={{ color: '#f0d38a', fontSize: 10.5, fontWeight: 800, marginRight: 3 }}>
                    {isTacticalTileMode
                        ? (isEn ? 'HEX ENGINEERING:' : '微地块工程:')
                        : (isEn ? 'POINT BUILD:' : '坐标建设:')}
                </span>
                {kinds.map((kind) => {
                    const active = armedKind === kind;
                    const isFound = kind === 'found_province';
                    const tacProfile = isTacticalTileMode && !isFound ? TACTICAL_DEFENSE_CATALOG[kind] : null;
                    const cost = isFound
                        ? fMoney
                        : (tacProfile ? tacProfile.costMoney : (BUILDABLE_SITE_COST_MAP[kind] ?? 300));
                    const matCost = (!isTacticalTileMode && !isFound) ? (BUILDABLE_SITE_MATERIAL_COST_MAP[kind] ?? 0) : 0;
                    const eraLocked = !isTacticalTileMode && !isFound && !isSiteKindUnlockedForEra(kind, humanEraIndex);
                    const research = isPixelSandboxMode && !eraLocked ? getIndustryResearchStatus(humanFaction, kind, humanEraIndex) : null;
                    const researchLocked = research?.unlocked === false;
                    const reqEraDef = eraLocked ? getEraDefinition(getSiteUnlockEra(kind)) : null;
                    const hasEnoughMaterials = matCost <= 0 || humanMaterials >= matCost;
                    const affordable = !eraLocked && !researchLocked && (isFound ? fAffordable : (humanMoney >= cost && hasEnoughMaterials));
                    const labelObj = isFound
                        ? { zh: '工兵建省', en: 'Found Prov' }
                        : (tacProfile || SITE_KIND_LABELS[kind]);
                    const label = (!isTacticalTileMode && !isFound)
                        ? getEraSiteLabel(kind, eraLocked ? reqEraDef.index : humanEraIndex, isEn ? 'en' : 'zh', labelObj)
                        : (isEn ? (labelObj?.en || kind) : (labelObj?.zh || kind));
                    const deficit = Math.max(0, Math.ceil(cost - humanMoney));
                    const matDeficit = Math.max(0, Math.ceil(matCost - humanMaterials));
                    const extraTip = isFound
                        ? (isEn ? ` + ${fMat}m/${fFood}fd/${fFuel}fl/${Math.round(fPop / 1000)}k pop` : ` + ${fMat}材/${fFood}粮/${fFuel}油/${fPopWan}万移民`)
                        : (kind === 'railway'
                            ? (isEn ? ` + ${RAIL_TILE_BUILD_SUPPLIES} mat` : ` + ${RAIL_TILE_BUILD_SUPPLIES}物资`)
                            : (matCost > 0 ? (isEn ? ` + ${matCost} mat` : ` + ${matCost}物资`) : ''));
                    const isPriority = isFound || kind === 'railway';
                    const buildPlan = isPixelSandboxMode && !isFound ? getSiteConstructionPlan(kind, humanEraIndex) : null;
                    const buildCargo = buildPlan && Object.entries(getConstructionCargoTotal(buildPlan.constructionRecipe, buildPlan.materialsRequired))
                        .map(([resource, amount]) => `${t(`resources.${resource}`)} ×${amount}`);
                    const buildDetails = buildPlan ? [
                        isEn ? `${buildPlan.constructionLaborSeconds} s base labour` : `基础工时 ${buildPlan.constructionLaborSeconds} 秒`,
                        ...buildCargo,
                    ].join(' · ') : '';
                    const disabledReason = eraLocked
                        ? (isEn
                            ? `Unlocked after advancing to the ${reqEraDef.en} Era through research`
                            : `未解锁：完成研究并晋升至【${reqEraDef.zh}时代】后可建造`)
                        : researchLocked ? (isEn ? 'Research required' : `需完成科研 ${research.alternatives.map((plan) => plan.zh).join(' 或 ')}`)
                        : (isFound && !fAffordable && foundingQuote?.shortfallReason
                            ? foundingQuote.shortfallReason
                            : (!hasEnoughMaterials
                                ? (isEn
                                    ? `Insufficient materials: need ${matCost} mat (available ${humanMaterials}, short ${matDeficit})`
                                    : `物资不足：需 ${matCost} 物资（当前 ${humanMaterials}，尚差 ${matDeficit}）`)
                                : (isEn ? `Insufficient funds: need $${cost}${extraTip} (short $${deficit})` : `资金不足：需 $${cost}${extraTip}（尚差 $${deficit}）`)));
                    return (
                        <button
                            key={kind}
                            type="button"
                            data-testid={`point-build-kind-${kind}`}
                            data-era-locked={eraLocked ? 'true' : 'false'}
                            data-research-locked={researchLocked ? 'true' : 'false'}
                            disabled={!affordable && !active}
                            title={!affordable ? disabledReason : [`${label} $${cost}${extraTip}`, buildDetails].filter(Boolean).join('\n')}
                            onClick={() => {
                                if (!affordable && !active) return;
                                tacticalAudio.playClick();
                                onSelectKind?.(active ? null : kind);
                            }}
                            style={{
                                cursor: (!affordable && !active) ? 'not-allowed' : 'pointer',
                                opacity: eraLocked ? 0.38 : ((!affordable && !active) ? 0.52 : 1),
                                height: 24,
                                padding: '0 8px',
                                borderRadius: 4,
                                fontSize: 10.5,
                                fontWeight: 700,
                                fontFamily: 'var(--sh-font-mono)',
                                background: active
                                    ? (isPriority ? 'rgba(212, 169, 79, 0.34)' : 'rgba(46, 196, 134, 0.28)')
                                    : (eraLocked
                                        ? 'rgba(15, 23, 42, 0.72)'
                                        : (isPriority ? 'rgba(212, 169, 79, 0.14)' : 'rgba(24, 39, 63, 0.85)')),
                                border: active
                                    ? (isPriority ? '1px solid #f0d38a' : '1px solid #34d399')
                                    : (eraLocked
                                        ? '1px dashed rgba(148, 163, 184, 0.30)'
                                        : (affordable
                                            ? (isPriority ? '1px solid rgba(212, 169, 79, 0.48)' : '1px solid rgba(148, 163, 184, 0.28)')
                                            : '1px solid rgba(239, 68, 68, 0.35)')),
                                color: active
                                    ? (isPriority ? '#fef0c7' : '#a7f3d0')
                                    : (eraLocked ? '#94a3b8' : (affordable ? (isPriority ? '#f0d38a' : '#f1ece1') : '#fca5a5')),
                            }}
                        >
                            {eraLocked
                                ? `${label} [${isEn ? reqEraDef.shortEn : reqEraDef.shortZh}]`
                                : researchLocked ? `${label} · ${isEn ? 'Research' : '待科研'}`
                                : (matCost > 0
                                    ? `${label} $${cost}·${matCost}${isEn ? 'm' : '材'}`
                                    : `${label} $${cost}`)}
                        </button>
                    );
                })}
                <button
                    type="button"
                    onClick={() => {
                        tacticalAudio.playClick();
                        onClose?.();
                    }}
                    style={{
                        cursor: 'pointer',
                        height: 24,
                        padding: '0 8px',
                        borderRadius: 4,
                        fontSize: 10.5,
                        fontWeight: 700,
                        background: 'rgba(229, 72, 77, 0.16)',
                        border: '1px solid rgba(229, 72, 77, 0.45)',
                        color: '#fca5a5',
                    }}
                >
                    {isEn ? 'Close' : '关闭'}
                </button>
            </div>
            {(isTacticalTileMode || isPixelSandboxMode) && (
                <div style={{ color: '#a8bdd4', fontSize: 10.2, lineHeight: 1.35 }}>
                    {renderHint()}
                </div>
            )}
        </div>
    );
}

export default React.memo(CoordinateBuildBar);
