import React from 'react';
import { civicTradeClock,civicTradeTimeline } from './civicTradeTimeline.js';
import styles from './CivicTradeTimeline.module.css';

const label={
    active:['进行中','Ongoing'], withdrawn:['已撤回','Withdrawn'], expired:['已到期','Expired'],
};
const reasons={
    player_paused:['发起方暂停了协定收益','The issuing faction paused treaty income'],
    player_withdrew:['发起方提前撤回暂停','The issuing faction withdrew the pause'],
    duration_elapsed:['按模拟时限自动结束','The pause expired on the simulation clock'],
    agreement_unavailable:['原贸易协定已不可用','The original trade agreement is no longer available'],
};
const prefix=(isEn,zh,en)=>isEn?en:zh;

function SimTime({ms}) {
    return <time dateTime={'PT'+ms/1000+'S'}>{civicTradeClock(ms)}</time>;
}

export default function CivicTradeTimeline({policy,viewerId,peerId,factions,isEn}) {
    const rows=civicTradeTimeline(policy,viewerId,peerId);
    const copy=(zh,en)=>prefix(isEn,zh,en);
    return <details className={styles.timeline} data-testid="civic-trade-timeline">
        <summary>{copy('民用贸易目标记录','Civilian trade objective history')}{rows.length?' · '+rows.length:''}</summary>
        <p>{copy('暂停仅影响双边贸易收益，不会改变协定状态、民用货运、救护或库存。',
            'A pause affects treaty income only. It does not change agreement status, civilian freight, relief or stock.')}</p>
        <p className={styles.caption}>{copy('时间均为局内模拟时间（分:秒）。','Times are simulation minutes and seconds.')}</p>
        {rows.length===0
            ? <p data-testid="civic-trade-history-empty">{copy('暂无已记录目标。','No recorded objectives yet.')}</p>
            : <ol className={styles.rows}>{rows.map(row=>{
                const issuer=factions?.[row.issuerFactionId]?.name ?? copy('发起方','Issuing faction');
                const target=factions?.[row.targetFactionId]?.name ?? copy('对方','Other faction');
                const reason=Object.hasOwn(reasons,row.reason) ? reasons[row.reason][isEn?1:0] : null;
                return <li key={row.id} data-testid="civic-trade-history-row" data-status={row.status}
                    data-began={row.startedAtMs} data-intended-end={row.intendedEndAtMs} data-ended={row.endedAtMs??undefined}>
                    <strong>{label[row.status][isEn?1:0]}</strong>
                    <div>{issuer} {copy('对','with')} {target}</div>
                    <dl>
                        <div><dt>{copy('开始','Started')}</dt><dd><SimTime ms={row.startedAtMs}/></dd></div>
                        <div><dt>{copy('原定到期','Scheduled end')}</dt><dd><SimTime ms={row.intendedEndAtMs}/></dd></div>
                        {row.endedAtMs!=null && <div><dt>{copy('实际结束','Actual end')}</dt>
                            <dd><SimTime ms={row.endedAtMs}/></dd></div>}
                        {reason && <div><dt>{copy('原因','Reason')}</dt><dd>{reason}</dd></div>}
                    </dl>
                </li>;
            })}</ol>}
    </details>;
}
