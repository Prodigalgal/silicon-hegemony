import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Button, Stack, Typography } from '@mui/material';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import {
    boardPieceCharge, boardPieceChargeVersion, boardPieceRejectionLabel,
    BOARD_PIECE_RESUPPLY_AMMUNITION, getBoardPieceResupplyQuote,
} from '@silicon-hegemony/core/game/formations/boardPieceCharge.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

export function BoardPieceChargeControl({ entity, english, disabled }) {
    const [pending, setPending] = useState(false);
    const dispatch = useDispatch();
    const left = boardPieceCharge(entity);
    const viewingHistory = useSelector((store) => Number.isInteger(store.history?.viewingTurn) && store.history.viewingTurn >= 0);
    const readOnly = disabled || viewingHistory;
    const selection = { unitId: entity?.id, territoryId: entity?.territoryId,
        producedAtMs: entity?.metadata?.producedAtMs, chargeVersion: boardPieceChargeVersion(entity) };
    const resupplyError = useSelector((store) => {
        if (left !== 0 || readOnly) return null;
        const quote = getBoardPieceResupplyQuote(store.game?.game, entity.factionId, selection);
        return english ? quote.errorEn ?? null : quote.error ?? null;
    });

    if (left === null) return null;
    const block = pending || entity.state !== 'idle' || Boolean(entity.missionId) || selection.chargeVersion === null
        || (!left && Boolean(resupplyError));
    const apply = async () => {
        if (readOnly || block) return;
        const type = left ? ACTION_TYPES.USE_BOARD_PIECE_CHARGE : ACTION_TYPES.RESUPPLY_BOARD_PIECE_CHARGE;
        setPending(true);
        try {
            const result = await dispatch(submitPlayerOperations({ factionId: entity.factionId,
                actions: [{ type, unit_id: selection.unitId, territory_id: selection.territoryId,
                    produced_at_ms: selection.producedAtMs, charge_version: selection.chargeVersion }],
            }));
            const feedback = result?.payload?.playerOperationFeedback;
            const ok = feedback?.accepted > 0;
            const success = left
                ? (english ? 'Charge spent. The vehicle stays on the map.' : '本次行动已结算，载具留在地图上。')
                : (english ? 'Resupplied. The vehicle has one charge.' : '补给完成，装载恢复为 1。');
            const failure = boardPieceRejectionLabel(feedback?.rejectedReasons?.[0], english)
                ?? (english ? 'Action unavailable. Check unit status.' : '操作未执行，请核对单位状态。');
            dispatch(showSnackbar({ severity: ok ? 'success' : 'warning', message: ok ? success : failure }));
        } finally {
            setPending(false);
        }
    };
    return <Stack spacing={0.25} sx={{ mt: 0.65 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
            <Typography variant="caption" color={left ? 'info.light' : 'text.secondary'} role="status">
                {english ? 'Charge' : '装载'} {left}/1{!left && (english ? ' · Needs resupply' : ' · 待补给')}
            </Typography>
            {!readOnly && <Button title={left
                ? (english ? 'Spend the map counter and record the action. No damage.' : '消耗地图标记并记录行动，不造成伤害。')
                : (english ? 'Resupply at the local vehicle factory.' : '在本地车辆工厂补给。')}
                variant="outlined" size="small" disabled={block}
                data-testid={(left ? 'use-board-charge-' : 'resupply-board-charge-') + entity.id} onClick={apply}>
                {left ? (english ? 'Use charge' : '使用一次') : (english ? 'Resupply' : '补给')}
            </Button>}
        </Stack>
        {!readOnly && !left && <Typography variant="caption" color="text.secondary">
            {resupplyError ?? (english ? 'Local stock cost: ' + BOARD_PIECE_RESUPPLY_AMMUNITION + ' unit of ammunition.'
                : '消耗本地库存 ' + BOARD_PIECE_RESUPPLY_AMMUNITION + ' 单位弹药。')}
        </Typography>}
    </Stack>;
}
