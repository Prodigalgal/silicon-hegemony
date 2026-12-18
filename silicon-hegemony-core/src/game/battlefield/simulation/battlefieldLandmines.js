/**
 * @file battlefieldLandmines.js
 * @description 工人埋设地雷阵的实时触发与范围引爆引擎（20 Hz 零 GC）：
 * - 仅已完工（status === 'operational'）的 LANDMINE 生效；
 * - 友军与和平中立势力单位可安全踩踏通行，绝不误伤；
 * - 交战敌方地面单位（或敌方公路车队）踏入触发半径即刻剧烈引爆，对范围敌军造成高额爆炸伤害（对骑兵/载具额外破甲重创）与物理击飞，并销毁已耗尽的地雷。
 */

import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectilePool.js';
import { getGroundImpactMaterial } from '../projectiles/projectileContact.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { computeWorldDistBetweenPlane } from '../../sovereignty/worldSiteCatalog.js';
import { queueOrApplyMutation } from '../society/societyMutations.js';
import { HASH_H, HASH_W } from './battlefieldSpatialIndex.js';
import { applyConvoyCombatDamage } from '../logistics/convoyDamage.js';
import { classifyVehicleFailure } from './vehicleDamageSeverity.js';
import { recordMedicalTrauma } from './medicalWounds.js';
import { knockDownUnit } from './ragdollEvents.js';

export const LANDMINE_TRIGGER_WORLD_RADIUS = 0.68;
export const LANDMINE_BLAST_WORLD_RADIUS = 1.85;
export const LANDMINE_BASE_DAMAGE = 148;

export function stepLandmineDetonations(battlefield, state, deferStateWrites = false) {
    const landmines = battlefield._siteIndex?.landmines;
    if (!landmines || landmines.length === 0) return 0;

    const sitesById = state?.worldSites?.byId;
    const detonatedIds = battlefield._detonatedLandmineIds;
    const cellHead = battlefield.cellHead;
    const nextUnit = battlefield.nextUnit;
    const rowLo = battlefield._unitRowMaskLo;
    const rowHi = battlefield._unitRowMaskHi;
    let triggeredCount = 0;

    for (let mi = 0; mi < landmines.length; mi += 1) {
        const mine = landmines[mi];
        if (!mine || mine.status !== 'operational') continue;
        if (detonatedIds?.has(mine.id)) continue;
        if (sitesById && !sitesById[mine.id]) continue;

        const ownerFIdx = mine.ownerFactionId ? (battlefield.factionIdxById.get(mine.ownerFactionId) ?? -1) : -1;
        if (ownerFIdx < 0) continue;
        const warBits = battlefield.warMask[ownerFIdx];
        if (!warBits) continue;

        const mx = mine.planeX;
        const my = mine.planeY;
        let hx = (mx * HASH_W) | 0;
        let hy = (my * HASH_H) | 0;
        if (hx < 0) hx = 0; else if (hx >= HASH_W) hx = HASH_W - 1;
        if (hy < 0) hy = 0; else if (hy >= HASH_H) hy = HASH_H - 1;

        // 1. 探测是否有交战敌方地面单位踩中触发区（±1 哈希格）
        let triggered = false;
        const tx0 = hx > 0 ? hx - 1 : 0;
        const tx1 = hx + 1 < HASH_W ? hx + 1 : HASH_W - 1;
        const ty0 = hy > 0 ? hy - 1 : 0;
        const ty1 = hy + 1 < HASH_H ? hy + 1 : HASH_H - 1;
        for (let ny = ty0; ny <= ty1 && !triggered; ny += 1) {
            const rowOff = ny * HASH_W;
            for (let nx = tx0; nx <= tx1 && !triggered; nx += 1) {
                const bit = nx < 30 ? (rowLo[ny] & (1 << nx)) : (rowHi[ny] & (1 << (nx - 30)));
                if (!bit) continue;
                let u = cellHead[rowOff + nx];
                while (u >= 0) {
                    if (
                        battlefield.alive[u]
                        && battlefield.embarkedFerryId[u] < 0
                        && (warBits & (1 << battlefield.factionIdx[u])) !== 0
                    ) {
                        const distW = computeWorldDistBetweenPlane(mx, my, battlefield.x[u], battlefield.y[u]);
                        if (distW <= LANDMINE_TRIGGER_WORLD_RADIUS) {
                            triggered = true;
                            break;
                        }
                    }
                    u = nextUnit[u];
                }
            }
        }

        // 也检测敌方公路车队是否碾过雷区
        if (!triggered && Array.isArray(battlefield.convoys) && battlefield.convoys.length > 0) {
            for (let ci = 0; ci < battlefield.convoys.length; ci += 1) {
                const cv = battlefield.convoys[ci];
                if (!cv || cv.mode !== 'road' || cv.hp <= 0) continue;
                const cfIdx = battlefield.factionIdxById.get(cv.factionId);
                if (cfIdx === undefined || (warBits & (1 << cfIdx)) === 0) continue;
                if (computeWorldDistBetweenPlane(mx, my, cv.x, cv.y) <= LANDMINE_TRIGGER_WORLD_RADIUS + 0.25) {
                    triggered = true;
                    break;
                }
            }
        }

        if (!triggered) continue;

        triggeredCount += 1;
        detonatedIds?.add(mine.id);

        // 2. 剧烈引爆：对爆炸半径内所有敌方地面单位施加高额爆炸杀伤、震荡与物理击飞（友军安全免伤）
        const bx0 = hx - 2 < 0 ? 0 : hx - 2;
        const bx1 = hx + 2 >= HASH_W ? HASH_W - 1 : hx + 2;
        const by0 = hy - 2 < 0 ? 0 : hy - 2;
        const by1 = hy + 2 >= HASH_H ? HASH_H - 1 : hy + 2;
        for (let ny = by0; ny <= by1; ny += 1) {
            const rowOff = ny * HASH_W;
            for (let nx = bx0; nx <= bx1; nx += 1) {
                const bit = nx < 30 ? (rowLo[ny] & (1 << nx)) : (rowHi[ny] & (1 << (nx - 30)));
                if (!bit) continue;
                let u = cellHead[rowOff + nx];
                while (u >= 0) {
                    const nextU = nextUnit[u];
                    if (
                        battlefield.alive[u]
                        && battlefield.embarkedFerryId[u] < 0
                        && (warBits & (1 << battlefield.factionIdx[u])) !== 0
                    ) {
                        const distW = computeWorldDistBetweenPlane(mx, my, battlefield.x[u], battlefield.y[u]);
                        if (distW <= LANDMINE_BLAST_WORLD_RADIUS) {
                            const spec = getEraRoleSpec(battlefield.role[u], battlefield.unitEra ? battlefield.unitEra[u] : 3);
                            const falloff = Math.max(0.35, 1 - 0.55 * (distW / LANDMINE_BLAST_WORLD_RADIUS));
                            const antiArmorMult = (spec?.isVehicle || spec?.isMounted) ? 1.65 : 1.0;
                            const dmg = LANDMINE_BASE_DAMAGE * falloff * antiArmorMult;
                            const hpBefore = battlefield.hp[u];
                            battlefield.hp[u] -= dmg;
                            battlefield.morale[u] = Math.max(0.05, battlefield.morale[u] - 0.28 * falloff);
                            if (battlefield.suppression) {
                                battlefield.suppression[u] = Math.min(1.0, battlefield.suppression[u] + 0.55 * falloff);
                            }
                            const dx = battlefield.x[u] - mx;
                            const dy = battlefield.y[u] - my;
                            const len = Math.hypot(dx, dy);
                            const kx = len > 1e-5 ? dx / len : Math.cos(u * 1.9);
                            const ky = len > 1e-5 ? dy / len : Math.sin(u * 1.9);
                            battlefield.applyUnitKnockback(u, kx, ky, 0.015 * falloff);
                            if (!spec?.knockbackImmune) {
                                const kick = (spec?.isVehicle ? 0.0022 : 0.0075) * falloff;
                                battlefield.vx[u] += kx * kick;
                                battlefield.vy[u] += ky * kick;
                            }
                            if (battlefield.lastHitDirX) {
                                battlefield.lastHitDirX[u] = kx;
                                battlefield.lastHitDirY[u] = ky;
                                battlefield.lastHitSeverity[u] = 0.95;
                                battlefield.lastHitIsEnergy[u] = 0;
                            }
                            if (battlefield.hp[u] <= 0) {
                                const vehicleFailure = spec.isVehicle ? classifyVehicleFailure({ damage: dmg, hpBefore,
                                    maxHp: battlefield.maxHp[u], explosive: true }) : null;
                                battlefield.killUnit(u, -1, { vehicleFailure, launch: 3.2 * falloff });
                            } else if (recordMedicalTrauma(battlefield, u, dmg, true)) {
                                knockDownUnit(battlefield, u, 2.5 * falloff);
                            }
                        }
                    }
                    u = nextU;
                }
            }
        }

        // 敌方公路车队同样受损
        if (Array.isArray(battlefield.convoys)) {
            for (let ci = battlefield.convoys.length - 1; ci >= 0; ci -= 1) {
                const cv = battlefield.convoys[ci];
                if (!cv || cv.mode !== 'road' || cv.hp <= 0) continue;
                const cfIdx = battlefield.factionIdxById.get(cv.factionId);
                if (cfIdx === undefined || (warBits & (1 << cfIdx)) === 0) continue;
                const distW = computeWorldDistBetweenPlane(mx, my, cv.x, cv.y);
                if (distW <= LANDMINE_BLAST_WORLD_RADIUS) {
                    const falloff = Math.max(0.4, 1 - 0.5 * (distW / LANDMINE_BLAST_WORLD_RADIUS));
                    applyConvoyCombatDamage(battlefield, cv, Math.round(180 * falloff), { explosive: true, emitImpact: false });
                }
            }
        }

        // 3. 地表炸点与原子移除已引爆地雷
        battlefield.projectiles?.spawnImpact({
            kind: IMPACT_KINDS.LANDMINE_BLAST,
            surface: IMPACT_SURFACES.TERRAIN,
            material: getGroundImpactMaterial(getBaseMapRaster(state.campaignMap), mx, my),
            factionIdx: ownerFIdx,
            x: mx,
            y: my,
            z: 0,
            duration: 0.85,
            radius: 0.015,
        });
        queueOrApplyMutation(battlefield, state, {
            type: 'consume_landmine',
            siteId: mine.id,
            factionId: mine.ownerFactionId,
        }, deferStateWrites);
    }

    return triggeredCount;
}
