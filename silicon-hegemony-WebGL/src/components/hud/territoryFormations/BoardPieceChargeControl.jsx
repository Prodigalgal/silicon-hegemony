import { useState } from 'react';
import { useDispatch } from 'react-redux';
import { Button, Stack, Typography } from '@mui/material';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { boardPieceCharge } from '@silicon-hegemony/core/game/formations/boardPieceCharge.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

export function BoardPieceChargeControl({ entity, english, disabled }) {
    const [pending, setPending] = useState(false);
    const dispatch = useDispatch();
    const left = boardPieceCharge(entity);
    if (left === null) return null;
    const use = async () => {
        if (disabled || pending || !left) return;
        setPending(true);
        try {
            const result = await dispatch(submitPlayerOperations({ factionId: entity.factionId,
                actions: [{ type: ACTION_TYPES.USE_BOARD_PIECE_CHARGE, unit_id: entity.id, territory_id: entity.territoryId,
                    produced_at_ms: entity.metadata?.producedAtMs }],
            }));
            const ok = result?.payload?.playerOperationFeedback?.accepted > 0;
            dispatch(showSnackbar({ severity: ok ? 'success' : 'warning', message: ok
                ? (english ? 'Charge spent. The vehicle stays on the map.' : '本次行动已结算，载具留在地图上。')
                : (english ? 'Action unavailable. Check unit status.' : '行动未执行，请核对单位状态。') }));
        } finally {
            setPending(false);
        }
    };
    return <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 0.65 }}>
        <Typography variant="caption" color={left ? 'info.light' : 'text.secondary'} role="status">
            {english ? 'Charge' : '装载'} {left}/1 · {english ? 'No reload' : '不可补装'}
        </Typography>
        {!disabled && <Button title={english ? 'Spend the map counter and record the action. No damage.' : '消耗地图标记并记录本次行动，不造成伤害。'}
            variant="outlined" size="small" disabled={pending || !left || entity.state !== 'idle' || Boolean(entity.missionId)}
            data-testid={'use-board-charge-' + entity.id} onClick={use}>
            {left ? (english ? 'Use charge' : '使用一次') : (english ? 'Spent' : '已用尽')}
        </Button>}
    </Stack>;
}
