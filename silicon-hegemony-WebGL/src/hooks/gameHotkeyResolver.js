import { MAP_VIEW_MODES } from '@silicon-hegemony/core/game/mapViewMetrics.js';

export const GAME_HOTKEY_GROUPS = Object.freeze([
    {
        groupKey: 'shortcuts.group.clock',
        items: [
            { keys: ['Space'], labelKey: 'shortcuts.key.pause' },
            { keys: ['1', '2', '3'], labelKey: 'shortcuts.key.speed' },
        ],
    },
    {
        groupKey: 'shortcuts.group.map',
        items: [
            { keys: ['Q', 'W', 'E', 'T', 'Y'], labelKey: 'shortcuts.key.mapModes' },
            { keys: ['V'], labelKey: 'shortcuts.key.cameraPreset' },
            { keys: ['R'], labelKey: 'shortcuts.key.resetCamera' },
            { keys: ['L-Drag', 'R-Drag'], labelKey: 'shortcuts.key.orbitPan' },
        ],
    },
    {
        groupKey: 'shortcuts.group.panels',
        items: [
            { keys: ['K'], labelKey: 'shortcuts.key.commandCenter' },
            { keys: ['I'], labelKey: 'shortcuts.key.aiIntel' },
            { keys: ['L'], labelKey: 'shortcuts.key.commsLog' },
            { keys: ['B'], labelKey: 'shortcuts.key.deployTray' },
            { keys: ['M'], labelKey: 'shortcuts.key.muteAudio' },
            { keys: ['?'], labelKey: 'shortcuts.key.help' },
        ],
    },
    {
        groupKey: 'shortcuts.group.orders',
        items: [
            { keys: ['Ctrl+Click'], labelKey: 'shortcuts.key.multiSelect' },
            { keys: ['Shift+Drag'], labelKey: 'shortcuts.key.marqueeSelect' },
            { keys: ['N'], labelKey: 'shortcuts.key.nextIdleCorps' },
            { keys: ['F'], labelKey: 'shortcuts.key.toggleFog' },
            { keys: ['Esc'], labelKey: 'shortcuts.key.escape' },
        ],
    },
]);

const MAP_MODE_BY_KEY = Object.freeze({
    q: MAP_VIEW_MODES.POLITICAL,
    w: MAP_VIEW_MODES.SUPPLY,
    e: MAP_VIEW_MODES.ECONOMIC,
    t: MAP_VIEW_MODES.MILITARY,
    y: MAP_VIEW_MODES.CYBER,
});

const SPEED_BY_KEY = Object.freeze({
    '1': 1,
    '2': 2,
    '3': 4,
});

export function resolveGameHotkeyAction(event = {}, context = {}) {
    if (!event || context.isTextInputFocused) {
        return null;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return null;
    }

    const rawKey = typeof event.key === 'string' ? event.key : '';
    const lowerKey = rawKey.toLowerCase();

    if (rawKey === 'Escape') {
        if (context.shortcutsOpen) return { type: 'CLOSE_SHORTCUTS' };
        if (context.settingsOpen) return { type: 'CLOSE_SETTINGS' };
        if (context.chronicleOpen) return { type: 'CLOSE_CHRONICLE' };
        if (context.crisisAlertOpen) return { type: 'CLOSE_CRISIS_ALERT' };
        if (context.hasArmedSandboxTool) return { type: 'CLEAR_SANDBOX_TOOL' };
        if (context.hasArmedBuildMode) return { type: 'CLEAR_BUILD_MODE' };
        if (context.hasSelectedFormation) return { type: 'CLEAR_FORMATION' };
        if (context.hasSelectedTerritory) return { type: 'CLEAR_TERRITORY' };
        if (context.sandboxTrayOpen) return { type: 'CLOSE_SANDBOX_TRAY' };
        if (context.rightOpen) return { type: 'CLOSE_RIGHT_DRAWER' };
        if (context.leftOpen) return { type: 'CLOSE_LEFT_DRAWER' };
        return null;
    }

    if (rawKey === '?' || lowerKey === 'h') {
        return { type: 'TOGGLE_SHORTCUTS', preventDefault: true };
    }

    // While modal dialogs are open, don't hijack Space/Tab/letter keys
    if (context.shortcutsOpen || context.settingsOpen || context.chronicleOpen) {
        return null;
    }

    if (rawKey === ' ') {
        return context.isNativeSpaceTarget ? null : { type: 'TOGGLE_PAUSE', preventDefault: true };
    }

    if (SPEED_BY_KEY[rawKey]) {
        return { type: 'SET_SPEED', speed: SPEED_BY_KEY[rawKey] };
    }

    if (MAP_MODE_BY_KEY[lowerKey]) {
        return { type: 'SET_MAP_MODE', mode: MAP_MODE_BY_KEY[lowerKey] };
    }

    if (lowerKey === 'k') {
        return { type: 'TOGGLE_RIGHT_DRAWER', preventDefault: true };
    }

    if (lowerKey === 'i') {
        return { type: 'OPEN_TAB', tab: 'ai' };
    }

    if (lowerKey === 'l') {
        return { type: 'TOGGLE_LEFT_DRAWER' };
    }

    if (lowerKey === 'b') {
        return { type: 'TOGGLE_SANDBOX_TRAY' };
    }

    if (lowerKey === 'v') {
        return { type: 'TOGGLE_CAMERA_PRESET' };
    }

    if (lowerKey === 'm') {
        return { type: 'TOGGLE_MUTE' };
    }

    if (lowerKey === 'n') {
        return { type: 'NEXT_IDLE_FORMATION' };
    }

    if (lowerKey === 'f') {
        return { type: 'TOGGLE_FOG_OF_WAR' };
    }

    return null;
}
