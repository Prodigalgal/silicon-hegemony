import React, { useId, useMemo } from 'react';
import { useSelector } from 'react-redux';
import { RESOURCE_PROFILES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { SITE_KIND_LABELS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { formatCivicSimTime, selectLocalCivicReviews } from './localCivicReviewPresentation.js';
import styles from './LocalCivicReviews.module.css';

const actions = {
    research:['研究','Research'], restore_settlement:['恢复城镇供给','Restore town supplies'],
    stockpile_target:['补充区域库存','Replenish regional stock'], production_target:['调整民用产量','Adjust civilian output'],
    build_structures:['增建民用设施','Build civilian facilities'], none:['未新增项目','No project added'],
};
const reasons = {
    food_supply:['该城镇需要补充口粮','The town needs more food'],
    stock_shortage:['区域库存不足','Regional stock is insufficient'],
    restoring_clinic:['需要恢复城镇诊所','The town needs to restore clinic capacity'],
    housing_pressure:['城镇有住房缺口','The town needs more housing'],
    grid_gap:['现有供电不足以覆盖区域缺口','Existing supply cannot cover the regional power gap'],
    civic_capacity:['需要增加民用设施产能','More civilian facility capacity is needed'],
    production_shortage:['本地产量不足','Local production is insufficient'],
    research_progression:['继续推进有前置条件的民用研究','Continue the available civilian research progression'],
    no_new_goal:['这一轮没有新增民用目标','No new civic objective was selected this cycle'],
    civil_services_shortage:['城镇粮食或药品短缺','Town food or medicine is scarce'],
    civil_crisis_stability:['民用危机影响本方城镇','A civilian crisis is straining its towns'],
    power_shortage:['电力供应不足','Power supply is insufficient'],
    freight_shortage:['运输相关物资不足','Freight-related resources are scarce'],
    digital_industry_shortage:['芯片或算力供给不足','Chips or compute are scarce'],
    digital_research_prerequisite:['缓解算力瓶颈前须先完成前置研究','A prerequisite must be researched before addressing the compute bottleneck'],
    freight_research_prerequisite:['改善物流前须先完成前置研究','A prerequisite must be researched before improving logistics'],
};
const blockers = {
    not_admitted:['权威规则未批准此次提交','The simulation did not admit this request'],
    research_in_progress:['已有项目在研究','Another project is in progress'],
    missing_prerequisites:['研究前置尚未完成','Research prerequisites are incomplete'],
    completed:['该研究已完成','The research is already complete'],
    waiting_stockpile:['等待生产或补给入库','Waiting for production or delivery'],
    waiting_construction_funds:['等待可用资金','Waiting for available funds'],
    waiting_construction_materials:['等待施工物资或运输','Waiting for construction supplies or freight'],
    waiting_workers:['等待工人到场','Waiting for workers'],
    waiting_building_research:['施工所需科研尚未完成','Waiting for required research'],
    waiting_building_era:['当前时代未解锁该设施','Waiting for the required era'],
    no_construction_site:['没有符合条件的施工点','No eligible construction site'],
    waiting_civic_transport_fuel:['出发仓缺少运货燃料','The source depot lacks freight fuel'],
    no_available_stock_or_capacity:['缺少可调库存或仓容','No eligible stock or warehouse capacity'],
};
const statuses = {
    accepted:['已接受','Accepted'], deferred:['已延后','Deferred'], rejected:['未获批准','Not approved'],
    pending:['等待准入','Awaiting admission'], not_selected:['未新增项目','No project added'],
};
const lookup = (map,key,language) => Object.hasOwn(map,key) ? map[key][language] : null;

export default function LocalCivicReviews({ t, isEn }) {
    const uid=useId();
    const online=useSelector(s=>Boolean(s.room?.isOnline));
    const pixelSandbox=useSelector(s=>Boolean(s.game?.game?.pixelSandboxEnabled));
    const factions=useSelector(s=>s.game?.game?.factions);
    const records=useSelector(s=>s.game?.game?.aiDecisionRecords);
    const rows=useMemo(()=>selectLocalCivicReviews({online,pixelSandbox,factions,records}),[online,pixelSandbox,factions,records]);
    if (online || !pixelSandbox) return null;
    const language=isEn?1:0;
    const copy=(zh,en)=>isEn?en:zh;
    return <section aria-labelledby={uid} className={styles.section} data-testid="local-civic-reviews">
        <h3 id={uid}>{copy('本地民生决策','Local civic decisions')}</h3>
        <p>{copy('仅显示本地规则已记录的近期民用决策。接受目标不表示已经完成。','Shows recent civic decisions recorded by local rules. Acceptance does not mean the work is complete.')}</p>
        {rows.length ? <ol className={styles.records}>{rows.map(row=>{
            const resourceKey=RESOURCE_PROFILES[row.resourceType]?.labelKey;
            const site=SITE_KIND_LABELS[row.siteKind];
            const subject=row.technologyId ? t('technology.'+row.technologyId+'.name')
                : resourceKey ? t(resourceKey) : site ? site[isEn?'en':'zh'] : '';
            const reason=lookup(reasons,row.reasonCode,language);
            const blocked=lookup(blockers,row.blockedReasonCode,language);
            return <li key={row.id} data-testid="civic-review-item" data-kind={row.kind} data-status={lookup(statuses,row.status,language)?row.status:undefined}>
                <div className={styles.at}>{row.factionName} · {copy('模拟时间','Sim time')} {formatCivicSimTime(row.createdAtMs)}</div>
                <strong>{actions[row.kind][language]}{subject ? ': '+subject : ''}</strong>
                <dl>
                    <div><dt>{copy('处理结果','Decision status')}</dt>
                        <dd>{lookup(statuses,row.status,language) ?? copy('未记录结果','No status recorded')}</dd></div>
                    <div><dt>{copy('原因','Reason')}</dt>
                        <dd>{reason ?? copy('未记录具体原因','No specific reason recorded')}</dd></div>
                    {blocked && <div><dt>{copy('受阻条件','Blocked by')}</dt><dd>{blocked}</dd></div>}
                    {row.nextReviewAtMs!==null && <div>
                        <dt>{copy('下次复核（模拟时间）','Next review (sim time)')}</dt><dd>{formatCivicSimTime(row.nextReviewAtMs)}</dd>
                    </div>}
                </dl>
            </li>;
        })}</ol> : <p data-testid="local-civic-reviews-empty">{copy('暂无可显示的民用决策。旧记录可能没有这类说明。','No civic decisions to show yet. Older records may not include these details.')}</p>}
    </section>;
}
