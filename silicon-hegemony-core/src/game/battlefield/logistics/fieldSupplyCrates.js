import { ammunitionIn, ammunitionTotal, splitFieldCrates, unitAmmunitionResource } from './fieldAmmunition.js';
import { clampToPassablePlanePoint } from '../continuousPathfinding.js';
import { IMPACT_KINDS, IMPACT_SURFACES } from '../projectilePool.js';
import { getGroundImpactMaterial } from '../projectiles/projectileContact.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { BATTLEFIELD_ROLES } from '../battlefieldCatalog.js';
import { ensureFactionStats } from '../societyLifecycleSim.js';
import { resolveParachuteLanding, stepParachuteBodies, SUPPLY_DESCENT } from './parachutePhysics.js';

const _crateClaimedUnitsSet = new Set();

const _crateRaiderUnitsSet = new Set();

/**
 * 空投飞机飞临投送区上空时释放 2~4 个实体降落伞物资箱（sim.supplyCrates）：
 * - 物资箱打开降落伞从飞机高空缓缓飘落至陆地（parachuting -> landed）；
 * - 落地后静置于地图上并亮起信号标，等待士兵实地奔赴领取弹药/生命/士气/补给！
 */
export function spawnAirdropSupplyCrates(sim, state, {
    factionId,
    factionIdx,
    dropX,
    dropY,
    releaseZ = 0.034,
    cargoScale = 1.0,
    cargoKind = 'ammo',
    ammoPayloadByResource = null,
    purpose = 'supply',
} = {}) {
    if (!sim || !state?.campaignMap || !factionId) return [];
    if (!Array.isArray(sim.supplyCrates)) sim.supplyCrates = [];
    const desiredCrates = Math.max(2, Math.min(4, Math.round(1.6 + (Number(cargoScale) || 1.0) * 1.1)));
    const ammoPacks = cargoKind === 'ammo' ? splitFieldCrates(ammoPayloadByResource, desiredCrates) : null;
    const crateCount = ammoPacks ? ammoPacks.length : desiredCrates;
    const created = [];

    for (let k = 0; k < crateCount; k += 1) {
        const ang = (k / crateCount) * Math.PI * 2 + ((sim.nextSupplyCrateId || 1) * 0.61);
        const spread = 0.0055 + (k % 2) * 0.0045;
        const [landX, landY] = clampToPassablePlanePoint(
            state.campaignMap,
            dropX + Math.cos(ang) * spread,
            dropY + Math.sin(ang) * spread,
        );
        const startZ = Math.max(0.018, (Number(releaseZ) || 0.034) - k * 0.0022);
        const crate = {
            id: sim.nextSupplyCrateId || 1,
            factionId,
            factionIdx: Number.isFinite(factionIdx) ? factionIdx : sim.registerFaction(factionId),
            cargoKind: cargoKind || 'ammo',
            purpose: purpose || 'supply',
            ammoPayloadByResource: ammoPacks?.[k] ?? {},
            ammoValue: ammunitionTotal(ammoPacks?.[k]),
            healValue: 22,
            moraleValue: 0.28,
            moneyValue: cargoKind === 'materials' || cargoKind === 'goods' ? Math.round(32 * (cargoScale || 1)) : 0,
            x: dropX + Math.cos(ang) * 0.0018,
            y: dropY + Math.sin(ang) * 0.0018,
            z: startZ,
            prevX: dropX + Math.cos(ang) * 0.0018,
            prevY: dropY + Math.sin(ang) * 0.0018,
            prevZ: startZ,
            landX,
            landY,
            swayPhase: ((sim.nextSupplyCrateId || 1) * 1.37) % (Math.PI * 2),
            status: 'parachuting', // 'parachuting' | 'landed'
            claimedByUnitIdx: -1,
            raiderUnitIdx: -1,
            ageSec: 0,
            maxGroundLifeSec: 75.0,
            createdAtSec: sim.simTimeSec || 0,
        };
        sim.nextSupplyCrateId = (sim.nextSupplyCrateId || 1) + 1;
        sim.supplyCrates.push(crate);
        created.push(crate);
    }
    if (sim.supplyCrates.length > 36) {
        sim.supplyCrates.splice(0, sim.supplyCrates.length - 36);
    }
    sim.summaryRevision += 1;
    return created;
}

/**
 * 20 Hz 推进所有空投降落伞物资箱的飘落物理、最近士兵指派与实地拾取领用闭环！
 */
export function stepSupplyCrates(sim, state, dt, { deferStateWrites = false } = {}) {
    if (!sim || !Array.isArray(sim.supplyCrates)) return;
    const landed = stepParachuteBodies(sim, sim.supplyCrates, dt, SUPPLY_DESCENT, cr => cr?.status === 'parachuting');
    if (!sim.supplyCrates.length) return;

    const assignTick = (sim.stepCount % 5) === 0;
    const useSpatialHash = Boolean(
        sim.cellHead
        && sim.nextUnit
        && sim.hashW > 0
        && sim.hashH > 0
        && sim.aliveListLen > 0
        && sim.aliveListLen === sim.activeCount,
    );
    const cellHead = sim.cellHead;
    const nextUnit = sim.nextUnit;
    const hashW = sim.hashW || 60;
    const hashH = sim.hashH || 38;
    const unitRowLo = sim._unitRowMaskLo;
    const unitRowHi = sim._unitRowMaskHi;
    const loopLen = sim.aliveListLen > 0 ? sim.aliveListLen : sim.capacity;
    const useCompact = sim.aliveListLen > 0;
    const claimedUnits = _crateClaimedUnitsSet;
    const raiderUnits = _crateRaiderUnitsSet;
    claimedUnits.clear();
    raiderUnits.clear();

    for (let i = 0; i < sim.supplyCrates.length; i += 1) {
        const cr = sim.supplyCrates[i];
        if (cr && cr.claimedByUnitIdx >= 0 && sim.alive[cr.claimedByUnitIdx]) {
            claimedUnits.add(cr.claimedByUnitIdx);
        }
        if (cr && cr.raiderUnitIdx >= 0 && sim.alive[cr.raiderUnitIdx]) {
            raiderUnits.add(cr.raiderUnitIdx);
        }
    }

    for (let i = sim.supplyCrates.length - 1; i >= 0; i -= 1) {
        const cr = sim.supplyCrates[i];
        if (!cr) {
            sim.supplyCrates.splice(i, 1);
            continue;
        }
        if (cr.status === 'parachuting') {
            if (landed.has(cr)) {
                cr.z = 0;
                [cr.x, cr.y] = resolveParachuteLanding(cr, state.campaignMap);
                cr.status = 'landed';
                cr.ageSec = 0;
                sim.projectiles?.spawnImpact({
                    kind: IMPACT_KINDS.CARGO_LANDING,
                    surface: IMPACT_SURFACES.TERRAIN,
                    material: getGroundImpactMaterial(getBaseMapRaster(state.campaignMap), cr.x, cr.y),
                    factionIdx: cr.factionIdx,
                    x: cr.x,
                    y: cr.y,
                    z: 0,
                    duration: 0.42,
                    radius: 0.0026,
                });
                sim.summaryRevision += 1;
            }
            continue;
        }

        // status === 'landed'：静置地面，等待士兵走近实地领取！
        cr.prevX = cr.x;
        cr.prevY = cr.y;
        cr.prevZ = cr.z;
        cr.ageSec += dt;
        if (cr.ageSec >= (cr.maxGroundLifeSec || 75.0)) {
            sim.supplyCrates.splice(i, 1);
            sim.summaryRevision += 1;
            continue;
        }

        // 校验当前指派去领取的友军士兵与前来抢夺的敌军士兵是否仍存活且在合理范围内
        const ammoCrate = cr.cargoKind === 'ammo';
        const acceptsAmmo = u => sim.maxAmmo[u] - sim.ammo[u] >= 1
            && ammunitionIn(cr.ammoPayloadByResource, unitAmmunitionResource(sim.role[u], sim.unitEra[u])) >= 1;
        if (cr.claimedByUnitIdx >= 0) {
            const cu = cr.claimedByUnitIdx;
            const cdx = sim.x[cu] - cr.x;
            const cdy = sim.y[cu] - cr.y;
            if (!sim.alive[cu] || sim.factionIdx[cu] !== cr.factionIdx || (ammoCrate && !acceptsAmmo(cu)) || (cdx * cdx + cdy * cdy) > 0.0196) {
                claimedUnits.delete(cu);
                cr.claimedByUnitIdx = -1;
            }
        }
        if (cr.raiderUnitIdx >= 0) {
            const ru = cr.raiderUnitIdx;
            const rdx = sim.x[ru] - cr.x;
            const rdy = sim.y[ru] - cr.y;
            if (!sim.alive[ru] || (ammoCrate && !acceptsAmmo(ru)) || ((sim.warMask?.[sim.factionIdx[ru]] || 0) & (1 << cr.factionIdx)) === 0 || (rdx * rdx + rdy * rdy) > 0.0196) {
                raiderUnits.delete(ru);
                cr.raiderUnitIdx = -1;
            }
        }

        // 1. 空间哈希 + 位掩码加速检测拾取/指派/抢夺（消除每箱 O(1400) 全扫！）
        let pickerIdx = -1;
        let pickerIsFriendly = false;
        let bestPickD2 = 0.0135 * 0.0135;
        let bestAssignIdx = -1;
        let bestAssignScore = Infinity;
        let bestRaiderIdx = -1;
        let bestRaiderScore = Infinity;
        const needAssign = assignTick && (cr.claimedByUnitIdx < 0 || cr.raiderUnitIdx < 0);

        const evaluateCrateUnit = (u) => {
            if (!sim.alive[u] || (ammoCrate && (!(cr.ammoValue > 0) || !acceptsAmmo(u)))) return;
            const r = sim.role[u];
            if (r === BATTLEFIELD_ROLES.CIVILIAN) return;
            const uFIdx = sim.factionIdx[u];
            const isFriendly = uFIdx === cr.factionIdx;
            const isHostileRaider = !isFriendly
                && r !== BATTLEFIELD_ROLES.WORKER
                && ((sim.warMask?.[uFIdx] || 0) & (1 << cr.factionIdx)) !== 0;
            if (!isFriendly && !isHostileRaider) return;
            if (isFriendly && r === BATTLEFIELD_ROLES.WORKER && cr.cargoKind !== 'materials') return;

            const ddx = sim.x[u] - cr.x;
            const ddy = sim.y[u] - cr.y;
            const d2 = ddx * ddx + ddy * ddy;

            if (d2 <= bestPickD2) {
                bestPickD2 = d2;
                pickerIdx = u;
                pickerIsFriendly = isFriendly;
            } else if (assignTick && isFriendly && cr.claimedByUnitIdx < 0 && d2 < 0.009025 && !claimedUnits.has(u)) {
                const ammoDeficit = sim.maxAmmo[u] > 0 ? (1 - sim.ammo[u] / sim.maxAmmo[u]) : 0;
                const hpDeficit = sim.maxHp[u] > 0 ? (1 - sim.hp[u] / sim.maxHp[u]) : 0;
                const dist = Math.sqrt(d2);
                const score = dist - ammoDeficit * 0.042 - hpDeficit * 0.025;
                if (score < bestAssignScore) {
                    bestAssignScore = score;
                    bestAssignIdx = u;
                }
            } else if (assignTick && isHostileRaider && cr.raiderUnitIdx < 0 && d2 < 0.0121 && !raiderUnits.has(u)) {
                const dist = Math.sqrt(d2);
                const ammoDeficit = sim.maxAmmo[u] > 0 ? (1 - sim.ammo[u] / sim.maxAmmo[u]) : 0;
                const score = dist - ammoDeficit * 0.03;
                if (score < bestRaiderScore) {
                    bestRaiderScore = score;
                    bestRaiderIdx = u;
                }
            }
        };

        if (useSpatialHash) {
            let hx = (cr.x * hashW) | 0;
            let hy = (cr.y * hashH) | 0;
            if (hx < 0) hx = 0; else if (hx >= hashW) hx = hashW - 1;
            if (hy < 0) hy = 0; else if (hy >= hashH) hy = hashH - 1;
            const span = needAssign ? 7 : 1;
            const xMin = hx - span < 0 ? 0 : hx - span;
            const xMax = hx + span >= hashW ? hashW - 1 : hx + span;
            const yMin = hy - span < 0 ? 0 : hy - span;
            const yMax = hy + span >= hashH ? hashH - 1 : hy + span;
            let maskLo = 0;
            let maskHi = 0;
            if (unitRowLo && unitRowHi) {
                if (xMin < 30) {
                    const hiBit = xMax < 29 ? xMax : 29;
                    maskLo = ((1 << (hiBit - xMin + 1)) - 1) << xMin;
                }
                if (xMax >= 30) {
                    const loBit = xMin > 30 ? xMin - 30 : 0;
                    maskHi = ((1 << (xMax - 30 - loBit + 1)) - 1) << loBit;
                }
            }
            for (let ny = yMin; ny <= yMax; ny += 1) {
                const rowOff = ny * hashW;
                if (unitRowLo && unitRowHi) {
                    const occLo = unitRowLo[ny] & maskLo;
                    const occHi = unitRowHi[ny] & maskHi;
                    if ((occLo | occHi) === 0) continue;
                    let bits = occLo;
                    while (bits !== 0) {
                        const lsb = bits & -bits;
                        const nx = 31 - Math.clz32(lsb);
                        bits ^= lsb;
                        let u = cellHead[rowOff + nx];
                        while (u >= 0) {
                            evaluateCrateUnit(u);
                            u = nextUnit[u];
                        }
                    }
                    bits = occHi;
                    while (bits !== 0) {
                        const lsb = bits & -bits;
                        const nx = 30 + (31 - Math.clz32(lsb));
                        bits ^= lsb;
                        let u = cellHead[rowOff + nx];
                        while (u >= 0) {
                            evaluateCrateUnit(u);
                            u = nextUnit[u];
                        }
                    }
                } else {
                    for (let nx = xMin; nx <= xMax; nx += 1) {
                        let u = cellHead[rowOff + nx];
                        while (u >= 0) {
                            evaluateCrateUnit(u);
                            u = nextUnit[u];
                        }
                    }
                }
            }
        } else {
            for (let ai = 0; ai < loopLen; ai += 1) {
                evaluateCrateUnit(useCompact ? sim.aliveIndices[ai] : ai);
            }
        }

        if (pickerIdx >= 0) {
            const receiverFIdx = sim.factionIdx[pickerIdx];
            const receiverFid = sim.factionIds[receiverFIdx] || cr.factionId;
            let remainAmmo = ammoCrate ? ammunitionTotal(cr.ammoPayloadByResource) : 0;
            const issueMatchingStock = u => {
                const kind = unitAmmunitionResource(sim.role[u], sim.unitEra[u]);
                const stock = ammunitionIn(cr.ammoPayloadByResource, kind);
                const add = Math.floor(Math.min(sim.maxAmmo[u] - sim.ammo[u], stock));
                if (!(add > 0)) return;
                sim.ammo[u] += add;
                cr.ammoPayloadByResource[kind] = stock - add;
                remainAmmo -= add;
            };
            if (remainAmmo > 0) issueMatchingStock(pickerIdx);
            // A partly collected box remains available; the original ancillary pickup benefits occur only once.
            const grantBenefits = !cr.pickupBenefitsPaid;
            if (grantBenefits) {
                cr.pickupBenefitsPaid = true;
                if (sim.maxHp[pickerIdx] > 0) sim.hp[pickerIdx] = Math.min(sim.maxHp[pickerIdx], sim.hp[pickerIdx] + (cr.healValue || 22));
                sim.morale[pickerIdx] = Math.min(1, sim.morale[pickerIdx] + (pickerIsFriendly ? (cr.moraleValue || 0.28) : 0.36));
            }

            // 剩余弹药分摊给拾取者身旁 0.028 内的同阵营班组战友（空间哈希 span=2 替代全扫）
            if (remainAmmo > 0) {
                const shareR2 = 0.028 * 0.028;
                if (useSpatialHash) {
                    let hx = (cr.x * hashW) | 0;
                    let hy = (cr.y * hashH) | 0;
                    if (hx < 0) hx = 0; else if (hx >= hashW) hx = hashW - 1;
                    if (hy < 0) hy = 0; else if (hy >= hashH) hy = hashH - 1;
                    const xMin = hx - 2 < 0 ? 0 : hx - 2;
                    const xMax = hx + 2 >= hashW ? hashW - 1 : hx + 2;
                    const yMin = hy - 2 < 0 ? 0 : hy - 2;
                    const yMax = hy + 2 >= hashH ? hashH - 1 : hy + 2;
                    for (let ny = yMin; ny <= yMax && remainAmmo > 0; ny += 1) {
                        const rowOff = ny * hashW;
                        for (let nx = xMin; nx <= xMax && remainAmmo > 0; nx += 1) {
                            let u = cellHead[rowOff + nx];
                            while (u >= 0 && remainAmmo > 0) {
                                if (u !== pickerIdx && sim.alive[u] && sim.factionIdx[u] === receiverFIdx) {
                                    const ddx = sim.x[u] - cr.x;
                                    const ddy = sim.y[u] - cr.y;
                                    if (ddx * ddx + ddy * ddy <= shareR2) {
                                        issueMatchingStock(u);
                                        if (grantBenefits) sim.morale[u] = Math.min(1, sim.morale[u] + (pickerIsFriendly ? 0.16 : 0.22));
                                    }
                                }
                                u = nextUnit[u];
                            }
                        }
                    }
                } else {
                    for (let ai = 0; ai < loopLen && remainAmmo > 0; ai += 1) {
                        const u = useCompact ? sim.aliveIndices[ai] : ai;
                        if (u === pickerIdx || !sim.alive[u] || sim.factionIdx[u] !== receiverFIdx) continue;
                        const ddx = sim.x[u] - cr.x;
                        const ddy = sim.y[u] - cr.y;
                        if (ddx * ddx + ddy * ddy <= shareR2) {
                            issueMatchingStock(u);
                            if (grantBenefits) sim.morale[u] = Math.min(1, sim.morale[u] + (pickerIsFriendly ? 0.16 : 0.22));
                        }
                    }
                }
            }

            // 抢夺敌方空投物资箱：缴获战利品资金奖励（至少 $45）+ 统计 cratesCaptured + 夺箱高光脉冲！
            // Overflow remains on this same labelled crate. Book collection/reward only once, when empty.
            if (ammoCrate && remainAmmo > 0) {
                cr.ammoValue = remainAmmo;
                cr.claimedByUnitIdx = cr.raiderUnitIdx = -1;
                sim.summaryRevision++;
                continue;
            }
            const rewardMoney = pickerIsFriendly
                ? (cr.moneyValue || 0)
                : Math.max(45, cr.moneyValue || 0);
            if (rewardMoney > 0) {
                if (deferStateWrites && Array.isArray(sim.pendingSocietyMutations)) {
                    sim.pendingSocietyMutations.push({
                        type: 'gdp_credit',
                        factionId: receiverFid,
                        money: rewardMoney,
                        food: cr.cargoKind === 'grain' ? 16 : 8,
                        isHarvest: false,
                    });
                } else {
                    const fac = state?.factions?.[receiverFid];
                    if (fac && !Object.isFrozen(fac)) {
                        fac.money = Math.round((Number(fac.money) || 0) + rewardMoney);
                    }
                    const st = ensureFactionStats(sim, receiverFid);
                    st.gdpGenerated = (Number(st.gdpGenerated) || 0) + rewardMoney;
                }
            }
            if (!pickerIsFriendly) {
                const st = ensureFactionStats(sim, receiverFid);
                st.cratesCaptured = (Number(st.cratesCaptured) || 0) + 1;
                if (!Array.isArray(sim.recentCrateCaptures)) sim.recentCrateCaptures = [];
                sim.recentCrateCaptures.push({
                    crateId: cr.id,
                    fromFactionId: cr.factionId,
                    capturedByFactionId: receiverFid,
                    unitIdx: pickerIdx,
                    rewardMoney,
                    x: cr.x,
                    y: cr.y,
                    timeSec: sim.simTimeSec || 0,
                });
                if (sim.recentCrateCaptures.length > 24) sim.recentCrateCaptures.shift();
                sim.projectiles?.spawnImpact({
                    kind: IMPACT_KINDS.SPARK,
                    factionIdx: receiverFIdx,
                    x: cr.x,
                    y: cr.y,
                    z: 0.006,
                    duration: 0.55,
                    radius: 0.010,
                });
            }

            sim.projectiles?.spawnImpact({
                kind: IMPACT_KINDS.RESUPPLY,
                factionIdx: receiverFIdx,
                x: cr.x,
                y: cr.y,
                z: 0.004,
                duration: 0.9,
                radius: 0.011,
            });
            sim.supplyCrates.splice(i, 1);
            sim.summaryRevision += 1;
            continue;
        }

        if (assignTick && cr.claimedByUnitIdx < 0 && bestAssignIdx >= 0) {
            cr.claimedByUnitIdx = bestAssignIdx;
            claimedUnits.add(bestAssignIdx);
        }
        if (assignTick && cr.raiderUnitIdx < 0 && bestRaiderIdx >= 0) {
            cr.raiderUnitIdx = bestRaiderIdx;
            raiderUnits.add(bestRaiderIdx);
        }
    }
}
