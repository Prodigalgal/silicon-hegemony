import React, { useEffect, useRef, useState } from 'react';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import {
    CARRY_KINDS,
    SOCIETY_TASK_STATES,
    UNIT_ORDER_MODES,
} from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { getUnitTacticalStatusRows } from './unitTacticalStatus.js';
import { autonomyLabel } from './autonomyGoalText.js';
import UnitMedicalDetails from './UnitMedicalDetails.jsx';
import UnitRepairDetails from './UnitRepairDetails.jsx';
import ChariotCrewDetails from './ChariotCrewDetails.jsx';

const SUPPLY_STATUS = {
    sharing: { zh: '正在递出补给包', en: 'Passing supplies' },
    receiving: { zh: '正在接取补给包', en: 'Catching supplies' },
    approaching: { zh: '前往运输队领取', en: 'Going to convoy' },
    collecting: { zh: '正在从运输队领取', en: 'Collecting from convoy' },
    returning: { zh: '正前往补给点', en: 'Going to resupply' },
    loading: { zh: '正在领取', en: 'Restocking' },
    waiting: { zh: '库存不足，等待补货', en: 'Waiting for stock' },
    search: { zh: '寻找可达的补给点', en: 'Looking for a supply point' },
};

const WEAPON_LABEL_MAP = Object.freeze({
    melee_club: { zh: '石棒/重锤钝击', en: 'Heavy Blunt Smash' },
    melee_spear: { zh: '长矛直刺', en: 'Spear Thrust' },
    melee_pike: { zh: '铁戟长矛', en: 'Iron Pike' },
    melee_shield: { zh: '重盾冲击', en: 'Shield Bash' },
    melee_blade: { zh: '战刃斜劈', en: 'Warblade Cleave' },
    melee_cavalry: { zh: '骑枪冲锋', en: 'Cavalry Lance Charge' },
    melee_chariot: { zh: '战车冲撞', en: 'Chariot Ram' },
    melee_bite: { zh: '病毒扑咬（接触感染）', en: 'Infectious Bite' },
    arrow: { zh: '抛物弓箭', en: 'Archery Bow' },
    crossbow: { zh: '弩矢', en: 'Crossbow Bolt' },
    javelin: { zh: '破甲标枪', en: 'Armor-Piercing Javelin' },
    boulder: { zh: '投石重石弹', en: 'Catapult Boulder' },
    rifle: { zh: '直瞄步枪弹', en: 'Rifle Round' },
    musket: { zh: '火枪铅弹', en: 'Musket Ball' },
    breacher_shotgun: { zh: '盾卫霰弹枪', en: 'Breacher Shotgun' },
    energy_rifle: { zh: '高能脉冲步枪', en: 'Pulse Rifle' },
    sniper: { zh: '精确狙击弹', en: 'Sniper Round' },
    energy_sniper: { zh: '脉冲激光狙击', en: 'Pulse Laser Sniper' },
    mg: { zh: '压制机枪弹链', en: 'Machine Gun Burst' },
    energy_mg: { zh: '电磁连射火网', en: 'Gauss Burst' },
    autocannon: { zh: '速射机关炮', en: 'Autocannon Shell' },
    energy_autocannon: { zh: '脉冲速射机炮', en: 'Pulse Autocannon' },
    at_rocket: { zh: '反坦克火箭弹', en: 'Anti-Tank Rocket' },
    energy_rocket: { zh: '反甲等离子导弹', en: 'Plasma AT Missile' },
    tank_ap: { zh: '主炮穿甲弹', en: 'Tank AP Shell' },
    artillery: { zh: '曲射榴弹炮弹', en: 'Howitzer HE Shell' },
    guided_rocket: { zh: '精确制导火箭炮', en: 'Precision MLRS' },
    aa_mg: { zh: '防空机枪（对空优先/兼对地）', en: 'AA Autocannon (Air-Priority / Dual)' },
    energy_aa: { zh: '脉冲防空炮（对空优先/兼对地）', en: 'Pulse AA Gun (Air-Priority / Dual)' },
    aa_missile: { zh: '防空导弹（对空优先/兼对地）', en: 'SAM Launcher (Air-Priority / Dual)' },
    aa_laser: { zh: '防空定向激光（对空优先/兼对地）', en: 'AA Directed Laser (Air-Priority / Dual)' },
    laser: { zh: '高能直线激光', en: 'Directed Laser' },
    railgun: { zh: '电磁轨道穿甲弹', en: 'Railgun Sabot' },
});

function getOrderTaskText(snap, isEn) {
    if (snap.isZombie) {
        return { text: isEn ? 'Hunting & Infecting' : '狂暴狩猎感染', color: '#a3e635' };
    }
    const care = snap.medical?.phase;
    if (care === 'hospital_treatment' || care === 'vehicle_evacuation' || care === 'waiting_medical_vehicle') {
        return { text: autonomyLabel(care, isEn), color: '#38bdf8' };
    }
    const task = snap.taskStatus?.action;
    if (task === 'wait_in_refuge' || task === 'leave_refuge' || task === 'rescue_patient' || task === 'assist_rescue') {
        return { text: autonomyLabel(task, isEn), color: '#38bdf8' };
    }
    if (snap.embarked) {
        const road = snap.carrierMode === 'road';
        return { text: road ? (isEn ? 'Aboard Troop Carrier' : '乘运兵车机动') : (isEn ? 'Embarked in Transit' : '乘载具机动'), color: '#38bdf8' };
    }
    if (snap.passengerPhase) return { text: isEn ? 'At Passenger Transfer' : '登乘或卸载中', color: '#38bdf8' };
    if (snap.firing) return { text: isEn ? 'Engaging' : '交战中', color: '#fca5a5' };
    const stock = snap.workMaterialOrder;
    if (snap.harvest?.bayNumber || stock?.phase) {
        const { bayNumber, phase, ahead, direction } = snap.harvest ?? stock;
        const bay = direction === 'site' ? (isEn ? 'Worksite' : '工地')
            : bayNumber ? (isEn ? 'Bay ' + bayNumber : bayNumber + (direction ? ' 号仓口' : ' 号收货口'))
            : (isEn ? 'Storage' : '库房');
        const waiting = ahead ? (isEn ? ahead + ' ahead' : '前方 ' + ahead + ' 人') : (isEn ? 'Waiting' : '等候开门');
        const action = {
            approaching: direction === 'pickup' ? (isEn ? 'Collecting materials' : '前往领料')
                : direction === 'return' ? (isEn ? 'Returning materials' : '退料途中') : (isEn ? 'Carrying grain' : '运粮途中'),
            waiting,
            opening: isEn ? 'Opening door' : '仓门开启',
            dispatch: isEn ? 'Sending crate out' : '托板出料',
            lifting: isEn ? 'Lifting crate' : '抱起建材',
            retracting: isEn ? 'Retracting tray' : '托板收回',
            placing: isEn ? 'Setting crate down' : (direction ? '放下建材' : '放下粮箱'),
            turning: isEn ? 'Turning with crate' : '抱箱转身',
            unpacking: isEn ? 'Opening crate' : '双手开箱',
            releasing: isEn ? 'Releasing lid' : '松手起身',
            intake: isEn ? 'Moving inside' : (direction ? '建材退库' : '粮箱入仓'),
        }[phase];
        if (action) return { text: bay + ' · ' + action, color: '#34d399' };
    }
    if (snap.preparingTool) {
        const action = {
            foundation: isEn ? 'Taking shovel' : '地基 · 取铲',
            frame: isEn ? 'Taking hold of beam' : '框架 · 握梁',
            enclosure: isEn ? 'Taking mallet' : '围护 · 取木槌',
            finishing: isEn ? 'Taking float' : '收面 · 取抹板',
        }[snap.preparingTool];
        if (action) return { text: action, color: '#34d399' };
    }
    if (snap.taskState && snap.taskState !== SOCIETY_TASK_STATES.IDLE) {
        const map = {
            [SOCIETY_TASK_STATES.WORKER_FETCH_MAT]: isEn ? 'Fetching Materials' : '取运建材',
            [SOCIETY_TASK_STATES.WORKER_HAUL_TO_SITE]: isEn ? 'Hauling to Site' : '搬料赴工地',
            [SOCIETY_TASK_STATES.WORKER_BUILD_OR_REPAIR]: isEn ? 'Constructing / Repairing' : '施工抢修中',
            [SOCIETY_TASK_STATES.CIV_FARMING]: isEn ? 'Farming' : '农庄耕作',
            [SOCIETY_TASK_STATES.CIV_HAUL_HARVEST]: isEn ? 'Carrying Grain' : '运送粮食',
            [SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST]: isEn ? 'Unloading Grain' : '卸粮入库',
            [SOCIETY_TASK_STATES.CIV_LIFT_HARVEST]: isEn ? 'Lifting Harvest' : '抱起原粮箱',
            [SOCIETY_TASK_STATES.CIV_ENLIST_MILITIA]: isEn ? 'Enlisting Militia' : '动员参军',
            [SOCIETY_TASK_STATES.MILITIA_DEFEND_ENGAGE]: isEn ? 'Homeland Defense' : '乡土守备迎敌',
            [SOCIETY_TASK_STATES.MILITIA_UPGRADE_REGULAR]: isEn ? 'Promoting Regular' : '晋升正规军',
            [SOCIETY_TASK_STATES.CIV_RECLAIM_FARM]: isEn ? 'Reclaiming Farmland' : '开垦新农田',
            [SOCIETY_TASK_STATES.CIV_TRAIN_WORKER]: isEn ? 'Training Worker' : '转为建设工人',
            [SOCIETY_TASK_STATES.WORKER_TRAIN_PIONEER]: isEn ? 'Training Pioneer' : '转为拓城工兵',
            [SOCIETY_TASK_STATES.CIV_REST_HOME]: isEn ? 'Resting at Home' : '居家休整',
            [SOCIETY_TASK_STATES.SOCIAL_GATHER]: isEn ? 'Social Gathering' : '广场聚聊歇脚',
            [SOCIETY_TASK_STATES.CIV_FLEE_REFUGE]: isEn ? 'Fleeing Combat' : '战火避难',
        };
        if (map[snap.taskState]) return { text: map[snap.taskState], color: '#34d399' };
    }
    switch (snap.orderMode) {
        case UNIT_ORDER_MODES.CORPS_MARCH:
            return { text: isEn ? 'Corps Advancing' : '随军团推进', color: '#fb923c' };
        case UNIT_ORDER_MODES.CORPS_HOLD:
            return { text: isEn ? 'Holding Position' : '驻守前线', color: '#38bdf8' };
        case UNIT_ORDER_MODES.RALLY_TO_CAPTAIN:
            return { text: isEn ? 'Moving to rally point' : '前往军团集结点', color: '#facc15' };
        case UNIT_ORDER_MODES.GARRISON_LINE:
            return { text: isEn ? 'Garrison Duty' : '防线镇守', color: '#60a5fa' };
        case UNIT_ORDER_MODES.RETREAT:
            return { text: isEn ? 'Orderly Retreat' : '有序撤回', color: '#94a3b8' };
        case UNIT_ORDER_MODES.ROUTING:
            return { text: isEn ? 'Routing!' : '士气溃逃!', color: '#ef4444' };
        default:
            return { text: isEn ? 'Patrol & Engage' : '巡逻警戒', color: '#cbd5e1' };
    }
}

function getCarryText(carryKind, isEn) {
    if (carryKind === CARRY_KINDS.MATERIALS) return isEn ? 'Materials Crate' : '建材箱';
    if (carryKind === CARRY_KINDS.GRAIN) return isEn ? 'Grain crate' : '粮箱';
    if (carryKind === CARRY_KINDS.GEAR) return isEn ? 'Combat Gear' : '军械补给';
    return null;
}

function buildUnitSnapKey(s) {
    if (!s) return '';
    return [
        s.alive, s.unitUid, s.hp, s.maxHp, s.ammo, s.maxAmmo, s.supplyPhase, s.moralePct, s.hitRatePct,
        s.tensionPct, s.hesitating, s.lastRangedChancePct,
        s.harvest?.id, s.harvest?.destination, s.harvest?.amount,
        s.harvest?.bayNumber, s.harvest?.phase, s.harvest?.ahead,
        s.workMaterialOrder?.direction, s.workMaterialOrder?.phase, s.workMaterialOrder?.bayNumber, s.workMaterialOrder?.ahead, s.preparingTool,
        s.kills, s.infectedCount, s.infectionBites, s.veteranRank, s.orderMode, s.taskState, s.carryKind,
        s.embarked, s.corpsId, s.isCorpsCaptain, s.coverBonusPct, s.stance, s.stanceLabel, s.stanceHitBonusPct, s.entrenchmentPct, s.isZombie, s.weaponKind, s.specialties?.length, s.factionColor,
        s.coverFirePhase, s.garrisonPost?.reinforcedAtSec, s.garrisonPost?.coverShortage,
        s.taskStatus?.goalId, s.taskStatus?.action, s.taskStatus?.blockedReason, s.taskStatus?.resumeSiteId,
        s.taskStatus?.targetId, s.taskStatus?.targetLabel, s.taskStatus?.targetKind, s.taskStatus?.resumeSiteLabel,
        s.taskStatus?.decision?.reason, s.taskStatus?.decision?.current, s.taskStatus?.decision?.next,
        s.taskStatus?.decision?.previousTargetLabel,
        s.garrisonPost?.coverWorkStatus, s.workMaterialOrder?.status, s.fuel, s.crew?.aboard,
        s.crew?.deckStatus, s.crew?.reliefUid, s.crew?.deckStatus && s.crew.stations.map(m => [m.phase, m.uid, m.fatigue]),
        s.movementSpeedMetres, s.marchSpeedMetres, s.heightMetres, s.workSpeedMult, s.harvestMult, s.passengerPhase, s.carrierMode, s.firing,
        s.movementBounds?.minimum, s.movementBounds?.maximum, s.fatiguePct, s.crewFatiguePct,
        s.medical?.bleeding, s.medical?.missingLimbs, s.medical?.fieldKit, s.medical?.selfTreating, s.medical?.requested,
        s.medical?.phase, s.medical?.aidRequest, s.medical?.careBlock, s.medical?.approachBlocked,
        s.medicalResponder?.triage?.priority, s.medicalResponder?.triage?.travelSec, s.medicalResponder?.triage?.pressure,
        s.medical?.inHospital, s.medical?.transport, s.medicalResponder?.kits, s.medicalResponder?.smokes, s.medicalResponder?.phase,
        s.repair?.damagePct, s.repair?.phase, s.repair?.drivePct, s.repairTechnician?.kits, s.repairTechnician?.phase,
    ].join('|');
}

function UnitDetailPanel({
    selectedUnit,
    battlefieldSessionId,
    gameStateData,
    following = false,
    onToggleFollow,
    onFocusUnit,
    onSelectCorps,
    onMedicalAid,
    onVehicleRepair,
    onChariotCrew,
    commandFactionId,
    viewFactionId = commandFactionId,
    onClose,
}) {
    const { language } = useI18n();
    const isEn = language === 'en';
    const [snapshot, setSnapshot] = useState(null);
    const gameStateDataRef = useRef(gameStateData);
    gameStateDataRef.current = gameStateData;
    const lastSnapKeyRef = useRef('');

    useEffect(() => {
        if (!selectedUnit) {
            lastSnapKeyRef.current = '';
            setSnapshot(null);
            return undefined;
        }
        const poll = () => {
            const sim = getBattlefieldSimulation(battlefieldSessionId);
            if (!sim) {
                if (lastSnapKeyRef.current !== '') {
                    lastSnapKeyRef.current = '';
                    setSnapshot(null);
                }
                return;
            }
            let idx = selectedUnit.unitIdx;
            if (selectedUnit.unitUid) {
                // O(1) 原位 UID 命中快路径，仅在槽位迁移后退回 O(N) UID 查找！
                if (!(Number.isInteger(idx) && idx >= 0 && sim.unitUid?.[idx] === selectedUnit.unitUid)) {
                    const byUid = sim.findUnitIdxByUid?.(selectedUnit.unitUid) ?? -1;
                    if (byUid >= 0) {
                        idx = byUid;
                    } else {
                        setSnapshot((prev) => {
                            if (!prev || !prev.alive) return prev;
                            const dead = { ...prev, alive: false, hp: 0, hpPct: 0 };
                            lastSnapKeyRef.current = buildUnitSnapKey(dead);
                            return dead;
                        });
                        return;
                    }
                }
            }
            const nextSnap = sim.getUnitDetailSnapshot?.(idx, gameStateDataRef.current) || null;
            if (nextSnap) {
                const nextKey = buildUnitSnapKey(nextSnap);
                if (nextKey !== lastSnapKeyRef.current) {
                    lastSnapKeyRef.current = nextKey;
                    setSnapshot(nextSnap);
                }
            } else {
                setSnapshot((prev) => {
                    if (!prev || !prev.alive) return prev;
                    const dead = { ...prev, alive: false, hp: 0, hpPct: 0 };
                    lastSnapKeyRef.current = buildUnitSnapKey(dead);
                    return dead;
                });
            }
        };
        poll();
        const timer = window.setInterval(poll, 140);
        return () => window.clearInterval(timer);
    }, [selectedUnit, battlefieldSessionId]);

    if (!selectedUnit || !snapshot) return null;

    const accentColor = snapshot.factionColor || '#38bdf8';
    const statusInfo = snapshot.alive
        ? getOrderTaskText(snapshot, isEn)
        : { text: isEn ? 'KIA / Eliminated' : '已阵亡 / 击毁', color: '#ef4444' };
    const weaponInfo = WEAPON_LABEL_MAP[snapshot.weaponKind] || { zh: snapshot.weaponKind, en: snapshot.weaponKind };
    const chargeWeaponInfo = snapshot.meleeWeaponKind ? WEAPON_LABEL_MAP[snapshot.meleeWeaponKind] : null;
    const burstShots = snapshot.burstShots || 1;
    const burstSuffix = burstShots > 1 ? (isEn ? ` · ${burstShots}-round burst` : ` · ${burstShots} 发长点射`) : '';
    const weaponText = `${
        chargeWeaponInfo
            ? `${isEn ? weaponInfo.en : weaponInfo.zh} · ${isEn ? chargeWeaponInfo.en : chargeWeaponInfo.zh}`
            : (isEn ? weaponInfo.en : weaponInfo.zh)
    }${burstSuffix}`;
    const carryLabel = snapshot.harvest
        ? `${snapshot.harvest.resource === 'grain' ? (isEn ? 'Unmilled grain' : '原粮') : (isEn ? 'Food' : '粮食')} × ${snapshot.harvest.amount}`
        : getCarryText(snapshot.carryKind, isEn);
    const tacticalStatuses = snapshot.alive ? getUnitTacticalStatusRows(snapshot, isEn, snapshot.factionId === commandFactionId) : [];
    const starsStr = '★'.repeat(snapshot.veteranRank || 0) + '☆'.repeat(Math.max(0, 3 - (snapshot.veteranRank || 0)));

    const renderGauge = (label, valueText, pct, barColor) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#cbd5e1' }}>
                <span>{label}</span>
                <span style={{ color: barColor, fontWeight: 700 }}>{valueText}</span>
            </div>
            <div style={{ height: 5, borderRadius: 3, background: 'rgba(148, 163, 184, 0.2)', overflow: 'hidden' }}>
                <div
                    style={{
                        width: `${Math.max(0, Math.min(100, pct))}%`,
                        height: '100%',
                        background: barColor,
                        transition: 'width 140ms ease',
                    }}
                />
            </div>
        </div>
    );

    return (
        <aside
            data-testid="unit-detail-panel"
            className="sh-mono"
            style={{
                position: 'absolute',
                left: 14,
                top: 108,
                width: 274,
                zIndex: 28,
                borderRadius: 7,
                background: 'rgba(11, 22, 39, 0.96)',
                border: `1px solid ${accentColor}b0`,
                boxShadow: '0 14px 34px rgba(3, 10, 22, 0.72)',
                overflow: 'hidden',
                pointerEvents: 'auto',
            }}
        >
            <div style={{ height: 3, background: accentColor }} />
            <div style={{ padding: '9px 11px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <span
                                data-testid="unit-detail-name"
                                style={{
                                    color: snapshot.isZombie ? '#bef264' : '#f8fafc',
                                    fontSize: 13,
                                    fontWeight: 800,
                                    wordBreak: 'break-word',
                                }}
                            >
                                {snapshot.name}
                            </span>
                            <span
                                style={{
                                    fontSize: 9,
                                    padding: '1px 5px',
                                    borderRadius: 3,
                                    background: snapshot.isZombie ? 'rgba(132, 204, 22, 0.22)' : 'rgba(212, 169, 79, 0.18)',
                                    border: snapshot.isZombie ? '1px solid rgba(163, 230, 53, 0.55)' : '1px solid rgba(212, 169, 79, 0.45)',
                                    color: snapshot.isZombie ? '#d9f99d' : '#f0d38a',
                                    fontWeight: 700,
                                }}
                            >
                                {snapshot.isZombie ? (isEn ? 'BIO-ZOMBIE' : '丧尸感染体') : (isEn ? snapshot.eraLabelEn : snapshot.eraLabelZh)}
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: '#94a3b8', flexWrap: 'wrap' }}>
                            <span
                                style={{
                                    display: 'inline-block',
                                    width: 7,
                                    height: 7,
                                    borderRadius: 2,
                                    background: accentColor,
                                }}
                            />
                            <span>{isEn ? snapshot.factionEnName : snapshot.factionName}</span>
                            <span>·</span>
                            <span style={{ color: '#e2e8f0', fontWeight: 700 }}>
                                {isEn ? snapshot.roleLabelEn : snapshot.roleLabelZh}
                            </span>
                            {snapshot.isCorpsCaptain && <span style={{ color: '#facc15' }}>{isEn ? '· Corps captain' : '· 军团队长'}</span>}
                        </div>
                    </div>
                    <button
                        type="button"
                        data-testid="unit-detail-close-btn"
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
                        aria-label={isEn ? 'Close unit details' : '关闭单位详情'}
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
                        background: 'rgba(15, 23, 42, 0.78)',
                        border: '1px solid rgba(148, 163, 184, 0.22)',
                        fontSize: 10,
                    }}
                >
                    <span style={{ color: statusInfo.color, fontWeight: 800 }}>
                        {statusInfo.text}
                    </span>
                    <span style={{ color: '#facc15', fontWeight: 700 }}>
                        {snapshot.isZombie
                            ? (isEn ? `Infected: ${snapshot.infectedCount}` : `感染转化: ${snapshot.infectedCount}`)
                            : `${starsStr} · ${isEn ? 'Kills' : '击杀'} ${snapshot.kills}`}
                    </span>
                </div>

                {tacticalStatuses.length > 0 && (
                    <dl style={{ margin: 0, display: 'grid', gap: 4, padding: '3px 8px', fontSize: 11, color: '#cbd5e1' }}>
                        {tacticalStatuses.map(({ label, value, kind }) => (
                            <div key={label} data-testid={kind} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8 }}>
                                <dt>{label}</dt>
                                <dd style={{ margin: 0, color: '#f1f5f9', fontWeight: 700 }}>{value}</dd>
                            </div>
                        ))}
                    </dl>
                )}
                <UnitMedicalDetails snapshot={snapshot} isEn={isEn} canViewTriage={snapshot.factionId === viewFactionId}
                    canOrder={snapshot.factionId === commandFactionId} onMedicalAid={onMedicalAid} />
                <UnitRepairDetails snapshot={snapshot} isEn={isEn} canOrder={snapshot.factionId === commandFactionId} onVehicleRepair={onVehicleRepair} />

                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {renderGauge(
                        isEn ? 'Health (HP)' : '生命值',
                        `${snapshot.hp} / ${snapshot.maxHp}`,
                        snapshot.hpPct,
                        snapshot.hpPct < 30 ? '#ef4444' : (snapshot.hpPct < 65 ? '#f59e0b' : (snapshot.isZombie ? '#84cc16' : '#22c55e')),
                    )}
                    {snapshot.infectionBites > 0 && renderGauge(
                        isEn ? 'Zombie bites' : '丧尸咬伤',
                        `${snapshot.infectionBites} / ${snapshot.infectionBitesToTurn}`,
                        100 * snapshot.infectionBites / snapshot.infectionBitesToTurn,
                        '#fb923c',
                    )}
                    {snapshot.maxAmmo > 0 ? renderGauge(
                        SUPPLY_STATUS[snapshot.supplyPhase]?.[isEn ? 'en' : 'zh'] ?? (isEn ? 'Carried Ammo' : '随身弹药'),
                        `${snapshot.ammo} / ${snapshot.maxAmmo}`,
                        snapshot.ammoPct,
                        snapshot.ammoPct < 25 ? '#ef4444' : (snapshot.ammoPct < 55 ? '#f59e0b' : '#38bdf8'),
                    ) : (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8' }}>
                            <span>{isEn ? 'Ammo Mode' : '弹药机制'}</span>
                            <span style={{ color: '#a78bfa', fontWeight: 700 }}>
                                {snapshot.isMelee ? (isEn ? 'Melee (No Ammo)' : '近战免弹药') : (isEn ? 'Non-Combat' : '非耗弹作业')}
                            </span>
                        </div>
                    )}
                    {snapshot.crew && renderGauge(
                        snapshot.crew.enclosed ? (isEn ? 'Crew aboard' : '乘员到位') : (isEn ? 'Gun crew ready' : '炮组到位'),
                        `${snapshot.crew.aboard} / ${snapshot.crew.required}`,
                        snapshot.crew.aboard / snapshot.crew.required * 100,
                        snapshot.crew.aboard < snapshot.crew.required ? '#fb923c' : '#2dd4bf',
                    )}
                    {snapshot.crew?.deckStatus && <ChariotCrewDetails snapshot={snapshot} isEn={isEn}
                        onOrder={snapshot.factionId === commandFactionId ? onChariotCrew : null} />}
                    {!snapshot.crew?.deckStatus && (snapshot.crew?.enclosed || snapshot.fuel > 0) && <div style={{ fontSize: 10, color: '#94a3b8' }}>
                        {isEn ? 'Fuel' : '载具燃油'} {snapshot.fuel}
                    </div>}
                    {!snapshot.isZombie && renderGauge(
                        isEn ? 'Morale' : '作战士气',
                        `${snapshot.moralePct}%`,
                        snapshot.moralePct,
                        snapshot.moralePct < 35 ? '#ef4444' : (snapshot.moralePct < 65 ? '#f59e0b' : '#60a5fa'),
                    )}
                    {!snapshot.isZombie && snapshot.tensionPct != null && renderGauge(
                        isEn ? 'Tension' : '紧张度',
                        snapshot.hesitating ? (isEn ? 'Retrying' : '操作失误 · 重试中') : `${snapshot.tensionPct}%`,
                        snapshot.tensionPct,
                        snapshot.tensionPct >= 55 ? '#fb923c' : '#2dd4bf',
                    )}
                    {!snapshot.isZombie && (snapshot.isMelee || snapshot.maxAmmo > 0) && renderGauge(
                        snapshot.isMelee ? (isEn ? 'Melee chance' : '近战判定') : (isEn ? 'Mid-range estimate' : '中距准度估计'),
                        `${snapshot.hitRatePct}%`,
                        snapshot.hitRatePct,
                        snapshot.hitRatePct >= 85 ? '#facc15' : (snapshot.hitRatePct >= 66 ? '#34d399' : '#93c5fd'),
                    )}
                    {!snapshot.isZombie && !snapshot.isMelee && snapshot.lastRangedChancePct != null && (
                        <div style={{ fontSize: 11, color: '#cbd5e1' }}>
                            {isEn ? 'Last shot estimate' : '上次出手时的准度估计'} {snapshot.lastRangedChancePct}%
                        </div>
                    )}
                </div>

                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '4px 8px',
                        padding: '6px 8px',
                        borderRadius: 5,
                        background: 'rgba(15, 23, 42, 0.65)',
                        border: '1px solid rgba(148, 163, 184, 0.18)',
                        fontSize: 9.5,
                        color: '#cbd5e1',
                    }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'ATK' : '攻击力'}</span>
                        <span style={{ color: '#fca5a5', fontWeight: 700 }}>{snapshot.damage}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'Speed / March' : '实速 / 行军'}</span>
                        <span style={{ color: '#7dd3fc', fontWeight: 700 }}>{snapshot.movementSpeedMetres.toFixed(1)} / {snapshot.marchSpeedMetres?.toFixed(1)} m/s</span>
                    </div>
                    {snapshot.movementBounds && !snapshot.embarked && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}
                            title={isEn ? 'Unloaded range on level ground. Braking, injury or terrain may slow travel.'
                                : '健康、空载时的平地速度范围。制动、受伤或地形影响可使实速低于下限。'}>
                            <span style={{ color: '#94a3b8' }}>{isEn ? 'Pace' : '平地速度'}</span>
                            <span style={{ color: '#7dd3fc', fontWeight: 700 }}>
                                {snapshot.movementBounds.minimum.toFixed(1)}–{snapshot.movementBounds.maximum.toFixed(1)} m/s
                            </span>
                        </div>
                    )}
                    {!snapshot.isZombie && snapshot.fatiguePct != null && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: '#94a3b8' }}>{snapshot.crewFatiguePct != null
                                ? (isEn ? 'Crew fatigue' : '乘员最高疲劳') : (isEn ? 'Fatigue' : '疲劳度')}</span>
                            <span style={{ color: '#fde68a', fontWeight: 700 }}>{snapshot.crewFatiguePct ?? snapshot.fatiguePct}%</span>
                        </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{snapshot.isMelee ? (isEn ? 'Reach' : '攻击距离') : (isEn ? 'Range' : '射程')}</span>
                        <span style={{ color: '#fde68a', fontWeight: 700 }}>{snapshot.rangeMetres?.[1] > 0
                            ? `${[...new Set(snapshot.rangeMetres)].join('–')} m` : '—'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'Height' : '高度'}</span>
                        <span style={{ color: '#cbd5e1', fontWeight: 700 }}>{snapshot.heightMetres.toFixed(2)} m</span>
                    </div>
                    {(snapshot.workSpeedMult !== 1 || snapshot.harvestMult !== 1) && (
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: '#94a3b8' }}>{snapshot.harvestMult !== 1 ? (isEn ? 'Harvest' : '收成') : (isEn ? 'Construction' : '施工')}</span>
                            <span style={{ color: '#86efac', fontWeight: 700 }}>×{Math.max(snapshot.workSpeedMult, snapshot.harvestMult).toFixed(2)}</span>
                        </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'ARM/PEN' : '护甲/穿甲'}</span>
                        <span style={{ color: '#e2e8f0', fontWeight: 700 }}>T{snapshot.armorTier}/T{snapshot.penetrationTier}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'ROF' : '攻击间隔'}</span>
                        <span style={{ color: '#cbd5e1', fontWeight: 700 }}>{snapshot.fireIntervalSec}s</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'UID' : '个体编号'}</span>
                        <span style={{ color: '#94a3b8', fontWeight: 700 }}>#{snapshot.unitUid}</span>
                    </div>
                    <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', paddingTop: 2, borderTop: '1px dashed rgba(148,163,184,0.18)' }}>
                        <span style={{ color: '#94a3b8' }}>{isEn ? 'Weapon' : '绑定武器'}</span>
                        <span style={{ color: '#f8fafc', fontWeight: 700 }}>{weaponText}</span>
                    </div>
                    {carryLabel && (
                        <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: '#94a3b8' }}>{isEn ? 'Carrying' : '随身携带'}</span>
                            <span style={{ color: '#fbbf24', fontWeight: 700 }}>{carryLabel}</span>
                        </div>
                    )}
                </div>

                {(snapshot.specialties?.length > 0 || snapshot.traits.length > 0 || snapshot.coverBonusPct > 0) && (
                    <div data-testid="unit-detail-specialties" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {(snapshot.specialties || []).map((sp) => (
                            <span
                                key={sp.key}
                                style={{
                                    fontSize: 9,
                                    padding: '1px 6px',
                                    borderRadius: 3,
                                    background: 'rgba(245, 158, 11, 0.18)',
                                    border: '1px solid rgba(251, 191, 36, 0.45)',
                                    color: '#fde68a',
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? sp.en : sp.zh}
                            </span>
                        ))}
                        {snapshot.traits.map((tr) => (
                            <span
                                key={tr.key}
                                style={{
                                    fontSize: 9,
                                    padding: '1px 6px',
                                    borderRadius: 3,
                                    background: 'rgba(56, 189, 248, 0.14)',
                                    border: '1px solid rgba(56, 189, 248, 0.35)',
                                    color: '#bae6fd',
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? tr.en : tr.zh}
                            </span>
                        ))}
                        {snapshot.stance > 0 && (
                            <span
                                style={{
                                    fontSize: 9,
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    background: 'rgba(56,189,248,0.16)',
                                    color: '#7dd3fc',
                                    border: '1px solid rgba(56,189,248,0.45)',
                                }}
                            >
                                {isEn ? (snapshot.stanceLabel?.en || 'Stance') : (snapshot.stanceLabel?.zh || '姿态')}
                                {snapshot.stanceHitBonusPct > 0 ? (isEn ? ` · Hit +${snapshot.stanceHitBonusPct}%` : ` · 命中+${snapshot.stanceHitBonusPct}%`) : ''}
                            </span>
                        )}
                        {snapshot.entrenchmentPct > 0 && (
                            <span
                                style={{
                                    fontSize: 9,
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    background: 'rgba(52,211,153,0.14)',
                                    color: '#6ee7b7',
                                    border: '1px solid rgba(52,211,153,0.4)',
                                }}
                            >
                                {isEn ? `Entrenchment ${snapshot.entrenchmentPct}%` : `野战工事 ${snapshot.entrenchmentPct}%`}
                            </span>
                        )}
                        {snapshot.coverBonusPct > 0 && (
                            <span
                                style={{
                                    fontSize: 9,
                                    padding: '1px 6px',
                                    borderRadius: 3,
                                    background: 'rgba(16, 185, 129, 0.16)',
                                    border: '1px solid rgba(16, 185, 129, 0.4)',
                                    color: '#a7f3d0',
                                    fontWeight: 700,
                                }}
                            >
                                {isEn ? `Cover +${snapshot.coverBonusPct}%` : `掩体 +${snapshot.coverBonusPct}%`}
                            </span>
                        )}
                    </div>
                )}

                {snapshot.corpsId !== null && (
                    <button
                        type="button"
                        data-testid="unit-detail-corps-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            onSelectCorps?.(snapshot.corpsId);
                        }}
                        style={{
                            height: 23,
                            borderRadius: 4,
                            background: 'rgba(212, 169, 79, 0.15)',
                            border: '1px solid rgba(212, 169, 79, 0.45)',
                            color: '#fde68a',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        {isEn
                            ? `View Corps: ${snapshot.corpsName || `#${snapshot.corpsId}`}`
                            : `查看所属军团：${snapshot.corpsName || `#${snapshot.corpsId}`}`}
                    </button>
                )}

                <div style={{ display: 'flex', gap: 5, paddingTop: 2 }}>
                    <button
                        type="button"
                        data-testid="unit-detail-focus-btn"
                        disabled={!snapshot.alive}
                        onClick={() => {
                            tacticalAudio.playClick();
                            onFocusUnit?.(snapshot.x, snapshot.y);
                        }}
                        style={{
                            flex: 1,
                            height: 24,
                            borderRadius: 4,
                            background: 'rgba(56, 189, 248, 0.18)',
                            border: '1px solid rgba(56, 189, 248, 0.48)',
                            color: '#e0f2fe',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: snapshot.alive ? 'pointer' : 'not-allowed',
                            opacity: snapshot.alive ? 1 : 0.45,
                        }}
                    >
                        {isEn ? 'Locate' : '定位视角'}
                    </button>
                    <button
                        type="button"
                        data-testid="unit-detail-follow-btn"
                        disabled={!snapshot.alive}
                        onClick={() => {
                            tacticalAudio.playClick();
                            onToggleFollow?.();
                        }}
                        style={{
                            flex: 1,
                            height: 24,
                            borderRadius: 4,
                            background: following ? 'rgba(250, 204, 21, 0.30)' : 'rgba(148, 163, 184, 0.14)',
                            border: following ? '1px solid #facc15' : '1px solid rgba(148, 163, 184, 0.35)',
                            color: following ? '#fef08a' : '#cbd5e1',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: snapshot.alive ? 'pointer' : 'not-allowed',
                            opacity: snapshot.alive ? 1 : 0.45,
                        }}
                    >
                        {following
                            ? (isEn ? 'Following ✓' : '视角跟随中 ✓')
                            : (isEn ? 'Follow' : '跟随镜头')}
                    </button>
                </div>
            </div>
        </aside>
    );
}

export default React.memo(UnitDetailPanel);
