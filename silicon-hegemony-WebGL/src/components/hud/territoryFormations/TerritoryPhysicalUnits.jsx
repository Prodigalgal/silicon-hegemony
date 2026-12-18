import { Box, Button, LinearProgress, Stack, Typography } from '@mui/material';
import { useSelector } from 'react-redux';
import { formatMissionTypeLabel } from '@silicon-hegemony/core/game/formatters/combatTextFormatter.js';
import { getStrategicLauncherStockpile } from '@silicon-hegemony/core/game/strategicCoverage.js';
import { isStrategicLauncherEntity } from '@silicon-hegemony/core/game/strategicWeaponCatalog.js';
import { formationSelected, formationSelectionToggled } from '@silicon-hegemony/core/store/gameSlice.js';
import { canCancelTransfer } from '@silicon-hegemony/core/game/missions/airNaval/formationAirOperations.js';
import { CarrierTransfer } from './CarrierTransfer.jsx';
import { BoardPieceChargeControl } from './BoardPieceChargeControl.jsx';

const flightPhases = {
    parked: ['停机', 'Parked'], takeoff_roll: ['起飞滑跑', 'Takeoff roll'], climb: ['爬升', 'Climb'],
    waiting_for_clearance: ['在机位排队', 'Queued at stand'], taxi_out: ['滑向跑道', 'Taxiing out'],
    hold_short: ['等待进入跑道', 'Holding short'], line_up: ['对准跑道', 'Lining up'], taxi_in: ['滑回机位', 'Taxiing to stand'],
    fold_wings: ['折叠机翼', 'Folding wings'], unfold_wings: ['展开机翼', 'Unfolding wings'],
    outbound: ['飞往目标', 'Outbound'], inbound: ['返场巡航', 'Inbound'], final: ['进近', 'Final approach'],
    rollout: ['接地滑停', 'Landing roll'], turnaround: ['跑道掉头', 'Runway turnaround'],
    spool: ['旋翼起转', 'Rotor run-up'], vertical_takeoff: ['垂直起飞', 'Vertical takeoff'],
    hover: ['悬停', 'Hover'], vertical_landing: ['垂直降落', 'Vertical landing'], shutdown: ['旋翼停转', 'Rotor shutdown'],
};

export function TerritoryPhysicalUnits({ units, activeFaction, entities, missions, territories, selectedIds,
    language, t, dispatch, submitting, onRecall }) {
    const english = language === 'en';
    const crews = useSelector((store) => store.game.game?.battlefieldSummary?.strategicCrews);
    return (
        <Stack spacing={0.65}>
            {units.map((unit) => {
                const active = unit.missionId ? missions[unit.missionId] : null;
                const returning = active?.metadata?.navalRecall || active?.metadata?.navalActionResolvedAtMs != null
                    || active?.metadata?.airRecall || active?.metadata?.airResolvedUnitIds?.includes(unit.id);
                const plan = active?.metadata?.airFlightPlansById?.[unit.id];
                const destination = plan?.diverted ? plan.arrivalTerritoryId
                    : returning ? (unit.airframe ? unit.territoryId : active.sourceTerritoryIds?.[0]) : active?.targetTerritoryId;
                const target = destination ? territories?.[destination] : null;
                const playerOwned = activeFaction?.isHuman && unit.factionId === activeFaction.id;
                const selected = selectedIds.includes(unit.id);
                const title = english ? unit.formationEnName : unit.formationName;
                const missionName = active ? formatMissionTypeLabel(active.type, language) : t('formations.statusStandby');
                const groundRecall = active?.metadata?.airFlightPlansById?.[unit.id]?.groundRecall;
                const returnLabel = groundRecall ? (english ? 'Takeoff cancelled' : '已中止起飞') : unit.airframe
                    ? (english ? 'Returning to base' : '返场中') : (english ? 'Returning to port' : '返航中');
                const status = plan?.diverted ? (english ? 'Diverting' : '备降中')
                    : returning || active?.metadata?.airRecovery ? returnLabel : active?.metadata?.airMission === 'transfer'
                    ? (english ? 'Transferring' : '转场中') : missionName;
                const phase = flightPhases[unit.flightPhase]?.[english ? 1 : 0];
                const stock = isStrategicLauncherEntity(unit) ? getStrategicLauncherStockpile(entities[unit.id]) : null;
                const crew = playerOwned ? crews?.[unit.id] : null;
                return (
                    <Box key={unit.id} data-testid={`physical-unit-card-${unit.id}`} sx={{ p: 0.75, border: '1px solid',
                        borderRadius: '8px', borderColor: selected ? 'warning.main' : 'divider', bgcolor: 'rgba(15, 23, 42, 0.56)' }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.75}>
                            <Box sx={{ minWidth: 0 }}>
                                {playerOwned ? (
                                    <Button size="small" variant="text" aria-pressed={selected} data-testid={`select-physical-unit-${unit.id}`}
                                        onClick={(event) => dispatch(event.ctrlKey || event.metaKey || event.shiftKey
                                            ? formationSelectionToggled(unit.id) : formationSelected(selected ? null : unit.id))}
                                        sx={{ p: 0, minWidth: 0, textTransform: 'none', fontWeight: 700 }}>
                                        {title}
                                    </Button>
                                ) : <Typography variant="body2" fontWeight={700}>{title}</Typography>}
                                <Typography variant="caption" color="text.secondary" display="block">
                                    {target ? `${status} → ${target.name || target.id}` : status}
                                    {stock !== null && (english ? ` · ${stock} missiles` : ` · 导弹 ${stock} 枚`)}
                                    {crew && (english ? ` · Crew ${crew.aboard}/${crew.required}` : ` · 乘员 ${crew.aboard}/${crew.required}`)}
                                </Typography>
                            </Box>
                            {playerOwned && active && !returning && canCancelTransfer(active) && <Button size="small" variant="outlined" disabled={submitting}
                                sx={onRecall ? undefined : { display: 'none' }}
                                onClick={() => onRecall?.(active.id)}>{english ? 'Recall' : '撤回任务'}</Button>}
                        </Stack>
                        <LinearProgress variant="determinate" value={unit.hpPct}
                            aria-label={english ? 'Unit condition' : '单位完好度'}
                            color={unit.hpPct < 50 ? 'warning' : 'primary'} sx={{ my: 0.45, height: 3, borderRadius: 2 }} />
                        <Typography variant="caption" className="sh-mono" color="text.secondary">
                            {english ? 'Condition' : '完好度'} {unit.hp}/{unit.maxHp}
                        </Typography>
                        {playerOwned && unit.deck && <Typography variant="caption" display="block" color="info.light">
                            {english ? 'Deck slots ' : '甲板机位 '}{unit.deck.occupied}/{unit.deck.capacity}
                            {' · '}{!unit.deck.available ? (english ? 'Underway' : '航行中，暂停起降')
                                : unit.deck.busy ? (english ? 'Flight operations' : '有起降任务，暂缓启航')
                                    : (english ? 'Select a carrier fighter to embark' : '选中舰载战斗机可调入')}
                        </Typography>}
                        {playerOwned && unit.deckBay && !active && <Typography variant="caption" display="block" color="info.light">
                            {english ? 'Deck stand ' : '甲板机位 '}{unit.deckBay}
                            {unit.deckAvailable ? (english ? ' · Folded' : ' · 折翼停放') : (english ? ' · Underway' : ' · 随舰航行')}
                        </Typography>}
                        {unit.type === 'heavy_event_carrier' && <BoardPieceChargeControl entity={entities[unit.id]}
                            english={english} disabled={submitting || !playerOwned || territories[unit.territoryId]?.owner !== unit.factionId} />}
                        {selected && playerOwned && unit.hull && <Typography variant="caption" display="block" color="text.secondary">
                            {english ? 'Hull' : '船体'} {unit.hull.lengthMetres} × {unit.hull.beamMetres} m
                            {english ? ' · Draft ' : ' · 吃水 '}{unit.hull.draftMetres} m
                            {english ? ' · Speed ' : ' · 航速 '}{unit.speedMetresPerSec.toFixed(1)} m/s
                        </Typography>}
                        {selected && playerOwned && unit.airframe && <Stack>
                            <Typography variant="caption" color="text.secondary">
                                {unit.airframe.vertical ? (english ? 'Rotor diameter' : '旋翼直径') : (english ? 'Wingspan' : '翼展')}
                                {' '}{unit.airframe.spanMetres} m · {english ? 'Length' : '机长'} {unit.airframe.lengthMetres} m
                                {unit.parkingBay && (english ? ` · Stand ${unit.parkingBay}` : ` · ${unit.parkingBay} 号机位`)}
                                {unit.wingFold > 0.99 && (english ? ` · Folded ${unit.foldedSpan} m` : ` · 折翼后 ${unit.foldedSpan} m`)}
                                {unit.hook > 0.5 && (english ? ' · Hook down' : ' · 尾钩放下')}
                            </Typography>
                            <Typography variant="caption" color="text.secondary" data-testid={`flight-phase-${unit.id}`}>
                                {phase} · {english ? 'Relative altitude' : '相对起降点高度'} {unit.altitudeMetres.toFixed(1)} m
                                {english ? ' · Ground speed ' : ' · 地速 '}{unit.speedMetresPerSec.toFixed(1)} m/s
                            </Typography>
                            {!active && unit.foldedSpan && <CarrierTransfer aircraft={unit} english={english} disabled={submitting} />}
                        </Stack>}
                    </Box>
                );
            })}
        </Stack>
    );
}
