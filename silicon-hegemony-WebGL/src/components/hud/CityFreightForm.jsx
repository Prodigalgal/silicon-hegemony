import { useState } from 'react';
import { useSelector } from 'react-redux';
import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { FREIGHT_RESOURCE_TYPES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { getAllowedConvoyModesForEra, getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { useI18n } from '../../i18n/I18nContext.jsx';

const MODE_NAMES = { auto: ['自动选路', 'Automatic'], road: ['公路', 'Road'], rail: ['铁路', 'Rail'], sea: ['海运', 'Sea'], air: ['空运', 'Air'] };

export function CityFreightForm({ activeFaction, territory, territories, onDispatch }) {
    const { t, language } = useI18n();
    const english = language === 'en';
    const [open, setOpen] = useState(false);
    const [origin, setOrigin] = useState('');
    const [resource, setResource] = useState('');
    const [mode, setMode] = useState('auto');
    const [amount, setAmount] = useState('');
    const [sending, setSending] = useState(false);
    const convoys = useSelector((state) => state.game.game?.battlefieldSummary?.convoys);
    const modes = ['auto', ...getAllowedConvoyModesForEra(getFactionEraIndex(activeFaction, 0))];
    const sources = Object.values(territories).filter((source) => source.owner === activeFaction.id && source.id !== territory.id);
    const inbound = (convoys ?? []).filter((convoy) => convoy.shipment?.targetTerritory === territory.id && convoy.shipment.status !== 'settled');
    const validAmount = !amount || (Number.isInteger(Number(amount)) && Number(amount) > 0);
    const send = async (event) => {
        event.preventDefault();
        if (sending || !validAmount) return;
        setSending(true);
        try {
            await onDispatch({ type: ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS, target_territory_id: territory.id,
                origin_territory_id: origin || null, resource: resource || null,
                mode: modes.includes(mode) ? mode : 'auto', amount: amount ? Number(amount) : null },
            t('territory.citySuppliesDispatched', { name: territory.name || territory.id }));
        } finally {
            setSending(false);
        }
    };
    const selectProps = { native: true };
    const choice = (labels) => labels[english ? 1 : 0];
    return (
        <Box sx={{ mb: 1 }}>
            <Button size="small" variant="outlined" data-testid="request-city-supplies" aria-expanded={open} onClick={() => setOpen(!open)}>
                {t('territory.requestCitySupplies')}{inbound.length > 0 && ` · ${inbound.length} ${english ? 'in transit' : '在途'}`}
            </Button>
            {open && <Stack component="form" onSubmit={send} spacing={0.65} sx={{ mt: 0.65 }}>
                <Stack direction="row" spacing={0.6}>
                    <TextField select SelectProps={selectProps} InputLabelProps={{ shrink: true }} fullWidth size="small"
                        label={english ? 'Origin' : '起点'} value={origin} onChange={(event) => setOrigin(event.target.value)}>
                        <option value="">{english ? 'Any owned warehouse' : '自动选择己方仓库'}</option>
                        {sources.map((source) => <option key={source.id} value={source.id}>{source.name || source.id}</option>)}
                    </TextField>
                    <TextField select SelectProps={selectProps} InputLabelProps={{ shrink: true }} fullWidth size="small"
                        label={english ? 'Cargo' : '物资'} value={resource} onChange={(event) => setResource(event.target.value)}>
                        <option value="">{english ? 'Mixed supplies' : '综合补给'}</option>
                        {FREIGHT_RESOURCE_TYPES.map((type) => <option key={type} value={type}>{t(`resources.${type}`)}</option>)}
                    </TextField>
                </Stack>
                <Stack direction="row" spacing={0.6}>
                    <TextField select SelectProps={selectProps} InputLabelProps={{ shrink: true }} fullWidth size="small"
                        label={english ? 'Transport' : '运输方式'} value={modes.includes(mode) ? mode : 'auto'} onChange={(event) => setMode(event.target.value)}>
                        {modes.map((value) => <option key={value} value={value}>{choice(MODE_NAMES[value])}</option>)}
                    </TextField>
                    <TextField type="number" size="small" fullWidth label={english ? 'Load limit' : '装载上限'} value={amount}
                        inputProps={{ min: 1, step: 1 }} onChange={(event) => setAmount(event.target.value)} />
                </Stack>
                <Button type="submit" size="small" variant="contained" disabled={sending || !validAmount}>
                    {english ? 'Dispatch freight' : '发出运单'}
                </Button>
                {inbound.slice(0, 6).map((convoy) => <Typography key={convoy.id} variant="caption" color="text.secondary">
                    {choice(MODE_NAMES[convoy.mode] ?? MODE_NAMES.auto)} · {territories[convoy.shipment.originTerritory]?.name ?? convoy.shipment.originTerritory} · {Object.entries(convoy.shipment.cargo).map(([type, quantity]) => `${t(`resources.${type}`)} ${quantity}`).join(' · ')}
                    {convoy.crew && convoy.crew.aboard < convoy.crew.required
                        && (english ? ` · Waiting for crew ${convoy.crew.aboard}/${convoy.crew.required}` : ` · 等待乘员 ${convoy.crew.aboard}/${convoy.crew.required}`)}
                </Typography>)}
            </Stack>}
        </Box>
    );
}
