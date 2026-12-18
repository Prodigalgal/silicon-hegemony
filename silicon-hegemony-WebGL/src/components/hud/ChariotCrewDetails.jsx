import React from 'react';

const phaseText = {
    vacant: ['空缺', 'Vacant'], approach: ['前往车尾', 'Approaching'], stowing: ['收好装备', 'Stowing gear'],
    mounting: ['登车中', 'Boarding'], seated: ['已就位', 'Ready'], dismounting: ['下车中', 'Climbing down'],
    unpacking: ['取回装备', 'Retrieving gear'], clearing: ['让开踏板', 'Stepping aside'],
};
const statusText = {
    parked: ['已停放 · 等待召集', 'Parked · awaiting muster'], braking: ['正在停车', 'Stopping'],
    waiting: ['等待可替班的人员', 'Waiting for relief'], incoming: ['替班者正在赶来', 'Relief approaching'],
    blocked: ['车尾受阻 · 等待通行', 'Rear blocked · waiting for space'], leaving: ['乘员正在离车', 'Dismounting'],
};
const button = { border: '1px solid #947949', background: '#252b31', borderRadius: 4, color: '#f8d38c',
    padding: '4px 8px', cursor: 'pointer', fontSize: 11, whiteSpace: 'nowrap' };

export default function ChariotCrewDetails({ snapshot, isEn, onOrder }) {
    const { crew, unitUid, alive } = snapshot;
    const status = crew.deckStatus;
    const lang = isEn ? 1 : 0;
    const command = alive && onOrder && !snapshot.embarked && !snapshot.repair?.phase;
    const resume = status !== 'active';
    const label = !resume ? ['停车下车', 'Park and dismount'] : status === 'parked'
        ? ['召集乘员', 'Muster crew'] : ['取消', 'Cancel'];
    return (
        <section aria-label={isEn ? 'Chariot crew' : '战车乘员'} style={{ display: 'grid', gap: 6, fontSize: 11, color: '#cbd5e1' }}>
            {crew.stations.map((s, i) => (
                <div key={s.job} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ color: '#e2e8f0' }}>{i ? (isEn ? 'Rider' : '乘员') : (isEn ? 'Driver' : '驭手')}</span>
                    {s.uid != null && <span style={{ overflowWrap: 'anywhere' }}>{s.name || '#' + s.uid}</span>}
                    <span style={{ color: s.ready ? '#5eead4' : '#fbbf24' }}>{phaseText[s.phase]?.[lang]}</span>
                    {s.fatigue != null && <span>{isEn ? 'Fatigue' : '疲劳'} {s.fatigue}%</span>}
                    {command && s.ready && !resume && <button type="button" style={{ ...button, marginLeft: 'auto' }}
                        onClick={() => onOrder(unitUid, 'relieve', s.uid)}>{isEn ? 'Relieve' : '换班'}</button>}
                </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {statusText[status] && <span>{statusText[status][lang]}</span>}
                {command && status !== 'leaving' && <button type="button" style={{ ...button, marginLeft: 'auto' }}
                    onClick={() => onOrder(unitUid, resume ? 'resume' : 'park')}>{label[lang]}</button>}
            </div>
        </section>
    );
}
