import { BASE_UNIT_HIT_RATE, BATTLEFIELD_STEP_DT } from '../battlefieldCatalog.js';
import { getEraRoleSpec } from '../../eraCatalog.js';
import { getWeaponProjectileBinding, IMPACT_KINDS, PROJECTILE_KINDS, resolveWeaponStyleCode, WEAPON_PROJECTILE_BINDINGS, WEAPON_STYLE_CODES } from './projectileCatalog.js';
import { AIRCRAFT_BODY_PROJECTILE_OFFSET_Z } from '../battlefieldVehicleBounds.js';
import { metresToWorld } from '../../physicalScale.js';
import { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '../../sovereignty/worldSiteCatalog.js';
import { ALTITUDE_WORLD_SCALE, shaftFlightSeconds } from './shaftMotion.js';
import { getIndirectFlight } from './indirectFlight.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';

// Headless games have no animated mesh. Keep the fallback on the model's
// scale regardless of the aspect ratio or size of the campaign map.
function modelReach(role, era, dirX, dirY, distance) {
    const body = getGroundUnitDimensions(role, era);
    const reach = body.length ? body.length * 0.55 : metresToWorld(0.8);
    const unit = Math.hypot(dirX * SANDTABLE_WORLD_W, dirY * SANDTABLE_WORLD_H);
    return Math.min(distance * 0.35, reach / Math.max(1e-6, unit));
}

/**
 * 生成游戏投射物，命中判定采用发起单位本次动作的评分。
 */
export function fireForUnit(projectiles, {
    role,
    factionIdx,
    startX,
    startY,
    targetX,
    targetY,
    targetVx = 0,
    targetVy = 0,
    damageScale = 1.0,
    jitterSeed = 0,
    unitEra = 3,
    eraSpec = null,
    attackerIdx = -1,
    hitRate = BASE_UNIT_HIT_RATE,
}) {
    const spec = eraSpec || getEraRoleSpec(role, unitEra);
    const wKind = spec.weaponKind || 'rifle';
    const binding = getWeaponProjectileBinding(wKind);
    if (binding.projectileKind === null || binding.projectileKind === undefined) {
        return -1;
    }
    const weaponStyle = resolveWeaponStyleCode(wKind, unitEra, role);
    const penTier = spec.penetrationTier ?? 1;
    const baseDmg = Number.isFinite(spec.damage) && spec.damage > 0 ? spec.damage : 14;
    const antiVehicleMult = spec.antiVehicleBonus ?? binding.defaultAntiVehicleMult ?? 1.0;
    const dx = targetX - startX;
    const dy = targetY - startY;
    const dist = Math.max(0.001, Math.hypot(dx, dy));

    // 确定性伪随机，重放时使用相同判定。
    const rawA = Math.sin(jitterSeed * 19.37 + startX * 913.1 + startY * 417.7) * 43758.5453;
    const rawB = Math.sin(jitterSeed * 37.91 + startY * 733.3 + targetX * 521.9) * 28461.9137;
    const rawH = Math.sin(jitterSeed * 53.17 + startX * 617.3 + targetY * 829.7 + (attackerIdx + 3) * 17.3) * 31947.2719;
    const randA = (rawA - Math.floor(rawA)) - 0.5;
    const randB = (rawB - Math.floor(rawB)) - 0.5;
    const hitRoll = rawH - Math.floor(rawH);
    const clampedHitRate = Math.max(0, Math.min(1.0, Number.isFinite(hitRate) ? hitRate : BASE_UNIT_HIT_RATE));
    const isMiss = hitRoll > clampedHitRate ? 1 : 0;

    // 命中弹精确收束瞄准；未命中弹在出膛瞬间物理偏角（纯直线/纯抛物飞过目标身旁，绝不在空中拐弯！）
    const missSide = randB >= 0 ? 1 : -1;
    const tightSpread = (binding.baseSpread ?? 0.14) * (0.28 + (1 - clampedHitRate) * 0.45);
    const missAngleOffset = isMiss
        ? missSide * (0.14 + Math.abs(randA) * 0.16)
        : randA * tightSpread;
    const baseAng = Math.atan2(dy, dx) + missAngleOffset;
    const dirX = Math.cos(baseAng);
    const dirY = Math.sin(baseAng);

    // 1. 抛物线弹道类（弓箭 ARROW / 投矛标枪 JAVELIN / 巨石 BOULDER / 重炮榴弹 ARTILLERY_SHELL / 制导火箭炮 guided_rocket）
    if (binding.projectileKind === PROJECTILE_KINDS.ARROW || binding.projectileKind === PROJECTILE_KINDS.JAVELIN) {
        const speed = binding.speed;
        const g = binding.gravity;
        const startZ = metresToWorld(1.40) / ALTITUDE_WORLD_SCALE;
        const spawnOff = metresToWorld(0.9) * dist / Math.max(1e-6, Math.hypot(dx * SANDTABLE_WORLD_W, dy * SANDTABLE_WORLD_H));
        // 命中弹对移动目标执行一阶牛顿提前量预判（发射后全程纯抛物零拐弯），确保标枪/弓箭准确命中高速战车与移动士兵！
        let aimX = targetX;
        let aimY = targetY;
        if (!isMiss && (targetVx !== 0 || targetVy !== 0)) {
            const estTime1 = shaftFlightSeconds(wKind, dx, dy, speed);
            const leadT1 = Math.min(1.50, estTime1);
            const lx1 = targetX + targetVx * leadT1;
            const ly1 = targetY + targetVy * leadT1;
            const leadT2 = Math.min(1.50, shaftFlightSeconds(wKind, lx1 - startX, ly1 - startY, speed));
            aimX = targetX + targetVx * leadT2;
            aimY = targetY + targetVy * leadT2;
        }
        const rawAimDx = aimX - startX;
        const rawAimDy = aimY - startY;
        const rawAimDist = Math.max(0.001, Math.hypot(rawAimDx, rawAimDy));
        const ux0 = rawAimDx / rawAimDist;
        const uy0 = rawAimDy / rawAimDist;
        const perpX = -uy0;
        const perpY = ux0;
        let finalAimX = aimX;
        let finalAimY = aimY;
        if (isMiss) {
            // 未命中弹采用真实物理侧偏与远近落点偏移（飞过目标身旁插地；若落点恰有其他敌军仍按 3D 实体碰撞，绝不幽灵穿体！）
            const missLat = missSide * Math.max(0.0028, rawAimDist * (0.14 + Math.abs(randA) * 0.14));
            const missLong = rawAimDist * (randB >= 0 ? (0.14 + Math.abs(randB) * 0.22) : -(0.12 + Math.abs(randB) * 0.18));
            finalAimX = aimX + perpX * missLat + ux0 * missLong;
            finalAimY = aimY + perpY * missLat + uy0 * missLong;
        } else {
            const hitJitter = Math.min(0.00022, rawAimDist * (binding.baseSpread ?? 0.20) * (0.025 + (1 - clampedHitRate) * 0.045));
            finalAimX = aimX + perpX * (randA * 2.0 * hitJitter);
            finalAimY = aimY + perpY * (randA * 2.0 * hitJitter);
        }
        const launchX = startX + ux0 * Math.min(spawnOff, rawAimDist * 0.35);
        const launchY = startY + uy0 * Math.min(spawnOff, rawAimDist * 0.35);
        const flightDx = finalAimX - launchX;
        const flightDy = finalAimY - launchY;
        const flightTime = shaftFlightSeconds(wKind, flightDx, flightDy, speed);
        const targetZ = isMiss ? 0 : metresToWorld(1.10) / ALTITUDE_WORLD_SCALE;
        // 精确补偿半隐式欧拉步进 (dt = BATTLEFIELD_STEP_DT)，令弹丸在 t = flightTime 精准落抵目标高度 targetZ！
        const vz = (targetZ - startZ + 0.5 * g * flightTime * (flightTime + BATTLEFIELD_STEP_DT)) / flightTime;
        return projectiles._spawnRaw({
            kind: binding.projectileKind,
            factionIdx,
            x: launchX,
            y: launchY,
            targetX: finalAimX,
            targetY: finalAimY,
            z: startZ,
            vx: flightDx / flightTime,
            vy: flightDy / flightTime,
            vz,
            gravity: g,
            damage: baseDmg * damageScale,
            armorPiercing: binding.armorPiercing,
            penetrationTier: penTier,
            splashRadius: 0,
            maxLifeSec: flightTime + 0.75,
            attackerIdx,
            antiVehicleMult,
            isMissShot: 0,
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
        });
    }

    if (binding.projectileKind === PROJECTILE_KINDS.BOULDER || binding.projectileKind === PROJECTILE_KINDS.ARTILLERY_SHELL) {
        const isGuidedRocket = wKind === 'guided_rocket';
        const baseScatter = isGuidedRocket ? 0.0024 : (binding.projectileKind === PROJECTILE_KINDS.BOULDER ? 0.0044 : 0.0048);
        const scatterMult = isMiss ? 2.25 : (0.55 + (1 - clampedHitRate) * 0.45);
        const scatterR = Math.max(baseScatter, dist * (isGuidedRocket ? 0.05 : 0.12)) * scatterMult;
        const aimDx = dx + (isMiss ? missSide * scatterR : randA * scatterR * 2.0);
        const aimDy = dy + randB * scatterR * 2.0;
        const { flightTime, startZ, vz } = getIndirectFlight(binding, Math.hypot(aimDx, aimDy));
        const pIdx = projectiles._spawnRaw({
            kind: binding.projectileKind,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            vx: aimDx / flightTime,
            vy: aimDy / flightTime,
            vz,
            gravity: binding.gravity,
            damage: (binding.projectileKind === PROJECTILE_KINDS.ARTILLERY_SHELL ? Math.max(42, baseDmg * 0.88) : baseDmg) * damageScale,
            armorPiercing: binding.armorPiercing,
            penetrationTier: penTier,
            splashRadius: binding.splashRadius,
            maxLifeSec: flightTime + 0.55,
            attackerIdx,
            isMissile: isGuidedRocket ? 1 : 0,
            isEnergyFlag: isGuidedRocket ? 1 : 0,
            projHp: isGuidedRocket ? 26 : 0,
            targetX: startX + aimDx,
            targetY: startY + aimDy,
            targetZ: 0.002,
            cruiseSpeed: binding.speed,
            antiVehicleMult,
            isMissShot: 0, // 曲射重炮/巨石通过大幅偏落点实现真实物理未命中，落地仍具真实爆炸！
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
        });
        if (binding.projectileKind === PROJECTILE_KINDS.ARTILLERY_SHELL) {
            projectiles.spawnImpact({
                kind: isGuidedRocket ? IMPACT_KINDS.MISSILE_LAUNCH : IMPACT_KINDS.MUZZLE,
                factionIdx,
                x: startX,
                y: startY,
                z: 0.006,
                yaw: baseAng,
                duration: isGuidedRocket ? 0.55 : 0.22,
                radius: isGuidedRocket ? 0.0075 : 0.0046,
                projectileKind: binding.projectileKind,
                weaponStyle,
                sourceRole: role,
                sourceEra: unitEra,
                isEnergy: isGuidedRocket,
            });
        }
        return pIdx;
    }

    // 2. 肩扛反坦火箭弹 / 硅基反甲等离子火箭（AT_ROCKET：纯直线助推火箭，绝不横向拐弯，对载具特攻 2.00~2.25x！）
    if (binding.projectileKind === PROJECTILE_KINDS.AT_ROCKET) {
        const cruise = binding.speed;
        const initSpd = cruise * 0.48; // 前 0.30s 火箭发动机明显点火助推加速至 cruise，提升尾焰观赏性！
        const offset = modelReach(role, unitEra, dirX, dirY, dist);
        const pIdx = projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.AT_ROCKET,
            factionIdx,
            x: startX + dirX * offset,
            y: startY + dirY * offset,
            z: 0.0052,
            vx: dirX * initSpd,
            vy: dirY * initSpd,
            vz: 0.0008,
            gravity: binding.gravity,
            damage: baseDmg * damageScale,
            armorPiercing: binding.armorPiercing,
            penetrationTier: penTier,
            splashRadius: binding.splashRadius,
            maxLifeSec: Math.min(2.60, (dist / cruise) * 1.25 + 0.55),
            attackerIdx,
            isEnergyFlag: binding.isEnergy,
            cruiseSpeed: cruise,
            antiVehicleMult,
            isMissShot: isMiss,
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
        });
        projectiles.spawnImpact({
            kind: IMPACT_KINDS.MUZZLE,
            factionIdx,
            x: startX + dirX * offset,
            y: startY + dirY * offset,
            z: 0.0052,
            yaw: baseAng,
            duration: 0.26,
            radius: 0.0046,
            projectileKind: PROJECTILE_KINDS.AT_ROCKET,
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
            isEnergy: binding.isEnergy === 1,
        });
        return pIdx;
    }

    // 2b. 机动防空导弹车对地兼职发射（AA_MISSILE, targetAirType=0：冷点火小仰角跃升 -> 压低弹道精确制导打击地面目标/载具/设施）
    if (binding.projectileKind === PROJECTILE_KINDS.AA_MISSILE) {
        const isSilicon = unitEra >= 4;
        const cruise = isSilicon ? 0.032 : WEAPON_PROJECTILE_BINDINGS.aa_missile.speed;
        const launchSpd = 0.015;
        const scatterR = isMiss ? Math.max(0.0085, dist * 0.14) : 0.0014;
        const aimX = targetX + (isMiss ? missSide * scatterR : randA * scatterR * 2.0);
        const aimY = targetY + randB * scatterR * 2.0;
        const aimDx = aimX - startX;
        const aimDy = aimY - startY;
        const aimDist = Math.max(0.002, Math.hypot(aimDx, aimDy));
        const ux = aimDx / aimDist;
        const uy = aimDy / aimDist;
        const flightT = Math.max(0.80, aimDist / cruise);
        const offset = modelReach(role, unitEra, ux, uy, aimDist);
        const pIdx = projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.AA_MISSILE,
            factionIdx,
            x: startX + ux * offset,
            y: startY + uy * offset,
            z: 0.0085,
            vx: ux * launchSpd * 0.85,
            vy: uy * launchSpd * 0.85,
            vz: 0.010,
            gravity: binding.gravity,
            damage: baseDmg * damageScale,
            armorPiercing: binding.armorPiercing,
            penetrationTier: penTier,
            splashRadius: 0.0085,
            maxLifeSec: Math.max(2.6, flightT * 2.4 + 1.1),
            attackerIdx,
            targetAirType: 0,
            targetAirId: -1,
            burstAlt: 0,
            isMissile: 1,
            isEnergyFlag: isSilicon ? 1 : 0,
            projHp: isSilicon ? 26 : 22,
            targetX: aimX,
            targetY: aimY,
            targetZ: 0.002,
            cruiseSpeed: cruise,
            antiVehicleMult,
            isMissShot: 0,
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
        });
        projectiles.spawnImpact({
            kind: IMPACT_KINDS.MISSILE_LAUNCH,
            factionIdx,
            x: startX,
            y: startY,
            z: 0.0085,
            yaw: Math.atan2(ux, uy),
            duration: 0.58,
            radius: 0.0076,
            projectileKind: PROJECTILE_KINDS.AA_MISSILE,
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
            isEnergy: isSilicon,
        });
        return pIdx;
    }

    // 3. 全部直射弹道 / 光束类（RIFLE_TRACER / SNIPER_ROUND / MG_BURST / AUTOCANNON / TANK_AP / AA_MG / ENERGY_BEAM）
    // 严格牛顿直线/零重力光束飞行，严禁任何横向拐弯！
    const speed = binding.speed;
    const leadTime = Math.max(0, dist - modelReach(role, unitEra, dirX, dirY, dist)) / speed;
    const bodySpread = Math.atan2(metresToWorld(0.16) / SANDTABLE_WORLD_W, dist);
    const aimAngle = isMiss ? baseAng : Math.atan2(dy + targetVy * leadTime, dx + targetVx * leadTime)
        + Math.max(-bodySpread, Math.min(bodySpread, missAngleOffset));
    const shotX = Math.cos(aimAngle);
    const shotY = Math.sin(aimAngle);
    const spawnOff = modelReach(role, unitEra, shotX, shotY, dist);
    const spawnZ = binding.projectileKind === PROJECTILE_KINDS.AA_MG ? 0.006 : (binding.projectileKind === PROJECTILE_KINDS.TANK_AP ? 0.005 : 0.0042);
    const finalDmg = binding.projectileKind === PROJECTILE_KINDS.TANK_AP
        ? Math.max(30, baseDmg * 0.96) * damageScale
        : baseDmg * damageScale;
    const pIdx = projectiles._spawnRaw({
        kind: binding.projectileKind,
        factionIdx,
        x: startX + shotX * spawnOff,
        y: startY + shotY * spawnOff,
        z: spawnZ,
        vx: shotX * speed,
        vy: shotY * speed,
        vz: 0,
        gravity: binding.gravity,
        damage: finalDmg,
        armorPiercing: binding.armorPiercing,
        penetrationTier: penTier,
        splashRadius: binding.splashRadius,
        maxLifeSec: Math.min(2.20, (dist / speed) + 0.38),
        attackerIdx,
        isEnergyFlag: binding.isEnergy,
        antiVehicleMult,
        isMissShot: isMiss,
        weaponStyle,
        sourceRole: role,
        sourceEra: unitEra,
    });
    const emitUnitMuzzle = binding.projectileKind === PROJECTILE_KINDS.TANK_AP
        || binding.projectileKind === PROJECTILE_KINDS.AA_MG
        || binding.projectileKind === PROJECTILE_KINDS.AUTOCANNON
        || binding.projectileKind === PROJECTILE_KINDS.SNIPER_ROUND
        || wKind === 'railgun'
        || wKind === 'musket'
        || wKind === 'breacher_shotgun'
        || wKind === 'energy_sniper'
        || wKind === 'energy_mg'
        || wKind === 'energy_autocannon';
    if (emitUnitMuzzle) {
        projectiles.spawnImpact({
            kind: IMPACT_KINDS.MUZZLE,
            factionIdx,
            x: startX + shotX * spawnOff,
            y: startY + shotY * spawnOff,
            z: spawnZ,
            yaw: Math.atan2(shotX, shotY),
            duration: (binding.projectileKind === PROJECTILE_KINDS.TANK_AP || wKind === 'railgun')
                ? 0.20
                : (wKind === 'musket' ? 0.24 : 0.13),
            radius: (binding.projectileKind === PROJECTILE_KINDS.TANK_AP || wKind === 'railgun')
                ? 0.0044
                : (wKind === 'breacher_shotgun' || wKind === 'musket' ? 0.0036 : 0.0028),
            projectileKind: binding.projectileKind,
            weaponStyle,
            sourceRole: role,
            sourceEra: unitEra,
            isEnergy: binding.isEnergy === 1,
        });
    }
    return pIdx;
}

/**
 * 发射各类防空弹药（严格分科：防空机枪 AA_MG / 高炮 AA_FLAK 为纯直线物理弹道；激光 AA_LASER 为绝对笔直光束；仅 AA_MISSILE 为比例导引追踪导弹！）。
 */
export function fireAntiAir(projectiles, {
    kind = PROJECTILE_KINDS.AA_MISSILE,
    factionIdx = 0,
    startX,
    startY,
    startZ = 0.008,
    targetX,
    targetY,
    targetZ = 0.032,
    targetVx = 0,
    targetVy = 0,
    targetVz = 0,
    targetAirType = 0,
    targetAirId = -1,
    damage = 34,
    attackerIdx = -1,
    jitterSeed = 0,
    isSilicon = false,
    hitRate = BASE_UNIT_HIT_RATE,
    sourceEra = isSilicon ? 4 : 3,
    sourceRole = 0,
    weaponStyle = -1,
}) {
    const resolvedEra = Number.isFinite(sourceEra) ? (sourceEra | 0) : (isSilicon ? 4 : 3);
    const aaStyle = weaponStyle >= 0
        ? weaponStyle
        : (kind === PROJECTILE_KINDS.AA_FLAK
            ? WEAPON_STYLE_CODES.FLAK_STEAM
            : (kind === PROJECTILE_KINDS.AA_LASER
                ? WEAPON_STYLE_CODES.LASER_SAM_BEAM
                : (kind === PROJECTILE_KINDS.AA_MG
                    ? (isSilicon || resolvedEra >= 4
                        ? WEAPON_STYLE_CODES.PULSE_AA_BOLT
                        : (resolvedEra <= 2 ? WEAPON_STYLE_CODES.FLAK_STEAM : WEAPON_STYLE_CODES.AA_CIWS_MODERN))
                    : (isSilicon || resolvedEra >= 4 ? WEAPON_STYLE_CODES.LASER_SAM_BEAM : WEAPON_STYLE_CODES.SAM_MODERN))));
    let dx = targetX - startX;
    let dy = targetY - startY;
    const aimedAtHull = (targetAirType === 1 || targetAirType === 2)
        && (kind === PROJECTILE_KINDS.AA_MG || kind === PROJECTILE_KINDS.AA_LASER);
    let dz = targetZ - startZ;
    const mgGravity = WEAPON_PROJECTILE_BINDINGS.aa_mg.gravity;
    const mgSpeed = WEAPON_PROJECTILE_BINDINGS.aa_mg.speed;
    const laserSpeed = WEAPON_PROJECTILE_BINDINGS.aa_laser.speed;
    if (aimedAtHull) {
        dz = Math.max(0.002, targetZ) - startZ + AIRCRAFT_BODY_PROJECTILE_OFFSET_Z;
        const speed = kind === PROJECTILE_KINDS.AA_MG ? mgSpeed : laserSpeed;
        const targetSpeedSq = targetVx * targetVx + targetVy * targetVy + targetVz * targetVz;
        const closingSpeedSq = speed * speed - targetSpeedSq;
        const radialDot = dx * targetVx + dy * targetVy + dz * targetVz;
        const distanceSq = dx * dx + dy * dy + dz * dz;
        const leadTime = closingSpeedSq > 1e-6
            ? Math.min(2.8, (radialDot + Math.sqrt(radialDot * radialDot + closingSpeedSq * distanceSq)) / closingSpeedSq)
            : 0;
        dx += targetVx * leadTime;
        dy += targetVy * leadTime;
        dz += targetVz * leadTime;
        if (kind === PROJECTILE_KINDS.AA_MG) dz += mgGravity * leadTime * leadTime / 2;
    }
    const hDist = Math.max(0.002, Math.hypot(dx, dy));
    const rawA = Math.sin(jitterSeed * 23.17 + startX * 811.3 + targetY * 379.1) * 43758.5453;
    const rawB = Math.sin(jitterSeed * 41.73 + startY * 613.7 + targetX * 487.3) * 28461.9137;
    const rawH = Math.sin(jitterSeed * 67.31 + startX * 521.1 + targetY * 919.3) * 29317.8131;
    const randA = (rawA - Math.floor(rawA)) - 0.5;
    const randB = (rawB - Math.floor(rawB)) - 0.5;
    const hitRoll = rawH - Math.floor(rawH);
    const clampedHitRate = Math.max(0, Math.min(1.0, Number.isFinite(hitRate) ? hitRate : BASE_UNIT_HIT_RATE));
    const isMiss = hitRoll > clampedHitRate ? 1 : 0;
    const missSign = randB >= 0 ? 1 : -1;

    if (kind === PROJECTILE_KINDS.AA_MG) {
        // 防空速射机枪（纯直线弹道曳光火链，严禁拐弯！支持对空高射与无空情时的平射/俯射对地打击）
        const isSurfaceShot = targetAirType === 0;
        const speed = mgSpeed;
        const spread = isMiss ? (isSurfaceShot ? 0.014 : 0.015) : (isSurfaceShot ? 0.00008 : (aimedAtHull ? 0.001 : 0.0032));
        const ax = dx + (isMiss ? missSign * spread : randA * spread * 2.0);
        const ay = dy + randB * spread * 2.0;
        const az = dz + (randA - randB) * (isMiss ? (isSurfaceShot ? 0.0025 : 0.005) : (isSurfaceShot ? 0.00015 : (aimedAtHull ? 0.00035 : 0.0014)));
        const len = Math.max(0.004, Math.hypot(ax, ay, az));
        const flightT = Math.max(0.20, Math.min(2.8, len / speed));
        projectiles.spawnImpact({
            kind: IMPACT_KINDS.MUZZLE,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            duration: 0.09,
            radius: 0.0026,
            weaponStyle: aaStyle,
            sourceRole,
            sourceEra: resolvedEra,
        });
        return projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.AA_MG,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            vx: (ax / len) * speed,
            vy: (ay / len) * speed,
            vz: (az / len) * speed,
            gravity: mgGravity,
            damage,
            armorPiercing: 0.80,
            penetrationTier: 3,
            splashRadius: 0,
            maxLifeSec: isSurfaceShot ? Math.max(0.35, flightT + 0.22) : (flightT + 0.18),
            attackerIdx,
            targetAirType,
            targetAirId,
            burstAlt: isSurfaceShot ? 0 : Math.max(0.004, targetZ),
            isEnergyFlag: (isSilicon || resolvedEra >= 4) ? 1 : 0,
            isMissShot: isMiss,
            weaponStyle: aaStyle,
            sourceRole,
            sourceEra: resolvedEra,
        });
    }

    if (kind === PROJECTILE_KINDS.AA_FLAK) {
        // 高射炮防空弹幕（纯直线高炮弹丸抵达预置空爆高度引爆，严禁拐弯！）
        const speed = WEAPON_PROJECTILE_BINDINGS.aa_flak.speed;
        const spread = isMiss ? 0.022 : 0.008;
        const ax = dx + (isMiss ? missSign * spread : randA * spread * 2.0);
        const ay = dy + randB * spread * 2.0;
        const az = Math.max(0.004, dz + (randA - randB) * 0.003);
        const len = Math.max(0.004, Math.hypot(ax, ay, az));
        const flightT = Math.max(0.24, Math.min(2.8, len / speed));
        projectiles.spawnImpact({
            kind: IMPACT_KINDS.MUZZLE,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            duration: 0.12,
            radius: 0.0032,
            weaponStyle: aaStyle,
            sourceRole,
            sourceEra: resolvedEra,
        });
        return projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.AA_FLAK,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            vx: (ax / len) * speed,
            vy: (ay / len) * speed,
            vz: (az / len) * speed,
            gravity: 0.0010,
            damage,
            armorPiercing: 0.85,
            penetrationTier: 3,
            splashRadius: 0.012,
            maxLifeSec: flightT + 0.14,
            attackerIdx,
            targetAirType,
            targetAirId,
            burstAlt: Math.max(0.008, targetZ + randB * 0.004),
            isMissShot: 0,
            weaponStyle: aaStyle,
            sourceRole,
            sourceEra: resolvedEra,
        });
    }

    if (kind === PROJECTILE_KINDS.AA_LASER) {
        // Era 4 硅基定向能防空激光：绝对笔直光束，零重力、零拐弯！（对空优先，无空情时亦可俯射对地）
        const isSurfaceShot = targetAirType === 0;
        const speed = laserSpeed;
        const spread = isMiss ? (isSurfaceShot ? 0.012 : 0.014) : (isSurfaceShot ? 0.0002 : 0.001);
        const ax = dx + (isMiss ? missSign * spread : randA * spread);
        const ay = dy + randB * spread;
        const len = Math.max(0.004, Math.hypot(ax, ay, dz));
        const flightT = Math.max(0.16, Math.min(1.95, len / speed));
        projectiles.spawnImpact({
            kind: IMPACT_KINDS.MUZZLE,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            duration: 0.11,
            radius: 0.0030,
            weaponStyle: aaStyle,
            sourceRole,
            sourceEra: resolvedEra,
        });
        return projectiles._spawnRaw({
            kind: PROJECTILE_KINDS.AA_LASER,
            factionIdx,
            x: startX,
            y: startY,
            z: startZ,
            vx: (ax / len) * speed,
            vy: (ay / len) * speed,
            vz: (dz / len) * speed,
            gravity: 0,
            damage,
            armorPiercing: 1.0,
            penetrationTier: 4,
            splashRadius: 0.004,
            maxLifeSec: flightT + 0.18,
            attackerIdx,
            targetAirType,
            targetAirId,
            burstAlt: isSurfaceShot ? 0 : targetZ,
            isEnergyFlag: 1,
            isMissShot: isMiss,
            weaponStyle: aaStyle,
            sourceRole,
            sourceEra: resolvedEra,
        });
    }

    // 3D 比例导引追踪地空导弹（SAM）：对空垂直/高仰角冷点火爬升截击；对地兼职时小仰角跃升后压低弹道精确俯冲！
    const isSurfaceMode = targetAirType === 0;
    const launchSpd = isSurfaceMode ? 0.015 : 0.016;
    const cruiseSpd = isSilicon ? 0.032 : WEAPON_PROJECTILE_BINDINGS.aa_missile.speed;
    const ux = dx / hDist;
    const uy = dy / hDist;
    projectiles.spawnImpact({
        kind: IMPACT_KINDS.MISSILE_LAUNCH,
        factionIdx,
        x: startX,
        y: startY,
        z: startZ,
        duration: 0.65,
        radius: 0.0082,
        weaponStyle: aaStyle,
        sourceRole,
        sourceEra: resolvedEra,
    });
    return projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.AA_MISSILE,
        factionIdx,
        x: startX,
        y: startY,
        z: startZ,
        vx: ux * launchSpd * (isSurfaceMode ? 0.82 : 0.56) + randA * (isSurfaceMode ? 0.0015 : 0.004),
        vy: uy * launchSpd * (isSurfaceMode ? 0.82 : 0.56) + randB * (isSurfaceMode ? 0.0015 : 0.004),
        vz: isSurfaceMode ? 0.010 : 0.015,
        gravity: 0.0005,
        damage,
        armorPiercing: 1.0,
        penetrationTier: 4,
        splashRadius: isSurfaceMode ? 0.0085 : 0.010,
        maxLifeSec: isSurfaceMode ? Math.max(2.6, (hDist / cruiseSpd) * 2.5 + 1.2) : 7.5,
        attackerIdx,
        targetAirType,
        targetAirId,
        burstAlt: isSurfaceMode ? 0 : targetZ,
        isMissile: 1,
        isEnergyFlag: isSilicon ? 1 : 0,
        projHp: isSurfaceMode ? (isSilicon ? 26 : 22) : 0,
        targetX: targetX + (isMiss ? missSign * (isSurfaceMode ? 0.009 : 0.014) : 0),
        targetY: targetY + (isMiss ? randA * (isSurfaceMode ? 0.008 : 0.012) : 0),
        targetZ: isSurfaceMode ? 0.002 : targetZ,
        cruiseSpeed: cruiseSpd,
        isMissShot: 0, // 导弹仍真实飞行并在目标附近引爆，若偏离则受导引精度影响
        weaponStyle: aaStyle,
        sourceRole,
        sourceEra: resolvedEra,
    });
}

/**
 * 无人机俯冲投射空对地精确制导导弹（速度仅略高于无人机 1.30x，可被敌方防空击落，对地面单位强力特攻 1.85~2.05x！）。
 */
export function fireDroneOrdnance(projectiles, {
    factionIdx = 0,
    startX,
    startY,
    startZ = 0.024,
    targetX,
    targetY,
    damage = 50,
    isSilicon = false,
}) {
    const dx = targetX - startX;
    const dy = targetY - startY;
    const dz = 0.002 - startZ;
    const dist = Math.max(0.004, Math.hypot(dx, dy, dz));
    const cruiseSpd = isSilicon ? 0.027 : WEAPON_PROJECTILE_BINDINGS.drone_missile.speed;
    const initSpd = cruiseSpd * 0.56;
    const flightT = Math.max(1.0, Math.min(8.5, dist / cruiseSpd));
    projectiles.spawnImpact({
        kind: IMPACT_KINDS.MISSILE_LAUNCH,
        factionIdx,
        x: startX,
        y: startY,
        z: startZ,
        duration: 0.55,
        radius: 0.0068,
        weaponStyle: WEAPON_STYLE_CODES.DRONE_TACTICAL_MISSILE,
        sourceEra: isSilicon ? 4 : 3,
    });
    return projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.DRONE_MISSILE,
        factionIdx,
        x: startX,
        y: startY,
        z: startZ,
        vx: (dx / dist) * initSpd,
        vy: (dy / dist) * initSpd,
        vz: (dz / dist) * initSpd,
        gravity: 0.0004,
        damage,
        armorPiercing: 1.0,
        penetrationTier: 4,
        splashRadius: isSilicon ? 0.0080 : 0.0072,
        maxLifeSec: flightT + 1.8,
        attackerIdx: -1,
        isMissile: 1,
        isEnergyFlag: isSilicon ? 1 : 0,
        projHp: isSilicon ? 28 : 20,
        targetX,
        targetY,
        targetZ: 0.002,
        cruiseSpeed: cruiseSpd,
        antiGroundMult: isSilicon ? 2.05 : 1.85, // 空中武器对地面单位特攻！
        weaponStyle: WEAPON_STYLE_CODES.DRONE_TACTICAL_MISSILE,
        sourceEra: isSilicon ? 4 : 3,
    });
}

/**
 * 战略/战术导弹发射井（MISSILE_SILO）发射远程高抛物线弹道导弹：
 * - 从发射井冷/热起竖昂首爬升至高空弹道顶点（burstAlt ≈ 0.064），跨越大半个大陆俯冲精准砸向敌方主城/军工厂/防空网/重兵集群；
 * - 飞行全程可被敌方防空导弹阵地、高炮塔与防空导弹车探测拦截，命中后触发大范围毁伤与建筑重创！
 */
export function fireSiloBallisticMissile(projectiles, {
    factionIdx = 0,
    startX,
    startY,
    startZ = 0.011,
    targetX,
    targetY,
    damage = 96,
    isSilicon = false,
}) {
    const dx = targetX - startX;
    const dy = targetY - startY;
    const hDist = Math.max(0.015, Math.hypot(dx, dy));
    const cruiseSpd = isSilicon ? 0.029 : 0.024;
    const initSpd = cruiseSpd * 0.48;
    const peakAlt = Math.max(0.044, Math.min(0.074, 0.034 + hDist * 0.095));
    const flightT = Math.max(2.4, Math.min(34.0, (hDist / cruiseSpd) * 1.50 + 2.2));
    // 发射井昂首冷点火初速（高仰角离架）
    const initHoriz = initSpd * 0.48;
    const initVz = initSpd * 0.88;
    projectiles.spawnImpact({
        kind: IMPACT_KINDS.MISSILE_LAUNCH,
        factionIdx,
        x: startX,
        y: startY,
        z: startZ,
        duration: 0.85,
        radius: 0.012,
        weaponStyle: WEAPON_STYLE_CODES.SILO_BALLISTIC_MISSILE,
        sourceEra: isSilicon ? 4 : 3,
    });
    return projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.DRONE_MISSILE,
        factionIdx,
        x: startX,
        y: startY,
        z: startZ,
        vx: (dx / hDist) * initHoriz,
        vy: (dy / hDist) * initHoriz,
        vz: initVz,
        gravity: 0.0002,
        damage: isSilicon ? Math.round(damage * 1.25) : damage,
        armorPiercing: 1.0,
        penetrationTier: 5,
        splashRadius: isSilicon ? 0.0155 : 0.0135,
        maxLifeSec: flightT + 3.0,
        attackerIdx: -1,
        burstAlt: peakAlt,
        isMissile: 1,
        isEnergyFlag: isSilicon ? 1 : 0,
        projHp: isSilicon ? 38 : 30,
        targetX,
        targetY,
        targetZ: 0.002,
        cruiseSpeed: cruiseSpd,
        antiGroundMult: isSilicon ? 2.15 : 1.90,
        weaponStyle: WEAPON_STYLE_CODES.SILO_BALLISTIC_MISSILE,
        sourceEra: isSilicon ? 4 : 3,
    });
}
