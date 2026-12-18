/**
 * @file webglWorldSitesLayer.js
 * @description 3A 级精细化坐标锚定设施 (state.worldSites) 3D 沙盘渲染模块：
 * - 全部建筑采用 webglSiteGeometries 多部件雕刻几何体，严格遵循「85% 写实建筑原色材质 + 15% 势力特征缀色（旗帜/徽盾/檐条/能量镶边）」；
 * - 5 时代差异化建筑谱系（原始篝火长屋/草棚/木栅 → 古典石砌城堡 → 工业/现代议会厅/工厂/公寓/空军基地 → 硅基光塔/方舟社区/水培塔/护盾棱堡）；
 * - 附带单 DrawCall 建筑地面软 AO 接触阴影、动态摇曳篝火、60 FPS 旋转风车、硅基全息光环数据尘、GPU 体积烟羽与施工脚手架！
 */

import { getSiteModelYaw as getSiteDeterministicYaw, getSiteModelMetrics, isDenseSiteWorld } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { animateResidentialDoors, disposeResidentialStoops, syncResidentialDoors } from './sites/webglResidentialDoors.js';
import { animateReceivingBays, clearReceivingBays, syncReceivingBays } from './sites/webglReceivingBays.js';
import { animateCropRows, syncCropRows } from './sites/webglCropRows.js';
import { SITE_ASSET_IDS } from '../assets/artAssetContracts.js';
import { getDefaultArtAssetRegistry } from '../assets/index.js';
import * as THREE from 'three';
import { SITE_AO_FRAG, SITE_AO_VERT } from './sites/webglSiteMaterials.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { hasPhysicalWorldSiteBuilding, WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import {
    disposeAssetBucket,
    disposeSubtree,
    ensureAssetBucket,
    ensureSharedPooledMesh,
    getSiteDeterministicSeed,
    writeInstancedSiteCategory,
} from './sites/webglSiteInstancePools.js';
import { commitInstancedRange, getTerrainElevation, planeToWorld } from './webglSandtableLayout.js';
import { animate, initAnimMeshes, refreshTurretAssetsFromRegistry } from './sites/webglAnimatedSites.js';
import { syncConstructionStaging } from './sites/constructionStaging.js';
import { animateCivicIndustryVisuals, syncCivicIndustryVisuals } from './sites/webglCivicIndustry.js';

export { getSiteDeterministicYaw };

export class WebglWorldSitesLayer {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-world-sites';
        this.staticGroup = new THREE.Group();
        this.staticGroup.name = 'sandtable-world-sites-static';
        this.animGroup = new THREE.Group();
        this.animGroup.name = 'sandtable-world-sites-anim';
        this.group.add(this.staticGroup, this.animGroup);
        this._lastSig = '';
        this._lastFastRefSites = null;
        this._lastFastSiteRev = -1;
        this._lastFastFactions = null;
        this._lastFastThemeKey = '';
        this._lastFastSeed = '';
        this._lastFastAssetRev = -1;
        this._siteElevCache = new Map();
        this.receivingBays = new Map();
        this._movingBays = new Set();
        this._siteElevSamplerRef = null;
        this._siteElevSeedKey = '';
        this._turretsSyncedWhilePaused = false;
        this._sharedAoGeo = new THREE.PlaneGeometry(1, 1);
        this._sharedAoGeo.rotateX(-Math.PI / 2);
        this._sharedAoMat = new THREE.ShaderMaterial({
            vertexShader: SITE_AO_VERT,
            fragmentShader: SITE_AO_FRAG,
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
        });
        // 向下延伸石质台基裙边，确保丘陵/山麓坡面上的施工地基四边扎实坐落于地形内部、绝不悬空！
        this._sharedPadGeo = new THREE.CylinderGeometry(0.68, 0.78, 0.18, 8);
        this._sharedPadGeo.translate(0, -0.05, 0);
        this._sharedPadMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.86, metalness: 0.08, flatShading: true });
        this._sharedScaffGeo = new THREE.BoxGeometry(1, 1, 1);
        this._sharedScaffMat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.05 });
        this._dummy = new THREE.Object3D();
        this._tmpColor = new THREE.Color();
        this._assetBuckets = new Map();
        this._pickIntersections = [];
        this._padMesh = null;
        this._scaffMesh = null;
        this._aoMesh = null;
        this._chimneyAnchors = [];
        this._smolderAnchors = [];
        this._beaconAnchors = [];
        this._constructAnchors = [];
        this._spireAnchors = [];
        this._campfireAnchors = [];
        this._siliconAnchors = [];
        this._windmillAnchors = [];
        this._flagAnchors = [];
        this._aaMgAnchors = [];
        this._samSiteAnchors = [];
        this._missileSiloAnchors = [];
        this._turretAnimState = new Map();
        this._particleAccum = 0;
        this._initAnimMeshes();
        this._unsubAssets = this.assetRegistry.subscribe((evt) => {
            this._lastSig = '';
            this._lastFastAssetRev = -1;
            if (evt?.type === 'asset_override') {
                refreshTurretAssetsFromRegistry(this, evt.assetIds);
            }
        });
    }

    pickSite(raycaster) {
        const hits = this._pickIntersections;
        let nearest = null;
        let nearestDistance = Infinity;
        for (const bucket of this._assetBuckets.values()) {
            const mesh = bucket.naturalMesh;
            if (!mesh?.visible || !mesh.count) continue;
            mesh.updateWorldMatrix(true, false);
            hits.length = 0;
            raycaster.intersectObject(mesh, false, hits);
            const hit = hits[0];
            if (hit && hit.distance < nearestDistance && bucket.sites?.[hit.instanceId]) {
                nearest = bucket.sites[hit.instanceId];
                nearestDistance = hit.distance;
            }
        }
        hits.length = 0;
        return nearest;
    }

    _disposeAssetBucket(bucket) {
        return disposeAssetBucket(this, bucket);
    }

    _ensureAssetBucket(assetId, rule, requiredCount, assetRev) {
        return ensureAssetBucket(this, assetId, rule, requiredCount, assetRev);
    }

    _ensureSharedPooledMesh(fieldName, geo, mat, requiredCount, options) {
        return ensureSharedPooledMesh(this, fieldName, geo, mat, requiredCount, options);
    }

    _initAnimMeshes() {
        return initAnimMeshes(this);
    }

    sync({
        campaignMap,
        worldSites = null,
        factions = {},
        regionElevById = {},
        sampleSurfaceElev = null,
        theme,
    }) {
        const sitesById = worldSites?.byId;
        if (!sitesById || !campaignMap?.regionsById) {
            if (this._lastSig !== '') {
                this.clear();
                this._lastSig = '';
                this._lastFastRefSites = null;
            }
            return;
        }

        const wsRev = worldSites.structureRevision ?? worldSites.revision ?? 0;
        const themeKey = theme?.key || '';
        const isDenseWorld = isDenseSiteWorld(campaignMap);
        const mapSeed = `${campaignMap.seed || ''}|${Number(isDenseWorld)}`;
        const assetRev = this.assetRegistry.revision ?? 0;
        const groundChanged = this._siteElevSamplerRef !== sampleSurfaceElev || this._siteElevSeedKey !== mapSeed;
        // 60FPS O(1) 引用快路径：纯建筑掉血不触发 structureRevision，彻底消除战斗中每帧全量重建！
        if (
            sitesById === this._lastFastRefSites
            && wsRev === this._lastFastSiteRev
            && factions === this._lastFastFactions
            && themeKey === this._lastFastThemeKey
            && mapSeed === this._lastFastSeed
            && assetRev === this._lastFastAssetRev
            && !groundChanged
        ) {
            return;
        }
        this._lastFastRefSites = sitesById;
        this._lastFastSiteRev = wsRev;
        this._lastFastFactions = factions;
        this._lastFastThemeKey = themeKey;
        this._lastFastSeed = mapSeed;
        this._lastFastAssetRev = assetRev;

        const colorSig = Object.keys(factions || {})
            .sort()
            .map((id) => `${id}:${factions[id]?.color || ''}:e${getFactionEraIndex(factions[id], 3)}`)
            .join(',');
        const sig = `${wsRev}|${themeKey}|${mapSeed}|${colorSig}|a${assetRev}`;
        if (sig === this._lastSig && !groundChanged) return;
        this._lastSig = sig;
        this._turretsSyncedWhilePaused = false;

        if (groundChanged) {
            this._siteElevCache.clear();
            this._siteElevSamplerRef = sampleSurfaceElev;
            this._siteElevSeedKey = mapSeed;
        }

        // 持久化复用 staticGroup 内的 InstancedMesh 桶：仅原地更新矩阵与颜色，彻底杜绝建筑增删时整屏销毁重建导致的闪烁！
        const capitalCities = [];
        const townCities = [];
        const milFactories = [];
        const civFactories = [];
        const depots = [];
        const forts = [];
        const nodes = [];
        const airbases = [];
        const navalBases = [];
        const silos = [];
        const farmsteads = [];
        const granaries = [];
        const matWarehouses = [];
        const ammoDepots = [];
        const fuelDepots = [];
        const barracksList = [];
        const residentialBlocks = [];
        const samSites = [];
        const aaMgTurrets = [];
        const motorPools = [];
        const otherSites = [];
        const reclaimedFarmlands = [];
        const constructingSites = [];
        const damagedSites = [];
        const ruinedSites = [];

        for (const id in sitesById) {
            if (!Object.hasOwn(sitesById, id)) continue;
            const s = sitesById[id];
            if (!s) continue;
            if (s.status === 'ruined') {
                ruinedSites.push(s);
                continue;
            }
            const maxHp = Number(s.maxHp) || 260;
            const curHp = Number.isFinite(s.hp) ? s.hp : maxHp;
            if (s.status === 'constructing') constructingSites.push(s);
            else if (curHp < maxHp - 2 && s.kind !== WORLD_SITE_KINDS.FARMLAND) damagedSites.push(s);

            if (s.kind === WORLD_SITE_KINDS.CITY) {
                if (hasPhysicalWorldSiteBuilding(s)) {
                    if (s.isCapital) capitalCities.push(s);
                    else townCities.push(s);
                }
                continue;
            }
            if (s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY) milFactories.push(s);
            else if (s.kind === WORLD_SITE_KINDS.CIVILIAN_FACTORY) civFactories.push(s);
            else if (s.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT) depots.push(s);
            else if (s.kind === WORLD_SITE_KINDS.FORTIFICATION) forts.push(s);
            else if (s.kind === WORLD_SITE_KINDS.SERVER_NODE || s.kind === WORLD_SITE_KINDS.PROPAGANDA_TOWER) nodes.push(s);
            else if (s.kind === WORLD_SITE_KINDS.AIRBASE) airbases.push(s);
            else if (s.kind === WORLD_SITE_KINDS.NAVAL_BASE) navalBases.push(s);
            else if (s.kind === WORLD_SITE_KINDS.MISSILE_SILO) silos.push(s);
            else if (s.kind === WORLD_SITE_KINDS.AIR_DEFENSE_SITE) samSites.push(s);
            else if (s.kind === WORLD_SITE_KINDS.AA_MG_TURRET) aaMgTurrets.push(s);
            else if (s.kind === WORLD_SITE_KINDS.MOTOR_POOL) motorPools.push(s);
            else if (s.kind === WORLD_SITE_KINDS.FARMSTEAD) farmsteads.push(s);
            else if (s.kind === WORLD_SITE_KINDS.GRANARY) granaries.push(s);
            else if (s.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE) matWarehouses.push(s);
            else if (s.kind === WORLD_SITE_KINDS.AMMO_DEPOT) ammoDepots.push(s);
            else if (s.kind === WORLD_SITE_KINDS.FUEL_DEPOT) fuelDepots.push(s);
            else if (s.kind === WORLD_SITE_KINDS.BARRACKS) barracksList.push(s);
            else if (s.kind === WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) residentialBlocks.push(s);
            else if (s.kind === WORLD_SITE_KINDS.FARMLAND) reclaimedFarmlands.push(s);
            else otherSites.push(s);
        }

        const common = {
            campaignMap,
            regionsById: campaignMap.regionsById,
            regionElevById,
            factions,
            sampleSurfaceElev,
            siteElevCache: this._siteElevCache,
            isDenseWorld,
        };

        const siteEraOf = (s) => (s?.ownerFactionId ? getFactionEraIndex(factions?.[s.ownerFactionId], 3) : 3);

        // 数据驱动资产路由合批：由 ArtAssetRegistry 按 (siteKind, isCapital, era) 自动映射到对应资产包与材质，零硬编码几何体！
        const activeSitesForRouting = [
            ...capitalCities,
            ...townCities,
            ...farmsteads,
            ...granaries,
            ...matWarehouses,
            ...residentialBlocks,
            ...forts,
            ...barracksList,
            ...milFactories,
            ...civFactories,
            ...ammoDepots,
            ...fuelDepots,
            ...depots,
            ...airbases,
            ...navalBases,
            ...nodes,
            ...silos,
            ...samSites,
            ...aaMgTurrets,
            ...motorPools,
            ...otherSites,
            ...reclaimedFarmlands,
        ];
        const groupedByAsset = new Map();
        for (let i = 0; i < activeSitesForRouting.length; i += 1) {
            const s = activeSitesForRouting[i];
            const rule = this.assetRegistry.resolveSiteArchetype(s, siteEraOf(s));
            if (!rule || !rule.assetId) continue;
            let entry = groupedByAsset.get(rule.assetId);
            if (!entry) {
                entry = { rule, items: [] };
                groupedByAsset.set(rule.assetId, entry);
            }
            entry.items.push(s);
        }
        const scaleContext = { ...common, siteEraOf };
        const natCtx = { ...scaleContext, preserveBaseColor: true };
        const usedAssetIds = new Set();

        for (const [assetId, entry] of groupedByAsset.entries()) {
            const bucket = this._ensureAssetBucket(assetId, entry.rule, entry.items.length, assetRev);
            if (!bucket) continue;
            bucket.sites = entry.items;
            usedAssetIds.add(assetId);
            writeInstancedSiteCategory(bucket.naturalMesh, entry.items, natCtx);
            writeInstancedSiteCategory(bucket.accentMesh, entry.items, scaleContext);
            writeInstancedSiteCategory(bucket.glowMesh, entry.items, natCtx);
        }
        syncCivicIndustryVisuals(this, usedAssetIds, factions);
        syncResidentialDoors(this, residentialBlocks, campaignMap, siteEraOf, sampleSurfaceElev);
        syncReceivingBays(this, [...granaries, ...matWarehouses], campaignMap, siteEraOf);
        syncCropRows(this, usedAssetIds.has(SITE_ASSET_IDS.FARMLAND) ? this._assetBuckets.get(SITE_ASSET_IDS.FARMLAND) : null);

        // 11. 焦黑废墟残骸（写实灰黑瓦砾与焦木，同样走持久对象池原地复用）
        const ruinSpec = this.assetRegistry.getRuinAssetSpec();
        if (ruinSpec?.assetId && ruinedSites.length > 0) {
            const ruinRule = {
                roughness: ruinSpec.roughness ?? 0.94,
                metalness: ruinSpec.metalness ?? 0.06,
            };
            const ruinBucket = this._ensureAssetBucket(ruinSpec.assetId, ruinRule, ruinedSites.length, assetRev);
            if (ruinBucket) {
                ruinBucket.sites = ruinedSites;
                usedAssetIds.add(ruinSpec.assetId);
                writeInstancedSiteCategory(ruinBucket.naturalMesh, ruinedSites, natCtx);
                writeInstancedSiteCategory(ruinBucket.accentMesh, ruinedSites, scaleContext);
                writeInstancedSiteCategory(ruinBucket.glowMesh, ruinedSites, natCtx);
            }
        }

        // 本帧数量归零的建筑桶直接隐藏（零销毁/零材质重编译）
        for (const [assetId, bucket] of this._assetBuckets.entries()) {
            if (usedAssetIds.has(assetId)) continue;
            bucket.sites = null;
            if (bucket.naturalMesh) commitInstancedRange(bucket.naturalMesh, 0, false);
            if (bucket.accentMesh) commitInstancedRange(bucket.accentMesh, 0, false);
            if (bucket.glowMesh) commitInstancedRange(bucket.glowMesh, 0, false);
        }

        // 10. 施工工地：石质地基 + 醒目黄黑工地脚手架（持久化原地复用，零闪烁）
        if (constructingSites.length > 0) {
            const padMesh = this._ensureSharedPooledMesh('_padMesh', this._sharedPadGeo, this._sharedPadMat, constructingSites.length, { withColor: true });
            writeInstancedSiteCategory(padMesh, constructingSites, natCtx);
        } else {
            if (this._padMesh) commitInstancedRange(this._padMesh, 0, false);
        }
        syncConstructionStaging(this, constructingSites, natCtx);

        // 收集每帧微动画锚点（全部基于 site.id 确定性哈希，直接复用 _siteElevCache 零重复采样地形！）
        const elevCache = this._siteElevCache;
        const resolveWorld = (site) => {
            const cached = site?.id ? elevCache.get(site.id) : null;
            let elev;
            if (cached && cached.px === site.planeX && cached.py === site.planeY) {
                elev = cached.placeElev;
            } else {
                const reg = site.regionId ? campaignMap.regionsById?.[site.regionId] : null;
                elev = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(site.planeX, site.planeY) : NaN;
                if (!Number.isFinite(elev)) {
                    elev = (site.regionId && regionElevById?.[site.regionId])
                        ?? (reg ? getTerrainElevation(reg, { isDenseWorld }) : 0.65);
                }
            }
            const [wx, , wz] = planeToWorld(site.planeX, site.planeY, elev);
            const metrics = getSiteModelMetrics(site, siteEraOf(site));
            return { wx, wy: elev, wz, scale: metrics?.scale ?? 0.66, scaleY: metrics?.scaleY ?? 0.66 };
        };

        this._chimneyAnchors = [];
        [...milFactories, ...civFactories].slice(0, 64).forEach((s) => {
            if (s.status === 'constructing') return;
            const p = resolveWorld(s);
            this._chimneyAnchors.push({ ...p, seed: getSiteDeterministicSeed(s), yStart: s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY ? 0.78 : 0.64,
                civicAmbient: s.kind !== WORLD_SITE_KINDS.MILITARY_FACTORY && s.status === 'operational', regionId:s.regionId });
        });

        this._smolderAnchors = [];
        [...damagedSites, ...ruinedSites].slice(0, 48).forEach((s) => {
            const p = resolveWorld(s);
            this._smolderAnchors.push({ ...p, seed: getSiteDeterministicSeed(s), isRuined: s.status === 'ruined' });
        });

        this._beaconAnchors = [];
        damagedSites.slice(0, 48).forEach((s) => {
            const p = resolveWorld(s);
            this._beaconAnchors.push({ ...p, seed: getSiteDeterministicSeed(s), hex: 0xef4444, yBase: 0.74 });
        });
        ruinedSites.slice(0, 48).forEach((s) => {
            const p = resolveWorld(s);
            this._beaconAnchors.push({ ...p, seed: getSiteDeterministicSeed(s), hex: 0xf59e0b, yBase: 0.54 });
        });
        if (this._beaconMesh) {
            const bCol = this._tmpColor;
            const bLen = Math.min(96, this._beaconAnchors.length);
            for (let i = 0; i < bLen; i += 1) {
                bCol.setHex(this._beaconAnchors[i].hex);
                this._beaconMesh.setColorAt(i, bCol);
            }
            if (bLen > 0 && this._beaconMesh.instanceColor) {
                this._beaconMesh.instanceColor.needsUpdate = true;
            }
        }

        this._constructAnchors = constructingSites.slice(0, 36).map((s) => ({
            ...resolveWorld(s),
            seed: getSiteDeterministicSeed(s),
            progress: Math.max(0.1, Math.min(1, Number(s.buildProgress) || 0.1)),
        }));

        this._spireAnchors = [...nodes, ...silos].slice(0, 48).map((s) => ({
            ...resolveWorld(s),
            seed: getSiteDeterministicSeed(s),
        }));

        // 原始部落首都动态篝火锚点（与石圈火塘精确对齐，严格使用 getSiteDeterministicYaw，绝不随其他建筑增删偏移！）
        this._campfireAnchors = capitalCities
            .filter((s) => siteEraOf(s) === 0 && s.status !== 'constructing')
            .slice(0, 32)
            .map((s) => {
                const p = resolveWorld(s);
                const rotY = getSiteDeterministicYaw(s, campaignMap);
                const offDist = 0.36 * p.scale;
                return {
                    ...p,
                    wx: p.wx + Math.sin(rotY) * offDist,
                    wz: p.wz + Math.cos(rotY) * offDist,
                    seed: getSiteDeterministicSeed(s),
                };
            });
        if (this._campfireGlowMesh) {
            const dFire = this._dummy;
            const fLen = Math.min(32, this._campfireAnchors.length);
            for (let i = 0; i < fLen; i += 1) {
                const a = this._campfireAnchors[i];
                dFire.position.set(a.wx, a.wy + 0.16 * a.scale, a.wz);
                dFire.rotation.set(0, a.seed, 0);
                dFire.scale.set(a.scale * 0.95, a.scale * 1.15, a.scale * 0.95);
                dFire.updateMatrix();
                this._campfireGlowMesh.setMatrixAt(i, dFire.matrix);
            }
            commitInstancedRange(this._campfireGlowMesh, fLen, false);
        }

        // 硅基霸权首都/城镇/护盾棱堡/算力节点全息光环与上浮青色数据光尘锚点
        const siliconSites = [
            ...capitalCities.filter((s) => siteEraOf(s) >= 4),
            ...townCities.filter((s) => siteEraOf(s) >= 4),
            ...forts.filter((s) => siteEraOf(s) >= 4),
            ...nodes,
        ].filter((s) => s.status !== 'constructing').slice(0, 48);
        this._siliconAnchors = siliconSites.map((s) => ({
            ...resolveWorld(s),
            isCapital: Boolean(s.isCapital),
            seed: getSiteDeterministicSeed(s),
        }));
        siliconSites.forEach((s) => {
            if (this._spireAnchors.length < 96 && s.kind === WORLD_SITE_KINDS.CITY) {
                this._spireAnchors.push({ ...resolveWorld(s), seed: getSiteDeterministicSeed(s), wide: s.isCapital ? 2.2 : 1.5 });
            }
        });

        // 集体农庄风车 60 FPS 旋转叶片锚点（严格采用 getSiteDeterministicYaw 与农庄建筑本体 100% 锁定对齐！）
        const ancientFarms = farmsteads.filter((s) => siteEraOf(s) <= 3);
        this._windmillAnchors = ancientFarms
            .filter((s) => s.status !== 'constructing')
            .slice(0, 96)
            .map((s) => {
                const p = resolveWorld(s);
                const rotY = getSiteDeterministicYaw(s, campaignMap);
                const cosR = Math.cos(rotY);
                const sinR = Math.sin(rotY);
                const lx = 0.24 * p.scale;
                const lz = 0.26 * p.scale;
                return {
                    wx: p.wx + cosR * lx + sinR * lz,
                    wy: p.wy + 0.46 * p.scale,
                    wz: p.wz - sinR * lx + cosR * lz,
                    rotY,
                    scale: p.scale,
                    seed: getSiteDeterministicSeed(s),
                };
            });

        // 防空机枪阵地 / 防空导弹阵地 / 战略导弹井可旋转炮塔与俯仰炮管/发射架锚点
        const buildTurretAnchor = (s, localX, localZ, baseY, barrelY) => {
            const p = resolveWorld(s);
            const rotY = getSiteDeterministicYaw(s, campaignMap);
            const sc = p.scale;
            const isConstructing = s.status === 'constructing';
            const progress = isConstructing ? Math.max(0.12, Math.min(1, Number(s.buildProgress) || 0.12)) : 1;
            const sy = p.scaleY * (isConstructing ? (0.45 + 0.55 * progress) : 1);
            const cosR = Math.cos(rotY);
            const sinR = Math.sin(rotY);
            return {
                siteId: s.id,
                wx: p.wx + (cosR * localX + sinR * localZ) * sc,
                wy: p.wy,
                wz: p.wz + (-sinR * localX + cosR * localZ) * sc,
                baseY,
                barrelY,
                baseRotY: rotY,
                scale: sc,
                scaleY: sy,
                seed: getSiteDeterministicSeed(s),
                isConstructing,
            };
        };
        this._aaMgAnchors = aaMgTurrets.slice(0, 64).map((s) => buildTurretAnchor(s, 0, -0.02, 0.20, 0.30));
        this._samSiteAnchors = samSites.slice(0, 64).map((s) => buildTurretAnchor(s, -0.10, 0.02, 0.14, 0.26));
        this._missileSiloAnchors = silos.slice(0, 64).map((s) => buildTurretAnchor(s, -0.06, 0, 0.18, 0.26));

        // 迎风飘扬的 3D 势力布旗锚点（挂于所有运营中的首都/城镇/要塞/兵营屋顶或旗杆顶，15% 辨识色活灵活现！）
        const flagCandidates = [
            ...capitalCities,
            ...townCities,
            ...forts,
            ...barracksList,
        ].filter((s) => s && s.ownerFactionId && s.status !== 'constructing' && s.status !== 'ruined').slice(0, 192);
        this._flagAnchors = flagCandidates.map((s) => {
            const p = resolveWorld(s);
            const isCap = s.kind === WORLD_SITE_KINDS.CITY && s.isCapital;
            const isCity = s.kind === WORLD_SITE_KINDS.CITY;
            const yTop = isCap ? 1.56 : (isCity ? 1.18 : 0.88);
            const flagScale = isCap ? 1.25 : (isCity ? 1.02 : 0.82);
            return {
                wx: p.wx + (isCap ? 0.14 : 0.08) * p.scale,
                wy: p.wy + yTop * p.scaleY,
                wz: p.wz,
                scale: p.scale * flagScale,
                colorHex: factions?.[s.ownerFactionId]?.color || '#e11d48',
            };
        });
        if (this._clothFlagMesh) {
            const dFlag = this._dummy;
            const fCol = this._tmpColor;
            for (let i = 0; i < this._flagAnchors.length; i += 1) {
                const fl = this._flagAnchors[i];
                dFlag.position.set(fl.wx, fl.wy, fl.wz);
                dFlag.rotation.set(0, 0.32, 0); // 顺统一全局风向飘扬
                dFlag.scale.setScalar(fl.scale);
                dFlag.updateMatrix();
                this._clothFlagMesh.setMatrixAt(i, dFlag.matrix);
                fCol.set(fl.colorHex);
                this._clothFlagMesh.setColorAt(i, fCol);
            }
            commitInstancedRange(this._clothFlagMesh, this._flagAnchors.length, Boolean(this._clothFlagMesh.instanceColor));
        }

        // 全建筑柔软地面接触阴影（单 DrawCall GLSL 径向 AO，持久复用，零销毁闪烁！）
        const shadowSites = [
            ...capitalCities,
            ...townCities,
            ...milFactories,
            ...civFactories,
            ...depots,
            ...forts,
            ...nodes,
            ...airbases,
            ...navalBases,
            ...silos,
            ...granaries,
            ...matWarehouses,
            ...ammoDepots,
            ...fuelDepots,
            ...barracksList,
            ...residentialBlocks,
        ];
        if (shadowSites.length > 0) {
            const aoMesh = this._ensureSharedPooledMesh('_aoMesh', this._sharedAoGeo, this._sharedAoMat, shadowSites.length, {
                renderOrder: 3,
                withColor: false,
            });
            const dObj = this._dummy;
            for (let i = 0; i < shadowSites.length; i += 1) {
                const s = shadowSites[i];
                const p = resolveWorld(s);
                const isCap = s.kind === WORLD_SITE_KINDS.CITY && s.isCapital;
                const isCity = s.kind === WORLD_SITE_KINDS.CITY;
                const rad = (isCap ? 2.65 : (isCity ? 2.15 : 1.56)) * p.scale;
                dObj.position.set(p.wx, p.wy + 0.016, p.wz);
                dObj.rotation.set(0, 0, 0);
                dObj.scale.set(rad, 1, rad);
                dObj.updateMatrix();
                aoMesh.setMatrixAt(i, dObj.matrix);
            }
            commitInstancedRange(aoMesh, shadowSites.length, false);
        } else if (this._aoMesh) {
            commitInstancedRange(this._aoMesh, 0, false);
        }
    }

    animate(options) {
        animateResidentialDoors(this, options?.battlefieldSim);
        animateReceivingBays(this, options?.battlefieldSim);
        animateCivicIndustryVisuals(this, {
            data: options?.civicData, now: options?.battlefieldSim?.simTimeSec ?? 0,
            reducedMotion: options?.reducedCivicMotion, viewerFactionId: options?.viewerFactionId,
        });
        if (options?.interactionsOnly) return;
        animateCropRows(this, options?.battlefieldSim);
        return animate(this, options);
    }

    _clearStatic() {
        clearReceivingBays(this);
        for (const bucket of this._assetBuckets.values()) {
            this._disposeAssetBucket(bucket);
        }
        this._assetBuckets.clear();
        this.cropBeds = [];
        this._cropMesh?.dispose();
        this._cropMesh = null;
        this.civicIndustryRows = [];
        this.civicIndustryStates = null;
        for (const key of ['_padMesh', '_scaffMesh', '_aoMesh', '_civicIndustryMesh']) {
            if (this[key]) {
                this.staticGroup.remove(this[key]);
                this[key].dispose?.();
                this[key] = null;
            }
        }
        while (this.staticGroup.children.length > 0) {
            const c = this.staticGroup.children[0];
            this.staticGroup.remove(c);
            c.traverse((obj) => {
                if (obj.geometry && obj.geometry !== this._sharedAoGeo && obj.geometry !== this._sharedPadGeo && obj.geometry !== this._sharedScaffGeo) {
                    obj.geometry.dispose();
                }
                const disposeMat = (m) => {
                    if (m && m !== this._sharedAoMat && m !== this._sharedPadMat && m !== this._sharedScaffMat) {
                        m.dispose();
                    }
                };
                if (Array.isArray(obj.material)) obj.material.forEach(disposeMat);
                else disposeMat(obj.material);
            });
        }
        this._chimneyAnchors = [];
        this._smolderAnchors = [];
        this._beaconAnchors = [];
        this._constructAnchors = [];
        this._spireAnchors = [];
        this._campfireAnchors = [];
        this._siliconAnchors = [];
        this._windmillAnchors = [];
        this._flagAnchors = [];
        this._doorAnchors = [];
        this.residentialDoors?.clear();
        if (this._doorMesh) commitInstancedRange(this._doorMesh, 0, false);
        if (this._residentialStoops) commitInstancedRange(this._residentialStoops, 0, false);
        this._aaMgAnchors = [];
        this._samSiteAnchors = [];
        this._missileSiloAnchors = [];
        this._turretAnimState.clear();
        this._chimneySmokeMesh.count = 0;
        this._smolderSmokeMesh.count = 0;
        this._beaconMesh.count = 0;
        this._constructSparkMesh.count = 0;
        this._spireRingMesh.count = 0;
        this._campfireGlowMesh.count = 0;
        this._windmillBladeMesh.count = 0;
        if (this._clothFlagMesh) this._clothFlagMesh.count = 0;
        this._siloAccessMesh.count = 0;
    }

    clear() {
        this._clearStatic();
        this._lastSig = '';
        this._lastFastRefSites = null;
        this._siteElevCache.clear();
    }

    dispose() {
        disposeResidentialStoops(this);
        this._unsubAssets?.();
        this._unsubAssets = null;
        this._clearStatic();
        disposeSubtree(this.animGroup);
        this._sharedAoGeo?.dispose();
        this._sharedAoMat?.dispose();
        this._sharedPadGeo?.dispose();
        this._sharedPadMat?.dispose();
        this._sharedScaffGeo?.dispose();
        this._sharedScaffMat?.dispose();
    }
}
