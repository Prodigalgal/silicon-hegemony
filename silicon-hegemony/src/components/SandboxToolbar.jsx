/**
 * @file SandboxToolbar.jsx
 * @description [P4] 世界盒式地图沙盒工具条：先选择投放工具与数量，再点击地图地块生成实体。
 * 装备状态写入 uiSlice.sandboxTool，实际投放经 window.__siliconHegemonyMapSandboxTools 生成草案。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Box, Paper, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import GroupsIcon from '@mui/icons-material/Groups';
import PersonIcon from '@mui/icons-material/Person';
import EngineeringIcon from '@mui/icons-material/Engineering';
import VisibilityIcon from '@mui/icons-material/Visibility';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import FlightIcon from '@mui/icons-material/Flight';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import LocalShippingIcon from '@mui/icons-material/LocalShipping';
import RadarIcon from '@mui/icons-material/Radar';
import FortIcon from '@mui/icons-material/Fort';
import { useI18n } from '../i18n/I18nContext.jsx';
import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { sandboxToolChanged, selectSandboxTool, showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

const SANDBOX_TOOL_COUNT_MIN = 1;
const SANDBOX_TOOL_COUNT_MAX = 5;
const SANDBOX_TOOL_COUNTS = Object.freeze([1, 2, 3, 4, 5]);

// 与 PlayerActionPanel.PLAYER_DEPLOYABLE_ENTITY_TYPES 保持一致的可投放类型分组。
const SANDBOX_TOOL_GROUPS = Object.freeze([
    {
        labelKey: 'sandbox.group.units',
        tools: Object.freeze([
            { entityType: UNIT_ENTITY_TYPES.INFANTRY, icon: GroupsIcon },
            { entityType: UNIT_ENTITY_TYPES.MILITIA, icon: PersonIcon },
            { entityType: UNIT_ENTITY_TYPES.ENGINEER, icon: EngineeringIcon },
            { entityType: UNIT_ENTITY_TYPES.RECON, icon: VisibilityIcon },
        ]),
    },
    {
        labelKey: 'sandbox.group.vehicles',
        tools: Object.freeze([
            { entityType: VEHICLE_ENTITY_TYPES.ARMORED_CAR, icon: DirectionsCarIcon },
            { entityType: VEHICLE_ENTITY_TYPES.TANK, icon: MilitaryTechIcon },
            { entityType: VEHICLE_ENTITY_TYPES.DRONE, icon: FlightIcon },
            { entityType: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER, icon: RocketLaunchIcon },
            { entityType: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, icon: LocalShippingIcon },
        ]),
    },
    {
        labelKey: 'sandbox.group.buildings',
        tools: Object.freeze([
            { entityType: BUILDING_ENTITY_TYPES.MISSILE_SILO, icon: RocketLaunchIcon },
            { entityType: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE, icon: RadarIcon },
            { entityType: BUILDING_ENTITY_TYPES.FORTIFICATION, icon: FortIcon },
        ]),
    },
]);

function normalizeSandboxToolCount(value) {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
        return SANDBOX_TOOL_COUNT_MIN;
    }

    return Math.max(
        SANDBOX_TOOL_COUNT_MIN,
        Math.min(SANDBOX_TOOL_COUNT_MAX, Math.floor(numericValue)),
    );
}

function readDeployEntitySandboxTools() {
    if (typeof window === 'undefined') {
        return null;
    }

    return window.__siliconHegemonyMapSandboxTools ?? null;
}

function SandboxToolbar() {
    const dispatch = useDispatch();
    const { t } = useI18n();
    const sandboxTool = useSelector(selectSandboxTool);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    // 记录“本次装备期间”已消费的地块，避免同一次装备重复投放，同时允许重新装备后再次点击同一地块。
    const deployGuardRef = useRef({
        armedEntityType: null,
        consumedTerritoryId: null,
        observedTerritoryId: selectedTerritoryId ?? null,
    });
    const [count, setCount] = useState(SANDBOX_TOOL_COUNT_MIN);

    const armedEntityType = sandboxTool?.entityType ?? null;

    const handleToolChange = useCallback((event, entityType) => {
        dispatch(sandboxToolChanged(
            entityType ? { count, entityType } : null,
        ));
    }, [count, dispatch]);

    const handleCountChange = useCallback((event, nextCount) => {
        if (!nextCount) {
            return;
        }

        const normalizedCount = normalizeSandboxToolCount(nextCount);
        setCount(normalizedCount);
        if (armedEntityType) {
            dispatch(sandboxToolChanged({ count: normalizedCount, entityType: armedEntityType }));
        }
    }, [armedEntityType, dispatch]);

    // 只在“工具已装备”且“选中地块切换到新的非空值”时投放一次，随后自动卸下工具。
    useEffect(() => {
        const guard = deployGuardRef.current;
        const nextTerritoryId = selectedTerritoryId ?? null;
        const previousTerritoryId = guard.observedTerritoryId;
        const armingBegan = guard.armedEntityType !== armedEntityType;

        if (armingBegan) {
            guard.consumedTerritoryId = null;
        }
        guard.armedEntityType = armedEntityType;
        guard.observedTerritoryId = nextTerritoryId;

        if (!armedEntityType || !nextTerritoryId) {
            return;
        }
        // 装备工具本身不算一次点击；必须有新的地块选择才投放。
        if (armingBegan || previousTerritoryId === nextTerritoryId) {
            return;
        }
        if (guard.consumedTerritoryId === nextTerritoryId) {
            return;
        }

        guard.consumedTerritoryId = nextTerritoryId;
        readDeployEntitySandboxTools()?.prepareDeployEntity?.({
            count,
            entityType: armedEntityType,
        });
        dispatch(sandboxToolChanged(null));
        dispatch(showSnackbar({
            message: t('sandbox.deployed', {
                count,
                type: t(`entities.${armedEntityType}`),
            }),
            severity: 'success',
        }));
    }, [armedEntityType, count, dispatch, selectedTerritoryId, t]);

    const hint = armedEntityType
        ? t('sandbox.hint', {
            count,
            type: t(`entities.${armedEntityType}`),
        })
        : null;

    return (
        <Paper
            className="game-sandbox-toolbar"
            data-active-tool={armedEntityType || ''}
            data-testid="sandbox-toolbar"
            elevation={0}
            sx={{
                border: (theme) => `1px solid ${armedEntityType ? theme.palette.primary.main : theme.palette.divider}`,
                display: 'flex',
                flexDirection: 'column',
                maxWidth: '100%',
                minWidth: 0,
                px: 1,
                py: 0.45,
            }}
        >
            <Box
                sx={{
                    alignItems: 'center',
                    display: 'flex',
                    flexDirection: { xs: 'column', md: 'row' },
                    flexWrap: 'wrap',
                    gap: { xs: 0.25, md: 0.75 },
                    justifyContent: 'center',
                    minWidth: 0,
                }}
            >
                <Typography
                    component="span"
                    sx={{
                        color: armedEntityType ? 'primary.main' : 'text.secondary',
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: 0,
                        px: 0.75,
                        textTransform: 'uppercase',
                        whiteSpace: 'nowrap',
                    }}
                >
                    {t('sandbox.title')}
                </Typography>
                <ToggleButtonGroup
                    aria-label={t('sandbox.title')}
                    exclusive
                    onChange={handleToolChange}
                    size="small"
                    // 允许换行、去掉固定宽度，窗口变窄时按钮组折叠成多行而非横向溢出
                    sx={{ p: 0.25, flexWrap: 'wrap', justifyContent: 'center', maxWidth: '100%' }}
                    value={armedEntityType}
                >
                    {SANDBOX_TOOL_GROUPS.map((group) => (
                        <Box
                            key={group.labelKey}
                            aria-label={t(group.labelKey)}
                            sx={{
                                alignItems: 'center',
                                borderLeft: { xs: 0, md: '1px solid rgba(255,255,255,0.11)' },
                                display: 'inline-flex',
                                gap: 0.25,
                                px: 0.5,
                            }}
                        >
                            <Typography
                                component="span"
                                sx={{
                                    color: 'text.secondary',
                                    fontSize: 10,
                                    fontWeight: 700,
                                    px: 0.25,
                                    textTransform: 'uppercase',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                {t(group.labelKey)}
                            </Typography>
                            {group.tools.map((tool) => {
                                const ToolIcon = tool.icon;
                                const label = t(`entities.${tool.entityType}`);
                                return (
                                    <Tooltip key={tool.entityType} title={label}>
                                        <ToggleButton
                                            aria-label={label}
                                            className="game-sandbox-tool-button"
                                            value={tool.entityType}
                                        >
                                            <ToolIcon fontSize="small" />
                                        </ToggleButton>
                                    </Tooltip>
                                );
                            })}
                        </Box>
                    ))}
                </ToggleButtonGroup>
                <Box sx={{ alignItems: 'center', display: 'inline-flex', gap: 0.5, px: 0.5 }}>
                    <Typography
                        component="span"
                        sx={{
                            color: 'text.secondary',
                            fontSize: 10,
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {t('sandbox.count')}
                    </Typography>
                    <ToggleButtonGroup
                        aria-label={t('sandbox.count')}
                        exclusive
                        onChange={handleCountChange}
                        size="small"
                        value={count}
                    >
                        {SANDBOX_TOOL_COUNTS.map((countOption) => (
                            <ToggleButton
                                aria-label={`${t('sandbox.count')} ${countOption}`}
                                className="game-sandbox-count-button"
                                key={countOption}
                                value={countOption}
                            >
                                {countOption}
                            </ToggleButton>
                        ))}
                    </ToggleButtonGroup>
                </Box>
            </Box>
            {hint && (
                <Typography
                    data-testid="sandbox-toolbar-hint"
                    sx={{ color: 'primary.light', fontSize: 11, px: 0.75, py: 0.25 }}
                >
                    {hint}
                </Typography>
            )}
        </Paper>
    );
}

export default SandboxToolbar;
