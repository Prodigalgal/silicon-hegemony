/**
 * @file spatialPointCombat.js
 * @description 自由坐标战线接触对称交火结算模块：计算双方战力对比、对称减员、战线前推或守军反推收复失地。
 */

import { COMBAT_EVENT_TYPES, ENTITY_STATES, MISSION_STATUSES } from '../totalWarSandboxSchema.js';
import { FORMATION_STANCES, getFormationStance } from '../formations/formationCatalog.js';
import { getFormationStanceModifiers } from '../formations/formationManagement.js';
import { FORMATION_SHATTERED_HP_RATIO } from '../formations/formationApRules.js';
import { buildBattleBreakdown, getDefenderBranchWeight } from '../combat/frontlineSectors.js';
import { resolveCombatModifiers } from '../unifiedModifiers.js';
import { areFactionsAllied, escalateHostilitiesToWar } from '../diplomacySystem.js';
import {
    expandSovereigntyFrontier,
    findNearestControlledPoint,
    querySovereigntyAtPlane,
    reclaimSovereigntyAroundPoint,
} from './sovereigntyField.js';
import { getFormationPlanePos } from './spatialFormationPositioning.js';
import { appendCombatEvent } from '../missions/missionState.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';

const BASE_COMBAT_ADVANCE_SPEED_PER_SEC = 0.013;

function applyDamagePool(sandbox, entitiesById, touchedTerritories, missionId, opponentFactionId, units, totalDmg, nowMs) {
    const perUnit = Math.max(2, Math.round(totalDmg / Math.max(1, units.length)));
    let anyAlive = false;
    units.forEach((u) => {
        const cur = entitiesById[u.id];
        if (!cur || cur.state === ENTITY_STATES.DEAD) return;
        const maxHp = Math.max(1, Number(cur.maxHp) || 600);
        const nextHp = Math.max(0, Number(cur.hp ?? maxHp) - perUnit);
        if (nextHp <= 0) {
            entitiesById[cur.id] = {
                ...cur,
                hp: 0,
                state: ENTITY_STATES.DEAD,
                missionId: null,
                metadata: { ...(cur.metadata || {}), shattered: true, annihilatedReason: 'overrun', annihilatedAtMs: nowMs },
            };
            appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                missionId,
                factionId: opponentFactionId,
                territoryId: cur.territoryId,
                targetEntityId: cur.id,
                at: Date.now(),
                occurredAtMs: nowMs,
                message: `${cur.metadata?.formationName || cur.id} 在战线交火中覆灭！`,
            });
        } else {
            anyAlive = true;
            entitiesById[cur.id] = {
                ...cur,
                hp: nextHp,
                metadata: { ...(cur.metadata || {}), shattered: (nextHp / maxHp) < FORMATION_SHATTERED_HP_RATIO },
            };
        }
        if (cur.territoryId) touchedTerritories.add(cur.territoryId);
        markPendingRenderEntityDelta(sandbox.render, cur.id);
    });
    return anyAlive;
}

export function resolveSpatialPointEngagement(state, {
    mission,
    attackers,
    nearbyEnemies,
    totalAttackerPower,
    ox,
    oy,
    tx,
    ty,
    targetProbe,
    terrainSpeed,
    sec,
    nowMs,
    atWarSet,
    allies,
    activeFrontCells,
    touchedTerritories,
    releaseAndFinish,
}) {
    const sandbox = state.totalWarSandbox;
    const entitiesById = sandbox.entities.byId;
    const missionsById = sandbox.missions.byId;

    const primaryDefenderFactionId = nearbyEnemies[0].factionId;
    if (primaryDefenderFactionId && !areFactionsAllied(state, mission.factionId, primaryDefenderFactionId)) {
        escalateHostilitiesToWar(state, mission.factionId, primaryDefenderFactionId, {
            nowMs,
            targetTerritoryId: targetProbe.regionId,
            reason: 'spatial_frontline_clash',
        });
        atWarSet.add(primaryDefenderFactionId);
    }

    const combatMods = resolveCombatModifiers(state, {
        attackerFactionId: mission.factionId,
        defenderFactionId: primaryDefenderFactionId,
        sourceTerritoryId: attackers[0]?.territoryId ?? null,
        targetTerritoryId: targetProbe.regionId,
        terrain: targetProbe.terrain,
    });
    const atkPower = totalAttackerPower * (combatMods.attackerMult ?? 1);
    const defPower = nearbyEnemies.reduce((s, u) => {
        const stMod = getFormationStanceModifiers(u);
        return s + getDefenderBranchWeight(u) * (stMod.defenseMult ?? 1);
    }, 0) * Math.max(0.45, combatMods.defenderMult ?? 1);

    const powerRatio = atkPower / Math.max(0.35, defPower);
    const defendersInDefendStance = nearbyEnemies.some((e) => {
        const st = getFormationStance(e);
        return st === FORMATION_STANCES.DEFEND || st === FORMATION_STANCES.COUNTERATTACK;
    });

    const dmgToDef = Math.max(4, Math.round((10 + atkPower * 6.2) * (powerRatio >= 2.5 ? 1.5 : 1.0) * sec));
    const dmgToAtk = Math.max(4, Math.round((10 + defPower * 6.2) * (powerRatio <= 0.5 ? 1.45 : 1.0) * sec));

    const defStillAlive = applyDamagePool(sandbox, entitiesById, touchedTerritories, mission.id, mission.factionId, nearbyEnemies, dmgToDef, nowMs);
    const atkStillAlive = applyDamagePool(sandbox, entitiesById, touchedTerritories, mission.id, primaryDefenderFactionId, attackers, dmgToAtk, nowMs);

    if (!atkStillAlive) {
        releaseAndFinish(mission, MISSION_STATUSES.FAILED, '进攻军团在交火中被歼灭，攻势瓦解。');
        return false;
    }

    const battleBreakdown = buildBattleBreakdown({
        attackerFactionId: mission.factionId,
        defenderFactionId: primaryDefenderFactionId,
        attackerPower: atkPower,
        defenderPower: defPower,
        powerRatio,
        pushRatePerSec: powerRatio >= 1.15 ? 0.04 : (powerRatio < 0.85 ? -0.04 : 0),
        targetTerritory: state.territories?.[targetProbe.regionId] || { id: targetProbe.regionId, terrain: targetProbe.terrain },
        siege: { totalSiegeAxes: 1, isEncircled: false },
        attackers,
        defenders: nearbyEnemies,
    });

    let sovereigntyChanged = false;
    if (powerRatio >= 1.12 || !defStillAlive) {
        const pushCells = Math.max(3, Math.min(20, Math.round((3 + (powerRatio - 0.9) * 5.5) * terrainSpeed * sec)));
        const expRes = expandSovereigntyFrontier(state, {
            factionId: mission.factionId,
            originPlaneX: ox,
            originPlaneY: oy,
            targetPlaneX: tx,
            targetPlaneY: ty,
            budgetCells: pushCells,
            searchRadiusCells: 18,
            atWarFactionIds: atWarSet,
            alliedFactionIds: allies,
        });
        if (expRes.flippedCount > 0) {
            sovereigntyChanged = true;
            expRes.flippedCells.slice(0, 8).forEach(([fx, fy]) => activeFrontCells.push([fx, fy]));
            attackers.forEach((u) => {
                const cur = entitiesById[u.id];
                if (!cur || cur.state === ENTITY_STATES.DEAD) return;
                const [ux, uy] = getFormationPlanePos(state, cur);
                const dx = expRes.leadingPlaneX - ux;
                const dy = expRes.leadingPlaneY - uy;
                const d = Math.hypot(dx, dy);
                if (d < 0.002) return;
                const step = Math.min(d, BASE_COMBAT_ADVANCE_SPEED_PER_SEC * terrainSpeed * sec);
                const safe = findNearestControlledPoint(state, mission.factionId, ux + (dx / d) * step, uy + (dy / d) * step, {
                    alliedIds: allies,
                    maxRadiusCells: 6,
                });
                if (safe) {
                    entitiesById[cur.id] = {
                        ...cur,
                        spatial: { planeX: safe.planeX, planeY: safe.planeY, headingX: dx / d, headingY: dy / d },
                    };
                }
            });
        }
        if (expRes.reachedTarget && !defStillAlive) {
            releaseAndFinish(mission, MISSION_STATUSES.COMPLETED, '击溃当面守军并夺占目标坐标阵地！');
            return sovereigntyChanged;
        }
    } else if (powerRatio <= 0.86) {
        const pushBackCells = Math.max(2, Math.min(14, Math.round(((1.05 - powerRatio) * 10 * (defendersInDefendStance ? 1.45 : 1.0)) * sec)));
        const recRes = reclaimSovereigntyAroundPoint(state, {
            defenderFactionId: primaryDefenderFactionId,
            attackerFactionId: mission.factionId,
            centerPlaneX: ox,
            centerPlaneY: oy,
            budgetCells: pushBackCells,
            radiusCells: 14,
        });
        if (recRes.flippedCount > 0) {
            sovereigntyChanged = true;
            recRes.flippedCells.slice(0, 8).forEach(([fx, fy]) => activeFrontCells.push([fx, fy]));
        }
    } else {
        const pCell = querySovereigntyAtPlane(state, ox, oy);
        if (pCell.isLand) activeFrontCells.push([pCell.gx, pCell.gy]);
    }

    missionsById[mission.id] = {
        ...mission,
        metadata: {
            ...(mission.metadata || {}),
            battleBreakdown,
            lastCombatAtMs: nowMs,
        },
    };
    return sovereigntyChanged;
}
