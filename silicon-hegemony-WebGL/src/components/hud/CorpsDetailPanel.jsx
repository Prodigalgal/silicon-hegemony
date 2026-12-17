/**
 * @file CorpsDetailPanel.jsx
 * @description 左侧部队详情情报卡：点击地图上的军团队长或部队小牌子时在左侧展示该部队的完整编制、时代装备、弹药/士气状态与快捷指挥操作。
 */

import React from 'react';
import { BATTLEFIELD_ROLES } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getEraDefinition, getEraRoleSpec } from '@silicon-hegemony/core/game/eraCatalog.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';

const ROLE_DISPLAY_ORDER = [
    { key: 'captain', code: BATTLEFIELD_ROLES.CAPTAIN },
    { key: 'tank', code: BATTLEFIELD_ROLES.TANK },
    { key: 'chariot', code: BATTLEFIELD_ROLES.CHARIOT },
    { key: 'artillery', code: BATTLEFIELD_ROLES.ARTILLERY },
    { key: 'sam_vehicle', code: BATTLEFIELD_ROLES.SAM_VEHICLE },
    { key: 'aa_vehicle', code: BATTLEFIELD_ROLES.AA_VEHICLE },
    { key: 'vanguard', code: BATTLEFIELD_ROLES.VANGUARD },
    { key: 'rocket_trooper', code: BATTLEFIELD_ROLES.ROCKET_TROOPER },
    { key: 'archer', code: BATTLEFIELD_ROLES.ARCHER },
    { key: 'mg_trooper', code: BATTLEFIELD_ROLES.MG_TROOPER },
    { key: 'rifleman', code: BATTLEFIELD_ROLES.RIFLEMAN },
    { key: 'pioneer', code: BATTLEFIELD_ROLES.PIONEER },
];

function getCorpsStateLabel(state, orderType, isEn) {
    if (state === 'airborne' || orderType === 'airdrop') return { text: isEn ? 'Airborne Drop' : '空降突击中', color: '#38bdf8' };
    if (state === 'engaging') return { text: isEn ? 'In Combat' : '激战交火中', color: '#f87171' };
    if (state === 'ferrying') return { text: isEn ? 'Crossing Sea' : '轮渡渡海中', color: '#38bdf8' };
    if (state === 'embarking') return { text: isEn ? 'Embarking Dock' : '码头登船候航', color: '#38bdf8' };
    if (state === 'retreating') return { text: isEn ? 'Retreating' : '有序回撤重整', color: '#fbbf24' };
    if (orderType === 'garrison') return { text: isEn ? 'Sector Guard' : '区域驻守警戒', color: '#60a5fa' };
    if (orderType === 'patrol') return { text: isEn ? 'Area Patrol' : '区域巡逻警戒', color: '#34d399' };
    if (state === 'rallying') return { text: isEn ? 'Rallying' : '队长举旗集结', color: '#facc15' };
    if (state === 'advancing') return { text: isEn ? 'Advancing' : '混编行军推进', color: '#34d399' };
    if (state === 'holding') return { text: isEn ? 'Holding' : '占点驻防待命', color: '#cbd5e1' };
    return { text: isEn ? 'Active' : '战备待命', color: '#cbd5e1' };
}

function CorpsDetailPanel({
    corps = null,
    faction = null,
    isHumanOwned = false,
    onFocusCaptain,
    onDispatchSupply,
    onRetreat,
    onClose,
}) {
    const { language } = useI18n();
    const isEn = language === 'en';
    if (!corps) return null;

    const factionColor = faction?.color || '#dc2626';
    const factionName = faction?.name || corps.factionId;
    const eraIdx = Number.isFinite(corps.eraIndex) ? corps.eraIndex : 3;
    const eraDef = getEraDefinition(eraIdx);
    const stateInfo = getCorpsStateLabel(corps.state, corps.orderType, isEn);
    const ammoPct = Math.round((corps.ammoRatio ?? 1) * 100);
    const moralePct = Math.round((corps.moraleRatio ?? 1) * 100);
    const capHpPct = Number.isFinite(corps.captainHpPct) ? corps.captainHpPct : 100;
    const avgVetRank = Number.isFinite(corps.avgVeteranRank) ? corps.avgVeteranRank : 0;
    const avgAccuracyPct = Number.isFinite(corps.avgAccuracyPct) ? corps.avgAccuracyPct : 50;
    const veteranCount = Number.isFinite(corps.veteranCount) ? corps.veteranCount : 0;
    const isLowAmmo = ammoPct < 25;
    const initialCount = Math.max(corps.unitCount || 0, corps.initialUnitCount || 0);
    const counts = corps.countsByRole || {};

    const roleRows = ROLE_DISPLAY_ORDER
        .map(({ key, code }) => {
            const count = Number(counts[key]) || 0;
            if (count <= 0) return null;
            const spec = getEraRoleSpec(code, eraIdx);
            return {
                key,
                label: isEn ? (spec.en || key) : (spec.zh || key),
                count,
            };
        })
        .filter(Boolean);

    const renderGauge = (label, pct, barColor) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#cbd5e1' }}>
                <span>{label}</span>
                <span style={{ color: barColor, fontWeight: 700 }}>{pct}%</span>
            </div>
            <div style={{ height: 5, borderRadius: 3, background: 'rgba(148, 163, 184, 0.2)', overflow: 'hidden' }}>
                <div
                    style={{
                        width: `${Math.max(2, Math.min(100, pct))}%`,
                        height: '100%',
                        background: barColor,
                        transition: 'width 180ms ease',
                    }}
                />
            </div>
        </div>
    );

    return (
        <aside
            data-testid="corps-detail-panel"
            className="sh-mono"
            style={{
                position: 'absolute',
                left: 14,
                top: 108,
                width: 262,
                zIndex: 27,
                borderRadius: 7,
                background: 'rgba(11, 22, 39, 0.95)',
                border: `1px solid ${factionColor}99`,
                boxShadow: '0 14px 32px rgba(3, 10, 22, 0.68)',
                overflow: 'hidden',
                pointerEvents: 'auto',
            }}
        >
            <div style={{ height: 3, background: factionColor }} />
            <div style={{ padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <span style={{ color: '#f8fafc', fontSize: 12.5, fontWeight: 800 }}>
                                {corps.name}
                            </span>
                            <span
                                style={{
                                    fontSize: 9.5,
                                    padding: '1px 5px',
                                    borderRadius: 3,
                                    background: 'rgba(212, 169, 79, 0.18)',
                                    border: '1px solid rgba(212, 169, 79, 0.45)',
                                    color: '#f0d38a',
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? eraDef.shortEn : eraDef.zh}
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, color: '#94a3b8' }}>
                            <span
                                style={{
                                    display: 'inline-block',
                                    width: 7,
                                    height: 7,
                                    borderRadius: 2,
                                    background: factionColor,
                                }}
                            />
                            <span>{factionName}</span>
                            <span>·</span>
                            <span style={{ color: stateInfo.color, fontWeight: 700 }}>{stateInfo.text}</span>
                        </div>
                    </div>
                    <button
                        type="button"
                        data-testid="corps-detail-close-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            onClose?.();
                        }}
                        style={{
                            background: 'rgba(148, 163, 184, 0.14)',
                            border: '1px solid rgba(148, 163, 184, 0.35)',
                            borderRadius: 4,
                            color: '#cbd5e1',
                            cursor: 'pointer',
                            fontSize: 11,
                            lineHeight: '16px',
                            padding: '1px 6px',
                        }}
                        aria-label={isEn ? 'Close corps details' : '关闭部队详情'}
                    >
                        ×
                    </button>
                </div>

                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '5px 8px',
                        borderRadius: 5,
                        background: 'rgba(15, 23, 42, 0.72)',
                        border: '1px solid rgba(148, 163, 184, 0.2)',
                        fontSize: 10.5,
                    }}
                >
                    <span style={{ color: '#e2e8f0', fontWeight: 700 }}>
                        {isEn
                            ? `Strength: ${corps.unitCount} / ${initialCount}`
                            : `现役兵力: ${corps.unitCount} / ${initialCount} 人`}
                    </span>
                    <span
                        style={{
                            fontSize: 9.5,
                            fontWeight: 800,
                            color: isLowAmmo ? '#f59e0b' : (corps.inCombat ? '#f87171' : '#34d399'),
                        }}
                    >
                        {isLowAmmo
                            ? (isEn ? 'Low Ammo' : '弹药偏低')
                            : (corps.inCombat
                                ? (isEn ? 'Engaged' : '正在交火')
                                : (isEn ? 'Combat Ready' : '战备就绪'))}
                    </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {renderGauge(
                        isEn ? 'Ammo Reserve' : '弹药储备',
                        ammoPct,
                        ammoPct < 25 ? '#ef4444' : (ammoPct < 55 ? '#f59e0b' : '#22c55e'),
                    )}
                    {renderGauge(
                        isEn ? 'Unit Morale' : '军团士气',
                        moralePct,
                        moralePct < 35 ? '#ef4444' : (moralePct < 65 ? '#f59e0b' : '#38bdf8'),
                    )}
                    {renderGauge(
                        isEn ? 'Captain Health' : '队长生命',
                        capHpPct,
                        capHpPct < 35 ? '#ef4444' : (capHpPct < 70 ? '#f59e0b' : '#a78bfa'),
                    )}
                    {renderGauge(
                        isEn
                            ? `Accuracy (★${avgVetRank.toFixed(1)} · ${veteranCount} vet)`
                            : `平均命中率 (★${avgVetRank.toFixed(1)} · 老兵 ${veteranCount})`,
                        avgAccuracyPct,
                        avgAccuracyPct >= 85 ? '#facc15' : (avgAccuracyPct >= 66 ? '#34d399' : '#60a5fa'),
                    )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 700 }}>
                        {isEn ? 'FORCE COMPOSITION' : '兵种编成明细'}
                    </div>
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: 4,
                        }}
                    >
                        {roleRows.map((row) => (
                            <div
                                key={row.key}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '3px 6px',
                                    borderRadius: 4,
                                    background: 'rgba(30, 41, 59, 0.72)',
                                    fontSize: 10,
                                }}
                            >
                                <span style={{ color: '#cbd5e1' }}>{row.label}</span>
                                <span style={{ color: '#f8fafc', fontWeight: 800 }}>{row.count}</span>
                            </div>
                        ))}
                    </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, paddingTop: 2 }}>
                    <button
                        type="button"
                        data-testid="corps-detail-focus-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            onFocusCaptain?.(corps.captainX, corps.captainY);
                        }}
                        style={{
                            flex: 1,
                            height: 24,
                            borderRadius: 4,
                            background: 'rgba(148, 163, 184, 0.16)',
                            border: '1px solid rgba(148, 163, 184, 0.42)',
                            color: '#e2e8f0',
                            cursor: 'pointer',
                            fontSize: 10,
                            fontWeight: 700,
                        }}
                    >
                        {isEn ? 'Focus Captain' : '定位队长'}
                    </button>
                    {isHumanOwned && (
                        <>
                            <button
                                type="button"
                                data-testid="corps-detail-supply-btn"
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    onDispatchSupply?.(corps.id);
                                }}
                                style={{
                                    flex: 1,
                                    height: 24,
                                    borderRadius: 4,
                                    background: 'rgba(56, 189, 248, 0.2)',
                                    border: '1px solid rgba(56, 189, 248, 0.55)',
                                    color: '#bae6fd',
                                    cursor: 'pointer',
                                    fontSize: 10,
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? 'Resupply' : '呼叫补弹'}
                            </button>
                            <button
                                type="button"
                                data-testid="corps-detail-retreat-btn"
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    onRetreat?.(corps.id);
                                }}
                                style={{
                                    flex: 1,
                                    height: 24,
                                    borderRadius: 4,
                                    background: 'rgba(245, 158, 11, 0.2)',
                                    border: '1px solid rgba(251, 191, 36, 0.55)',
                                    color: '#fde68a',
                                    cursor: 'pointer',
                                    fontSize: 10,
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? 'Retreat' : '回撤重整'}
                            </button>
                        </>
                    )}
                </div>
            </div>
        </aside>
    );
}

export default React.memo(CorpsDetailPanel);
