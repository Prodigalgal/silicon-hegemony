import React from 'react';
import { LIMB_INJURY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { autonomyLabel } from './autonomyGoalText.js';

const RESPONDER_STATUS = { approach: 'medic_approaching', treat: 'rescue_patient', assemble: 'assist_rescue',
    lift: 'assist_rescue', carry: 'evacuating', lower: 'assist_rescue', admission: 'rescue_patient',
    assisting: 'assist_rescue', resupply: 'restock_medic', road_evacuate: 'vehicle_evacuation' };

const recovery = {
    assisted: ['需要协助移动；未分派体力工作', 'Needs mobility assistance; no new manual work'],
    mobility_aid: ['使用辅助器具步行，可做轻便工作', 'Walks with a mobility aid; available for light duty'],
    restricted_handling: ['可独立移动，可做不需搬运的工作', 'Walks independently; can do work without hauling'],
};

const limbs = [
    [LIMB_INJURY.LEFT_ARM, '左臂', 'left arm'], [LIMB_INJURY.RIGHT_ARM, '右臂', 'right arm'],
    [LIMB_INJURY.LEFT_LEG, '左腿', 'left leg'], [LIMB_INJURY.RIGHT_LEG, '右腿', 'right leg'],
];

export default function UnitMedicalDetails({ snapshot, isEn, canOrder, canViewTriage = canOrder, onMedicalAid }) {
    if (!snapshot.alive || (!snapshot.medical && !snapshot.medicalResponder)) return null;
    const { medical, medicalResponder } = snapshot;
    const missing = limbs.filter(([bit]) => medical?.missingLimbs & bit).map((limb) => limb[isEn ? 2 : 1]);
    const phase = medical?.phase ?? (medical?.inHospital ? 'hospital_treatment' : medical?.selfTreating ? 'self_aid'
        : medical?.requested ? 'wait_for_aid' : null);
    const loading = phase === 'vehicle_stretcher_loading' || phase === 'vehicle_stretcher_unloading';
    const status = loading || phase === 'vehicle_evacuation' ? autonomyLabel(phase, isEn)
        : medical?.transport === 'stretcher' ? (isEn ? 'Evacuating by stretcher' : '担架转运中')
        : medical?.transport === 'back' ? (isEn ? 'Being carried to safety' : '背负转运中')
            : phase === 'wait_for_aid' && medical?.aidRequest ? (isEn ? 'Called for a medic' : '已主动求援，等待医护')
                : autonomyLabel(phase ?? RESPONDER_STATUS[medicalResponder?.phase], isEn);
    const block = canViewTriage && medical?.approachBlocked && phase === 'wait_for_aid' ? 'aid_route_unreachable' : medical?.careBlock;
    const actorTriage = canViewTriage ? medicalResponder?.triage : null;
    return (
        <section aria-label={isEn ? 'Medical status' : '医疗状态'} style={{ display: 'grid', gap: 5, padding: '6px 8px', color: '#cbd5e1', fontSize: 11 }}>
            {status && <span role="status">{status}{block && (phase === 'wait_for_aid' || phase === 'awaiting_transport' || phase === 'hospital_treatment')
                ? ' · ' + autonomyLabel(block, isEn) : ''}</span>}
            {canViewTriage && recovery[medical?.recoveryMode] && <span data-testid="medical-recovery-mode">
                {recovery[medical.recoveryMode][isEn ? 1 : 0]}
                {medical.lightDutyCount > 0 && (isEn ? ` · Completed shifts: ${medical.lightDutyCount}` : ` · 已完成 ${medical.lightDutyCount} 班`)}
            </span>}
            {actorTriage?.priority && <span data-testid="medical-triage-detail">
                {autonomyLabel('triage_' + actorTriage.priority, isEn)}
                {Number.isFinite(actorTriage.travelSec) && (isEn
                    ? ' · Estimated approach: ' + actorTriage.travelSec + ' s' : ' · 预计到场约 ' + actorTriage.travelSec + ' 秒')}
                {actorTriage.pressure && ' · ' + autonomyLabel('triage_pressure', isEn)}
            </span>}
            {!!medical?.bleeding && <span style={{ color: '#fca5a5' }}>{isEn ? 'Bleeding' : '失血'} −{medical.bleeding} HP/s</span>}
            {missing.length > 0 && <span style={{ color: '#fbbf24' }}>{isEn ? 'Limb loss' : '断肢'} · {missing.join(isEn ? ', ' : '、')}</span>}
            {medicalResponder && <span>{isEn ? 'First-aid kits / smoke' : '急救包 / 烟幕'} {medicalResponder.kits} / {medicalResponder.smokes}</span>}
            {canOrder && medical && !snapshot.embarked && !medical.inHospital && !medical.transport
                && !loading && phase !== 'waiting_medical_vehicle' && phase !== 'vehicle_evacuation' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {Boolean(medical.bleeding && medical.fieldKit && medical.canUseFieldAidKit !== false && !medical.selfTreating) && (
                        <button type="button" onClick={() => onMedicalAid?.(snapshot.unitUid, true)}>{isEn ? 'Self-aid' : '紧急自救'}</button>
                    )}
                    {phase !== 'discharged' && !medical.requested && !medical.aidRequest && <button type="button" onClick={() => onMedicalAid?.(snapshot.unitUid, false)}>{isEn ? 'Request medic' : '呼叫救护'}</button>}
                </div>
            )}
        </section>
    );
}
