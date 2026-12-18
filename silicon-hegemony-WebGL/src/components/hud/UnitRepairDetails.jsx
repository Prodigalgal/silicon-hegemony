import React from 'react';

const PHASES = {
    awaiting: ['等待维修工', 'Waiting for technician'], approach: ['维修工赶赴现场', 'Technician approaching'],
    evaluate: ['检查战损', 'Assessing damage'], field: ['现场抢修', 'Field repair'], recovery: ['等待救援车', 'Waiting for recovery vehicle'],
    clear: ['维修完成，人员让开', 'Repair complete; technician clearing'],
    tow: ['拖回维修站', 'Under tow'], workshop: ['维修站检查备件', 'Awaiting workshop parts'], overhaul: ['维修站大修中', 'Overhaul in progress'],
};

export default function UnitRepairDetails({ snapshot, isEn, canOrder, onVehicleRepair }) {
    const { repair, repairTechnician, alive, unitUid } = snapshot;
    if (!alive || (!repairTechnician && (!repair || repair.damagePct < 3))) return null;
    const phase = PHASES[repair?.phase ?? repairTechnician?.phase]?.[isEn ? 1 : 0];
    return (
        <section aria-label={isEn ? 'Ground repair status' : '维修状态'} style={{ display: 'grid', gap: 5, padding: '6px 8px', color: '#cbd5e1', fontSize: 11 }}>
            {repair && <span>{repair.drivePct ? (isEn ? 'Drive performance' : '机动性能') : (isEn ? 'Immobilized' : '失去行驶能力')}{repair.drivePct > 0 ? ` ${repair.drivePct}%` : ''}</span>}
            {phase && <span>{phase}</span>}
            {repairTechnician && <span>{isEn ? 'Field repair kits' : '抢修备件'} {repairTechnician.kits}</span>}
            {canOrder && repair && !repair.phase && !snapshot.embarked && (
                <button type="button" onClick={() => onVehicleRepair?.(unitUid)}>{isEn ? 'Request repairs' : '呼叫维修'}</button>
            )}
        </section>
    );
}
