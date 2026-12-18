import React, { useId, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { CIVIC_FACTORY_LINES, CIVIC_FACTORY_MODES, FACTORY_OUTPUTS, civicFactoryDispatchRestriction } from '@silicon-hegemony/core/game/civilFactoryDispatch.js';
import { PRODUCTION_LINE_TYPES as L } from '@silicon-hegemony/core/game/productionLineCatalog.js';
import { CIVIC_PRODUCTION_FOCUS_VALUES, normalizeProductionFocusPreset } from '@silicon-hegemony/core/game/productionFocusSystem.js';
import { RESOURCE_TYPES as R } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import styles from './CivicProductionDispatch.module.css';

const REGIONAL_LINES = [
    [L.FOOD_PROCESSING, R.FOOD], [L.MEDICAL_SUPPLY, R.MEDICINE],
    [L.POWER_GRID, R.POWER], [L.CHIP_FAB, R.CHIPS],
];

const qty = n => Number((n ?? 0).toFixed(2));

function GranaryCycle({shift,isEn}) {
    if (!shift) return null;
    return <p className={styles.copy} data-testid="civic-granary-machinery">
        {shift.food > 0
            ? (isEn
                ? 'Extra milling last cycle: ' + qty(shift.food) + ' rations; ' + qty(shift.parts) + ' spare parts used.'
                : '上轮磨粮加班：多产 ' + qty(shift.food) + ' 口粮，实耗 ' + qty(shift.parts) + ' 备件。')
            : (isEn ? 'Extra milling did not run last cycle.' : '上轮未开额外磨粮班。')}
    </p>;
}

function LineLimits({line, isEn, resourceLabel}) {
    const limits = line?.schedulingLimits;
    // Older saves have no scheduling trace until the first new cycle.
    if (!limits) return null;
    const constraints = [
        ...(limits.research ? [isEn ? 'Limited by research' : '研发限制'] : []),
        ...((limits.reservedInputs ?? []).length ? [(isEn ? 'Protected input stock: ' : '优先保留库存：')
            + limits.reservedInputs.map(resourceLabel).join(isEn ? ', ' : '、')] : []),
        ...(limits.storage ? [isEn ? 'Limited by output storage or operating stock target' : '受产出仓容或运行库存目标限制'] : []),
        ...(limits.objective ? [isEn ? 'Production objective limit reached' : '受生产目标上限限制'] : []),
        ...(limits.missingInputs ?? []).map(({resource, needed, available}) =>
            (isEn ? 'Input shortfall: ' : '投入短缺：') + resourceLabel(resource) + ' ' + qty(available) + ' / ' + qty(needed)),
    ];
    if (!constraints.length) return null;
    return <ul className={styles.limits} data-testid={'civic-line-limits-' + line.type}>
        {constraints.map(text => <li key={text}>{text}</li>)}
    </ul>;
}

export default function CivicProductionDispatch({state, site, settlement, factionId, isEn, resourceLabel}) {
    const descId = useId();
    const dispatch = useDispatch();
    const [receipt, setReceipt] = useState('');
    const [busy, setBusy] = useState(false);
    const ownsRegion = site.ownerFactionId === factionId && state.territories?.[site.regionId]?.owner === factionId;
    // The map intentionally keeps geometry snapshots stable during economic changes.
    // Subscribe only to the inspected owned settlement so its receipt and next cycle
    // are current even when the map/view hash itself hasn't changed.
    const latestFocus = useSelector(store => ownsRegion
        ? store.game?.game?.totalWarSandbox?.settlements?.byId?.[settlement?.id]?.productionLineFocus?.preset
        : undefined);
    const latestSummary = useSelector(store => ownsRegion
        ? store.game?.game?.totalWarSandbox?.economy?.bySettlementId?.[settlement?.id]
        : undefined);
    if (!state.pixelSandboxEnabled) return null;
    const lineId = Object.hasOwn(CIVIC_FACTORY_LINES, site.kind) ? CIVIC_FACTORY_LINES[site.kind] : null;
    const isTown = site.kind === 'city';
    if (!lineId && !isTown) return null;
    const allowedTown = isTown && state.factions?.[factionId]?.isHuman && settlement?.factionId === factionId
        && site.ownerFactionId === factionId && state.territories?.[site.regionId]?.owner === factionId;
    if (isTown && !allowedTown) return null;
    const restriction = lineId ? civicFactoryDispatchRestriction(state, factionId, site) : null;
    const ownerSummary = allowedTown || (lineId && !restriction)
        ? latestSummary ?? state.totalWarSandbox?.economy?.bySettlementId?.[settlement?.id] : null;
    const lines = ownerSummary?.productionLines?.lines ?? [];
    const prior = ownerSummary?.productionLines?.factoryAssignments?.[site.id];
    const mode = site.civilDispatch?.mode ?? 'normal';
    const focus = normalizeProductionFocusPreset(latestFocus ?? settlement?.productionLineFocus?.preset ?? settlement?.productionFocus);
    const controls = lineId ? CIVIC_FACTORY_MODES : CIVIC_PRODUCTION_FOCUS_VALUES;
    const labels = lineId ? (isEn ? ['Normal','Priority','Pause'] : ['正常','优先','停产'])
        : (isEn ? ['Balanced','Civilian relief','Logistics fuel','Chips and compute'] : ['均衡','民生保供','运输燃料','芯片与算力']);
    const apply = async next => {
        if (busy || restriction || next === (lineId ? mode : focus)) return;
        setBusy(true);
        try {
            const action = lineId
                ? { type: ACTION_TYPES.SANDBOX_SET_CIVIL_FACTORY_MODE, site_id: site.id, mode: next, expectedRevision: site.civilDispatch?.revision ?? 0 }
                : { type: ACTION_TYPES.SANDBOX_SET_CIVIC_PRODUCTION_FOCUS, territory_id: site.regionId, focus_preset: next };
            const result = await dispatch(submitPlayerOperations({ factionId, actions: [action] }));
            const feedback = result?.payload?.playerOperationFeedback;
            setReceipt(feedback?.accepted
                ? (isEn ? 'Scheduling updated. Output changes on the next economy cycle.' : '已更新调度。下个经济周期结算产量。')
                : (feedback?.rejectedReasons?.[0] ?? (isEn ? 'Scheduling was not changed.' : '调度未更改。')));
        } finally {
            setBusy(false);
        }
    };
    const body = <>
        <p id={descId} className={styles.copy}>
            {restriction === 'ownership' ? (isEn ? 'Only the owner of both this site and its territory can schedule it.' : '只有同时拥有该站点及其地块的势力才能排产。')
                : restriction === 'operational' ? (isEn ? 'This site must be operational and not retiring.' : '站点须完工且正常运行，并且未进入退役。')
                : restriction ? (isEn ? 'This site has not reached its operating era.' : '站点尚未达到运行时代。')
                : lineId ? (isEn ? 'Priority takes available production first; pause applies only to this site.' : '优先会先分配可用产能；停产只作用于本站点。')
                : (isEn ? 'Rebalances this settlement’s shared production. It does not override site pauses or create missing inputs.' : '重新分配本聚落产能，不覆盖单站停产，也不会凭空补足原料。')}
        </p>
        {!restriction && <div className={styles.actions} role="group" aria-describedby={descId}
            aria-label={isEn ? (lineId ? 'Factory scheduling mode' : 'Regional production focus') : (lineId ? '单厂排产模式' : '区域生产取向')}>
            {controls.map((option,index) => <button key={option} type="button" className="game-site-inspector-link"
                data-testid={(lineId ? "factory-mode-" : "regional-focus-") + option} disabled={busy} aria-pressed={(lineId ? mode : focus) === option} onClick={() => apply(option)}>
                {labels[index]}
            </button>)}
        </div>}
        {!restriction && <p role="status" className={styles.copy}>{receipt}</p>}
        {lineId && !restriction && <>
            <p className={styles.copy} data-testid="site-dispatch-output">
                {isEn ? 'Last-cycle output: ' : '上周期实际产量：'}
                {prior ? qty(prior.output) + ' ' + resourceLabel(prior.resource) : (isEn ? 'No site result yet' : '本站点尚无结算')}
                {prior && prior.mode !== mode && (isEn ? ' (before the latest mode change)' : '（当前模式修改前）')}
            </p>
            {prior && <p className={styles.copy}>{isEn ? 'Site capacity used: ' : '本站点产能使用：'}{Math.round(prior.utilization * 100)}%</p>}
            <LineLimits line={lines.find(line => line.type === lineId)} isEn={isEn} resourceLabel={resourceLabel} />
            {lineId === L.DATA_CENTER && <p className={styles.copy}>{isEn
                ? 'Chips share this site’s active capacity. See regional production for chip output and inputs.'
                : '芯片产线共用算力中心的可用产能；芯片产量和投入在区域产线结算中查看。'}</p>}
            {!prior && <p className={styles.copy}>{isEn ? 'Output resource: ' : '产出资源：'}{resourceLabel(FACTORY_OUTPUTS[lineId])}</p>}
        </>}
        {!lineId && <ul className={styles.lines}>{REGIONAL_LINES.map(([type,resource]) => {
            const line = lines.find(item => item.type === type);
            return <li key={type} data-testid={'regional-plant-' + type}>
                <strong>{resourceLabel(resource)}</strong>{' · '}
                {line ? qty(line.output[resource]) + (isEn ? ' last cycle' : '（上周期）')
                    : ownerSummary ? (isEn ? 'No active line last cycle' : '上周期无运行产线') : (isEn ? 'No cycle completed yet' : '尚未结算')}
                {type === L.FOOD_PROCESSING && <GranaryCycle shift={line?.civicGranary} isEn={isEn} />}
                <LineLimits line={line} isEn={isEn} resourceLabel={resourceLabel} />
            </li>;
        })}</ul>}
    </>;
    if (isTown) return <details className="game-site-inspector-disclosure" data-testid="regional-production-dispatch">
        <summary>{isEn ? 'Regional production' : '区域产线调度'}</summary>
        {body}
    </details>;
    return <section className={styles.section} data-testid="factory-dispatch">
        <h3 className={styles.heading}>{isEn ? 'Factory schedule' : '单厂排产'}</h3>
        {body}
    </section>;
}
