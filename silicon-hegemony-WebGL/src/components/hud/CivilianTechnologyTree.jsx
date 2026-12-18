import React, { useId, useEffect, useMemo, useRef, useState } from 'react';
import { TECHNOLOGY_DOMAINS as D } from '@silicon-hegemony/core/game/technologyCatalog.js';
import { CIVILIAN_TECH_EFFECTS } from '@silicon-hegemony/core/game/civilianTechnologyEffects.js';
import { civicResearchStatus, describeCivicResearchGraph } from './civilianResearchGraph.js';
import styles from './CivilianTechnologyTree.module.css';
import { civicPrerequisiteLabel } from './civicPrerequisiteLabels.js';

const branches = [[D.CIVILIAN_CITY,'民生城镇','Civic services'],[D.INDUSTRY_LOGISTICS,'工业与物流','Industry & logistics'],
    [D.COMPUTE_AI,'算力与研发','Computing & research'],[D.DIPLOMACY_GOVERNANCE,'外交与治理','Diplomacy & governance']];

const labels = {
    civilian_stability:['民生稳定','Civilian stability'], food_production:['粮食生产','Food output'],
    medicine_production:['药品生产','Medicine output'], medicine_demand:['药品需求','Medicine demand'],
    regional_power_exchange:['可进行区域电力交换','Enables regional power exchange'],
    power_production:['发电','Power output'], materials_production:['工业材料生产','Industrial material output'],
    fuel_production:['燃料生产','Fuel output'], civilian_freight_travel_fuel:['本方已付油款民用货车的行驶耗油','Travel fuel for paid domestic civilian freight'],
    research_output:['科研产出','Research output'], chip_production:['芯片生产','Chip output'], compute_production:['算力生产','Compute output'],
    civilian_food_medicine_crisis_penalty:['指定危机对本方粮食供需和药品生产的负面影响','Eligible crisis penalties to domestic food supply and demand and medicine output'],
};
const behavior = {
    modular_city_services: ['改善民用工序效率。','Improves civilian work efficiency.'],
    smart_grid: ['启用可达的区域电网；外送仍受连接和余量限制。','Enables connected regional grids; exports still need a connection and spare output.'],
    automated_logistics: ['民用物流仍需要可用车辆、燃料和可达路线。','Civilian freight still needs vehicles, fuel and a reachable route.'],
    ai_command_assist: ['改善民用科研产出，不会替玩家自动选择项目。','Improves civilian research output without choosing a project for the player.'],
    semiconductor_fabrication: ['提高已有算力中心的芯片与算力产出；断电或缺料仍会停产。','Raises chip and compute output at eligible data centers; outages or missing inputs still curtail production.'],
    crisis_diplomacy: ['增强城镇稳定性；不会自动结束当前危机。','Improves civic stability without automatically ending the current crisis.'],
};
const risks = {
    automation_overreach:['自动化仍需复核','Automation still needs oversight'],
    supply_chain_target:['依赖能兑现的电力和原料供应','Requires delivered power and materials'],
    cyber_grid_dependency:['依赖区域电网连通和可用发电量','Depends on a connected grid and actual power generation'],
    power_dependency:['依赖稳定的电力','Requires a reliable power supply'],
};

export default function CivilianTechnologyTree({ catalog, researching, submitting, isEn, t, onStart }) {
    const [domain,setDomain] = useState('all');
    const [selected,setSelected] = useState(null);
    const [requestedFocus,setRequestedFocus] = useState(null);
    const buttons = useRef(new Map());
    const uid = useId();
    const {nodes,byId,nextById} = useMemo(() => describeCivicResearchGraph(catalog),[catalog]);
    const currentId = researching?.id ?? nodes.find(node => node.researching)?.id;
    const current = byId.get(currentId);
    const name = id => byId.has(id) ? t(byId.get(id).nameKey) : (isEn ? 'Unavailable prerequisite' : '当前目录外的前置');
    const statusLabel = {
        completed:isEn?'Completed':'已完成', researching:isEn?'Researching':'研究中',
        available:isEn?'Ready to research':'可研究', locked:isEn?'Prerequisite required':'前置未完成',
        waiting:isEn?'Waiting for the current project':'等待当前项目',
        paused:isEn?'Paused until facilities operate':'等待设施恢复',
    };
    const copy = (zh,en) => isEn?en:zh;
    const choose = (id,targetDomain) => {
        if (!byId.has(id)) return;
        if (domain !== 'all' && domain !== targetDomain) setDomain(targetDomain);
        setSelected(id);
        setRequestedFocus(id);
    };
    useEffect(() => {
        if (!requestedFocus) return;
        buttons.current.get(requestedFocus)?.focus();
        setRequestedFocus(null);
    },[requestedFocus]);
    const percent = info => Math.max(0,Math.min(100,Math.floor(Number(info?.progressPercent)||0)));
    const edge = (id, type) => {
        const known = byId.get(id);
        const label = name(id);
        return known ? <button type="button" className={styles.edge} data-testid={'civil-tech-'+type+'-'+id}
            onClick={() => choose(id,known.domain)}>{label}</button> : <span>{label}</span>;
    };
    return <section aria-labelledby={uid+'-heading'} data-testid="civilian-technology-tree" className={styles.graph}
        onKeyDown={event => { if (event.key === 'Tab' || (event.key === ' ' && event.target.closest?.('button,summary'))) event.stopPropagation(); }}>
        <header className={styles.header}>
            <h3 id={uid+'-heading'}>{copy('民生科技树','Civilian technology tree')}</h3>
            <span>{nodes.filter(node=>node.completed).length} / {nodes.length} {copy('已完成','completed')}</span>
        </header>
        <p className={styles.description}>{copy('按领域与阶层查看依赖。一次只能推进一个研究项目。','Follow dependencies by branch and tier. One project can run at a time.')}</p>
        <div className={styles.current} data-testid="civil-tech-current">
            {current ? <>
                <button className={styles.edge} type="button" onClick={() => choose(current.id,current.domain)}>
                    {copy('当前项目：','Current project: ')}{name(current.id)}
                </button>
                <progress data-testid="civil-tech-progress" value={percent(researching??current)} max={100}
                    aria-label={copy('当前研究进度：','Current research progress: ')+name(current.id)} />
                <span>{percent(researching??current)}%</span>
                {current.missingFacilities?.length > 0 && <span role="status">
                    {statusLabel.paused} · {current.missingFacilities.map(row => civicPrerequisiteLabel(row, isEn)).join(copy('；', '; '))}
                </span>}
            </> : <span>{currentId ? copy('另有研究正在进行。','Another project is running.')
                : copy('当前没有研究项目。','No active project.')}</span>}
        </div>
        <div className={styles.filters} role="group" aria-label={copy('按科技域筛选','Filter research branch')}>
            {[['all','全部','All'],...branches].map(([id,zh,en]) => <button key={id} type="button" aria-pressed={domain===id}
                onClick={() => {setDomain(id);setSelected(null);}}>{copy(zh,en)}</button>)}
        </div>
        {branches.filter(([id])=>domain==='all'||domain===id).map(([id,zh,en]) => {
            const sector = nodes.filter(node=>node.domain===id);
            if (!sector.length) return null;
            return <div key={id} className={styles.branch}>
                <h4>{copy(zh,en)}</h4>
                {[...new Set(sector.map(node => node.tier))].map(tier => <div key={tier} className={styles.tier}>
                    <span className={styles.tierBadge}>T{tier}</span>
                    <ul className={styles.nodes}>{sector.filter(node=>node.tier===tier).map(node => {
                        const state = civicResearchStatus(node,currentId);
                        const detailId = uid+'-'+node.id;
                        const open = selected===node.id;
                        const next = nextById.get(node.id);
                        return <li key={node.id} className={styles.node} data-status={state}>
                            {(node.prerequisites??[]).length > 0 && <div className={styles.dependency}>
                                <span aria-hidden="true">↳</span><span>{copy('前置','Requires')}</span>
                                {node.prerequisites.map(id => <React.Fragment key={id}>{edge(id,'from')}</React.Fragment>)}
                            </div>}
                            <button ref={element => { if (element) buttons.current.set(node.id,element); else buttons.current.delete(node.id); }}
                                type="button" className={styles.nodeButton} aria-expanded={open} aria-controls={detailId}
                                data-testid={'civil-tech-'+node.id} onClick={() => setSelected(open ? null : node.id)}>
                                <strong>{name(node.id)}</strong><span>{statusLabel[state]}</span>
                            </button>
                            <div id={detailId} hidden={!open}>
                                {open && <div data-testid="civil-tech-detail" className={styles.detail}>
                                    <p>{t(node.descriptionKey)}</p>
                                    <p>{copy('研究点需求：','Research points required: ')}<strong>{node.cost}</strong></p>
                                    {state==='locked' && node.missingPrerequisites?.length > 0 && <p data-testid="civil-tech-lock">{copy('尚未完成：','Still required: ')}
                                        {(node.missingPrerequisites??[]).map(name).join(copy('、',', '))}</p>}
                                    {node.missingFacilities?.length > 0 && <p data-testid="civic-tech-facilities">
                                        {node.missingFacilities.map(row => civicPrerequisiteLabel(row, isEn)).join(copy('；', '; '))}
                                    </p>}
                                    {state==='waiting' && <p data-testid="civil-tech-waiting">{copy('不能并行研究；先完成当前项目：','Finish the current project first: ')}
                                        {current ? edge(current.id,'active') : copy('其他研究','another project')}</p>}
                                    {behavior[node.id] && <p>{behavior[node.id][isEn?1:0]}</p>}
                                    {(CIVILIAN_TECH_EFFECTS[node.id]?.length ?? 0) > 0 &&
                                        <ul className={styles.effects} data-testid="civil-tech-effects">
                                            {CIVILIAN_TECH_EFFECTS[node.id].map(({key,value}) => labels[key]
                                                ? <li key={key}>{labels[key][isEn?1:0]}
                                                    {Number.isFinite(value) && ' '+(value>0?'+':'')+Math.round(value*100)+'%'}</li>
                                                : null)}
                                        </ul>}
                                    {(node.risks??[]).filter(risk=>risks[risk]).map(risk =>
                                        <p key={risk} className={styles.note}>{copy('限制：','Constraint: ')}{risks[risk][isEn?1:0]}</p>)}
                                    {next?.length > 0 && <p className={styles.dependencies}>{copy('后续方向：','Leads to: ')}
                                        {next.map(id => <React.Fragment key={id}>{edge(id,'to')}</React.Fragment>)}</p>}
                                    {state==='completed' && <p>{copy('已完成；适用的效果已生效。','Completed; applicable effects are active.')}</p>}
                                    {state==='available' && <button className={styles.start} type="button" disabled={submitting}
                                        onClick={() => onStart(node.id,name(node.id))}>{submitting?copy('正在提交…','Submitting…')
                                        :copy('开始研究','Start research')}</button>}
                                </div>}
                            </div>
                        </li>;
                    })}</ul>
                </div>)}
            </div>;
        })}
    </section>;
}
