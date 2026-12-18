import { TERMINAL_ENTITY_STATES } from './sandboxTypes.js';

/**
 * 增量更新单个实体在索引中的位置。
 *
 * 为什么需要它：`indexWorldEntities` 会重建全部索引，在 1.5 万实体规模下约需 13ms
 * （其中 `Object.values` 取值就占 5.7ms）。而任务指派这类操作通常只改 1 个实体，
 * 却付出了全量重建的代价——这是决策路径长任务的主要来源。
 *
 * 本函数只摘除旧记录、写入新记录，复杂度与实体总数无关。
 *
 * @param {object} indexes 形如 { byId, byTerritoryId, byFactionId } 的索引
 * @param {object|null} previousEntity 变更前的实体（null 表示新增）
 * @param {object|null} nextEntity 变更后的实体（null 表示删除）
 */
export function updateWorldEntityInIndexes(indexes, previousEntity, nextEntity) {
    if (!indexes || typeof indexes !== 'object') {
        return indexes;
    }

    indexes.byId = indexes.byId ?? {};
    indexes.byTerritoryId = indexes.byTerritoryId ?? {};
    indexes.byFactionId = indexes.byFactionId ?? {};

    // 摘除旧索引项。终态实体本就不在 territory/faction 索引里，保持一致。
    if (previousEntity?.id && !TERMINAL_ENTITY_STATES.has(previousEntity.state)) {
        removeIndexId(indexes.byTerritoryId, previousEntity.territoryId, previousEntity.id);
        removeIndexId(indexes.byFactionId, previousEntity.factionId, previousEntity.id);
    }

    if (!nextEntity?.id) {
        if (previousEntity?.id) {
            delete indexes.byId[previousEntity.id];
        }
        return indexes;
    }

    indexes.byId[nextEntity.id] = nextEntity;

    if (!TERMINAL_ENTITY_STATES.has(nextEntity.state)) {
        if (nextEntity.territoryId) {
            appendIndexId(indexes.byTerritoryId, nextEntity.territoryId, nextEntity.id);
        }
        if (nextEntity.factionId) {
            appendIndexId(indexes.byFactionId, nextEntity.factionId, nextEntity.id);
        }
    }

    return indexes;
}

/** 从索引列表中移除 id；列表为空时删除键，避免留下空数组。 */
function removeIndexId(index, key, id) {
    if (!key) {
        return;
    }

    const list = index[key];
    if (!Array.isArray(list)) {
        return;
    }

    const nextList = list.filter((item) => item !== id);
    if (nextList.length === 0) {
        delete index[key];
    } else {
        index[key] = nextList;
    }
}

export function indexWorldEntities(entities = []) {
    const entityList = Array.isArray(entities) ? entities : Object.values(entities || {});
    const indexes = {
        byId: {},
        byTerritoryId: {},
        byFactionId: {},
    };

    entityList.forEach((entity) => {
        if (!entity?.id) {
            return;
        }

        indexes.byId[entity.id] = entity;

        if (TERMINAL_ENTITY_STATES.has(entity.state)) {
            return;
        }

        if (entity.territoryId) {
            appendIndexId(indexes.byTerritoryId, entity.territoryId, entity.id);
        }
        if (entity.factionId) {
            appendIndexId(indexes.byFactionId, entity.factionId, entity.id);
        }
    });

    return indexes;
}

export function indexMissions(missions = []) {
    const missionList = Array.isArray(missions) ? missions : Object.values(missions || {});
    const indexes = {
        byId: {},
        byFactionId: {},
        byTerritoryId: {},
    };

    missionList.forEach((mission) => {
        if (!mission?.id) {
            return;
        }

        indexes.byId[mission.id] = mission;

        if (mission.factionId) {
            appendIndexId(indexes.byFactionId, mission.factionId, mission.id);
        }

        mission.sourceTerritoryIds?.forEach((territoryId) => {
            appendIndexId(indexes.byTerritoryId, territoryId, mission.id);
        });
        if (mission.targetTerritoryId) {
            appendIndexId(indexes.byTerritoryId, mission.targetTerritoryId, mission.id);
        }
    });

    return indexes;
}

export function indexSettlements(settlements = []) {
    const settlementList = Array.isArray(settlements) ? settlements : Object.values(settlements || {});
    const indexes = {
        byId: {},
        byTerritoryId: {},
        byFactionId: {},
    };

    settlementList.forEach((settlement) => {
        if (!settlement?.id) {
            return;
        }

        indexes.byId[settlement.id] = settlement;
        if (settlement.territoryId) {
            indexes.byTerritoryId[settlement.territoryId] = settlement.id;
        }
        if (settlement.factionId) {
            appendIndexId(indexes.byFactionId, settlement.factionId, settlement.id);
        }
    });

    return indexes;
}

export function indexCivilianAgents(agents = []) {
    const agentList = Array.isArray(agents) ? agents : Object.values(agents || {});
    const indexes = {
        byId: {},
        bySettlementId: {},
        byFactionId: {},
    };

    agentList.forEach((agent) => {
        if (!agent?.id) {
            return;
        }

        indexes.byId[agent.id] = agent;
        if (agent.settlementId) {
            appendIndexId(indexes.bySettlementId, agent.settlementId, agent.id);
        }
        if (agent.factionId) {
            appendIndexId(indexes.byFactionId, agent.factionId, agent.id);
        }
    });

    return indexes;
}

export function indexCivilianJobs(jobs = []) {
    const jobList = Array.isArray(jobs) ? jobs : Object.values(jobs || {});
    const indexes = {
        byId: {},
        bySettlementId: {},
        byFactionId: {},
    };

    jobList.forEach((job) => {
        if (!job?.id) {
            return;
        }

        indexes.byId[job.id] = job;
        if (job.settlementId) {
            appendIndexId(indexes.bySettlementId, job.settlementId, job.id);
        }
        if (job.factionId) {
            appendIndexId(indexes.byFactionId, job.factionId, job.id);
        }
    });

    return indexes;
}

function appendIndexId(index, key, id) {
    if (!index[key]) {
        index[key] = [];
    }
    if (!index[key].includes(id)) {
        index[key].push(id);
    }
}
