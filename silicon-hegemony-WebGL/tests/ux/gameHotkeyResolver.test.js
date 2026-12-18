import test from 'node:test';
import assert from 'node:assert/strict';
import { MAP_VIEW_MODES } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { GAME_HOTKEY_GROUPS, resolveGameHotkeyAction } from '../../src/hooks/gameHotkeyResolver.js';

test('GAME_HOTKEY_GROUPS exposes expected command groups and keys', () => {
    assert.ok(GAME_HOTKEY_GROUPS.length >= 4);
    const flatKeys = GAME_HOTKEY_GROUPS.flatMap((group) => group.items.flatMap((item) => item.keys));
    assert.ok(flatKeys.includes('Space'));
    assert.ok(flatKeys.includes('K'));
    assert.ok(!flatKeys.includes('Tab'));
    assert.ok(flatKeys.includes('?'));
    assert.ok(flatKeys.includes('Shift+Drag'));
    assert.ok(flatKeys.includes('N'));
    assert.ok(flatKeys.includes('F'));
    assert.ok(flatKeys.includes('Esc'));
});

test('resolveGameHotkeyAction maps simulation, map lens, drawer, camera, audio, and help hotkeys', () => {
    assert.deepEqual(resolveGameHotkeyAction({ key: ' ' }), { type: 'TOGGLE_PAUSE', preventDefault: true });
    assert.deepEqual(resolveGameHotkeyAction({ key: '1' }), { type: 'SET_SPEED', speed: 1 });
    assert.deepEqual(resolveGameHotkeyAction({ key: '2' }), { type: 'SET_SPEED', speed: 2 });
    assert.deepEqual(resolveGameHotkeyAction({ key: '3' }), { type: 'SET_SPEED', speed: 4 });

    assert.deepEqual(resolveGameHotkeyAction({ key: 'q' }), { type: 'SET_MAP_MODE', mode: MAP_VIEW_MODES.POLITICAL });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'W' }), { type: 'SET_MAP_MODE', mode: MAP_VIEW_MODES.SUPPLY });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'e' }), { type: 'SET_MAP_MODE', mode: MAP_VIEW_MODES.ECONOMIC });
    assert.deepEqual(resolveGameHotkeyAction({ key: 't' }), { type: 'SET_MAP_MODE', mode: MAP_VIEW_MODES.MILITARY });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'y' }), { type: 'SET_MAP_MODE', mode: MAP_VIEW_MODES.CYBER });

    assert.deepEqual(resolveGameHotkeyAction({ key: 'k' }), { type: 'TOGGLE_RIGHT_DRAWER', preventDefault: true });
    assert.equal(resolveGameHotkeyAction({ key: 'Tab' }), null);
    assert.deepEqual(resolveGameHotkeyAction({ key: 'i' }), { type: 'OPEN_TAB', tab: 'ai' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'l' }), { type: 'TOGGLE_LEFT_DRAWER' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'b' }), { type: 'TOGGLE_SANDBOX_TRAY' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'v' }), { type: 'TOGGLE_CAMERA_PRESET' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'm' }), { type: 'TOGGLE_MUTE' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'n' }), { type: 'NEXT_IDLE_FORMATION' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'F' }), { type: 'TOGGLE_FOG_OF_WAR' });
    assert.deepEqual(resolveGameHotkeyAction({ key: '?' }), { type: 'TOGGLE_SHORTCUTS', preventDefault: true });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'h' }), { type: 'TOGGLE_SHORTCUTS', preventDefault: true });
});

test('resolveGameHotkeyAction enforces Escape priority waterfall', () => {
    const fullContext = {
        shortcutsOpen: true,
        settingsOpen: true,
        crisisAlertOpen: true,
        hasArmedSandboxTool: true,
        hasSelectedFormation: true,
        hasSelectedTerritory: true,
        sandboxTrayOpen: true,
        rightOpen: true,
        leftOpen: true,
    };

    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, fullContext), { type: 'CLOSE_SHORTCUTS' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, { ...fullContext, shortcutsOpen: false }), { type: 'CLOSE_SETTINGS' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, { ...fullContext, shortcutsOpen: false, settingsOpen: false }), { type: 'CLOSE_CRISIS_ALERT' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, { ...fullContext, shortcutsOpen: false, settingsOpen: false, crisisAlertOpen: false }), { type: 'CLEAR_SANDBOX_TOOL' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, {
        ...fullContext,
        shortcutsOpen: false,
        settingsOpen: false,
        crisisAlertOpen: false,
        hasArmedSandboxTool: false,
    }), { type: 'CLEAR_FORMATION' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, {
        ...fullContext,
        shortcutsOpen: false,
        settingsOpen: false,
        crisisAlertOpen: false,
        hasArmedSandboxTool: false,
        hasSelectedFormation: false,
    }), { type: 'CLEAR_TERRITORY' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, {
        shortcutsOpen: false,
        settingsOpen: false,
        hasArmedSandboxTool: false,
        hasSelectedFormation: false,
        hasSelectedTerritory: false,
        sandboxTrayOpen: true,
        rightOpen: true,
        leftOpen: true,
    }), { type: 'CLOSE_SANDBOX_TRAY' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, { rightOpen: true, leftOpen: true }), { type: 'CLOSE_RIGHT_DRAWER' });
    assert.deepEqual(resolveGameHotkeyAction({ key: 'Escape' }, { leftOpen: true }), { type: 'CLOSE_LEFT_DRAWER' });
    assert.equal(resolveGameHotkeyAction({ key: 'Escape' }, {}), null);
});

test('resolveGameHotkeyAction suppresses shortcuts in text inputs, modifiers, and modals', () => {
    assert.equal(resolveGameHotkeyAction({ key: ' ' }, { isTextInputFocused: true }), null);
    assert.equal(resolveGameHotkeyAction({ key: 'q' }, { isTextInputFocused: true }), null);
    assert.equal(resolveGameHotkeyAction({ key: 'Escape' }, { isTextInputFocused: true, rightOpen: true }), null);

    assert.equal(resolveGameHotkeyAction({ key: 'b', ctrlKey: true }), null);
    assert.equal(resolveGameHotkeyAction({ key: 'q', metaKey: true }), null);
    assert.equal(resolveGameHotkeyAction({ key: 'm', altKey: true }), null);

    assert.equal(resolveGameHotkeyAction({ key: ' ' }, { settingsOpen: true }), null);
    assert.equal(resolveGameHotkeyAction({ key: ' ' }, { isNativeSpaceTarget: true }), null);
    assert.equal(resolveGameHotkeyAction({ key: 'Tab' }, { shortcutsOpen: true }), null);
    assert.deepEqual(resolveGameHotkeyAction({ key: '?' }, { settingsOpen: true }), { type: 'TOGGLE_SHORTCUTS', preventDefault: true });
});
