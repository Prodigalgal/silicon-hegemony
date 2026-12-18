import CivicShuttleDispatch from './CivicShuttleDispatch.jsx';
import CivicProductionDispatch from './CivicProductionDispatch.jsx';
import CivicFreightLedger from './CivicFreightLedger.jsx';
import { autonomyLabel } from './autonomyGoalText.js';
import { civicPrerequisiteLabel } from './civicPrerequisiteLabels.js';
import { getCivicConstructionStatus, hasCivicConstructionRequirements } from '@silicon-hegemony/core/game/civicPrerequisites.js';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { civicSiteNavigation } from './civicSiteNavigation.js';
import { useDispatch } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import {
    SITE_KIND_LABELS,
    WORLD_SITE_KINDS,
} from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getEraSiteLabel } from '@silicon-hegemony/core/game/eras/eraSitePresentation.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getWorldSiteEraTier, getSiteEraUpgradeCost } from '@silicon-hegemony/core/game/sovereignty/siteUpgrade.js';
import { AMMUNITION_RESOURCE_TYPES, ammunitionBudgetShares, RESOURCE_PROFILES, RESOURCE_TYPES, RESOURCE_TYPE_VALUES, resolveSettlementStorageCap } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { getSiteModelMetrics } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { getAirfieldApron } from '@silicon-hegemony/core/game/sovereignty/sites/airfieldApronGeometry.js';
import { translations } from '@silicon-hegemony/core/i18n/translations.js';
import { SettlementGoalControl } from './AutonomyGoalsControls.jsx';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { humanCareSnapshot } from '@silicon-hegemony/core/game/battlefield/simulation/humanCostLedger.js';

const PRODUCTION_BY_KIND = {
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: [...AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES.INFANTRY_EQUIPMENT],
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: [RESOURCE_TYPES.INDUSTRIAL_MATERIALS],
    [WORLD_SITE_KINDS.FARMSTEAD]: [RESOURCE_TYPES.FOOD],
    [WORLD_SITE_KINDS.GRANARY]: [RESOURCE_TYPES.FOOD],
    forestry_camp: [RESOURCE_TYPES.LOGS],
    ore_mine: [RESOURCE_TYPES.ORE, RESOURCE_TYPES.STONE],
    quarry: [RESOURCE_TYPES.STONE],
    coal_mine: [RESOURCE_TYPES.COAL],
    oil_well: [RESOURCE_TYPES.CRUDE_OIL],
    sawmill: [RESOURCE_TYPES.WOOD],
    smelter: [RESOURCE_TYPES.METAL],
    masonry_kiln: [RESOURCE_TYPES.MASONRY],
    machine_works: [RESOURCE_TYPES.MACHINE_PARTS],
    refinery: [RESOURCE_TYPES.FUEL],
};

const STORAGE_ROWS = RESOURCE_TYPE_VALUES;

function totalCare(recovery, field) {
    return recovery.civilians[field] + recovery.responders[field] + recovery.soldiers[field];
}

function formatNumber(value) {
    const n = Number(value) || 0;
    return Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`;
}

export default function SiteDetailPanel({ siteId, gameStateData, language, playerFactionId, onInspectSite, onClose, freightRoute, onFreightRoute }) {
    const isEn = String(language || 'zh').toLowerCase().startsWith('en');
    const dispatch=useDispatch();
    const titleId = useId();
    const panelRef = useRef(null);
    useEffect(() => {
        const panel = panelRef.current;
        if (!panel) return;
        panel.scrollTop = 0;
        panel.focus({ preventScroll: true });
    }, [siteId]);
    const [recoveryNotice,setRecoveryNotice]=useState(null);
    const [askingRecovery,setAskingRecovery]=useState(false);
    const requestRecovery=async need=>{
        if(askingRecovery) return;
        setAskingRecovery(true);
        try {
            const {kind,siteKind,territoryId,count,priority}=need;
            const result=await dispatch(submitPlayerOperations({factionId:playerFactionId,actions:[{
                type:ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,kind,siteKind,territoryId,count,priority,
                requestId:globalThis.crypto?.randomUUID?.()??`recovery-${siteKind}-${Date.now()}`,
            }]}));
            const feedback = result?.payload?.playerOperationFeedback;
            setRecoveryNotice({id:siteId, text:feedback?.accepted
                ? (isEn?'Recovery objective created.':'已建立恢复目标。')
                : (feedback?.rejectedReasons?.[0]??(isEn?'Objective not accepted.':'恢复目标未获接受。'))});
        } finally { setAskingRecovery(false); }
    };
    const resourceLabel = (resource) => translations[isEn ? 'en' : 'zh'][RESOURCE_PROFILES[resource]?.labelKey] ?? resource;
    const view = useMemo(() => {
        const site = gameStateData?.worldSites?.byId?.[siteId];
        if (!site) return null;
        const faction = gameStateData?.factions?.[site.ownerFactionId] || null;
        const factionEra = getFactionEraIndex(faction, 3);
        const eraTier = getWorldSiteEraTier(site);
        const fallback = SITE_KIND_LABELS[site.kind] || { zh: site.kind, en: site.kind };
        const name = getEraSiteLabel(site.kind, eraTier, isEn ? 'en' : 'zh', fallback) || (isEn ? site.enName : site.name) || site.id;
        const regionId = site.regionId;
        const settlements = gameStateData?.totalWarSandbox?.settlements;
        const settleId = settlements?.byTerritoryId?.[regionId];
        const regionSettlement = settlements?.byId?.[settleId];
        const settlement = regionSettlement?.factionId === site.ownerFactionId ? regionSettlement : null;
        const territory = regionId ? gameStateData?.territories?.[regionId] : null;
        const storage = settlement?.storage || null;
        const production = gameStateData?.pixelSandboxEnabled && factionEra < 2 && site.kind === WORLD_SITE_KINDS.CITY
            ? [RESOURCE_TYPES.FOOD, ...AMMUNITION_RESOURCE_TYPES.filter((_,i) => ammunitionBudgetShares(factionEra)[i] > 0), RESOURCE_TYPES.INFANTRY_EQUIPMENT]
            : (PRODUCTION_BY_KIND[site.kind] || []).filter(resource => {
                const index = AMMUNITION_RESOURCE_TYPES.indexOf(resource);
                return index < 0 || ammunitionBudgetShares(factionEra)[index] > 0;
            });
        const upgradeCost = eraTier < factionEra ? getSiteEraUpgradeCost(site, eraTier + 1) : null;
        return {
            site, faction, factionEra, eraTier, name, teamName: faction?.name || site.ownerFactionId,
            teamColor: faction?.color || '#94a3b8', settlement, territory, storage, production, upgradeCost,
        };
    }, [siteId, gameStateData, isEn]);

    const siteNavigation = useMemo(() => civicSiteNavigation(gameStateData?.worldSites?.byId,
        view?.site, playerFactionId, view?.territory?.owner),
    [gameStateData?.worldSites?.byId, view?.site, view?.territory?.owner, playerFactionId]);
    if (!view) return null;
    const { site, factionEra, eraTier, name, teamName, teamColor, settlement, territory, storage, production, upgradeCost } = view;
    const maxHp = Math.max(0, Number(site.maxHp) || 0);
    const hp = Number.isFinite(site.hp) ? Math.max(0, site.hp) : maxHp;
    const hpPct = maxHp ? Math.min(100, Math.round(hp / maxHp * 100)) : null;
    const dimensions = getSiteModelMetrics(site, factionEra);
    const prerequisiteBlock = site.status === 'constructing' && site.ownerFactionId === playerFactionId
        && hasCivicConstructionRequirements(site.kind) ? getCivicConstructionStatus(gameStateData,
            site.ownerFactionId, site.kind, factionEra, site.regionId).missing : [];
    const apron = site.status === 'ruined' ? null : getAirfieldApron(site.runway);
    const recovery = (site.kind === WORLD_SITE_KINDS.CITY || site.kind === WORLD_SITE_KINDS.HOSPITAL)
        && playerFactionId && site.ownerFactionId === playerFactionId && territory?.owner === playerFactionId
        ? humanCareSnapshot(getBattlefieldSimulation(gameStateData.battlefieldSessionId), gameStateData, playerFactionId, site.regionId) : null;
    const provision = territory?.owner === playerFactionId && settlement
        ? gameStateData.totalWarSandbox?.economy?.bySettlementId?.[settlement.id]?.civilianProvision : null;
    const grid=territory?.owner===playerFactionId&&settlement
        ? gameStateData.totalWarSandbox?.economy?.bySettlementId?.[settlement.id]?.civilianGrid:null;
    const clinic = recovery?.clinics[site.regionId];
    const trend = recovery?.recovery?.[site.regionId] ?? [];
    const recentRecovery = trend.at(-1);
    const previousRecovery = trend.at(-2);
    const sheltered = recovery ? recovery.refuge.indoors + recovery.refuge.assembly : 0;
    const inEvacuation = recovery ? recovery.refuge.leavingWork + recovery.refuge.leavingRefuge : 0;
    const progressPct = site.status === 'constructing'
        ? Math.max(0, Math.min(100, Math.round((Number(site.buildProgress) || 0) * 100)))
        : null;

    return (
        <aside
            ref={panelRef}
            aria-labelledby={titleId}
            tabIndex={-1}
            className="game-site-inspector"
            data-testid="site-detail-panel"
            data-site-id={site.id}
            onKeyDown={event => {
                if (event.defaultPrevented || !event.currentTarget.contains(event.target)) return;
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    onClose?.();
                }
            }}
            style={{
                padding: '12px 13px',
                borderRadius: 10,
                border: '1px solid rgba(56,189,248,0.35)',
                background: 'linear-gradient(180deg, rgba(9,20,36,0.97), rgba(7,15,28,0.96))',
                boxShadow: '0 14px 38px rgba(2,8,20,0.6)',
                color: '#e2e8f0',
                zIndex: 26,
                pointerEvents: 'auto',
                fontSize: 11.5,
            }}
        >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div>
                    <div style={{ fontSize: 9, letterSpacing: 1.2, color: '#38bdf8', textTransform: 'uppercase' }}>
                        {isEn ? 'BUILDING' : '建筑详情'}
                    </div>
                    <h2 id={titleId} style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#f8fafc', lineHeight: 1.25 }}>{name}</h2>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, color: teamColor, fontSize: 10.5, fontWeight: 700 }}>
                        <span style={{ width: 8, height: 8, borderRadius: 4, background: teamColor, boxShadow: `0 0 6px ${teamColor}` }} />
                        {teamName}
                    </div>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label={isEn ? 'Close' : '关闭'}
                    style={{
                        border: '1px solid rgba(148,163,184,0.35)',
                        background: 'rgba(15,23,42,0.7)',
                        color: '#cbd5e1',
                        borderRadius: 6,
                        width: 32,
                        height: 32,
                        flexShrink: 0,
                        cursor: 'pointer',
                        lineHeight: '18px',
                    }}
                >×</button>
            </div>

            {siteNavigation.town && (
                <button type="button" className="game-site-inspector-link"
                    data-testid="site-inspect-town"
                    onClick={() => onInspectSite?.(siteNavigation.town.id)}>
                    {isEn ? 'Open settlement overview' : '查看所属聚落'}
                </button>
            )}
            {siteNavigation.facilities.length > 0 && (
                <details key={siteId + ':facilities'} className="game-site-inspector-disclosure" data-testid="site-civic-facilities">
                    <summary>{isEn ? 'Civilian facilities' : '民用设施'} ({siteNavigation.facilities.length})</summary>
                    <ul className="game-site-inspector-list">
                        {siteNavigation.facilities.map(facility => {
                            const fallback = SITE_KIND_LABELS[facility.kind] || { en: facility.kind, zh: facility.kind };
                            const label = getEraSiteLabel(facility.kind, getWorldSiteEraTier(facility), isEn ? 'en' : 'zh', fallback);
                            const siteName = (isEn ? facility.enName || facility.name : facility.name);
                            return <li key={facility.id}>
                                <button type="button" className="game-site-inspector-link"
                                    data-testid={"site-drilldown-" + facility.id}
                                    onClick={() => onInspectSite?.(facility.id)}>
                                    {siteName && siteName !== label ? label + ' · ' + siteName : label}
                                </button>
                            </li>;
                        })}
                    </ul>
                </details>
            )}

            {Boolean(playerFactionId && gameStateData.pixelSandboxEnabled && settlement
                && site.kind === WORLD_SITE_KINDS.CITY && site.ownerFactionId === playerFactionId
                && territory?.owner === playerFactionId) && (
                <div style={{ marginTop: 10 }}>
                    <SettlementGoalControl key={site.id} territoryId={site.regionId}
                        factionId={playerFactionId} worldSites={gameStateData.worldSites} />
                </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 10px', marginTop: 10 }}>
                <Info label={isEn ? 'Status' : '状态'} value={site.status === 'constructing' ? (isEn ? 'Under construction' : '施工中') : site.status === 'ruined' ? (isEn ? 'Ruined' : '废墟') : (isEn ? 'Operational' : '运转中')} />
                {prerequisiteBlock.length > 0 && <Info label={isEn ? 'Construction paused' : '施工暂停'}
                    value={prerequisiteBlock.map(row => civicPrerequisiteLabel(row, isEn)).join(isEn ? '; ' : '；')} highlight />}
                <Info label={isEn ? 'Level' : '等级'} value={`Lv.${Number(site.level) || 1}`} />
                <Info label={isEn ? 'Building era' : '建筑时代'} value={`E${eraTier} / E${factionEra}`} highlight={eraTier < factionEra} />
                <Info label={isEn ? 'Region' : '所在区域'} value={territory?.name || site.regionId || '—'} />
                {dimensions && <Info label={isEn ? 'Span / height' : '跨度 / 高度'} value={`${(dimensions.authoredSpan * dimensions.scale * METRES_PER_WORLD_UNIT).toFixed(1)} / ${(dimensions.height * METRES_PER_WORLD_UNIT).toFixed(1)} m`} />}
                {site.runway && site.status !== 'ruined' && (
                    <Info label={isEn ? 'Runway' : '跑道'} value={`${Math.round(site.runway.length * METRES_PER_WORLD_UNIT)} × ${Math.round(site.runway.width * METRES_PER_WORLD_UNIT)} m`} />
                )}
                {apron && <Info label={isEn ? 'Parking bays' : '停机位'} value={apron.bays} />}
            </div>

            {hpPct !== null && <div style={{ marginTop: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: 10 }}>
                    <span>{isEn ? 'Durability' : '耐久'}</span><span>{formatNumber(hp)} / {formatNumber(maxHp)} · {hpPct}%</span>
                </div>
                <div style={{ height: 5, borderRadius: 3, background: 'rgba(148,163,184,0.18)', overflow: 'hidden', marginTop: 3 }}>
                    <div style={{ width: `${hpPct}%`, height: '100%', background: hpPct > 55 ? '#22c55e' : hpPct > 25 ? '#f59e0b' : '#ef4444' }} />
                </div>
            </div>}

            {progressPct !== null && (
                <div style={{ marginTop: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#94a3b8', fontSize: 10 }}>
                        <span>{isEn ? 'Construction' : '施工进度'}</span><span>{progressPct}%</span>
                    </div>
                    <div style={{ height: 5, borderRadius: 3, background: 'rgba(148,163,184,0.18)', overflow: 'hidden', marginTop: 3 }}>
                        <div style={{ width: `${progressPct}%`, height: '100%', background: '#38bdf8' }} />
                    </div>
                    {site.materialsRequired > 0 && (
                        <Info label={isEn ? 'Material deliveries' : '建材到货批次'} value={`${formatNumber(site.materialsDelivered)} / ${formatNumber(site.materialsRequired)}`} />
                    )}
                </div>
            )}

            {grid && site.kind===WORLD_SITE_KINDS.CITY && <section data-testid="civil-power-grid" style={{marginTop:10}}>
                <SectionTitle>{isEn?'Local power grid':'区域电网'}</SectionTitle>
                <Info label={isEn?'Received / sent / losses':'受电 / 送电 / 线损'}
                    value={[grid.imported,grid.exported,grid.loss].map(value=>Number(value.toFixed(2))).join(' / ')} />
            </section>}
            <CivicProductionDispatch key={'production:'+site.id} state={gameStateData} site={site} settlement={settlement}
                factionId={playerFactionId} isEn={isEn} resourceLabel={resourceLabel} />
            {site.kind === WORLD_SITE_KINDS.MOTOR_POOL && <CivicShuttleDispatch key={site.id} state={gameStateData} site={site} factionId={playerFactionId} isEn={isEn} />}
            {['city','material_warehouse','supply_depot','fuel_depot','granary'].includes(site.kind) &&
                <CivicFreightLedger key={'freight:'+site.id} state={gameStateData} site={site} factionId={playerFactionId}
                    isEn={isEn} resourceLabel={resourceLabel} onInspectSite={onInspectSite} route={freightRoute} onRoute={onFreightRoute} />}

            {provision && (site.kind === WORLD_SITE_KINDS.CITY || site.kind === WORLD_SITE_KINDS.HOSPITAL) && (
                <section data-testid="civilian-provision" aria-label={isEn ? 'Essential supplies' : '民生保供'} style={{ marginTop: 10 }}>
                    <SectionTitle>{isEn ? 'Essential supplies' : '民生保供'}</SectionTitle>
                    <Info label={isEn ? 'Food served / needed' : '粮食供应 / 需求'} value={Number(provision.food.used.toFixed(2)) + ' / ' + Number(provision.food.requested.toFixed(2))} />
                    {provision.food.unmet > 0 && <Info label={isEn ? 'Food shortfall' : '粮食缺口'} highlight
                        value={Number(provision.food.unmet.toFixed(2))} />}
                    <Info label={isEn ? 'Medicine served / needed' : '药品供应 / 需求'} value={Number(provision.medicine.used.toFixed(2)) + ' / ' + Number(provision.medicine.requested.toFixed(2))} />
                    {provision.medicine.unmet > 0 && <Info label={isEn ? 'Medicine shortfall' : '药品缺口'} highlight
                        value={Number(provision.medicine.unmet.toFixed(2))} />}
                    {(provision.food.productionPrioritized || provision.medicine.productionPrioritized) &&
                        <Info label={isEn ? 'Input priority' : '产线投入优先'} value={isEn ? 'Essential services' : '民生优先'} />}
                </section>
            )}

            {recovery && (clinic || recovery.recent.length > 0 || sheltered || inEvacuation || recovery.aid.waiting > 0 || recentRecovery || recovery.needs?.length) ? (
                <section data-testid="settlement-medical-aftermath" aria-label={isEn ? 'Regional health and recovery' : '区域救护与恢复'} style={{ marginTop: 10 }}>
                    <SectionTitle>{isEn ? 'Regional health and recovery' : '区域救护与恢复'}</SectionTitle>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px 10px', marginTop: 5 }}>
                        {clinic && <>
                            <Info label={isEn ? 'Occupied / capacity' : '占用床位 / 容量'} value={clinic.occupied + ' / ' + clinic.beds} />
                            <Info label={isEn ? 'Incoming' : '正在转来'} value={clinic.incoming} />
                            <Info label={isEn ? 'Medicine / food stock' : '药品 / 粮食库存'} value={formatNumber(clinic.medicine) + ' / ' + formatNumber(clinic.food)} />
                        </>}
                        <Info label={isEn ? 'Waiting for aid / admission' : '等待救护 / 入院'} value={recovery.aid.waiting + ' / ' + recovery.aid.waitingAdmission} />
                        <Info label={isEn ? 'Sheltered / in transit' : '避难中 / 转移途中'} value={sheltered + ' / ' + inEvacuation} />
                        <Info label={isEn ? 'Treated / recovered here' : '本区收治 / 康复'} value={totalCare(recovery, 'admitted') + ' / ' + totalCare(recovery, 'recovered')} />
                        <Info label={isEn ? 'Civilian injuries / deaths' : '平民受伤 / 死亡'} value={recovery.civilians.injured + ' / ' + recovery.civilians.deceased} />
                        <Info label={isEn ? 'Service injuries / deaths' : '勤务与军人受伤 / 死亡'}
                            value={(recovery.soldiers.injured + recovery.responders.injured) + ' / ' + (recovery.soldiers.deceased + recovery.responders.deceased)} />
                        <Info label={isEn ? 'Medicine / food used for admissions' : '入院消耗药品 / 粮食'} value={recovery.admissionMedicine + ' / ' + recovery.admissionFood} />
                        <Info label={isEn ? 'Transport fuel used' : '转运消耗燃料'} value={recovery.evacuationFuel} />
                    {recovery.needs?.length>0 && <ul data-testid="district-recovery-needs" style={{paddingInlineStart:16}}>
                        {recovery.needs.map(need=><li key={need.siteKind}>
                            <button type="button" disabled={askingRecovery} onClick={()=>requestRecovery(need)}
                                style={{minHeight:28}}>{autonomyLabel(need.reason,isEn)}</button>
                        </li>)}
                    </ul>}
                    {recoveryNotice?.id===siteId && <p role="status">{recoveryNotice.text}</p>}
                    {recentRecovery && <>
                        <Info label={isEn ? 'Civilians / working / unavailable' : '平民 / 在岗 / 暂离岗'}
                            value={recentRecovery.population + ' / ' + recentRecovery.working + ' / ' + recentRecovery.unavailable} />
                        <Info label={isEn ? 'Operational housing levels' : '可使用住宅等级合计'} value={recentRecovery.housingLevels} />
                        {recentRecovery.foodOutput != null && <Info label={isEn ? 'Food output per cycle' : '最近周期粮食产出'}
                            value={formatNumber(recentRecovery.foodOutput) + (previousRecovery?.foodOutput != null
                                ? (isEn ? ' · previous ' : ' · 上期 ') + formatNumber(previousRecovery.foodOutput) : '')} />}
                    </>}
                    </div>
                </section>
            ) : null}

            {production.length > 0 && (
                <section style={{ marginTop: 10 }}>
                    <SectionTitle>{isEn ? 'Potential output' : '可产出物资'}</SectionTitle>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
                        {production.map((res) => (
                            <span key={res} style={chipStyle('#34d399')}>
                                {resourceLabel(res)}
                            </span>
                        ))}
                    </div>
                </section>
            )}

            {storage && (
                <details key={siteId + ':stocks'} className="game-site-inspector-disclosure" data-testid="site-settlement-stock">
                    <summary>{isEn ? 'Settlement stock' : '所属聚落库存'}</summary>
                    <div className="game-site-stock-grid">
                        {STORAGE_ROWS.filter(res => res !== RESOURCE_TYPES.COMPUTE || factionEra >= 3).map((res) => {
                            const cap = resolveSettlementStorageCap(res, settlement, territory);
                            const value = Number(storage[res]) || 0;
                            const ratio = cap > 0 ? Math.min(1, value / cap) : 0;
                            return (
                                <div key={res} className="game-site-stock-row">
                                    <span>{resourceLabel(res)}</span>
                                    <span style={{ color: ratio <= 0.2 ? '#f87171' : '#e2e8f0', fontVariantNumeric: 'tabular-nums' }}>
                                        {formatNumber(value)}<span style={{ color: '#64748b' }}>/{formatNumber(cap)}</span>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </details>
            )}

            {upgradeCost && (
                <div style={{ marginTop: 10, padding: '7px 8px', borderRadius: 7, border: '1px dashed rgba(251,191,36,0.5)', background: 'rgba(251,191,36,0.08)', color: '#fcd34d', fontSize: 10.5, lineHeight: 1.5 }}>
                    {isEn
                        ? `Building era lags behind the faction (E${eraTier} < E${factionEra}). Choose the same building type in the build bar and click this site to renovate (≈${upgradeCost.money} funds + materials).`
                        : `建筑时代落后于势力（E${eraTier} < E${factionEra}）。在建造栏选择同类建筑并点击本建筑即可翻新，约需 ${upgradeCost.money} 军费与建材。`}
                </div>
            )}

            <div style={{ marginTop: 9, color: '#64748b', fontSize: 9.5 }}>
                {isEn ? 'Tip: held sites keep their era until renovated.' : '提示：建筑不会随时代晋升自动升级，需单独翻新。'}
            </div>
        </aside>
    );
}

function Info({ label, value, highlight = false }) {
    return (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ color: '#94a3b8' }}>{label}</span>
            <span style={{ color: highlight ? '#fbbf24' : '#f1f5f9', fontWeight: 700 }}>{value}</span>
        </div>
    );
}

function SectionTitle({ children }) {
    return (
        <div style={{ color: '#7dd3fc', fontSize: 9.5, letterSpacing: 1.1, textTransform: 'uppercase', fontWeight: 800 }}>
            {children}
        </div>
    );
}

function chipStyle(color) {
    return {
        padding: '1px 6px',
        borderRadius: 999,
        fontSize: 9.5,
        color,
        border: `1px solid ${color}66`,
        background: `${color}1f`,
    };
}
