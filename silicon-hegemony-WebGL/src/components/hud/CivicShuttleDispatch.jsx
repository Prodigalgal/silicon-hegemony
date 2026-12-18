import React, { useId, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { civicFacilityAvailability } from '@silicon-hegemony/core/game/civicFacilityAvailability.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import styles from './CivicProductionDispatch.module.css';

const read = (r, en) => (en ? {
    boarding:'Boarding', ready_departure:'Checking route', driving:'En route',
    hold_exit:'Waiting aboard for a safe exit', seeking_exit:'Moving to a safe stop',
    unloading:'Disembarking', completed:r.arrivedAsPlanned?'Arrived':'Disembarked at an alternate stop', service_cancelled:'Cancelled',
} : {
    boarding:'上车中', ready_departure:'检查道路', driving:'行驶中',
    hold_exit:'无安全出口，乘客留座', seeking_exit:'驶往安全停车点',
    unloading:'下车中', completed:r.arrivedAsPlanned?'已到站':'已在备用停靠点下车', service_cancelled:'已取消',
})[r.phase];

export default function CivicShuttleDispatch({ state,site,factionId,isEn }) {
    const uid=useId();
    const dispatch=useDispatch();
    const [receipt,setReceipt]=useState('');
    const [busy,setBusy]=useState(false);
    const enabled=state.pixelSandboxEnabled&&site.kind==='motor_pool'&&site.ownerFactionId===factionId
        &&state.factions?.[factionId]?.isHuman&&state.territories?.[site.regionId]?.owner===factionId;
    const live=useSelector(store=>enabled?store.game?.game:null);
    if(!enabled)return null;
    const liveState=live??state;
    const available=liveState.worldSites?.byId?.[site.id]??site;
    const active=civicFacilityAvailability(available,{requireHp:true})==='operational';
    const destinations=Object.values(liveState.worldSites?.byId??{}).filter(s=>s.kind==='motor_pool'
        &&s.ownerFactionId===factionId&&liveState.territories?.[s.regionId]?.owner===factionId
        &&s.regionId!==site.regionId&&civicFacilityAvailability(s,{requireHp:true})==='operational');
    const services=(liveState.battlefieldSummary?.civicShuttles??[]).filter(c=>c.factionId===factionId
        &&(c.originId===site.id||c.destinationId===site.id)).slice(0,4);
    const regions=liveState.campaignMap?.regionsById??{};
    async function send(event){
        event.preventDefault();
        if(busy||!active)return;
        const fields=new FormData(event.currentTarget);
        const destination=fields.get('destination');
        if(!destinations.some(s=>s.id===destination))return;
        setBusy(true);
        try {
            await import('@silicon-hegemony/core/game/battlefield/logistics/civicRoadShuttle.js');
            const requestId=globalThis.crypto?.randomUUID?.()??'shuttle-'+Date.now()+'-'+Math.random().toString(36).slice(2);
            const action={type:ACTION_TYPES.SANDBOX_CIVIC_SHUTTLE,origin_site_id:site.id,destination_site_id:destination,
                requestId,withAssistant:fields.has('companion')};
            const result=await dispatch(submitPlayerOperations({factionId,actions:[action]}));
            const feedback=result?.payload?.playerOperationFeedback;
            setReceipt(feedback?.accepted?(isEn?'Shuttle arranged. Check boarding below.':'已安排接驳，下方可查看上车状态。')
                :(feedback?.rejectedReasons?.[0]??(isEn?'No shuttle was arranged.':'未安排接驳。')));
        } catch {
            setReceipt(isEn?'Shuttle service is unavailable.':'居民接驳暂不可用。');
        } finally {setBusy(false);}
    }
    return <section className={styles.section} data-testid="civic-shuttle-dispatch">
        <h3 id={uid+'title'} className={styles.heading}>{isEn?'Resident shuttle':'居民接驳'}</h3>
        {!active || !destinations.length
            ? <p className={styles.copy}>{isEn?'Two operational stops in different regions are required.':'需要两个位于不同地区、可正常使用的停车场。'}</p>
            : <form aria-labelledby={uid+'title'} method="post" onSubmit={send}>
                <p id={uid+'help'} className={styles.copy}>{isEn
                    ?'Requires a dry road and safe stops. Motorized service spends one fuel only when it departs.'
                    :'两端须能安全上下车，途中须有可走的干燥道路。动力车实际发车时才扣 1 燃料。'}</p>
                <div className={styles.actions}>
                    <label htmlFor={uid+'dest'}>{isEn?'Destination (required)':'目的地（必选）'}</label>
                    <select id={uid+'dest'} name="destination" defaultValue="" required aria-describedby={uid+'help'}>
                        <option value="" disabled>{isEn?'Choose a stop':'选择停车场'}</option>
                        {destinations.map(s=><option value={s.id} key={s.id}>{s.name??regions[s.regionId]?.name??s.regionId}</option>)}
                    </select>
                </div>
                <p className={styles.copy}><input id={uid+'escort'} type="checkbox" name="companion" />{' '}
                    <label htmlFor={uid+'escort'}>{isEn?'One rider using a walking aid, with a companion':'一名使用行走辅具的乘客及一名陪同者'}</label></p>
                <button type="submit" className="game-site-inspector-link" disabled={busy} data-testid="civic-shuttle-send">
                    {isEn?'Arrange shuttle':'安排接驳'}
                </button>
            </form>}
        <p role="status" className={styles.copy} data-testid="civic-shuttle-receipt">{receipt}</p>
        {services.length>0&&<ul className={styles.lines} data-testid="civic-shuttle-services">
            {services.map(r=><li key={r.id} data-phase={r.phase}>{read(r,isEn)} · {r.count} {isEn?'riders':'人'}</li>)}
        </ul>}
    </section>;
}