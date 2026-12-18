/**
 * @file TimelineScrubber.jsx
 * @description 历史回溯滑块组件。
 * [重构后] 修复了显示逻辑，并使用MUI组件进行了美化。
 */
import React from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { setViewingTurn } from '@silicon-hegemony/core/store/historySlice.js';
import { areTimelineViewModelsEqual, selectTimelineViewModel } from '@silicon-hegemony/core/store/historyUiSelectors.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { Box, Typography, Slider, Button } from '@mui/material';

function TimelineScrubber() {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const {
        hasTimeline,
        maxTurnIndex,
        sliderValue,
        turnNumbers,
        viewingTurn,
    } = useSelector(selectTimelineViewModel, areTimelineViewModelsEqual);

    if (!hasTimeline) {
        return null;
    }

    const handleSliderChange = (e, newValue) => {
        console.log(`[日志][TimelineScrubber] 滑块值改变，正在查看回合索引: ${newValue}`);
        dispatch(setViewingTurn(newValue));
    };

    const handleLiveClick = () => {
        console.log("[日志][TimelineScrubber] 用户点击返回实时视图。");
        dispatch(setViewingTurn(-1));
    };

    const getTurnNumber = (index) => turnNumbers[index] ?? 0;

    const displayedTurnNumber = viewingTurn === -1
        ? getTurnNumber(maxTurnIndex)
        : getTurnNumber(viewingTurn);

    const label = viewingTurn === -1
        ? t('timeline.live', { turn: displayedTurnNumber })
        : t('timeline.replay', { turn: displayedTurnNumber });

    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, p: 1 }}>
            <Typography variant="body2" sx={{ minWidth: '120px' }}>{label}</Typography>
            <Slider
                aria-label={t('timeline.aria')}
                value={sliderValue}
                onChange={handleSliderChange}
                min={0}
                max={maxTurnIndex}
                step={1}
                marks
                valueLabelDisplay="auto"
                valueLabelFormat={(value) => `T${getTurnNumber(value)}`}
                disabled={!hasTimeline}
            />
            <Button
                variant="outlined"
                size="small"
                onClick={handleLiveClick}
                disabled={viewingTurn === -1}
                sx={{ ml: 2 }}
            >
                {t('timeline.backToLive')}
            </Button>
        </Box>
    );
}

export default TimelineScrubber;
