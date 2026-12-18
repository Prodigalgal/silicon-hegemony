/**
 * @file uiSlice.js
 * @description Redux slice 用于管理全局UI状态。
 * 核心职责：
 * 1. 存储和管理全局错误信息。
 * 2. 存储和管理全局Snackbar（非阻塞通知）的状态。
 * 这样做可以将UI状态逻辑与业务逻辑（如gameSlice）分离开，提高代码的可维护性。
 */
import { createSlice } from '@reduxjs/toolkit';

const initialState = {
    // 用于存储全局性、阻塞性的错误信息。当它有值时，可以弹出一个对话框。
    globalError: null,
    // Snackbar状态，用于显示非阻塞式通知
    snackbar: {
        open: false,
        message: '',
        severity: 'info', // 'success', 'info', 'warning', 'error'
    },
    // 地图沙盒工具模式：{ entityType, count } 生效中，null 表示未装备任何工具。
    sandboxTool: null,
    // 战略素板双主题：'paper_staff'（默认经典纸面参谋军图）或 'dark_ops'（现代暗色沙盘）。
    mapThemeMode: 'paper_staff',
    // 地图 AI 战略/战报悬浮气泡开关。
    showAiBubbles: true,
    // 3D 沙盘战略铁路补给流光脉冲开关。
    showRailFlow: true,
    // 玩家视角战争迷雾显示开关（默认关闭保留上帝观战视角，开启后严格按有效视野跳数遮蔽迷雾区）。
    fogOfWarEnabled: false,
    // 空军与海军快捷下令偏好任务模式。
    preferredAirMission: 'air_superiority',
    preferredNavalMission: 'shore_bombardment',
    // 前线工事建造栏与多角度战线推进模式（托管在 Redux 以便 Esc 热键按优先级统一退出）。
    buildBarOpen: false,
    armedBuildSiteKind: null,
    frontlineOrderMode: false,
};

const uiSlice = createSlice({
    name: 'ui',
    initialState,
    reducers: {
        // 设置全局错误信息
        setGlobalError: (state, action) => {
            state.globalError = action.payload;
        },
        // 清除全局错误信息
        clearGlobalError: (state) => {
            state.globalError = null;
        },
        // 显示一个Snackbar通知
        showSnackbar: (state, action) => {
            console.log(`[日志][uiSlice] 准备显示Snackbar: severity=${action.payload.severity}, message=${action.payload.message}`);
            state.snackbar.open = true;
            state.snackbar.message = action.payload.message;
            state.snackbar.severity = action.payload.severity || 'info'; // 默认为'info'级别
        },
        // 关闭当前的Snackbar
        closeSnackbar: (state) => {
            console.log("[日志][uiSlice] 关闭Snackbar。");
            state.snackbar.open = false;
        },
        // 装备/清除地图沙盒工具。payload 为 { entityType, count } 或 null。
        sandboxToolChanged: (state, action) => {
            state.sandboxTool = action.payload ?? null;
        },
        mapThemeModeSet: (state, action) => {
            state.mapThemeMode = action.payload === 'dark_ops' ? 'dark_ops' : 'paper_staff';
        },
        mapThemeModeToggled: (state) => {
            state.mapThemeMode = state.mapThemeMode === 'dark_ops' ? 'paper_staff' : 'dark_ops';
        },
        aiBubblesToggled: (state) => {
            state.showAiBubbles = state.showAiBubbles === false;
        },
        railFlowToggled: (state) => {
            state.showRailFlow = state.showRailFlow === false;
        },
        fogOfWarToggled: (state) => {
            state.fogOfWarEnabled = !state.fogOfWarEnabled;
        },
        preferredAirMissionSet: (state, action) => {
            const val = String(action.payload || '').trim().toLowerCase();
            if (['air_superiority', 'cas', 'strategic_bombing'].includes(val)) {
                state.preferredAirMission = val;
            }
        },
        preferredNavalMissionSet: (state, action) => {
            const val = String(action.payload || '').trim().toLowerCase();
            if (['sea_control', 'shore_bombardment', 'blockade'].includes(val)) {
                state.preferredNavalMission = val;
            }
        },
        buildBarToggled: (state) => {
            const next = !state.buildBarOpen;
            state.buildBarOpen = next;
            if (!next) {
                state.armedBuildSiteKind = null;
            }
        },
        buildBarClosed: (state) => {
            state.buildBarOpen = false;
            state.armedBuildSiteKind = null;
        },
        armedBuildSiteKindSet: (state, action) => {
            state.armedBuildSiteKind = action.payload || null;
        },
        frontlineOrderModeToggled: (state) => {
            state.frontlineOrderMode = !state.frontlineOrderMode;
        },
    },
});

// 导出actions，以便在其他地方（如组件或thunks中）派发
export const {
    setGlobalError,
    clearGlobalError,
    showSnackbar,
    closeSnackbar,
    sandboxToolChanged,
    mapThemeModeSet,
    mapThemeModeToggled,
    aiBubblesToggled,
    railFlowToggled,
    fogOfWarToggled,
    preferredAirMissionSet,
    preferredNavalMissionSet,
    buildBarToggled,
    buildBarClosed,
    armedBuildSiteKindSet,
    frontlineOrderModeToggled,
} = uiSlice.actions;

// 导出一个基础选择器，用于在组件中访问UI状态
export const selectUi = (state) => state.ui;

// 读取当前装备的沙盒工具（未装备时为 null）
export const selectSandboxTool = (state) => state.ui?.sandboxTool ?? null;
export const selectMapThemeMode = (state) => state.ui?.mapThemeMode || 'paper_staff';
export const selectShowAiBubbles = (state) => state.ui?.showAiBubbles !== false;
export const selectShowRailFlow = (state) => state.ui?.showRailFlow !== false;
export const selectFogOfWarEnabled = (state) => Boolean(state.ui?.fogOfWarEnabled);
export const selectPreferredAirMission = (state) => state.ui?.preferredAirMission || 'air_superiority';
export const selectPreferredNavalMission = (state) => state.ui?.preferredNavalMission || 'shore_bombardment';
export const selectBuildBarOpen = (state) => Boolean(state.ui?.buildBarOpen);
export const selectArmedBuildSiteKind = (state) => state.ui?.armedBuildSiteKind ?? null;
export const selectFrontlineOrderMode = (state) => Boolean(state.ui?.frontlineOrderMode);

export default uiSlice.reducer;