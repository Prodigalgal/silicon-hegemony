/**
 * @file webglCombatVfxLayer.js
 * @description 三维 WebGL 战场动态粒子与弹道火力系统（仅占用极少固定批次 Draw Call）：
 *              1. 沿着交战前线腾升的橙金火光火星与战场烟尘粒子 (`THREE.Points` GPU 粒子着色器)；
 *              2. 攻防双方之间跨前线飞行的抛物线曳光炮弹/火力弧光 (`THREE.LineSegments`)；
 *              3. 防线突破或阵地垮台时的立体半透明冲击波穹顶与地面扩圈。
 */

import * as THREE from 'three';
import { computeAdvanceDirection, resolveBestContestedOccupation } from '@silicon-hegemony/core/strategic/strategicMapFrontMath.js';
import { getTerrainElevation, parseHexRgb255, planeToWorld } from './webglSandtableLayout.js';
import { stepMissileContrails, triggerAirNavalEvent, triggerStrategicMissileEvent } from './combatVfx/webglStrategicCombatEffects.js';

const MAX_PARTICLES = 260;

const MAX_TRACERS = 44;

const PARTICLE_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;

void main() {
    vColor = color;
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (165.0 / max(24.0, -mvPos.z)), 1.8, 10.5);
    gl_Position = projectionMatrix * mvPos;
}
`;

const PARTICLE_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    // 克制哑光炮口火光与硝烟粒子（无刺眼加法泛白光球）
    float gauss = exp(-r * r * 3.1) * (1.0 - smoothstep(0.68, 1.0, r));
    gl_FragColor = vec4(vColor, vAlpha * gauss);
}
`;

export class WebglCombatVfxManager {
    constructor() {
        this.group = new THREE.Group();
        this.group.name = 'sandtable-combat-vfx';

        this._initParticles();
        this._initTracers();
        this._initShockwaves();
        this._initMissileContrails();

        this.spawnCooldown = 0;
        this.tracerCooldown = 0;
        this._lastActiveParticleCount = 0;
        this._lastActiveTracerCount = 0;
    }

    _initParticles() {
        this.particles = Array.from({ length: MAX_PARTICLES }, () => ({
            active: false,
            x: 0,
            y: 0,
            z: 0,
            vx: 0,
            vy: 0,
            vz: 0,
            life: 0,
            maxLife: 1,
            size: 1.5,
            r: 1,
            g: 0.6,
            b: 0.2,
            isSmoke: false,
        }));
        this.particleCursor = 0;

        this.pPos = new Float32Array(MAX_PARTICLES * 3);
        this.pCol = new Float32Array(MAX_PARTICLES * 3);
        this.pSize = new Float32Array(MAX_PARTICLES);
        this.pAlpha = new Float32Array(MAX_PARTICLES);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
        geo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1));
        geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1));
        geo.setDrawRange(0, 0);

        const mat = new THREE.ShaderMaterial({
            vertexShader: PARTICLE_VERT,
            fragmentShader: PARTICLE_FRAG,
            transparent: true,
            depthWrite: false,
            vertexColors: true,
            blending: THREE.NormalBlending,
        });

        this.particlePoints = new THREE.Points(geo, mat);
        this.particlePoints.frustumCulled = false;
        this.particlePoints.renderOrder = 6;
        this.group.add(this.particlePoints);
    }

    _initTracers() {
        this.tracers = Array.from({ length: MAX_TRACERS }, () => ({
            active: false,
            ax: 0,
            ay: 0,
            az: 0,
            bx: 0,
            by: 0,
            bz: 0,
            lift: 0.45,
            progress: 0,
            speed: 3.2,
            r: 1,
            g: 0.8,
            b: 0.35,
        }));
        this.tracerCursor = 0;

        this.tPos = new Float32Array(MAX_TRACERS * 6);
        this.tCol = new Float32Array(MAX_TRACERS * 6);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(this.tCol, 3));
        geo.setDrawRange(0, 0);

        const mat = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.78,
            depthWrite: false,
            blending: THREE.NormalBlending,
        });

        this.tracerLines = new THREE.LineSegments(geo, mat);
        this.tracerLines.frustumCulled = false;
        this.tracerLines.renderOrder = 5;
        this.group.add(this.tracerLines);
    }

    _initShockwaves() {
        this.shockwavesGroup = new THREE.Group();
        this.shockwaveRings = new Map();
        this.group.add(this.shockwavesGroup);
    }

    _initMissileContrails() {
        this.contrailsGroup = new THREE.Group();
        this.missileContrails = [];
        this.group.add(this.contrailsGroup);
    }

    spawnParticle(opts) {
        const p = this.particles[this.particleCursor];
        this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
        Object.assign(p, {
            active: true,
            life: 0,
            maxLife: 0.9,
            size: 1.6,
            isSmoke: false,
            ...opts,
        });
    }

    spawnTracer(opts) {
        const t = this.tracers[this.tracerCursor];
        this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
        Object.assign(t, {
            active: true,
            progress: 0,
            speed: 1.9 + Math.random() * 0.9,
            lift: 2.2 + Math.random() * 1.4,
            ...opts,
        });
    }

    sync({
        dt = 0.016,
        elapsedSec = 0,
        campaignMap,
        regionElevById = {},
        tileElevById = {},
        territories = {},
        factions = {},
        sandbox = {},
        tacticalTiles = null,
        motionState = null,
        frontlineField = null,
    }) {
        const regionsById = campaignMap?.regionsById || {};
        const tilesById = campaignMap?.tilesById || {};
        const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
        const missionsById = sandbox?.missions?.byId || {};
        const activeAssaultTargetSet = new Set();
        for (const mId in missionsById) {
            if (!Object.hasOwn(missionsById, mId)) continue;
            const m = missionsById[mId];
            if (m && (m.type === 'ASSAULT_TERRITORY' || m.type === 'AMPHIBIOUS_ASSAULT') && (m.status === 'running' || m.status === 'preparing') && m.targetTerritoryId) {
                activeAssaultTargetSet.add(m.targetTerritoryId);
            }
        }

        // 1. 仅在真实交火中的战线生成交火粒子与曳光弹弧线（兵牌撤回/停火后立即停火，绝不在静止战线或空旷城心空放光球）
        const activeFronts = [];
        const hasTileMap = Object.keys(tilesById).length > 0 && Boolean(tacticalTiles);
        const tileCombats = tacticalTiles?.combatByTileId || null;
        if (hasTileMap && tileCombats) {
            for (const tid in tileCombats) {
                if (!Object.hasOwn(tileCombats, tid)) continue;
                const c = tileCombats[tid];
                const tile = tilesById[tid];
                if (!c || !tile || !c.attackerFactionId) continue;
                const dstElev = tileElevById[tid] ?? regionElevById[tile.stateId] ?? null;
                const srcIds = Array.isArray(c.sourceTileIds) && c.sourceTileIds.length > 0
                    ? [...new Set(c.sourceTileIds)].slice(0, 4)
                    : [null];
                for (let sIdx = 0; sIdx < srcIds.length; sIdx += 1) {
                    const srcTid = srcIds[sIdx];
                    const srcTile = srcTid ? tilesById[srcTid] : null;
                    activeFronts.push({
                        tid,
                        attackerFactionId: c.attackerFactionId,
                        isHexTileCombat: true,
                        reg: {
                            id: tile.id,
                            stateId: tile.stateId,
                            planeX: tile.planeX,
                            planeY: tile.planeY,
                            radius: Math.max(0.014, tile.radius || 0.018),
                            terrain: tile.terrain,
                        },
                        srcReg: srcTile ? { id: srcTile.id, planeX: srcTile.planeX, planeY: srcTile.planeY } : null,
                        elevOverride: dstElev,
                        srcElevOverride: srcTile ? (tileElevById[srcTile.id] ?? regionElevById[srcTile.stateId] ?? dstElev) : dstElev,
                        ratio: Math.max(0.08, Math.min(0.92, Number(c.progress) || 0.25)),
                        cohesion: Math.max(0.2, 1 - (Number(c.progress) || 0) * 0.7),
                        invaderHex: factions[c.attackerFactionId]?.color || '#d97706',
                    });
                }
            }
        }
        // 六角微地块模式下所有陆战已在上方严格绑定真实微地块战线；仅在传统无微地块模式下才回退读取宏观 occByTerritory
        if (!hasTileMap) {
            Object.entries(occByTerritory).forEach(([tid, occ]) => {
                if (!occ?.contested) return;
                const reg = regionsById[tid];
                if (!reg) return;
                const mf = motionState?.fronts?.get(tid);
                const hasCombat = Boolean(mf ? mf.hasActiveCombat : activeAssaultTargetSet.has(tid));
                if (!hasCombat) return;
                const fallback = !mf ? resolveBestContestedOccupation(occ, territories?.[tid]?.owner ?? null) : null;
                const ratio = mf ? (mf.visualRatio ?? mf.ratio) : (fallback?.ratio || 0);
                if (ratio < 0.03 || ratio >= 0.999) return;
                const cohesion = mf ? mf.cohesion : (fallback?.cohesion ?? 1);
                const invaderId = mf ? mf.invaderId : fallback?.invaderId;
                const srcId = mf?.sourceTerritoryId || fallback?.sourceTerritoryId || null;
                const srcReg = srcId ? regionsById[srcId] : null;
                activeFronts.push({
                    tid,
                    attackerFactionId: invaderId,
                    reg,
                    srcReg,
                    ratio,
                    cohesion,
                    invaderHex: (invaderId && factions[invaderId]?.color) || '#d97706',
                });
            });
        }

        const resolveFrontSamples = (f) => {
            const metaMap = frontlineField?.activeFrontMetaByTerritoryId;
            if (!metaMap) return null;
            const meta = (f.isHexTileCombat && f.attackerFactionId ? metaMap.get(`tile:${f.tid}|${f.attackerFactionId}`) : null)
                || (f.isHexTileCombat ? metaMap.get(`tile:${f.tid}`) : null)
                || (f.attackerFactionId ? metaMap.get(`${f.reg.stateId || f.reg.id}|${f.attackerFactionId}`) : null)
                || metaMap.get(f.reg.stateId || f.reg.id);
            const samples = meta?.samplePoints || meta?.curveSamples;
            return Array.isArray(samples) && samples.length > 0 ? samples : null;
        };

        this.spawnCooldown -= dt;
        if (this.spawnCooldown <= 0 && activeFronts.length > 0) {
            this.spawnCooldown = Math.max(0.09, 0.22 / Math.min(4, activeFronts.length));
            activeFronts.forEach((f) => {
                const samples = resolveFrontSamples(f);
                let px;
                let py;
                let dirX;
                let dirY;
                let elev = f.elevOverride ?? regionElevById[f.reg.id] ?? getTerrainElevation(f.reg);

                if (samples) {
                    // 优先严格锚定在动态平滑战线丝带采样点上（确保炮火、硝烟与战线丝带 100% 同步推移）
                    const sp = samples[Math.floor(Math.random() * samples.length)];
                    px = sp.px;
                    py = sp.py;
                    dirX = sp.nx;
                    dirY = sp.ny;
                    elev = sp.elev ?? elev;
                } else if (f.srcReg && f.isHexTileCombat) {
                    const mx = (f.srcReg.planeX + f.reg.planeX) * 0.5;
                    const my = (f.srcReg.planeY + f.reg.planeY) * 0.5;
                    [dirX, dirY] = computeAdvanceDirection(f.srcReg, f.reg);
                    const perpX = -dirY;
                    const perpY = dirX;
                    const edgeSpan = Math.max(0.006, (f.reg.radius || 0.018) * 0.48);
                    const lateral = (Math.random() - 0.5) * edgeSpan;
                    px = mx + perpX * lateral + dirX * ((f.ratio - 0.5) * edgeSpan * 0.24);
                    py = my + perpY * lateral + dirY * ((f.ratio - 0.5) * edgeSpan * 0.24);
                    if (Number.isFinite(f.srcElevOverride)) {
                        elev = Math.max(elev, f.srcElevOverride);
                    }
                } else {
                    return;
                }
                const [wx, , wz] = planeToWorld(px, py, elev);

                const isCritical = f.cohesion <= 0.42;
                // 克制贴地火炮闪光 + 轻柔战地硝烟（告别飘浮在草地上的荧光黄大球）
                this.spawnParticle({
                    x: wx,
                    y: elev + 0.09,
                    z: wz,
                    vx: (Math.random() - 0.5) * 0.20 + dirX * 0.14,
                    vy: 0.12 + Math.random() * 0.16,
                    vz: (Math.random() - 0.5) * 0.20 + dirY * 0.14,
                    maxLife: 0.22 + Math.random() * 0.14,
                    size: isCritical ? 1.55 : 1.25,
                    r: 0.96,
                    g: isCritical ? 0.68 : 0.56,
                    b: 0.20,
                    isSmoke: false,
                });
                if (Math.random() < 0.45) {
                    this.spawnParticle({
                        x: wx + (Math.random() - 0.5) * 0.16,
                        y: elev + 0.12,
                        z: wz + (Math.random() - 0.5) * 0.16,
                        vx: (Math.random() - 0.5) * 0.14,
                        vy: 0.22 + Math.random() * 0.16,
                        vz: (Math.random() - 0.5) * 0.14,
                        maxLife: 0.52 + Math.random() * 0.26,
                        size: 1.7,
                        r: 0.26,
                        g: 0.27,
                        b: 0.29,
                        isSmoke: true,
                    });
                }
            });
        }

        // 2. 沿真实战线法向低伸弹道对射的攻守双向曳光束（严格跨过真实平滑战线）
        this.tracerCooldown -= dt;
        if (this.tracerCooldown <= 0 && activeFronts.length > 0) {
            this.tracerCooldown = 0.24;
            activeFronts.slice(0, 10).forEach((f) => {
                const samples = resolveFrontSamples(f);
                let elevDst = f.elevOverride ?? regionElevById[f.reg.id] ?? getTerrainElevation(f.reg);
                let elevSrc = Number.isFinite(f.srcElevOverride) ? f.srcElevOverride : elevDst;
                let atkPx;
                let atkPy;
                let defPx;
                let defPy;

                if (samples) {
                    const sp = samples[Math.floor(Math.random() * samples.length)];
                    const span = f.isHexTileCombat ? (0.005 + Math.random() * 0.004) : (0.008 + Math.random() * 0.005);
                    const jitterT = (Math.random() - 0.5) * 0.004;
                    const tx = -sp.ny;
                    const ty = sp.nx;
                    atkPx = sp.px - sp.nx * span + tx * jitterT;
                    atkPy = sp.py - sp.ny * span + ty * jitterT;
                    defPx = sp.px + sp.nx * span - tx * jitterT;
                    defPy = sp.py + sp.ny * span - ty * jitterT;
                    elevDst = sp.elev ?? elevDst;
                    elevSrc = elevDst;
                } else if (f.srcReg && f.isHexTileCombat) {
                    const [dirX, dirY] = computeAdvanceDirection(f.srcReg, f.reg);
                    const perpX = -dirY;
                    const perpY = dirX;
                    const edgeSpan = Math.max(0.005, (f.reg.radius || 0.018) * 0.36);
                    const latShift = (Math.random() - 0.5) * edgeSpan;
                    atkPx = f.srcReg.planeX + (f.reg.planeX - f.srcReg.planeX) * 0.34 + perpX * latShift;
                    atkPy = f.srcReg.planeY + (f.reg.planeY - f.srcReg.planeY) * 0.34 + perpY * latShift;
                    defPx = f.reg.planeX + (f.srcReg.planeX - f.reg.planeX) * 0.34 - perpX * latShift * 0.5;
                    defPy = f.reg.planeY + (f.srcReg.planeY - f.reg.planeY) * 0.34 - perpY * latShift * 0.5;
                } else {
                    return;
                }

                const [ax, , az] = planeToWorld(atkPx, atkPy, elevSrc);
                const [bx, , bz] = planeToWorld(defPx, defPy, elevDst);

                const [cr, cg, cb] = parseHexRgb255(f.invaderHex);
                const useGolden = Math.random() < 0.65;
                this.spawnTracer({
                    ax,
                    ay: elevSrc + 0.12,
                    az,
                    bx,
                    by: elevDst + 0.10,
                    bz,
                    lift: 0.26 + Math.random() * 0.24,
                    speed: 3.1 + Math.random() * 0.9,
                    r: useGolden ? 0.94 : Math.min(0.95, cr / 255 + 0.12),
                    g: useGolden ? 0.70 : Math.min(0.90, cg / 255 + 0.10),
                    b: useGolden ? 0.28 : Math.min(0.85, cb / 255 + 0.08),
                });

                // 守军仍在抵抗（cohesion > 0.18）时反向回敬克制的钢蓝曳光反击火力
                if (f.cohesion > 0.18 && Math.random() < 0.70) {
                    this.spawnTracer({
                        ax: bx,
                        ay: elevDst + 0.12,
                        az: bz,
                        bx: ax,
                        by: elevSrc + 0.10,
                        bz: az,
                        lift: 0.24 + Math.random() * 0.22,
                        speed: 3.0 + Math.random() * 0.9,
                        r: 0.38,
                        g: 0.72,
                        b: 0.90,
                    });
                }
            });
        }

        // 3. 更新粒子、曳光弹缓冲与高空导弹滞空尾迹
        this._stepParticles(dt);
        this._stepTracers(dt);
        this._stepBreakthroughDomes(elapsedSec, regionsById, regionElevById, motionState);
        this._stepMissileContrails(elapsedSec);
    }

    _stepParticles(dt) {
        let count = 0;
        for (let i = 0; i < MAX_PARTICLES; i += 1) {
            const p = this.particles[i];
            if (!p.active) continue;
            p.life += dt;
            if (p.life >= p.maxLife) {
                p.active = false;
                continue;
            }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            if (!p.isSmoke) {
                p.vy *= Math.exp(-dt * 6.5);
            }

            const t = p.life / p.maxLife;
            // 3-Beat 闪光包络：前 14% 爆发高光白金核心 -> 中段饱满橙金 -> 尾段收束降饱和消散
            const fadeIn = Math.min(1, t / 0.14);
            const fadeOut = Math.pow(Math.max(0, 1 - Math.max(0, (t - 0.14) / 0.86)), 2.1);
            const envelope = fadeIn * fadeOut;
            const alpha = p.isSmoke
                ? envelope * 0.24
                : envelope * 0.68;
            const hotCore = p.isSmoke ? 0 : Math.max(0, 1 - t * 3.4);

            const i3 = count * 3;
            this.pPos[i3] = p.x;
            this.pPos[i3 + 1] = p.y;
            this.pPos[i3 + 2] = p.z;
            this.pCol[i3] = Math.min(0.98, p.r + hotCore * 0.08);
            this.pCol[i3 + 1] = Math.min(0.92, p.g * (1 - t * 0.28) + hotCore * 0.10);
            this.pCol[i3 + 2] = Math.min(0.84, p.b * (1 - t * 0.42) + hotCore * 0.10);
            this.pSize[count] = p.isSmoke ? p.size * (0.85 + t * 1.35) : p.size * (0.65 + fadeIn * 0.55 - t * 0.52);
            this.pAlpha[count] = alpha;
            count += 1;
        }

        const geo = this.particlePoints.geometry;
        if (count > 0 || this._lastActiveParticleCount > 0) {
            geo.attributes.position.needsUpdate = true;
            geo.attributes.color.needsUpdate = true;
            geo.attributes.aSize.needsUpdate = true;
            geo.attributes.aAlpha.needsUpdate = true;
            geo.setDrawRange(0, count);
            this._lastActiveParticleCount = count;
        }
    }

    _stepTracers(dt) {
        let segCount = 0;
        for (let i = 0; i < MAX_TRACERS; i += 1) {
            const tr = this.tracers[i];
            if (!tr.active) continue;
            tr.progress += tr.speed * dt;
            if (tr.progress >= 1.0) {
                tr.active = false;
                // 着弹瞬间生成克制贴地火光火花
                this.spawnParticle({
                    x: tr.bx,
                    y: tr.by + 0.04,
                    z: tr.bz,
                    vx: (Math.random() - 0.5) * 0.28,
                    vy: 0.12 + Math.random() * 0.16,
                    vz: (Math.random() - 0.5) * 0.28,
                    maxLife: 0.22,
                    size: 1.35,
                    r: 0.94,
                    g: 0.68,
                    b: 0.26,
                    isSmoke: false,
                });
                continue;
            }

            const uHead = tr.progress;
            const uTail = Math.max(0, tr.progress - 0.11);
            const hx = tr.ax + (tr.bx - tr.ax) * uHead;
            const hy = tr.ay + (tr.by - tr.ay) * uHead + Math.sin(uHead * Math.PI) * tr.lift;
            const hz = tr.az + (tr.bz - tr.az) * uHead;

            const tx = tr.ax + (tr.bx - tr.ax) * uTail;
            const ty = tr.ay + (tr.by - tr.ay) * uTail + Math.sin(uTail * Math.PI) * tr.lift;
            const tz = tr.az + (tr.bz - tr.az) * uTail;

            const i6 = segCount * 6;
            this.tPos[i6] = tx;
            this.tPos[i6 + 1] = ty;
            this.tPos[i6 + 2] = tz;
            this.tPos[i6 + 3] = hx;
            this.tPos[i6 + 4] = hy;
            this.tPos[i6 + 5] = hz;

            const trEnvelope = Math.min(1, tr.progress / 0.12) * Math.min(1, (1 - tr.progress) / 0.16);
            this.tCol[i6] = tr.r * 0.22 * trEnvelope;
            this.tCol[i6 + 1] = tr.g * 0.18 * trEnvelope;
            this.tCol[i6 + 2] = tr.b * 0.12 * trEnvelope;
            this.tCol[i6 + 3] = 1.0 * trEnvelope;
            this.tCol[i6 + 4] = 0.96 * trEnvelope;
            this.tCol[i6 + 5] = 0.72 * trEnvelope;
            segCount += 1;
        }

        const geo = this.tracerLines.geometry;
        if (segCount > 0 || this._lastActiveTracerCount > 0) {
            geo.attributes.position.needsUpdate = true;
            geo.attributes.color.needsUpdate = true;
            geo.setDrawRange(0, segCount * 2);
            this._lastActiveTracerCount = segCount;
        }
    }

    triggerTerritoryPulse({
        territoryId,
        tileId = null,
        regionsById = {},
        regionElevById = {},
        tilesById = null,
        tileElevById = null,
        color = '#d9a84e',
        kind = 'occupation_changed',
        elapsedSec = 0,
    } = {}) {
        const tile = tileId && tilesById?.[tileId] ? tilesById[tileId] : null;
        const reg = territoryId ? regionsById?.[territoryId] : null;
        if (!tile && !reg) {
            return false;
        }
        const anchorX = tile ? tile.planeX : reg.planeX;
        const anchorY = tile ? tile.planeY : reg.planeY;
        const elev = tile
            ? (tileElevById?.[tile.id] ?? regionElevById?.[tile.stateId] ?? getTerrainElevation(tile))
            : (regionElevById?.[territoryId] ?? getTerrainElevation(reg));
        const [wx, , wz] = planeToWorld(anchorX, anchorY, elev);
        const pulseColor = kind === 'formation_annihilated' || kind === 'COLLAPSE' ? '#f59e0b' : (color || '#d9a84e');
        const key = `pulse:${tile ? tile.id : territoryId}:${Math.round(elapsedSec * 100)}:${this.shockwaveRings.size}`;

        const ringGeo = new THREE.RingGeometry(0.76, 1.0, 48);
        ringGeo.rotateX(-Math.PI / 2);
        const ringMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(pulseColor),
            transparent: true,
            opacity: 0.52,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NormalBlending,
        });
        const mesh = new THREE.Mesh(ringGeo, ringMat);
        mesh.position.set(wx, elev + 0.09, wz);
        mesh.renderOrder = 6;
        this.shockwavesGroup.add(mesh);
        this.shockwaveRings.set(key, {
            mesh,
            startedAtSec: elapsedSec,
            durationSec: tile ? 0.80 : 0.95,
            minScale: tile ? 0.22 : 0.3,
            maxScale: tile ? 1.35 : 1.85,
            baseOpacity: 0.72,
        });

        const [cr, cg, cb] = parseHexRgb255(pulseColor);
        const nr = Math.min(1, cr / 255 + 0.15);
        const ng = Math.min(1, cg / 255 + 0.12);
        const nb = Math.min(1, cb / 255 + 0.08);
        for (let i = 0; i < 10; i += 1) {
            const angle = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
            const speed = 0.75 + Math.random() * 0.9;
            this.spawnParticle({
                x: wx + Math.cos(angle) * 0.25,
                y: elev + 0.14,
                z: wz + Math.sin(angle) * 0.25,
                vx: Math.cos(angle) * speed,
                vy: 0.65 + Math.random() * 0.55,
                vz: Math.sin(angle) * speed,
                maxLife: 0.55 + Math.random() * 0.25,
                size: 2.1,
                r: nr,
                g: ng,
                b: nb,
                isSmoke: false,
            });
        }
        return true;
    }

    _stepBreakthroughDomes(elapsedSec, regionsById, regionElevById, motionState) {
        const breakthroughs = motionState?.breakthroughs;
        if (breakthroughs) {
            breakthroughs.forEach((flash, tid) => {
                if (this.shockwaveRings.has(tid)) return;
                const reg = regionsById[tid];
                if (!reg) return;
                const elev = regionElevById[tid] ?? getTerrainElevation(reg);
                const [wx, , wz] = planeToWorld(reg.planeX, reg.planeY, elev);

                // 贴地战术占领扩圈波纹（彻底移除丑陋的半透明大球壳罩子 SphereGeometry）
                const ringGeo = new THREE.RingGeometry(0.82, 1.0, 48);
                ringGeo.rotateX(-Math.PI / 2);
                const ringMat = new THREE.MeshBasicMaterial({
                    color: new THREE.Color(flash.collapsed ? '#d4a94f' : flash.color),
                    transparent: true,
                    opacity: 0.48,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                    blending: THREE.NormalBlending,
                });
                const mesh = new THREE.Mesh(ringGeo, ringMat);
                mesh.position.set(wx, elev + 0.08, wz);
                mesh.renderOrder = 5;
                this.shockwavesGroup.add(mesh);
                this.shockwaveRings.set(tid, {
                    mesh,
                    startedAtSec: flash.startedAtSec,
                    durationSec: 1.15,
                    minScale: 0.35,
                    maxScale: 2.8,
                    baseOpacity: 0.62,
                });
            });
        }

        for (const [tid, entry] of this.shockwaveRings.entries()) {
            const age = (elapsedSec - entry.startedAtSec) / (entry.durationSec ?? 1.15);
            if (age >= 1) {
                this.shockwavesGroup.remove(entry.mesh);
                entry.mesh.geometry.dispose();
                entry.mesh.material.dispose();
                this.shockwaveRings.delete(tid);
            } else {
                const eased = 1 - Math.pow(1 - Math.max(0, age), 2.6);
                const fadeIn = Math.min(1, age / 0.10);
                const fadeOut = Math.pow(Math.max(0, 1 - age), 2.4);
                const minScale = entry.minScale ?? 0.35;
                const maxScale = entry.maxScale ?? 2.8;
                const s = minScale + eased * (maxScale - minScale);
                entry.mesh.scale.set(s, entry.scale3d ? s : 1, s);
                entry.mesh.material.opacity = fadeIn * fadeOut * (entry.baseOpacity ?? 0.62);
            }
        }
    }

    triggerStrategicMissileEvent(options) {
        return triggerStrategicMissileEvent(this, options);
    }

    _stepMissileContrails(elapsedSec) {
        return stepMissileContrails(this, elapsedSec);
    }

    dispose() {
        this.particlePoints.geometry.dispose();
        this.particlePoints.material.dispose();
        this.tracerLines.geometry.dispose();
        this.tracerLines.material.dispose();
        for (const entry of this.shockwaveRings.values()) {
            entry.mesh.geometry.dispose();
            entry.mesh.material.dispose();
        }
        this.shockwaveRings.clear();
        this.missileContrails.forEach((item) => {
            this.contrailsGroup.remove(item.group);
            item.group.traverse((obj) => {
                obj.geometry?.dispose?.();
                obj.material?.dispose?.();
            });
        });
        this.missileContrails = [];
    }

    triggerAirNavalEvent(options) {
        return triggerAirNavalEvent(this, options);
    }
}
