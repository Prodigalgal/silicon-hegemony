/**
 * @file projectilePool.js
 * @description 20 Hz 高频实体弹道与爆炸冲击波 SoA 物理池（容量 520 发在途弹药 + 96 个爆炸/火花特效）：
 * - 零 GC 扁平 TypedArray，直接由 WebglProjectilesLayer 60 FPS 只读渲染；
 * - 5 类真实物理弹道：步枪曳光弹 / 重机枪连发 / 坦克高速穿甲炮弹 / 火炮高弧抛物线榴弹（溅射+击退） / 野战防空导弹；
 * - 严格碰撞判定：直瞄弹撞击构造山脉脊线迸发岩屑拦截，高抛火炮榴弹可越过低矮山脊实施曲射覆盖；
 * - 真实护甲克制：轻武器打坦克衰减 65%，坦克穿甲弹/重火力有效破甲，炮弹范围溅射压制密集步兵群。
 */

import { IMPACT_KINDS, IMPACT_SURFACES, MAX_IMPACTS, MAX_PROJECTILES } from './projectiles/projectileCatalog.js';
import { ARMOR_OUTCOMES, getDefaultMaxRicochets } from './projectiles/armorBallistics.js';
import { shaftPitch } from './projectiles/shaftMotion.js';
import { applyHitDamage, detonateSplash } from './projectiles/projectileDamage.js';
import { findGroundUnitHit, step } from './projectiles/projectileFlight.js';
import { disposeProjectileFlight, releaseProjectileBody } from './projectiles/projectilePhysics.js';
import { fireAntiAir, fireDroneOrdnance, fireForUnit, fireSiloBallisticMissile } from './projectiles/projectileLaunch.js';

export { MAX_PROJECTILES, MAX_IMPACTS, PROJECTILE_KINDS, WEAPON_STYLE_CODES, resolveWeaponStyleCode, WEAPON_PROJECTILE_BINDINGS, FACILITY_WEAPON_BINDINGS, getWeaponProjectileBinding, resolveUnitProjectileBinding, IMPACT_KINDS, IMPACT_MATERIALS, IMPACT_SURFACES, isMeleeImpactKind } from './projectiles/projectileCatalog.js';
export { ARMOR_BALLISTICS_CONFIG, ARMOR_OUTCOMES, ARMOR_ZONES, evaluateArmorContact, getBallisticArmorProfile, getDefaultMaxRicochets, getUnitArmorHullProfile, isArmoredHullUnit } from './projectiles/armorBallistics.js';

export class ProjectilePool {
    constructor({ maxProjectiles = MAX_PROJECTILES, maxImpacts = MAX_IMPACTS } = {}) {
        this.maxProjectiles = maxProjectiles;
        this.maxImpacts = maxImpacts;
        this.activeCount = 0;
        this.impactActiveCount = 0;
        this._spawnCursor = 0;
        this._impactCursor = 0;
        this._nextProjId = 1;
        // An effect may outlive its projectile slot. Both rings share one event.
        this.launches = Array(maxProjectiles).fill(null);
        this.impactLaunches = Array(maxImpacts).fill(null);

        const P = maxProjectiles;
        this.alive = new Uint8Array(P);
        this.kind = new Uint8Array(P);
        this.weaponStyle = new Uint8Array(P);   // 单位×时代专属发射物/尾迹/命中样式 ID（WEAPON_STYLE_CODES）
        this.sourceRole = new Uint8Array(P);    // 发射者兵种角色编码
        this.sourceEra = new Uint8Array(P);     // 发射者时代索引 (0..4)
        this.factionIdx = new Uint8Array(P);
        this.attackerIdx = new Int16Array(P);
        this.attackerIdx.fill(-1);
        this.projId = new Int32Array(P);
        this.projHp = new Float32Array(P);
        this.projMaxHp = new Float32Array(P);
        this.isMissile = new Uint8Array(P);     // 1 = 真实制导导弹/制导火箭，可被敌方防空拦截并启用有限过载导引
        this.isEnergyFlag = new Uint8Array(P);  // 1 = Era 4 硅基高能/等离子弹药或光束
        this.isMissShot = new Uint8Array(P);    // 1 = 本发未命中偏靶弹（严格沿物理直线/抛物线飞过目标身旁落地，绝不拐弯！）
        this.antiVehicleMult = new Float32Array(P); // 反载具特攻倍率（火箭兵/投矛猎手 1.85~2.25x！）
        this.antiGroundMult = new Float32Array(P);  // 空中对地特攻倍率（无人机空地导弹 1.85~2.05x！）
        this.originX = new Float32Array(P);     // 发射原点平面 X（供 3D 渲染锁定绝对基准海拔，杜绝掠海/越谷拐弯！）
        this.originY = new Float32Array(P);     // 发射原点平面 Y
        this.x = new Float32Array(P);
        this.y = new Float32Array(P);
        this.z = new Float32Array(P); // 绝对相对发射基面的高度（世界 Y = 发射原点海拔 + z * 88，绝不随途经海面骤降！）
        this.prevX = new Float32Array(P);
        this.prevY = new Float32Array(P);
        this.prevZ = new Float32Array(P);
        this.vx = new Float32Array(P);
        this.vy = new Float32Array(P);
        this.vz = new Float32Array(P);
        this.targetX = new Float32Array(P);
        this.targetY = new Float32Array(P);
        this.targetZ = new Float32Array(P);
        this.cruiseSpeed = new Float32Array(P);
        this.gravity = new Float32Array(P);
        this.damage = new Float32Array(P);
        this.armorPiercing = new Float32Array(P);
        this.penetrationTier = new Uint8Array(P);
        this.splashRadius = new Float32Array(P);
        this.ageSec = new Float32Array(P);
        this.maxLifeSec = new Float32Array(P);
        // 防空追踪与高炮近炸空爆参数（0=对地, 1=追踪无人机 airSortie, 2=追踪空运飞机 airConvoy, 3=拦截来袭敌方导弹）
        this.targetAirType = new Uint8Array(P);
        this.targetAirId = new Int32Array(P);
        this.targetAirId.fill(-1);
        this.burstAlt = new Float32Array(P);
        // 跳弹与装甲接触状态（与 projId 同生命周期，支持存读档与联机快照完整复现）
        this.ricochetCount = new Uint8Array(P);
        this.maxRicochets = new Uint8Array(P);
        this.ricochetIgnoreSlot = new Int16Array(P);
        this.ricochetIgnoreSlot.fill(-1);
        this.ricochetIgnoreUid = new Uint32Array(P);
        this.lastBounceX = new Float32Array(P);
        this.lastBounceX.fill(NaN);
        this.lastBounceY = new Float32Array(P);
        this.lastBounceY.fill(NaN);
        this.lastBounceZ = new Float32Array(P);
        this.lastBounceZ.fill(NaN);
        this.lastArmorOutcome = new Uint8Array(P);

        // 紧凑活跃弹道/活跃导弹槽位索引表（O(1) 增删，消除 520×520 全扫与空池迭代）
        this.activeSlots = new Int16Array(P);
        this._slotToActivePos = new Int16Array(P);
        this._slotToActivePos.fill(-1);
        this.activeSlotCount = 0;
        this._stepSlotsScratch = new Int16Array(P);
        this.activeMissileSlots = new Int16Array(P);
        this._slotToMissilePos = new Int16Array(P);
        this._slotToMissilePos.fill(-1);
        this.activeMissileCount = 0;
        this._groundConvoysScratch = [];
        this._airSortieByIdScratch = new Map();
        this._airConvoyByIdScratch = new Map();
        this._groundUnitHitFraction = Infinity;
        this._groundUnitHitInfo = {
            toi: Infinity,
            normalX: 0,
            normalY: 0,
            normalZ: 1,
            localNormalX: 0,
            localNormalY: 0,
            localNormalZ: 1,
            isArmorBox: false,
        };

        const M = maxImpacts;
        this.impAlive = new Uint8Array(M);
        this.impKind = new Uint8Array(M);
        this.impId = new Uint32Array(M);
        this.impProjId = new Int32Array(M);
        this.impProjectileKind = new Int8Array(M);
        this.impProjectileKind.fill(-1);
        this.impWeaponStyle = new Uint8Array(M);
        this.impSourceRole = new Uint8Array(M);
        this.impSourceEra = new Uint8Array(M);
        this.impSurface = new Uint8Array(M);
        this.impMaterial = new Uint8Array(M);
        this.impNormalYaw = new Float32Array(M);
        this.impNormalYaw.fill(NaN);
        this.impEnergy = new Uint8Array(M);
        this._nextImpactId = 1;
        this.impFactionIdx = new Uint8Array(M);
        this.impX = new Float32Array(M);
        this.impY = new Float32Array(M);
        this.impZ = new Float32Array(M);
        this.impAge = new Float32Array(M);
        this.impDuration = new Float32Array(M);
        this.impRadius = new Float32Array(M);
        this.impYaw = new Float32Array(M);
        this.impPitch = new Float32Array(M);
    }

    _allocProjectile() {
        const P = this.maxProjectiles;
        for (let k = 0; k < P; k += 1) {
            const idx = (this._spawnCursor + k) % P;
            if (!this.alive[idx]) {
                this._spawnCursor = (idx + 1) % P;
                return idx;
            }
        }
        // 池满时覆盖最老的一发普通步枪曳光弹，保留火炮与坦克炮弹
        const fallback = this._spawnCursor;
        this._spawnCursor = (fallback + 1) % P;
        if (this.alive[fallback]) {
            this._killProjectile(fallback);
        }
        return fallback;
    }

    spawnImpact({
        kind = IMPACT_KINDS.SPARK,
        factionIdx = 0,
        x,
        y,
        z = 0.002,
        duration = 0.45,
        radius = 0.008,
        yaw = 0,
        pitch = 0,
        projectileKind = -1,
        weaponStyle = 0,
        sourceRole = 0,
        sourceEra = 3,
        surface = IMPACT_SURFACES.UNSPECIFIED,
        material = 0,
        normalYaw = NaN,
        isEnergy = false,
        projId = 0,
    }) {
        const M = this.maxImpacts;
        const idx = this._impactCursor;
        this._impactCursor = (idx + 1) % M;
        if (!this.impAlive[idx]) {
            this.impactActiveCount += 1;
        }
        this.impAlive[idx] = 1;
        this.impKind[idx] = kind;
        this.impId[idx] = this._nextImpactId++;
        this.impProjId[idx] = projId | 0;
        this.impactLaunches[idx] = null;
        this.impProjectileKind[idx] = projectileKind;
        this.impWeaponStyle[idx] = weaponStyle & 255;
        this.impSourceRole[idx] = sourceRole & 255;
        this.impSourceEra[idx] = sourceEra & 255;
        this.impSurface[idx] = surface;
        this.impMaterial[idx] = material;
        this.impNormalYaw[idx] = normalYaw;
        this.impEnergy[idx] = isEnergy ? 1 : 0;
        this.impFactionIdx[idx] = factionIdx;
        this.impX[idx] = x;
        this.impY[idx] = y;
        this.impZ[idx] = z;
        this.impAge[idx] = 0;
        this.impDuration[idx] = duration;
        this.impRadius[idx] = radius;
        this.impYaw[idx] = Number.isFinite(yaw) ? yaw : 0;
        this.impPitch[idx] = Number.isFinite(pitch) ? pitch : 0;
        return idx;
    }

    _emitProjectileImpact(projIdx, surface, options = {}) {
        this.spawnImpact({
            factionIdx: this.factionIdx[projIdx],
            x: this.x[projIdx],
            y: this.y[projIdx],
            z: Math.max(0, this.z[projIdx]),
            yaw: Math.atan2(this.vx[projIdx], this.vy[projIdx]),
            pitch: shaftPitch(this.vx[projIdx], this.vy[projIdx], this.vz[projIdx]),
            projectileKind: this.kind[projIdx],
            weaponStyle: this.weaponStyle[projIdx],
            sourceRole: this.sourceRole[projIdx],
            sourceEra: this.sourceEra[projIdx],
            isEnergy: this.isEnergyFlag[projIdx] === 1,
            projId: this.projId[projIdx],
            surface,
            ...options,
        });
    }

    _recordLaunch(fire, options) {
        const firstEffect = this._nextImpactId;
        const slot = fire(this, options);
        if (!(slot >= 0)) return slot;
        const event = {
            shotId: this.projId[slot],
            unitIndex: this.attackerIdx[slot], unitUid: options.attackerUid ?? null,
            siteId: options.siteId, sortieId: options.sortieId,
            x: this.originX[slot], y: this.originY[slot], z: this.z[slot],
            vx: this.vx[slot], vy: this.vy[slot], vz: this.vz[slot],
            endX: this.targetX[slot] || options.targetX, endY: this.targetY[slot] || options.targetY,
        };
        this.launches[slot] = event;
        for (let k = 1; k <= Math.min(this.maxImpacts, this._nextImpactId - firstEffect); k++) {
            const m = (this._impactCursor - k + this.maxImpacts) % this.maxImpacts;
            if (this.impKind[m] !== IMPACT_KINDS.MUZZLE && this.impKind[m] !== IMPACT_KINDS.MISSILE_LAUNCH) continue;
            this.impactLaunches[m] = event;
            this.impX[m] = event.x;
            this.impY[m] = event.y;
            this.impZ[m] = event.z;
            this.impYaw[m] = Math.atan2(event.vx, event.vy);
        }
        return slot;
    }

    fireForUnit(options) {
        return this._recordLaunch(fireForUnit, options);
    }

    fireAntiAir(options) {
        return this._recordLaunch(fireAntiAir, options);
    }

    fireDroneOrdnance(options) {
        return this._recordLaunch(fireDroneOrdnance, options);
    }

    fireSiloBallisticMissile(options) {
        return this._recordLaunch(fireSiloBallisticMissile, options);
    }

    _spawnRaw({
        kind,
        factionIdx,
        x,
        y,
        z,
        vx,
        vy,
        vz,
        gravity = 0,
        damage,
        armorPiercing,
        penetrationTier = 2,
        splashRadius,
        maxLifeSec,
        attackerIdx = -1,
        targetAirType = 0,
        targetAirId = -1,
        burstAlt = 0,
        isMissile = 0,
        isEnergyFlag = 0,
        projHp = 0,
        targetX = 0,
        targetY = 0,
        targetZ = 0,
        cruiseSpeed = 0,
        antiVehicleMult = 1.0,
        antiGroundMult = 1.0,
        isMissShot = 0,
        weaponStyle = 0,
        sourceRole = 0,
        sourceEra = 3,
        maxRicochets = -1,
    }) {
        const idx = this._allocProjectile();
        this.launches[idx] = null;
        this.alive[idx] = 1;
        this.kind[idx] = kind;
        this.weaponStyle[idx] = weaponStyle & 255;
        this.sourceRole[idx] = sourceRole & 255;
        this.sourceEra[idx] = sourceEra & 255;
        this.factionIdx[idx] = factionIdx;
        this.attackerIdx[idx] = attackerIdx;
        this.projId[idx] = this._nextProjId;
        this._nextProjId += 1;
        this.projHp[idx] = projHp;
        this.projMaxHp[idx] = projHp;
        this.isMissile[idx] = isMissile ? 1 : 0;
        this.isEnergyFlag[idx] = isEnergyFlag ? 1 : 0;
        this.isMissShot[idx] = isMissShot ? 1 : 0;
        this.antiVehicleMult[idx] = Number.isFinite(antiVehicleMult) && antiVehicleMult > 0 ? antiVehicleMult : 1.0;
        this.antiGroundMult[idx] = Number.isFinite(antiGroundMult) && antiGroundMult > 0 ? antiGroundMult : 1.0;
        this.originX[idx] = x;
        this.originY[idx] = y;
        this.x[idx] = x;
        this.y[idx] = y;
        this.z[idx] = z;
        this.prevX[idx] = x;
        this.prevY[idx] = y;
        this.prevZ[idx] = z;
        this.vx[idx] = vx;
        this.vy[idx] = vy;
        this.vz[idx] = vz;
        this.targetX[idx] = targetX;
        this.targetY[idx] = targetY;
        this.targetZ[idx] = targetZ;
        this.cruiseSpeed[idx] = cruiseSpeed;
        this.gravity[idx] = gravity;
        this.damage[idx] = damage;
        this.armorPiercing[idx] = armorPiercing;
        this.penetrationTier[idx] = penetrationTier;
        this.splashRadius[idx] = splashRadius;
        this.ageSec[idx] = 0;
        this.maxLifeSec[idx] = maxLifeSec;
        this.targetAirType[idx] = targetAirType;
        this.targetAirId[idx] = targetAirId;
        this.burstAlt[idx] = burstAlt;
        this.ricochetCount[idx] = 0;
        this.maxRicochets[idx] = maxRicochets >= 0
            ? (maxRicochets & 255)
            : getDefaultMaxRicochets(kind, weaponStyle & 255);
        this.ricochetIgnoreSlot[idx] = -1;
        this.ricochetIgnoreUid[idx] = 0;
        this.lastBounceX[idx] = NaN;
        this.lastBounceY[idx] = NaN;
        this.lastBounceZ[idx] = NaN;
        this.lastArmorOutcome[idx] = ARMOR_OUTCOMES.NONE;
        this.activeCount += 1;
        if (this._slotToActivePos[idx] < 0) {
            const pos = this.activeSlotCount;
            this.activeSlots[pos] = idx;
            this._slotToActivePos[idx] = pos;
            this.activeSlotCount = pos + 1;
        }
        if (this.isMissile[idx] && this._slotToMissilePos[idx] < 0) {
            const mPos = this.activeMissileCount;
            this.activeMissileSlots[mPos] = idx;
            this._slotToMissilePos[idx] = mPos;
            this.activeMissileCount = mPos + 1;
        }
        return idx;
    }

    _killProjectile(idx) {
        if (!this.alive[idx]) return;
        this.alive[idx] = 0;
        this.activeCount = Math.max(0, this.activeCount - 1);
        const pos = this._slotToActivePos[idx];
        if (pos >= 0) {
            const lastPos = this.activeSlotCount - 1;
            if (pos !== lastPos) {
                const movedSlot = this.activeSlots[lastPos];
                this.activeSlots[pos] = movedSlot;
                this._slotToActivePos[movedSlot] = pos;
            }
            this._slotToActivePos[idx] = -1;
            this.activeSlotCount = Math.max(0, lastPos);
        }
        const mPos = this._slotToMissilePos[idx];
        if (mPos >= 0) {
            const lastMPos = this.activeMissileCount - 1;
            if (mPos !== lastMPos) {
                const movedM = this.activeMissileSlots[lastMPos];
                this.activeMissileSlots[mPos] = movedM;
                this._slotToMissilePos[movedM] = mPos;
            }
            this._slotToMissilePos[idx] = -1;
            this.activeMissileCount = Math.max(0, lastMPos);
        }
        releaseProjectileBody(this, idx);
    }

    disposeFlightPhysics() {
        disposeProjectileFlight(this);
    }

    _findGroundUnitHit(sim, warMask, fromX, fromY, toX, toY, opts = null) {
        return findGroundUnitHit(this, sim, warMask, fromX, fromY, toX, toY, opts);
    }

    step(dt, sim, state, options) {
        return step(this, dt, sim, state, options);
    }

    _applyHitDamage(projIdx, unitIdx, sim, mult, contact, options) {
        return applyHitDamage(this, projIdx, unitIdx, sim, mult, contact, options);
    }

    _detonateSplash(projIdx, sim, state, skipUnit, deferStateWrites, surface, skipConvoy, material) {
        return detonateSplash(this, projIdx, sim, state, skipUnit, deferStateWrites, surface, skipConvoy, material);
    }
}
