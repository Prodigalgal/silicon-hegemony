import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { civicFreightLedger, civicFreightSchematic } from './civicFreightLedger.js';
import styles from './CivicFreightLedger.module.css';

const descriptions={
    awaiting_second_stop:['第二站待执行','Second stop pending'], returning_cargo:['正在返仓','Returning to a warehouse'],
    unloading_return_cargo:['返仓卸货中（尚未入库）','Unloading at the return warehouse (not in stock yet)'],
    waiting_for_recovery:['等待安排返仓','Waiting for a return route'], waiting_warehouse_capacity:['等待仓容','Waiting for warehouse capacity'],
    awaiting_transport_fuel:['等待燃料','Waiting for fuel'], awaiting_pickup:['等待装货','Awaiting pickup'],
    loading:['装货中','Loading'], unloading:['卸货中','Unloading'], settling:['等待确认入库','Awaiting inventory confirmation'],
    waiting:['等待通行','Waiting to proceed'], in_transit:['运输中','In transit'],
    delivered:['已实收','Received'], partially_delivered:['部分实收','Partially received'],
    returned:['货物已返仓','Returned to warehouse'], failed:['未交付','Not delivered'],
};
const reasons={
    destination_full:['目的仓无可用空间','Destination warehouse has no space'],
    destination_unavailable:['目的仓已无法接收','Destination warehouse is no longer usable'],
    civic_circuit_stop_unavailable:['下一站无法接收或无法到达','The next stop is unavailable or cannot be reached'],
    route_blocked:['运输路径不可通行','The route is blocked'],
    return_route_unavailable:['无法找到可达且能收货的返仓','No reachable return warehouse can take the cargo'],
    roadbed_removed:['运输路段已不可通行','The roadbed is no longer usable'],
    objective_cancelled:['关联民用目标已撤销','The related civilian objective was cancelled'],
    pickup_route_stalled:['前往出发仓的车辆无法继续通行','The vehicle stalled on its way to the pickup warehouse'],
    pickup_route_blocked:['前往出发仓的路径受阻','The route to the pickup warehouse is blocked'],
    origin_unavailable:['原出发仓不可用','The original warehouse is unavailable'],
    construction_changed:['原施工交付点已变更','The original construction delivery point changed'],
    waiting_civic_transport_fuel:['缺少路运燃料','Road transport is short of fuel'],
    civic_circuit_reallocated:['下一站货量进入实际返仓结算','The remaining stop cargo is accounted for in the actual return'],
};
const modes={road:['公路','Road'],air:['航空','Air'],rail:['铁路','Rail'],sea:['水路','Water']};

export default function CivicFreightLedger({state,site,factionId,isEn,resourceLabel,onInspectSite,route,onRoute}) {
    const online=useSelector(store=>Boolean(store.room?.isOnline));
    const [,setPulse]=useState(0);
    const eligible = !online && state?.pixelSandboxEnabled && site?.ownerFactionId===factionId
        && state.territories?.[site.regionId]?.owner===factionId;
    useEffect(()=>{
        if(!eligible) return;
        // The renderer replica carries individual readiness/ETA updates between HUD snapshots.
        const timer = window.setInterval(()=>setPulse(n=>n+1),800);
        return ()=>window.clearInterval(timer);
    },[eligible]);
    const sim=eligible ? getBattlefieldSimulation(state.battlefieldSessionId) : null;
    const model = eligible ? civicFreightLedger(sim,state,factionId,site.regionId) : [];
    const focused = route && model.find(row => row.id===route.id);
    const focusUpdate = focused ? civicFreightSchematic(focused,state,factionId) : null;
    const nextKey = focusUpdate ? [focusUpdate.id,focusUpdate.from,focusUpdate.to,focusUpdate.waiting,focusUpdate.returned].join('|') : '';
    const currentKey = route ? [route.id,route.from,route.to,route.waiting,route.returned].join('|') : '';
    useEffect(()=>{
        // Never leave the old target link displayed after waiting/return/reassignment changes.
        if (currentKey!==nextKey) onRoute?.(focusUpdate);
    },[currentKey,nextKey,focusUpdate,onRoute]);
    if (!eligible) return null;
    const lang=isEn?1:0;
    const copy=(zh,en)=>isEn?en:zh;
    const endpoint=(id,territoryId,fallback)=>{
        const depot=state.worldSites?.byId?.[id];
        const region=state.territories?.[territoryId];
        const name=(isEn?depot?.enName:depot?.name)??depot?.name??(isEn?region?.en_name:region?.name)??region?.name??fallback;
        if (!id || id===site.id || !onInspectSite) return name;
        return <button type="button" className={styles.endpoint} onClick={()=>onInspectSite(id)}>{name}</button>;
    };
    const qty=new Intl.NumberFormat(isEn?'en':'zh',{maximumFractionDigits:3});
    const vector=(label,value,testId)=><div data-testid={testId}><dt>{label}</dt>
        <dd>{Object.entries(value).map(([key,amount])=>qty.format(amount)+' '+resourceLabel(key)).join(copy('、',', ')) || '0'}</dd></div>;
    return <details open={model.length>0 || undefined} className={'game-site-inspector-disclosure '+styles.details}
        data-testid="civic-freight-ledger">
        <summary>{copy('民用货运与交付回执','Civilian freight and receipts')}{model.length ? ' · '+model.length : ''}</summary>
        <p className={styles.note}>{copy('在途与计划货量不计入库存。地图连线只示意仓站关系，不是导航路线。',
            'Scheduled and in-transit cargo is not stock. Map lines show warehouse links, not navigation routes.')}</p>
        {!model.length ? <p>{copy('当前没有相关民用运输回执。','No civilian freight receipts here yet.')}</p>
            : <ol className={styles.list}>{model.map(row=>{
                const schematic=civicFreightSchematic(row,state,factionId);
                const reason=Object.hasOwn(reasons,row.reason) ? reasons[row.reason][lang] : null;
                return <li key={row.id} className={styles.row} data-testid="civic-freight-leg"
                    data-convoy={row.convoyId} data-leg={row.leg+1} data-status={row.status}>
                    <strong>{copy('车辆 #','Vehicle #')}{row.convoyId} · {copy('第 ','Leg ')}{row.leg+1}{isEn?'':' 段'}
                        {' · '}{modes[row.mode][lang]} {' · '}{descriptions[row.status]?.[lang]??copy('无结算说明','No detail recorded')}</strong>
                    <dl>
                        <div><dt>{copy('出发仓','Source warehouse')}</dt><dd>{endpoint(row.originSiteId,row.originTerritory,copy('未记录','Not recorded'))}</dd></div>
                        <div><dt>{copy('计划接收点','Intended receiving point')}</dt><dd>{endpoint(row.targetSiteId,row.targetTerritory,copy('不可显示','Not available'))}</dd></div>
                        {row.returnTerritory && <div><dt>{row.terminal?copy('实际返仓','Actual return warehouse'):copy('拟返仓','Planned return warehouse')}</dt>
                            <dd>{endpoint(row.returnSiteId,row.returnTerritory,copy('未记录','Not recorded'))}</dd></div>}
                        {row.terminal ? <>
                            {vector(copy('实收入库','Received into stock'),row.delivered,'freight-delivered')}
                            {vector(copy('实际返库','Credited back'),row.returned,'freight-returned')}
                            {vector(copy('未回收','Unrecovered'),row.lost,'freight-lost')}
                        </> : vector(copy('本段清单（未入库）','Leg manifest (not in stock)'),row.cargo,'freight-manifest')}
                        {reason && <div><dt>{copy('受阻原因','Reason')}</dt><dd>{reason}</dd></div>}
                        {row.replans > 0 && <div><dt>{copy('已重新规划','Route replans')}</dt><dd>{row.replans}</dd></div>}
                        {Number.isFinite(row.etaSec) && <div><dt>{copy('预计到达','Estimated arrival')}</dt><dd>{row.etaSec} {copy('秒','s')}</dd></div>}
                    </dl>
                    {schematic && onRoute && <button type="button" className="game-site-inspector-link"
                        data-testid="civic-freight-map-link" aria-pressed={route?.id===row.id}
                        onClick={()=>onRoute(route?.id===row.id?null:schematic)}>{copy('地图仓站连线','Warehouse link on map')}</button>}
                </li>;
            })}</ol>}
    </details>;
}
