import { useState } from 'react';
import { useSelector } from 'react-redux';
import { Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { AUTONOMY_GOAL_KINDS as GOAL } from '@silicon-hegemony/core/game/battlefield/autonomy/autonomyGoalPolicy.js';
import { STRATEGIC_BUILDING_KINDS, FORTIFICATION_KINDS } from '@silicon-hegemony/core/game/battlefield/autonomy/strategicWorksites.js';
import { PRODUCTION_WINDOW_CYCLES, STRATEGIC_PRODUCTION_RESOURCES } from '@silicon-hegemony/core/game/battlefield/autonomy/productionObjectives.js';
import { getUnitProductionPlan, getUnitProductionResearch } from '@silicon-hegemony/core/game/eras/unitProductionResearch.js';
import { GROUND_EQUIPMENT_PROFILES } from '@silicon-hegemony/core/game/battlefield/logistics/groundEquipmentProduction.js';
import { MODELED_EQUIPMENT_PROFILES } from '@silicon-hegemony/core/game/battlefield/autonomy/regionalObjectives.js';
import { getPixelModeledUnitName } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { getTransportVehicleProfile, TRANSPORT_MODES } from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { SITE_KIND_LABELS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { FREIGHT_RESOURCE_TYPES, RESOURCE_PROFILES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { autonomyLabel } from './autonomyGoalText.js';

const BUILDING_GOALS = [GOAL.BUILD_STRUCTURES, GOAL.FORTIFY_REGION, GOAL.DEMOLISH_STRUCTURES];
const SCOPE_GOALS = [...BUILDING_GOALS, GOAL.PRODUCTION_TARGET, GOAL.EQUIPMENT_TARGET];
const SELECTABLE = Object.values(GOAL).filter(kind => kind !== GOAL.HOLD_LINE);
const BORDER_GOALS = [GOAL.FOUND_SETTLEMENT, GOAL.ASSAULT_REGION, GOAL.WITHDRAW_REGION,
    GOAL.AIR_PATROL_REGION, GOAL.NAVAL_PATROL_REGION, GOAL.RECON_REGION];

function numberField(label, value, set, limits = {}) {
    return <TextField size="small" type="number" label={label} value={value}
        inputProps={limits} onChange={event => set(event.target.value)} fullWidth />;
}

export function StrategicGoalForm({ factionId, initialTerritoryId, english, onSubmit, busy }) {
    const { t } = useI18n();
    const game = useSelector(state => state.game?.game);
    const [kind, setKind] = useState(GOAL.BUILD_STRUCTURES);
    const [regionIds, setRegionIds] = useState(initialTerritoryId ? [initialTerritoryId] : []);
    const [siteKind, setSiteKind] = useState('granary');
    const [resourceType, setResourceType] = useState('metal');
    const [equipmentKind, setEquipmentKind] = useState('road');
    const [count, setCount] = useState('1');
    const [rateType, setRateType] = useState('absolute');
    const [rate, setRate] = useState('10');
    const [capacity, setCapacity] = useState(false);
    const [money, setMoney] = useState('');
    const [cargo, setCargo] = useState('');
    const [priority, setPriority] = useState(2);
    const [deadline, setDeadline] = useState('');
    const [foodTarget, setFoodTarget] = useState('16');
    const [stockTarget, setStockTarget] = useState('30');

    const building = BUILDING_GOALS.includes(kind);
    const multiple = SCOPE_GOALS.includes(kind);
    const industrial = kind === GOAL.PRODUCTION_TARGET;
    const stockpile = kind === GOAL.STOCKPILE_TARGET;
    const equipment = kind === GOAL.EQUIPMENT_TARGET;
    const requiresOwned = !BORDER_GOALS.includes(kind);
    const towns = game?.totalWarSandbox?.settlements?.byTerritoryId ?? {};
    const territories = Object.values(game?.territories ?? {}).filter(row => (!requiresOwned || row.owner === factionId)
        && (!(industrial || stockpile || kind === GOAL.RESTORE_SETTLEMENT) || towns[row.id]));
    const validRegions = regionIds.filter(id => territories.some(row => row.id === id));
    const allRegions = industrial && !validRegions.length ? territories.map(row => row.id) : validRegions;
    const history = allRegions.map(id => game?.totalWarSandbox?.economy?.bySettlementId?.[towns[id]]?.producedHistory ?? []);
    const hasRate = history.length > 0 && history.every(rows => rows.length >= PRODUCTION_WINDOW_CYCLES);
    const currentOutput = history.reduce((total, rows) => total + rows.reduce((sum, row) => sum + (row[resourceType] ?? 0), 0)
        / Math.max(1, rows.length), 0);
    const sites = kind === GOAL.FORTIFY_REGION ? FORTIFICATION_KINDS : STRATEGIC_BUILDING_KINDS;
    const faction = game?.factions?.[factionId];
    const era = getFactionEraIndex(faction, 0);
    const license = equipment && !TRANSPORT_MODES.includes(equipmentKind) ? getUnitProductionResearch(faction, equipmentKind) : null;
    const lockReason = license && !license.ok ? (english ? license.errorEn : license.error) : '';

    return <Stack component="form" spacing={1.2} onSubmit={event => {
        event.preventDefault();
        if (lockReason) return;
        onSubmit({
            kind, priority,
            ...(validRegions.length ? { regionIds: validRegions, ...(kind === GOAL.RESTORE_SETTLEMENT ? { territoryId: validRegions[0] } : {}) } : {}),
            ...(building ? { siteKind, count: Number(count) } : {}),
            ...(equipment ? { equipmentKind, count: Number(count) } : {}),
            ...(industrial ? { resourceType, allowNewCapacity: capacity,
                ...(rateType === 'absolute' ? { targetOutput: Number(rate) } : { outputDelta: Number(rate) * (rateType === 'decrease' ? -1 : 1) }) } : {}),
            ...(kind === GOAL.RESTORE_SETTLEMENT ? { foodTarget: Number(foodTarget) } : {}),
            ...(stockpile ? { resourceType: FREIGHT_RESOURCE_TYPES.includes(resourceType) ? resourceType : 'food',
                stockTarget: Number(stockTarget) } : {}),
            ...(money !== '' ? { moneyBudget: Number(money) } : {}),
            ...(cargo !== '' ? { cargoBudget: Number(cargo) } : {}),
            ...(deadline !== '' ? { deadlineSeconds: Number(deadline) } : {}),
        });
    }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
            <TextField select fullWidth size="small" label={english ? 'Objective' : '目标类型'} value={kind} onChange={e => {
                const next = e.target.value;
                setKind(next);
                if (next === GOAL.FORTIFY_REGION) setSiteKind(era >= 1 ? 'sandbag_wall' : 'timber_barricade');
                else if (BUILDING_GOALS.includes(next)) setSiteKind('granary');
                if (!SCOPE_GOALS.includes(next)) setRegionIds(prev => prev.slice(0, 1));
            }}>
                {SELECTABLE.map(value => <MenuItem key={value} value={value}>{autonomyLabel(value, english)}</MenuItem>)}
            </TextField>
            <TextField select fullWidth size="small" label={english ? 'Regions' : '目标区域'} value={multiple ? validRegions : validRegions[0] ?? ''}
                SelectProps={{ multiple }} onChange={e => setRegionIds(multiple ? e.target.value : [e.target.value])}
                helperText={multiple && validRegions.length === 0 ? (english ? 'All owned regions when empty' : '未选区域时使用己方范围') : undefined}>
                {territories.map(row => <MenuItem key={row.id} value={row.id}>{(english ? row.enName : row.name) ?? row.id}</MenuItem>)}
            </TextField>
        </Stack>
        {building && <TextField select fullWidth size="small" label={english ? 'Building type' : '建筑类型'} value={siteKind} onChange={e => setSiteKind(e.target.value)}>
            {sites.map(key => <MenuItem key={key} value={key}>{SITE_KIND_LABELS[key]?.[english ? 'en' : 'zh'] ?? key}</MenuItem>)}
        </TextField>}
        {equipment && <TextField select size="small" label={english ? 'Equipment' : '装备类别'} value={equipmentKind} helperText={lockReason || undefined} onChange={e => setEquipmentKind(e.target.value)}>
            {Object.entries(GROUND_EQUIPMENT_PROFILES).map(([key, profile]) => {
                const project = getUnitProductionPlan(key, era);
                return <MenuItem key={key} value={key} disabled={!project}>{project?.[english ? 'unitEn' : 'unitZh'] ?? profile[english ? 'en' : 'zh']}</MenuItem>;
            })}
            {TRANSPORT_MODES.map(key => <MenuItem key={key} value={key}>{getTransportVehicleProfile(key, era)?.[english ? 'labelEn' : 'labelZh'] ?? key}</MenuItem>)}
            {MODELED_EQUIPMENT_PROFILES.map(profile => <MenuItem key={profile.id} value={profile.id} disabled={!getUnitProductionPlan(profile.id, era)}>
                {getPixelModeledUnitName(profile, english ? 'en' : 'zh')}
            </MenuItem>)}
        </TextField>}
        {(building || equipment) && numberField(english ? 'Quantity' : '数量', count, setCount, { min: 1, max: 30, step: 1 })}
        {industrial && <>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <TextField select fullWidth size="small" label={english ? 'Material' : '材料'} value={resourceType} onChange={e => setResourceType(e.target.value)}>
                    {STRATEGIC_PRODUCTION_RESOURCES.map(key => <MenuItem key={key} value={key}>{t(RESOURCE_PROFILES[key].labelKey)}</MenuItem>)}
                </TextField>
                <TextField select fullWidth size="small" label={english ? 'Rate policy' : '调整方式'} value={rateType} onChange={e => setRateType(e.target.value)}>
                    <MenuItem value="absolute">{english ? 'Set output' : '设定绝对产量'}</MenuItem>
                    <MenuItem disabled={!hasRate} value="increase">{english ? 'Increase' : '增加产量'}</MenuItem>
                    <MenuItem disabled={!hasRate} value="decrease">{english ? 'Decrease' : '降低产量'}</MenuItem>
                </TextField>
                {numberField(english ? 'Units per economy cycle' : '每经济周期数量', rate, setRate, { min: 0, step: 0.01 })}
            </Stack>
            <Typography variant="caption">{hasRate
                ? (english ? `Recent average ${currentOutput.toFixed(2)} per cycle` : `近三个周期均值 ${currentOutput.toFixed(2)}`)
                : (english ? 'Relative changes need three completed economy cycles.' : '相对增减量需要三个已结算经济周期。')}</Typography>
            {rateType !== 'decrease' && <FormControlLabel control={<Checkbox checked={capacity} onChange={e => setCapacity(e.target.checked)} />}
                label={english ? 'Allow new capacity within budget' : '允许在预算内扩产'} />}
        </>}
        {kind === GOAL.RESTORE_SETTLEMENT && numberField(english ? 'Food stock target' : '口粮库存目标', foodTarget, setFoodTarget, { min: 1, max: 1000 })}
        {stockpile && <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
            <TextField select fullWidth size="small" label={english ? 'Cargo' : '保障物资'}
                value={FREIGHT_RESOURCE_TYPES.includes(resourceType) ? resourceType : 'food'} onChange={e => setResourceType(e.target.value)}>
                {FREIGHT_RESOURCE_TYPES.map(key => <MenuItem key={key} value={key}>{t(RESOURCE_PROFILES[key].labelKey)}</MenuItem>)}
            </TextField>
            {numberField(english ? 'Stock target' : '目标库存', stockTarget, setStockTarget, { min: 1, step: 1 })}
        </Stack>}
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
            {numberField(english ? 'Funds limit' : '资金上限', money, setMoney, { min: 0, max: 100000 })}
            {numberField(english ? 'Material allowance' : '物资额度', cargo, setCargo, { min: 0, max: 100000 })}
            {numberField(english ? 'Time limit (seconds)' : '时限（秒）', deadline, setDeadline, { min: 5, max: 7200 })}
            <TextField select fullWidth size="small" label={english ? 'Priority' : '优先级'} value={priority} onChange={e => setPriority(Number(e.target.value))}>
                <MenuItem value={1}>{english ? 'Low' : '低'}</MenuItem>
                <MenuItem value={2}>{english ? 'Normal' : '普通'}</MenuItem>
                <MenuItem value={3}>{english ? 'High' : '高'}</MenuItem>
            </TextField>
        </Stack>
        <Button type="submit" variant="contained" data-testid="submit-strategic-objective" disabled={Boolean(lockReason) || busy || (!multiple && validRegions.length !== 1)
            || (industrial && rateType !== 'absolute' && !hasRate) || (industrial && rate === '')}>
            {english ? 'Assign strategic objective' : '下达战略目标'}
        </Button>
    </Stack>;
}
