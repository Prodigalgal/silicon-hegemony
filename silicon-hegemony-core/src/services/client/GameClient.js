/**
 * @file GameClient.js
 * @description 定义了游戏客户端的抽象基类（接口）。
 * 规定本地实时制客户端必须实现的方法。
 */

export class GameClient {
    constructor(dispatch, getState) {
        if (this.constructor === GameClient) {
            throw new Error("抽象类 'GameClient' 不能被直接实例化。");
        }
        this.dispatch = dispatch;
        this.getState = getState;
    }

    /**
     * 设置AI配置，通常包含API密钥等敏感信息。
     * @param {object} configs - AI配置对象。
     */
    setAiConfigurations(_configs) {
        throw new Error("方法 'setAiConfigurations()' 必须被实现。");
    }

    /**
     * 开始一局新游戏。
     * @param {object} setupConfig - 游戏设置，如势力配置。
     */
    startGame(_setupConfig) {
        throw new Error("方法 'startGame()' 必须被实现。");
    }

    /**
     * 重置当前游戏。
     */
    resetGame() {
        throw new Error("方法 'resetGame()' 必须被实现。");
    }

    loadSavedGame(_slotIdOrPayload) {
        throw new Error("方法 'loadSavedGame()' 必须被实现。");
    }

    exitToMainMenu() {
        throw new Error("方法 'exitToMainMenu()' 必须被实现。");
    }

    getAiConfigurations() {
        throw new Error("方法 'getAiConfigurations()' 必须被实现。");
    }

    /**
     * 设置模拟速度。
     * @param {number} speed - 模拟倍速。
     */
    setSimulationSpeed(_speed) {
        throw new Error("方法 'setSimulationSpeed()' 必须被实现。");
    }

    /**
     * 处理实时制 AI 决策。
     * @param {string} factionId - 需要思考的势力ID。
     * @param {object} gameState - 当前的游戏状态。
     */
    processAiDecision(_factionId, _gameState) {
        throw new Error("方法 'processAiDecision()' 必须被实现。");
    }

    processNextTurn(_factionId, _gameState) {
        throw new Error("旧回合制入口 processNextTurn() 已停用。");
    }

    /**
     * 旧回合制入口已停用。
     */
    completeTurn(_factionId) {
        throw new Error("旧回合制入口 completeTurn() 已停用。");
    }
}
