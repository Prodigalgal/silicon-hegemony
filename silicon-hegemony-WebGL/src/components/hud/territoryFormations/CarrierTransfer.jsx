import { useState } from 'react';
import { Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useDispatch, useSelector } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { isPhysicalStrategicUnit } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { isOperationalAirfield } from '@silicon-hegemony/core/game/missions/airNaval/airfieldParking.js';
import { deckReservations } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';
import { formationSelected, submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

function transferOptions(aircraft, sandbox, sites, territories, crews, english) {
    const owned = (id) => territories[id]?.owner === aircraft.factionId;
    const place = (id) => territories[id]?.name || id;
    if (aircraft.carrierId) {
        return Object.values(sites ?? {}).filter((site) => isOperationalAirfield(site, aircraft.factionId)
            && site.runway && owned(site.regionId)).map((site) => ({
            id: site.id, regionId: site.regionId,
            label: place(site.regionId) + ' · ' + (site.name || (english ? 'Airfield' : '机场')),
        }));
    }
    return Object.values(sandbox.entities.byId).filter((ship) => ship.type === 'carrier' && ship.hp > 0
        && isPhysicalStrategicUnit(ship) && ship.factionId === aircraft.factionId && owned(ship.territoryId)).map((ship) => {
        const { bays, capacity } = deckReservations(sandbox, ship.id);
        const crew = crews?.[ship.id];
        const unavailable = ship.missionId || ship.state !== 'idle' ? (english ? 'Deck closed' : '甲板关闭')
            : crew && (crew.aboard < crew.required || crew.accessOpen) ? (english ? 'Awaiting crew' : '待乘员')
                : bays.size >= capacity ? (english ? 'Full' : '已满') : '';
        return { id: ship.id, regionId: ship.territoryId, disabled: Boolean(unavailable),
            label: [place(ship.territoryId), english ? 'Carrier' : '航母', bays.size + '/' + capacity, unavailable].filter(Boolean).join(' · ') };
    });
}

export function CarrierTransfer({ aircraft, english, disabled }) {
    const dispatch = useDispatch();
    const [submitting, setSubmitting] = useState(false);
    const [selected, select] = useState('');
    const sandbox = useSelector((store) => store.game.game.totalWarSandbox);
    const territories = useSelector((store) => store.game.game.territories);
    const sites = useSelector((store) => store.game.game.worldSites?.byId);
    const crews = useSelector((store) => store.game.game.battlefieldSummary?.strategicCrews);
    const crew = crews?.[aircraft.id];
    const options = transferOptions(aircraft, sandbox, sites, territories, crews, english);
    const target = options.find((option) => option.id === selected)
        ?? options.find((option) => !option.disabled) ?? options[0];
    const aboard = Boolean(aircraft.carrierId);
    const blocked = aboard && !aircraft.deckAvailable ? (english ? 'Wait for the carrier to stop' : '母舰停稳后可起飞')
        : crew && (crew.aboard < crew.required || crew.accessOpen) ? (english ? 'Awaiting pilot' : '等待驾驶员登机并关闭舱盖')
            : !target ? (aboard ? (english ? 'No friendly airfield' : '暂无本方可用机场')
                : (english ? 'No friendly carrier' : '暂无本方航母')) : '';
    const label = aboard ? (english ? 'Fly ashore' : '转场至机场') : (english ? 'Embark' : '转场上舰');
    const submit = async () => {
        if (blocked || disabled || submitting || target?.disabled) return;
        setSubmitting(true);
        try {
            const result = await dispatch(submitPlayerOperations({
                factionId: aircraft.factionId,
                actions: [{ type: ACTION_TYPES.AIR_SORTIE, air_mission: 'transfer', air_station_id: target.id,
                    from_territory_id: aircraft.territoryId, to_territory_id: target.regionId,
                    entityPolicy: { count: 1, entityIds: [aircraft.id] } }],
                metadata: { reason: label + ' · ' + target.label },
            }));
            const feedback = result?.payload?.playerOperationFeedback;
            if (feedback?.accepted > 0) {
                dispatch(formationSelected(null));
                dispatch(showSnackbar({ message: english ? 'Transfer scheduled' : '转场任务已排队', severity: 'success' }));
            } else {
                dispatch(showSnackbar({ message: feedback?.rejectedReasons?.[0] || result?.error?.message
                    || (english ? 'Transfer unavailable' : '当前无法转场'), severity: 'warning' }));
            }
        } finally {
            setSubmitting(false);
        }
    };
    if (blocked) return <Typography variant="caption" color="warning.light">{blocked}</Typography>;
    return <Stack direction="row" alignItems="center" spacing={0.7} sx={{ mt: 0.75 }}>
        <TextField select size="small" label={english ? 'Destination' : '转场目的地'} value={target.id}
            onChange={(event) => select(event.target.value)} sx={{ flex: 1, minWidth: 0, '& .MuiSelect-select': { fontSize: '0.75rem' } }}>
            {options.map((option, index) => <MenuItem key={option.id} value={option.id} disabled={option.disabled}>
                {options.length > 1 && (index + 1) + '. '}{option.label}
            </MenuItem>)}
        </TextField>
        <Button data-testid={`transfer-aircraft-${aircraft.id}`} size="small" variant="outlined"
            disabled={disabled || submitting || target.disabled} onClick={submit}>{label}</Button>
    </Stack>;
}
