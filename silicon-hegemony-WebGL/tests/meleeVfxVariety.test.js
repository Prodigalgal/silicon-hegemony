import test from 'node:test';
import assert from 'node:assert/strict';

import { WebglProjectilesLayer } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglVolumetricVfxLayer } from '../src/map-webgl3d/webglVolumetricVfxLayer.js';
import { WebglGpuParticlesLayer } from '../src/map-webgl3d/webglGpuParticlesLayer.js';
import { WebglRibbonTrailsLayer } from '../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { IMPACT_KINDS, ProjectilePool } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';

function createHarness() {
    const pool = new ProjectilePool();
    const sim = {
        projectiles: pool,
        _factionEraByIdx: new Uint8Array([1, 1, 1, 1]),
    };
    const projLayer = new WebglProjectilesLayer();
    const volLayer = new WebglVolumetricVfxLayer();
    const gpuLayer = new WebglGpuParticlesLayer();
    const ribbonLayer = new WebglRibbonTrailsLayer();
    const syncOnce = (t = 0.02) => {
        projLayer.sync({
            battlefieldSim: sim,
            elapsedSec: t,
            volumetricVfx: volLayer,
            gpuParticles: gpuLayer,
            ribbonTrails: ribbonLayer,
        });
        volLayer.step(0.016, t, false);
    };
    const cleanup = () => {
        projLayer.dispose();
        volLayer.dispose();
        gpuLayer.dispose();
        ribbonLayer.dispose();
    };
    return { pool, volLayer, gpuLayer, ribbonLayer, syncOnce, cleanup };
}

test('各近战武器独立 3D 特效路由：长矛/石棒/盾击/盾防/铁骑冲锋/丧尸扑咬绝不误触刀光弧，仅战刃触发弯月刀光', () => {
    // 1. 长矛直刺 -> spearThrusts(mode=0), ZERO slashArcs
    {
        const { pool, volLayer, syncOnce, cleanup } = createHarness();
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_SPEAR_THRUST, factionIdx: 0, x: 0.4, y: 0.4, yaw: 1.2, duration: 0.24, radius: 0.004 });
        syncOnce();
        assert.equal(volLayer.slashArcs.length, 0, '长矛直刺绝不应生成弯月刀光');
        assert.equal(volLayer.spearThrusts.length, 1, '长矛直刺必须生成直线穿刺矛芒');
        assert.equal(volLayer.spearThrusts[0].mode, 0);
        assert.ok(Math.abs(volLayer.spearThrusts[0].yaw - 1.2) < 1e-4);
        cleanup();
    }

    // 2. 石棒/工兵重砸 -> 土尘体积团 + 尘裙 + 木屑碎片, ZERO slashArcs
    {
        const { pool, volLayer, ribbonLayer, syncOnce, cleanup } = createHarness();
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_BLUNT_SMASH, factionIdx: 0, x: 0.4, y: 0.4, yaw: 0.8, duration: 0.30, radius: 0.0046 });
        syncOnce();
        assert.equal(volLayer.slashArcs.length, 0, '石棒钝击绝不应生成弯月刀光');
        assert.ok(volLayer.smokeVolumes.length >= 2, '石棒钝击应产生砂土木尘爆发');
        assert.ok(volLayer.dustSkirts.length >= 1, '石棒钝击应产生低贴地冲击尘裙');
        assert.ok(ribbonLayer.debrisDynamics.world?.bodies.size >= 4, '石棒钝击应生成刚体木石碎屑');
        cleanup();
    }

    // 3. 盾兵盾击 & 正面盾防格挡 -> shieldWaves (isBlock=0/1), ZERO slashArcs
    {
        const { pool, volLayer, syncOnce, cleanup } = createHarness();
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_SHIELD_BASH, factionIdx: 0, x: 0.4, y: 0.4, yaw: 0.5, duration: 0.28, radius: 0.0048 });
        pool.spawnImpact({ kind: IMPACT_KINDS.SHIELD_BLOCK, factionIdx: 1, x: 0.41, y: 0.4, yaw: -2.6, duration: 0.24, radius: 0.0042 });
        syncOnce();
        assert.equal(volLayer.slashArcs.length, 0, '盾击与正面格挡绝不应生成弯月刀光');
        assert.equal(volLayer.shieldWaves.length, 2, '盾击与正面格挡均应生成立体盾墙冲击波');
        assert.equal(volLayer.shieldWaves.some((w) => w.isBlock === 0), true);
        assert.equal(volLayer.shieldWaves.some((w) => w.isBlock === 1), true);
        cleanup();
    }

    // 4. 重装铁骑贯阵冲锋 -> 赤金骑枪穿刺芒(mode=1) + 踏尘气浪, ZERO slashArcs
    {
        const { pool, volLayer, syncOnce, cleanup } = createHarness();
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_CAVALRY_CHARGE, factionIdx: 0, x: 0.4, y: 0.4, yaw: 1.5, duration: 0.38, radius: 0.0064 });
        syncOnce();
        assert.equal(volLayer.slashArcs.length, 0, '重装铁骑冲锋应走骑枪贯阵特效而非弯月刀光');
        assert.ok(volLayer.spearThrusts.length >= 3, '重装铁骑冲锋应生成主骑枪+伴飞破风穿刺芒');
        assert.equal(volLayer.spearThrusts[0].mode, 1);
        assert.ok(volLayer.dustSkirts.length >= 1, '重装铁骑冲锋应掀起地面马蹄踏尘气浪');
        cleanup();
    }

    // 5. 丧尸毒爪扑咬 -> 翠绿交叉毒爪裂痕(mode=3), ZERO slashArcs
    {
        const { pool, volLayer, syncOnce, cleanup } = createHarness();
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_ZOMBIE_BITE, factionIdx: 0, x: 0.4, y: 0.4, yaw: 2.1, duration: 0.28, radius: 0.0046 });
        syncOnce();
        assert.equal(volLayer.slashArcs.length, 0, '丧尸扑咬绝不应生成金属弯月刀光');
        assert.equal(volLayer.spearThrusts.length, 2, '丧尸扑咬应生成双道翠绿毒爪裂痕');
        assert.equal(volLayer.spearThrusts[0].mode, 3);
        cleanup();
    }

    // 6. 部落酋长/百夫长战刃斩击 -> 专属弯月刀光(slashArcs)，并准确沿 impYaw 定向
    {
        const { pool, volLayer, syncOnce, cleanup } = createHarness();
        pool.spawnImpact({ kind: IMPACT_KINDS.MELEE_CLASH, factionIdx: 0, x: 0.4, y: 0.4, yaw: -0.9, duration: 0.26, radius: 0.0044 });
        syncOnce();
        assert.equal(volLayer.slashArcs.length, 1, '战刃 MELEE_CLASH 必须生成专属弯月刀光弧');
        assert.ok(Math.abs(volLayer.slashArcs[0].yaw - (-0.9)) < 1e-4);
        cleanup();
    }
});
