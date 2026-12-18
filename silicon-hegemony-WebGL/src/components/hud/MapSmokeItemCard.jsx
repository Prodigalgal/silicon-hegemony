import React, { useId, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Button, Stack, Typography } from '@mui/material';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { getMapSmokeItemView } from '@silicon-hegemony/core/game/mapSmokeItem.js';
import { submitPlayerOperations, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

const copy = {
    era: ['现代时代解锁科研。', 'Research unlocks in the Modern era.'],
    research: ['先到科技树研发「烟幕投影」。', 'Research Smoke Projection in the technology tree first.'],
    researching: ['「烟幕投影」正在研发，完成后可用。', 'Smoke Projection is in progress. Wait for it to finish.'],
    location: ['已解锁 · 在地图上选择一个己方地区。', 'Unlocked · Select a region you own on the map.'],
    unavailable: ['当前不可用。', 'Unavailable in this game.'],
    stale: ['道具状态已变化，请重新选择。', 'The item state changed. Select again.'],
    recharging: ['道具正在补充，请稍后再试。', 'The item is recharging. Try again later.'],
};

export default function MapSmokeItemCard({ factionId, isEn }) {
    const dispatch = useDispatch();
    const game = useSelector(s => s.game?.game);
    const regionId = useSelector(s => s.game?.view?.selectedTerritory);
    const [busy, setBusy] = useState(false);
    const id = useId();
    const { ready, reason, remainingMs, revision } = getMapSmokeItemView(game, factionId, regionId);
    const region = game?.territories?.[regionId]?.name || regionId;
    const label = isEn ? 'Smoke grenade' : '烟雾弹';
    const unlocked = ['location', 'ready', 'recharging'].includes(reason);
    const owned = unlocked ? Object.values(game?.territories ?? {}).filter(r => r.owner === factionId
        && Object.hasOwn(game?.campaignMap?.regionsById ?? {}, r.id)) : [];
    const text = (code) => code === 'recharging'
        ? (isEn ? 'Recharging · ' : '补充中 · ') + Math.ceil(remainingMs / 1000) + (isEn ? ' game seconds' : ' 游戏秒')
        : code === 'ready' ? (isEn ? 'Ready · ' : '可用 · ') + region : (copy[code] ?? copy.unavailable)[Number(isEn)];
    const use = async () => {
        if (!ready || busy) return;
        setBusy(true);
        try {
            const res = await dispatch(submitPlayerOperations({ factionId, actions: [{
                type: ACTION_TYPES.SANDBOX_USE_SMOKE_ITEM, territory_id: regionId, expectedRevision: revision,
            }] }));
            const feedback = res?.payload?.playerOperationFeedback;
            const accepted = feedback?.accepted === 1 && feedback?.rejected === 0;
            const reasonCode = feedback?.rejectedReasons?.find(r => String(r).startsWith('map_smoke.'))?.slice(10);
            dispatch(showSnackbar({ severity: accepted ? 'success' : 'warning', message: accepted
                ? (isEn ? 'Smoke screen placed: ' : '已布置烟幕：') + region
                : (copy[reasonCode] ?? copy.stale)[Number(isEn)] }));
        } finally { setBusy(false); }
    };
    return <Stack component="section" spacing={0.5} aria-labelledby={id} sx={{ mb: 1.5 }}>
        <Typography id={id} variant="subtitle2">{label}</Typography>
        <Typography variant="caption">{isEn ? 'Briefly obscures the map around a friendly region center. No damage.'
            : '短暂遮挡己方地区中心的地图画面，不造成伤害。'}</Typography>
        {unlocked && <Box component="label" sx={{ fontSize: '0.85rem' }}>
            {isEn ? 'Region' : '地区'}{' '}
            <select data-testid="map-smoke-region" aria-label={isEn ? 'Friendly region' : '己方地区'}
                value={owned.some(r => r.id === regionId) ? regionId : ''} onChange={event => {
                    dispatch(territorySelected(event.target.value || null));
                }}>
                <option value="">{isEn ? 'Select a region' : '选择地区'}</option>
                {owned.map(r => <option key={r.id} value={r.id}>{r.name || r.id}</option>)}
            </select>
        </Box>}
        <Typography id={id + '-state'} data-testid="map-smoke-item-state" variant="body2">{text(reason)}</Typography>
        <Button type="button" size="small" variant="outlined" disabled={!ready || busy}
            aria-describedby={id + '-state'} data-testid="map-smoke-item-use" onClick={use}
            sx={{ alignSelf: 'flex-start', minHeight: 44 }}>
            {isEn ? 'Use smoke grenade' : '使用烟雾弹'}
        </Button>
    </Stack>;
}
