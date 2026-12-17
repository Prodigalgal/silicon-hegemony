/**
 * @file TransportFleetBar.jsx
 * @description 车船机队实体载具建造与调度悬浮条：
 * - 所有交通工具（公路马车/卡车、铁路专列、跨岛轮渡、重型运输机）均须花费资金与工期建造；
 * - 实时展示可用/保有数量、在途占用、战损计数与建造队列进度条，全毁归零时明确标红提醒重建！
 */

import React from 'react';
import { getEraDefinition } from '@silicon-hegemony/core/game/eraCatalog.js';
import {
    TRANSPORT_MODES,
    getTransportVehicleProfile,
} from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { GroundEquipmentQueue } from './GroundEquipmentQueue.jsx';

const MODE_ACCENTS = {
    road: { border: '#f59e0b', text: '#fde68a', bg: 'rgba(245, 158, 11, 0.14)', tagZh: '陆运', tagEn: 'ROAD' },
    rail: { border: '#a78bfa', text: '#ddd6fe', bg: 'rgba(139, 92, 246, 0.15)', tagZh: '铁运', tagEn: 'RAIL' },
    sea: { border: '#38bdf8', text: '#bae6fd', bg: 'rgba(56, 189, 248, 0.15)', tagZh: '水运', tagEn: 'SEA' },
    air: { border: '#34d399', text: '#a7f3d0', bg: 'rgba(16, 185, 129, 0.15)', tagZh: '空运', tagEn: 'AIR' },
};

function TransportFleetBar({
    open = false,
    fleetSnapshot = null,
    humanMoney = 0,
    humanEraIndex = 0,
    onBuildVehicle,
    onClose,
    gameState,
    factionId,
}) {
    const { language, t } = useI18n();
    const isEn = language === 'en';
    if (!open) return null;

    return (
        <div
            data-testid="transport-fleet-bar"
            className="sh-mono"
            style={{
                position: 'absolute',
                bottom: 58,
                left: 148,
                zIndex: 28,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
                maxWidth: 'min(820px, calc(100vw - 230px))',
                maxHeight: '65vh',
                overflow: 'auto',
                padding: '9px 12px',
                borderRadius: 6,
                background: 'rgba(11, 22, 39, 0.96)',
                border: '1px solid rgba(56, 189, 248, 0.56)',
                boxShadow: '0 14px 32px rgba(3, 10, 22, 0.68)',
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ color: '#7dd3fc', fontSize: 11.5, fontWeight: 800 }}>
                        {isEn ? 'TRANSPORT FLEET FACTORY' : '车船机队 · 实体交通工具制造'}
                    </span>
                    <span style={{ color: '#94a3b8', fontSize: 10 }}>
                        {isEn ? `Treasury $${Math.round(humanMoney)}` : `国库 $${Math.round(humanMoney)}`}
                    </span>
                </div>
                <button
                    type="button"
                    data-testid="transport-fleet-close-btn"
                    onClick={() => {
                        tacticalAudio.playClick();
                        onClose?.();
                    }}
                    style={{
                        background: 'rgba(148, 163, 184, 0.15)',
                        border: '1px solid rgba(148, 163, 184, 0.4)',
                        borderRadius: 4,
                        color: '#cbd5e1',
                        cursor: 'pointer',
                        fontSize: 10.5,
                        padding: '1px 7px',
                    }}
                >
                    {isEn ? 'Close' : '收起'}
                </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(138px, 1fr))', gap: 7 }}>
                {TRANSPORT_MODES.map((mode) => {
                    const accent = MODE_ACCENTS[mode];
                    const fallbackProf = getTransportVehicleProfile(mode, humanEraIndex);
                    const info = fleetSnapshot?.[mode] || {
                        total: 0,
                        inUse: 0,
                        available: 0,
                        building: 0,
                        destroyed: 0,
                        built: 0,
                        maxFleet: fallbackProf.maxFleet,
                        cost: fallbackProf.cost,
                        buildSec: fallbackProf.buildSec,
                        unitZh: fallbackProf.unitZh,
                        labelZh: fallbackProf.labelZh,
                        labelEn: fallbackProf.labelEn,
                        requiredSiteLabelZh: fallbackProf.requiredSiteLabelZh,
                        requiredSiteLabelEn: fallbackProf.requiredSiteLabelEn,
                        unlockEra: fallbackProf.unlockEra,
                        unlocked: humanEraIndex >= fallbackProf.unlockEra,
                        hasFacility: mode === 'road',
                        activeBuildProgress: 0,
                    };

                    const eraLocked = !info.unlocked;
                    const missingFacility = !eraLocked && !info.hasFacility;
                    const atCap = (info.total + info.building) >= info.maxFleet;
                    const affordable = humanMoney >= info.cost;
                    const canBuild = !eraLocked && !missingFacility && !atCap && affordable;
                    const reqEraDef = eraLocked ? getEraDefinition(info.unlockEra) : null;
                    const allDestroyed = info.total === 0 && info.destroyed > 0 && info.building === 0;
                    const pct = Math.round((info.activeBuildProgress || 0) * 100);
                    const requiredResearch = info.requiredResearch?.map(plan => isEn ? plan.en : plan.zh).join(isEn ? ' or ' : ' 或 ');

                    let blockReason = '';
                    if (eraLocked) {
                        blockReason = isEn
                            ? `Requires ${reqEraDef?.en || `Era ${info.unlockEra}`}`
                            : `需【${reqEraDef?.zh || `${info.unlockEra}时代`}】解锁`;
                    } else if (missingFacility && requiredResearch) {
                        blockReason = isEn ? `Research ${requiredResearch}` : `需完成科研「${requiredResearch}」`;
                    } else if (missingFacility) {
                        blockReason = isEn
                            ? `Need ${info.requiredSiteLabelEn || 'facility'}`
                            : `缺${info.requiredSiteLabelZh || '对应设施'}`;
                    } else if (atCap) {
                        blockReason = isEn ? `Cap ${info.maxFleet}` : `已达上限 ${info.maxFleet}`;
                    } else if (!affordable) {
                        blockReason = isEn ? `Need $${info.cost}` : `缺资金 $${Math.ceil(info.cost - humanMoney)}`;
                    }

                    return (
                        <div
                            key={mode}
                            data-testid={`fleet-card-${mode}`}
                            style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 5,
                                padding: '7px 8px',
                                borderRadius: 5,
                                background: allDestroyed ? 'rgba(127, 29, 29, 0.34)' : accent.bg,
                                border: allDestroyed
                                    ? '1px solid rgba(248, 113, 113, 0.72)'
                                    : `1px solid ${eraLocked || missingFacility ? 'rgba(148, 163, 184, 0.28)' : `${accent.border}77`}`,
                                opacity: eraLocked ? 0.68 : 1,
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                                <span style={{ color: accent.text, fontSize: 11, fontWeight: 800 }}>
                                    {isEn ? info.labelEn : info.labelZh}
                                </span>
                                <span
                                    style={{
                                        fontSize: 9.5,
                                        padding: '0 4px',
                                        borderRadius: 3,
                                        background: 'rgba(15, 23, 42, 0.7)',
                                        color: accent.border,
                                        fontWeight: 700,
                                    }}
                                >
                                    {isEn ? accent.tagEn : accent.tagZh}
                                </span>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', fontSize: 10.5 }}>
                                <span
                                    data-testid={`fleet-stock-${mode}`}
                                    style={{
                                        color: allDestroyed
                                            ? '#fca5a5'
                                            : (info.available > 0 ? '#86efac' : '#fde68a'),
                                        fontWeight: 800,
                                    }}
                                >
                                    {isEn
                                        ? `Idle ${info.available} / ${info.total}`
                                        : `可用 ${info.available} / ${info.total}${info.unitZh || ''}`}
                                </span>
                                <span style={{ color: '#94a3b8', fontSize: 9.5 }}>
                                    {isEn ? `Busy ${info.inUse}` : `在途 ${info.inUse}`}
                                    {info.destroyed > 0 && (
                                        <span style={{ color: '#f87171', marginLeft: 5 }}>
                                            {isEn ? `Lost ${info.destroyed}` : `战损 ${info.destroyed}`}
                                        </span>
                                    )}
                                </span>
                            </div>

                            {info.building > 0 ? (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: '#7dd3fc' }}>
                                        <span>{isEn ? `Building x${info.building}` : `建造中 x${info.building}`}</span>
                                        <span>{pct}%</span>
                                    </div>
                                    <div style={{ height: 4, borderRadius: 2, background: 'rgba(15, 23, 42, 0.85)', overflow: 'hidden' }}>
                                        <div
                                            style={{
                                                width: `${Math.max(6, pct)}%`,
                                                height: '100%',
                                                background: accent.border,
                                                transition: 'width 180ms linear',
                                            }}
                                        />
                                    </div>
                                </div>
                            ) : (
                                <div style={{ fontSize: 9.5, color: allDestroyed ? '#fca5a5' : '#94a3b8', minHeight: 16 }}>
                                    {allDestroyed
                                        ? (isEn ? 'All destroyed! Rebuild required' : '载具全毁，停运待重建！')
                                        : (blockReason || (isEn ? `Build ${info.buildSec}s · Cap ${info.maxFleet}` : `工期 ${info.buildSec}s · 上限 ${info.maxFleet}`))}
                                </div>
                            )}

                            <button
                                type="button"
                                data-testid={`build-vehicle-${mode}`}
                                disabled={!canBuild}
                                title={blockReason || (isEn ? `Build 1 ${info.labelEn} ($${info.cost})` : `花费 $${info.cost} 建造 1 ${info.unitZh || ''}${info.labelZh}`)}
                                onClick={() => {
                                    if (!canBuild) return;
                                    tacticalAudio.playClick();
                                    onBuildVehicle?.(mode, 1);
                                }}
                                style={{
                                    marginTop: 'auto',
                                    height: 24,
                                    borderRadius: 4,
                                    border: canBuild ? `1px solid ${accent.border}` : '1px solid rgba(148, 163, 184, 0.25)',
                                    background: canBuild ? 'rgba(15, 23, 42, 0.88)' : 'rgba(15, 23, 42, 0.45)',
                                    color: canBuild ? '#f8fafc' : '#64748b',
                                    cursor: canBuild ? 'pointer' : 'not-allowed',
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? `Build +1 ($${info.cost})` : `建造 +1 ($${info.cost})`}
                            </button>
                            <span style={{ color: '#94a3b8', fontSize: 9.5 }}>
                                {Object.entries(info.materials ?? fallbackProf.materials).map(([resource, amount]) => `${t(`resources.${resource}`)} ${amount}`).join(' · ')}
                                {isEn ? ` · Crew ${fallbackProf.crewSize}` : ` · ${fallbackProf.crewSize} 人驾驶与操作`}
                            </span>
                        </div>
                    );
                })}
            </div>

            <GroundEquipmentQueue gameState={gameState} factionId={factionId} era={humanEraIndex} money={humanMoney} onBuildVehicle={onBuildVehicle} />
        </div>
    );
}

export default React.memo(TransportFleetBar);
