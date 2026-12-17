/**
 * @file onlineActionBridge.js
 * @description 联机指令桥接注册表：允许 Redux Thunk（submitPlayerOperations / applySandboxInjection）
 * 在联机模式下透明将指令通过 WebSocket 转发到 JDK 25 Spring Boot 后端，而不污染本地单人逻辑。
 */

let activeOnlineBridge = null;

export function setOnlineActionBridge(bridge) {
    activeOnlineBridge = bridge || null;
}

export function getOnlineActionBridge() {
    return activeOnlineBridge;
}

export function clearOnlineActionBridge(bridge = null) {
    if (!bridge || activeOnlineBridge === bridge) {
        activeOnlineBridge = null;
    }
}
