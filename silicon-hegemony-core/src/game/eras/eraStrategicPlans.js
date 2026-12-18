import { buildEraResearchPlans, SILICON_ERA_RESEARCH } from '../eraResearchCatalog.js';
import { listUnitProductionPlans } from './unitProductionResearch.js';
import { resolveEraIndex } from './eraIndex.js';

// 原有计划 ID、成本和奖励保留，以承接旧存档里的完成记录与部分进度。
const originalPlans = {
    0: buildEraResearchPlans(0, [
        {
            id: 'prim_bronze_hearth',
            eraIndex: 0,
            zh: '陶窑与青铜冶炼计划',
            en: 'Kiln & Bronze Smelting',
            descZh: '改进聚落的陶窑与材料处理工艺。',
            descEn: 'Improve settlement kilns and material processing.',
            cost: 260,
            bonus: Object.freeze({ gdpMult: 0.10 }),
        },
        {
            id: 'prim_bow_chariot',
            eraIndex: 0,
            zh: '复合弓弦与双轮战车工艺',
            en: 'Bowstring & Chariot Craft',
            descZh: '改良弓箭射术与木轮车轴，增强弓箭兵、原始战车与投矛猎手战力。',
            descEn: 'Refine archery, javelin balance, and spoke wheels for tribal warriors.',
            cost: 280,
            bonus: Object.freeze({ attackBonus: 0.06 }),
        },
        {
            id: 'prim_tribal_charter',
            eraIndex: 0,
            zh: '部族法典与聚落历法',
            en: 'Tribal Code & Calendar',
            descZh: '规范部族征募与聚落农时，提升人口成长与财政稳定。',
            descEn: 'Establish tribal governance and seasonal farming calendars.',
            cost: 270,
            bonus: Object.freeze({ treasuryBonus: 260 }),
        },
        {
            id: 'prim_star_navigation',
            eraIndex: 0,
            zh: '星象航海与木舟造船术',
            en: 'Celestial Coastal Craft',
            descZh: '完善近海渡口与独木舟航渡，为古典时代跨海扩张奠基。',
            descEn: 'Develop coastal dock navigation and early seafaring.',
            cost: 290,
            bonus: Object.freeze({ researchSpeed: 0.08 }),
        },
    ]),
    1: buildEraResearchPlans(1, [
        {
            id: 'clas_blast_iron',
            eraIndex: 1,
            zh: '鼓风冶铁与精钢锻甲',
            en: 'Blast Furnace Metallurgy',
            descZh: '大批量锻造精铁矛盾、标枪与重骑铁甲，提升部队防护与产出。',
            descEn: 'Mass-produce forged iron arms, heavy shields, and armor.',
            cost: 380,
            bonus: Object.freeze({ attackBonus: 0.06 }),
        },
        {
            id: 'clas_torsion_siege',
            eraIndex: 1,
            zh: '扭力机械与城防工程学',
            en: 'Torsion Siege Engineering',
            descZh: '革新投石机与石砌箭堡力学结构，推动机械工艺走向蒸汽时代。',
            descEn: 'Advance torsion engines and stone bastion engineering.',
            cost: 410,
            bonus: Object.freeze({ gdpMult: 0.10 }),
        },
        {
            id: 'clas_standing_legion',
            eraIndex: 1,
            zh: '常备军制与多兵种操典',
            en: 'Standing Legion Doctrine',
            descZh: '确立盾卫、长弓、战车与破甲标枪手协同战法，强化军团组织度。',
            descEn: 'Formalize combined-arms discipline across phalanx, archers, and chariots.',
            cost: 400,
            bonus: Object.freeze({ treasuryBonus: 420 }),
        },
        {
            id: 'clas_maritime_guilds',
            eraIndex: 1,
            zh: '行会金融与跨海商贸宪章',
            en: 'Maritime Guild Charter',
            descZh: '扩大城邦行会与木帆海贸体系，为工业资本积累铺路。',
            descEn: 'Expand merchant guilds and inter-island maritime trade.',
            cost: 420,
            bonus: Object.freeze({ researchSpeed: 0.08 }),
        },
    ]),
    2: buildEraResearchPlans(2, [
        {
            id: 'ind_high_pressure_rail',
            eraIndex: 2,
            zh: '高压蒸汽机与干线铁路网',
            en: 'High-Pressure Steam & Rail',
            descZh: '规模化部署蒸汽机车与钢铁干线，加速工业物流与产值跃升。',
            descEn: 'Industrialize steam traction and heavy rail freight corridors.',
            cost: 520,
            bonus: Object.freeze({ gdpMult: 0.12 }),
        },
        {
            id: 'ind_rifled_ordnance',
            eraIndex: 2,
            zh: '膛线火炮与无烟火药计划',
            en: 'Rifled Ordnance & Cordite',
            descZh: '全面换装线列神枪、反坦爆破武器与高射机枪防空体系。',
            descEn: 'Standardize smokeless propellant, sharpshooter rifles, and AA autocannons.',
            cost: 540,
            bonus: Object.freeze({ attackBonus: 0.07 }),
        },
        {
            id: 'ind_tracked_armor',
            eraIndex: 2,
            zh: '内燃机履带与铆接装甲计划',
            en: 'Combustion Armor Program',
            descZh: '突破坦克与装甲战车动力传动瓶颈，奠定现代机械化基础。',
            descEn: 'Develop tracked propulsion and riveted armored fighting vehicles.',
            cost: 560,
            bonus: Object.freeze({ treasuryBonus: 650 }),
        },
        {
            id: 'ind_grid_radio',
            eraIndex: 2,
            zh: '交流电网与无线电指挥网',
            en: 'AC Power Grid & Radio',
            descZh: '打通全国电力与无线电协同通信，开启现代信息战场大门。',
            descEn: 'Unify national electric grids and wireless command networks.',
            cost: 550,
            bonus: Object.freeze({ researchSpeed: 0.10 }),
        },
    ]),
    3: buildEraResearchPlans(3, [
        {
            id: 'mod_combined_mechanized',
            eraIndex: 3,
            zh: '合成机械化师与步坦协同',
            en: 'Mechanized Combined Arms',
            descZh: '深化主战坦克、步兵战车、火箭兵与重装防爆步兵立体合成作战。',
            descEn: 'Integrate MBTs, IFVs, rocket troopers, and heavy breachers.',
            cost: 680,
            bonus: Object.freeze({ attackBonus: 0.08 }),
        },
        {
            id: 'mod_layered_sam',
            eraIndex: 3,
            zh: '分层防空雷达与地空导弹网',
            en: 'Layered SAM & CIWS Grid',
            descZh: '协同远程防空导弹阵地、机动防空车与近防机枪塔打造立体防空盾。',
            descEn: 'Unify SAM batteries, mobile AA, and rapid-fire CIWS defense.',
            cost: 700,
            bonus: Object.freeze({ gdpMult: 0.10 }),
        },
        {
            id: 'mod_uav_airlift',
            eraIndex: 3,
            zh: '无人航空打击与战略空运',
            en: 'UAV Strike & Heavy Airlift',
            descZh: '建立机场起降管制、精准空地打击与前线空投投送体系。',
            descEn: 'Establish runway airlift ops and precision UAV ground-strike wings.',
            cost: 720,
            bonus: Object.freeze({ treasuryBonus: 900 }),
        },
        {
            id: 'mod_silicon_compute',
            eraIndex: 3,
            zh: '超算芯片架构与硅基神经核',
            en: 'Hyperscale Silicon Core',
            descZh: '建立下一代算力架构的研究基础。',
            descEn: 'Lay the research foundation for next-generation computing.',
            cost: 760,
            bonus: Object.freeze({ researchSpeed: 0.12 }),
        },
    ]),
    4: SILICON_ERA_RESEARCH,
};

// Keep the first original projects and their save IDs intact. Introduce the
// unit licenses early enough for the shared automatic researcher to reach them.
export const ERA_STRATEGIC_PLANS = Object.freeze(Object.fromEntries(Object.entries(originalPlans).map(([era, plans]) =>
    [era, Object.freeze([...plans.slice(0, 4), ...listUnitProductionPlans(Number(era)), ...plans.slice(4)])])));

const ERA_STRATEGIC_PLAN_BY_ID = new Map(
    Object.values(ERA_STRATEGIC_PLANS).flat().map((plan) => [plan.id, plan]),
);

export function getEraStrategicPlanById(id) {
    return ERA_STRATEGIC_PLAN_BY_ID.get(id) ?? null;
}

export function getEraStrategicPlans(eraIndex = 0) {
    const idx = resolveEraIndex(eraIndex, 0);
    return ERA_STRATEGIC_PLANS[idx] || [];
}
