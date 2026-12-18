import React from 'react';
import { useSelector } from 'react-redux';
import { Badge, Box, IconButton, Tooltip, Typography } from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import SpaceDashboardIcon from '@mui/icons-material/SpaceDashboard';
import PsychologyIcon from '@mui/icons-material/Psychology';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import AccountBalanceIcon from '@mui/icons-material/AccountBalance';
import PolicyIcon from '@mui/icons-material/Policy';
import TimelineIcon from '@mui/icons-material/Timeline';
import { AI_CONTROL_SWITCH_KEYS, AI_CONTROL_SWITCH_LABEL_KEYS, readAiControlSwitches } from '@silicon-hegemony/core/game/aiControlSwitches.js';
import { selectHasHumanPlayer } from '@silicon-hegemony/core/store/selectors.js';
import { useI18n } from '../../i18n/I18nContext.jsx';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import InfoPanel from '../InfoPanel.jsx';

const RAIL_ITEMS = [
    { id: 'overview', labelKey: 'hud.rail.overview', hotkey: 'K', Icon: SpaceDashboardIcon },
    { id: 'ai', labelKey: 'hud.rail.ai', hotkey: 'I', Icon: PsychologyIcon },
    { id: 'command', labelKey: 'hud.rail.command', requiresHuman: true, Icon: MilitaryTechIcon },
    { id: 'faction', labelKey: 'hud.rail.faction', Icon: AccountBalanceIcon },
    { id: 'diplomacy', labelKey: 'hud.rail.diplomacy', Icon: PolicyIcon },
    { id: 'chart', labelKey: 'hud.rail.chart', Icon: TimelineIcon },
];

export default function RightCommandDrawer({
    open,
    isOpen,
    onClose,
    onOpen,
    activeTab = 'overview',
    onTabChange,
    onOpenSettings,
    onInspectCivicSite,
    thinkingCount = 0,
    activeWarCount = 0,
}) {
    const drawerOpen = open ?? isOpen ?? false;
    const { t, language } = useI18n();
    const isEn = language === 'en';
    const rawAiControls = useSelector(state => state.game?.game?.aiControls);
    const aiControls = readAiControlSwitches({ aiControls: rawAiControls });
    const hasHumanPlayer = useSelector(selectHasHumanPlayer);

    const visibleItems = RAIL_ITEMS.filter((item) => !item.requiresHuman || hasHumanPlayer);
    const activeItem = visibleItems.find((item) => item.id === activeTab) || visibleItems[0];

    const railRef = React.useRef(null);
    const panelRef = React.useRef(null);
    const closeAndFocus = () => {
        railRef.current?.querySelector('[data-testid="rail-tab-' + activeItem?.id + '"]')?.focus();
        onClose?.();
    };
    const handleRailClick = (tabId) => {
        tacticalAudio.playTab();
        if (drawerOpen && activeTab === tabId) {
            onClose?.();
            return;
        }
        onTabChange?.(tabId);
        if (!drawerOpen) {
            onOpen?.();
        }
    };

    return (
        <>
            <Box
                component="nav"
                ref={railRef}
                className="game-command-rail"
                aria-label={t('game.commandCenter')}
                data-testid="right-command-rail"
            >
                {visibleItems.map((item) => {
                    const isSelected = drawerOpen && activeTab === item.id;
                    const IconComp = item.Icon;
                    const tooltipTitle = item.hotkey ? `${t(item.labelKey)} [${item.hotkey}]` : t(item.labelKey);

                    let badgeContent = 0;
                    let badgeColor = 'secondary';
                    if (item.id === 'ai' && thinkingCount > 0) {
                        badgeContent = thinkingCount;
                        badgeColor = 'secondary';
                    } else if (item.id === 'diplomacy' && activeWarCount > 0) {
                        badgeContent = activeWarCount;
                        badgeColor = 'error';
                    }

                    return (
                        <Tooltip key={item.id} title={tooltipTitle} placement="left">
                            <button
                                type="button"
                                data-testid={`rail-tab-${item.id}`}
                                aria-label={t(item.labelKey)}
                                aria-pressed={isSelected}
                                aria-expanded={isSelected}
                                aria-controls="game-command-drawer-panel"
                                className={`game-rail-button ${isSelected ? 'is-active' : ''}`}
                                onClick={() => handleRailClick(item.id)}
                            >
                                <Badge
                                    badgeContent={badgeContent}
                                    color={badgeColor}
                                    overlap="circular"
                                    sx={{
                                        '& .MuiBadge-badge': {
                                            minWidth: 15,
                                            height: 15,
                                            fontSize: '0.62rem',
                                            fontFamily: 'var(--sh-font-mono)',
                                            padding: '0 4px',
                                        },
                                    }}
                                >
                                    <IconComp sx={{ fontSize: 19 }} />
                                </Badge>
                            </button>
                        </Tooltip>
                    );
                })}
            </Box>

            <Box
                component="aside"
                ref={panelRef}
                onKeyDown={event => {
                    if (event.key !== 'Escape' || event.defaultPrevented || !panelRef.current?.contains(event.target)) return;
                    event.stopPropagation();
                    closeAndFocus();
                }}
                className={`game-hud-panel game-hud-panel--right ${drawerOpen ? '' : 'is-collapsed'}`}
                id="game-command-drawer-panel"
                aria-label={t('game.commandCenter')}
                inert={drawerOpen ? undefined : ''}
                data-testid="right-command-drawer"
                aria-hidden={!drawerOpen}
            >
                <Box className="game-hud-drawer-header">
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                        <Box
                            sx={{
                                width: 6,
                                height: 14,
                                borderRadius: '2px',
                                bgcolor: 'primary.main',
                                flexShrink: 0,
                            }}
                        />
                        <Typography
                            variant="caption"
                            className="sh-display"
                            fontWeight={800}
                            sx={{ letterSpacing: '0.1em', color: 'primary.light', textTransform: 'uppercase' }}
                            noWrap
                        >
                            {t('game.commandCenter')} // {activeItem ? t(activeItem.labelKey) : ''}
                        </Typography>
                    </Box>
                    <Tooltip title={t('hud.collapseRail')}>
                        <IconButton
                            size="small"
                            data-testid="right-drawer-collapse-btn"
                            aria-label={t('hud.collapseRail')}
                            onClick={() => {
                                tacticalAudio.playClick();
                                closeAndFocus();
                            }}
                        >
                            <ChevronRightIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                </Box>
                {drawerOpen && activeTab === 'ai' && (
                    <section className="game-ai-controls-summary" aria-label={t('settings.section.ai')} data-testid="ai-controls-summary">
                        <dl>
                            {AI_CONTROL_SWITCH_KEYS.map(key => <div key={key} data-testid={"ai-state-" + key}>
                                <dt>{t(AI_CONTROL_SWITCH_LABEL_KEYS[key])}</dt>
                                <dd>{aiControls[key] ? (isEn ? 'On' : '开启') : (isEn ? 'Off' : '关闭')}</dd>
                            </div>)}
                        </dl>
                        <button type="button" className="game-site-inspector-link" data-testid="ai-controls-open-settings"
                            onClick={() => { tacticalAudio.playClick(); onOpenSettings?.('ai'); }}>
                            {isEn ? 'Edit AI controls in settings' : '前往设置调整 AI'}
                        </button>
                    </section>
                )}
                <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                    {drawerOpen ? (
                        <InfoPanel
                            activeTab={activeTab}
                            onTabChange={onTabChange}
                            onOpenSettings={onOpenSettings}
                            onInspectCivicSite={onInspectCivicSite}
                        />
                    ) : null}
                </Box>
            </Box>
        </>
    );
}
