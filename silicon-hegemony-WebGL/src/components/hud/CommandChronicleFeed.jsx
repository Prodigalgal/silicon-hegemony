import React, { useState } from 'react';
import { COMMAND_CHRONICLE_FILTERS,selectCommandChronicleRows } from './commandChronicleModel.js';

const LABELS = {
    zh: { all:'全部', economy:'民生与资源', research:'科研', diplomacy:'外交', other:'其他',
        filters:'事件分类',empty:'此类别暂无记录。',watch:'关注',count:(n,total)=>`显示 ${n} / ${total} 条最近事件`,
        elapsed:n=>`仿真开始后 ${n} 秒` },
    en: { all:'All', economy:'Supply & economy', research:'Research', diplomacy:'Diplomacy', other:'Other',
        filters:'Event categories',empty:'No recent events in this category.',watch:'Attention',
        count:(n,total)=>`${n} of ${total} recent events`,elapsed:n=>`${n} seconds since simulation start` },
};

export default function CommandChronicleFeed({ events, language }) {
    const [filter,setFilter]=useState('all');
    const text=LABELS[language==='en'?'en':'zh'];
    const rows=selectCommandChronicleRows(events,filter);
    const total=Array.isArray(events)?events.length:0;
    return <div className="command-chronicle" data-testid="command-chronicle">
        <div className="command-chronicle-filters" role="group" aria-label={text.filters}>
            {COMMAND_CHRONICLE_FILTERS.map(id=><button key={id} type="button"
                data-testid={'chronicle-filter-'+id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{text[id]}</button>)}
        </div>
        <span className="command-chronicle-count">{text.count(rows.length,total)}</span>
        {!rows.length ? <p className="command-chronicle-empty">{text.empty}</p>
            : <ul className="command-chronicle-rows" data-testid="command-chronicle-rows">
                {rows.map(({id,title,detail,group,time,important})=>{
                    const row=<span className="command-chronicle-readable">
                        <strong>{title}</strong>
                        <span className="command-chronicle-subline">
                            <span>{text[group]}{important?' · '+text.watch:''}</span>
                            {time&&<span className="sh-mono" aria-label={text.elapsed(time.seconds)}>{time.text}</span>}
                        </span>
                    </span>;
                    return <li key={id} className="game-event-log-entry command-chronicle-entry">
                        {detail ? <details data-testid="chronicle-event-details">
                            <summary>{row}</summary><p>{detail}</p>
                        </details> : row}
                    </li>;
                })}
            </ul>}
    </div>;
}
