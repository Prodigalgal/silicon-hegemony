import { getMetricGeometryScale } from '../assets/metricGeometry.js';
/**
 * @file webglStructuresLayer.js
 * @description 使用 Three.js InstancedMesh 在 3D 沙盘上方绘制 Low-Poly 地形与军事地标模型：
 *              山地主峰锥体、首都星标纪念碑、六角要塞工事与防空/导弹发射塔，仅占用极少 Draw Call。
 */

import * as THREE from 'three';
import { getTerrainElevation, planeToWorld } from './webglSandtableLayout.js';
import { buildCivTerrainProps } from './webglTerrainPropsBuilder.js';
import { STRUCTURE_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';

function disposeObjectResources(root) {
    root.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m?.dispose());
        } else if (obj.material) {
            obj.material.dispose();
        }
    });
}

export class WebglStructuresManager {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-structures';
        this.lastSignature = '';
        this._lastTerritoriesRef = null;
        this._lastEntitiesByIdRef = null;
        this._lastThemeKey = '';
        this._lastCampaignMapRef = null;
        this._lastTacticalTilesRev = -1;
        this._lastClearedSitesRev = -1;
    }

    sync({
        campaignMap,
        territories = {},
        sandbox = {},
        tacticalTiles = null,
        worldSites = null,
        pixelSandboxEnabled = false,
        sampleSurfaceElev = null,
        sampleSurfaceSlope = null,
        regionElevById = {},
        tileElevById = {},
        theme,
    }) {
        const regionsById = campaignMap?.regionsById;
        if (!regionsById) return;
        const entitiesById = sandbox?.entities?.byId || null;
        const nextThemeKey = theme?.key || '';
        const nextTilesRev = tacticalTiles
            ? `${Number(tacticalTiles.structureRevision ?? tacticalTiles.revision) || 0}|${Number(tacticalTiles.railRevision) || 0}|${pixelSandboxEnabled ? 1 : 0}`
            : (pixelSandboxEnabled ? 'pixel' : '-1');
        const nextSitesRev = Number(worldSites?.revision) || 0;
        if (
            this._lastTerritoriesRef === territories
            && this._lastEntitiesByIdRef === entitiesById
            && this._lastThemeKey === nextThemeKey
            && this._lastCampaignMapRef === campaignMap
            && this._lastTacticalTilesRev === nextTilesRev
        ) {
            if (pixelSandboxEnabled && worldSites && nextSitesRev !== this._lastClearedSitesRev) {
                this._lastClearedSitesRev = nextSitesRev;
                this.group.userData?.clearTreesAroundWorldSites?.(worldSites);
            }
            return;
        }
        this._lastTerritoriesRef = territories;
        this._lastEntitiesByIdRef = entitiesById;
        this._lastThemeKey = nextThemeKey;
        this._lastCampaignMapRef = campaignMap;
        this._lastTacticalTilesRev = nextTilesRev;

        const hasTileMap = Boolean(campaignMap?.tilesById && Object.keys(campaignMap.tilesById).length > 0);
        const regions = Object.values(regionsById).filter((r) => (
            !hasTileMap || (Array.isArray(r?.tileIds) && r.tileIds.length > 0)
        ));
        if (regions.length === 0) return;

        const isDenseWorld = regions.length > 260 || (campaignMap?.tileCount || 0) > 800;
        const fortParts = [];
        const missileTerritories = [];
        const capitalIds = [];
        const airbaseIds = [];
        const navalBaseIds = [];

        const entitiesByTerritory = sandbox?.entities?.byTerritoryId || {};
        const entitiesMap = entitiesById || {};

        for (let i = 0; i < regions.length; i += 1) {
            const region = regions[i];
            const t = territories[region.id];
            if (t?.is_capital) capitalIds.push(region.id);
            if ((t?.fort_level || 0) > 0) fortParts.push(`${region.id}:${t.fort_level}`);
            if ((t?.airbases || t?.facilities?.airbase || 0) > 0) airbaseIds.push(region.id);
            if ((t?.naval_bases || t?.facilities?.navalBase || 0) > 0) navalBaseIds.push(region.id);
            const entIds = entitiesByTerritory[region.id];
            if (entIds && entIds.length > 0) {
                const hasSite = entIds.some((eid) => {
                    const ent = entitiesMap[eid];
                    return ent && (
                        ent.type === 'air_defense_site'
                        || ent.type === 'missile_silo'
                        || ent.type === 'mobile_missile_launcher'
                    );
                });
                if (hasSite) missileTerritories.push(region.id);
            }
        }

        const tileForts = tacticalTiles?.fortByTileId
            ? Object.entries(tacticalTiles.fortByTileId).filter(([, lv]) => Number(lv) > 0)
            : [];
        const tileDepots = tacticalTiles?.depotByTileId
            ? Object.entries(tacticalTiles.depotByTileId).filter(([, lv]) => Number(lv) > 0)
            : [];
        const tileAirDefs = tacticalTiles?.airDefByTileId
            ? Object.entries(tacticalTiles.airDefByTileId).filter(([, lv]) => Number(lv) > 0)
            : [];
        const railRevSig = tacticalTiles?.railByTileId
            ? `${tacticalTiles.railRevision ?? 0}:${Object.keys(tacticalTiles.railByTileId).length}`
            : '';
        const tileBuildingsSig = tacticalTiles?.buildingsByTileId
            ? `${tacticalTiles.structureRevision ?? 0}:${Object.keys(tacticalTiles.buildingsByTileId).length}`
            : '';

        const sig = [
            theme?.key || '',
            campaignMap?.seed || '',
            pixelSandboxEnabled ? 'pixel' : 'hex',
            regions.length,
            capitalIds.join(','),
            fortParts.join(','),
            missileTerritories.join(','),
            airbaseIds.join(','),
            navalBaseIds.join(','),
            tileForts.map(([k, v]) => `${k}:${v}`).join(','),
            tileDepots.map(([k, v]) => `${k}:${v}`).join(','),
            tileAirDefs.map(([k, v]) => `${k}:${v}`).join(','),
            railRevSig,
            tileBuildingsSig,
        ].join('|');

        if (sig === this.lastSignature) {
            if (pixelSandboxEnabled && worldSites && nextSitesRev !== this._lastClearedSitesRev) {
                this._lastClearedSitesRev = nextSitesRev;
                this.group.userData?.clearTreesAroundWorldSites?.(worldSites);
            }
            return;
        }
        this.lastSignature = sig;

        this.clearGroup();
        this._rebuild({
            campaignMap,
            pixelSandboxEnabled,
            worldSites,
            sampleSurfaceElev,
            sampleSurfaceSlope,
            regions,
            regionsById: campaignMap.regionsById,
            tilesById: pixelSandboxEnabled ? {} : (campaignMap.tilesById || {}),
            tacticalTiles: pixelSandboxEnabled ? null : tacticalTiles,
            territories,
            regionElevById,
            tileElevById,
            capitalIds,
            missileTerritories: pixelSandboxEnabled ? [] : missileTerritories,
            airbaseIds: pixelSandboxEnabled ? [] : airbaseIds,
            navalBaseIds: pixelSandboxEnabled ? [] : navalBaseIds,
            tileForts: pixelSandboxEnabled ? [] : tileForts,
            tileDepots: pixelSandboxEnabled ? [] : tileDepots,
            tileAirDefs: pixelSandboxEnabled ? [] : tileAirDefs,
            isDenseWorld,
            isDark: theme?.key === 'dark_ops',
        });
        this._lastClearedSitesRev = nextSitesRev;
    }

    _rebuild({
        campaignMap = null,
        pixelSandboxEnabled = false,
        worldSites = null,
        sampleSurfaceElev = null,
        sampleSurfaceSlope = null,
        regions,
        regionsById,
        tilesById = {},
        tacticalTiles = null,
        territories,
        regionElevById,
        tileElevById = {},
        capitalIds,
        missileTerritories,
        airbaseIds,
        navalBaseIds,
        tileForts = [],
        tileDepots = [],
        tileAirDefs = [],
        isDenseWorld,
        isDark,
    }) {
        const dummy = new THREE.Object3D();
        const hasTileMap = !pixelSandboxEnabled && Object.keys(tilesById).length > 0;
        const allTiles = hasTileMap ? Object.values(tilesById) : [];
        const approxTileWorldRad = hasTileMap
            ? Math.max(0.85, Math.min(2.6, (Number(allTiles[0]?.radius) || 0.022) * 105))
            : 2.2;
        const scaleMult = hasTileMap
            ? Math.max(0.54, Math.min(1.04, approxTileWorldRad * 0.46))
            : (pixelSandboxEnabled ? 0.88 : (isDenseWorld ? 0.62 : 1.08));
        const maxHexOffset = hasTileMap ? approxTileWorldRad * 0.34 : (pixelSandboxEnabled ? 1.15 : 1.35 * scaleMult);
        const resolveRegionAnchor = (reg, { preferCoast = false } = {}) => {
            if (hasTileMap) {
                let tile = reg?.hubTileId ? tilesById[reg.hubTileId] : null;
                if (preferCoast && Array.isArray(reg?.tileIds)) {
                    const coastTile = reg.tileIds.map((tid) => tilesById[tid]).find((t) => t?.isCoast);
                    if (coastTile) tile = coastTile;
                }
                if (!tile && Array.isArray(reg?.tileIds) && reg.tileIds.length > 0) {
                    tile = tilesById[reg.tileIds[0]];
                }
                if (!tile) return null;
                const elev = tileElevById[tile.id] ?? regionElevById[reg.id] ?? getTerrainElevation(reg, { isDenseWorld });
                const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
                return { wx, elev, wz };
            }
            if (!reg) return null;
            const sampled = typeof sampleSurfaceElev === 'function' ? sampleSurfaceElev(reg.planeX, reg.planeY) : NaN;
            const elev = Number.isFinite(sampled)
                ? sampled
                : (regionElevById[reg.id] ?? getTerrainElevation(reg, { isDenseWorld }));
            const [wx, , wz] = planeToWorld(reg.planeX, reg.planeY, elev);
            return { wx, elev, wz };
        };

        // 1. 《文明》风立体雪山群、丰茂双层森林、平原麦田农舍、沙漠台地、彩色城镇与铁路红砖站房
        buildCivTerrainProps({
            group: this.group,
            campaignMap,
            pixelSandboxEnabled,
            worldSites,
            sampleSurfaceElev,
            sampleSurfaceSlope,
            regions,
            territories,
            tilesById,
            tacticalTiles,
            regionElevById,
            tileElevById,
            resolveRegionAnchor,
            scaleMult,
            maxHexOffset,
            isDenseWorld,
            isDark,
        });

        const addTriInstanced = (items, assetId, mats, scFactor = 1.0, buildingKind = null) => {
            if (!items || items.length === 0) return;
            const bundle = this.assetRegistry.acquireGeometryBundle(assetId);
            if (!bundle) return;
            const metric = getMetricGeometryScale(bundle, assetId, ['primary', 'secondary', 'accent']);
            const layers = [
                { geo: bundle.primary, mat: mats.primary },
                { geo: bundle.secondary, mat: mats.secondary },
                { geo: bundle.accent, mat: mats.accent },
            ].filter((l) => l.geo && l.mat && l.geo.getAttribute('position')?.count > 0);
            if (layers.length === 0) return;

            const meshes = layers.map((l) => {
                const mesh = new THREE.InstancedMesh(l.geo, l.mat, items.length);
                if (buildingKind) mesh.userData.buildingKind = buildingKind;
                return mesh;
            });
            items.forEach((it, idx) => {
                const lv = Math.max(1, Number(it.level) || 1);
                const s = scaleMult * scFactor * (0.94 + Math.min(2, lv - 1) * 0.13);
                dummy.position.set(it.wx, it.elev + (metric?.groundOffset ?? 0), it.wz);
                dummy.rotation.set(0, Number(it.rot) || 0, 0);
                if (metric) dummy.scale.copy(metric.scale);
                else dummy.scale.setScalar(s);
                dummy.updateMatrix();
                for (let m = 0; m < meshes.length; m += 1) {
                    meshes[m].setMatrixAt(idx, dummy.matrix);
                }
            });
            for (let m = 0; m < meshes.length; m += 1) {
                meshes[m].instanceMatrix.needsUpdate = true;
            }
            this.group.add(...meshes);
        };

        // 2. 首都统帅部穹顶殿堂（仅在旧版非像素沙盒模式渲染；像素沙盒模式统一交由 WebglWorldSitesLayer 1:1 渲染所有首都与城池）
        const validCapitalItems = pixelSandboxEnabled
            ? []
            : capitalIds
                .map((id) => resolveRegionAnchor(regionsById[id]))
                .filter(Boolean)
                .map((anchor) => ({
                    wx: anchor.wx + maxHexOffset * 0.44,
                    elev: anchor.elev,
                    wz: anchor.wz + maxHexOffset * 0.34,
                    level: 1,
                    rot: 0.25,
                }));
        if (validCapitalItems.length > 0) {
            addTriInstanced(validCapitalItems, STRUCTURE_ASSET_IDS.CAPITAL_CITADEL, {
                primary: new THREE.MeshStandardMaterial({
                    color: isDark ? 0x9aa7b8 : 0xebe0c9,
                    roughness: 0.62,
                    metalness: isDark ? 0.28 : 0.08,
                    flatShading: true,
                }),
                secondary: new THREE.MeshStandardMaterial({
                    color: isDark ? 0x3b668c : 0x3f647d,
                    roughness: 0.54,
                    metalness: 0.26,
                    flatShading: true,
                }),
                accent: new THREE.MeshStandardMaterial({
                    color: isDark ? 0xf6c959 : 0xd4a23e,
                    emissive: isDark ? 0x92400e : 0x6b3a08,
                    emissiveIntensity: 0.28,
                    roughness: 0.30,
                    metalness: 0.72,
                    flatShading: true,
                }),
            }, pixelSandboxEnabled ? 0.68 : 1.32);
        }

        // 3. 旧版省域筑垒工事（仅在非六角格且非像素沙盒模式绘制，像素沙盒模式由 worldSites 独占精准渲染，彻底消除建筑堆叠）
        const fortifiedRegions = (hasTileMap || pixelSandboxEnabled) ? [] : regions.filter((r) => (territories[r.id]?.fort_level || 0) > 0);
        if (fortifiedRegions.length > 0) {
            const items = fortifiedRegions.map((reg) => {
                const elev = regionElevById[reg.id] ?? getTerrainElevation(reg, { isDenseWorld });
                const [wx, , wz] = planeToWorld(reg.planeX, reg.planeY, elev);
                return {
                    wx: wx - 1.0 * scaleMult,
                    elev,
                    wz: wz + 0.8 * scaleMult,
                    level: territories[reg.id]?.fort_level || 1,
                    rot: Math.PI / 6,
                };
            });
            addTriInstanced(items, STRUCTURE_ASSET_IDS.FORTIFICATION, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x707d8e : 0x7b756c, roughness: 0.74, metalness: 0.18, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x52524a : 0x9c8b6f, roughness: 0.90, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0x475569 : 0x3b444f, roughness: 0.52, metalness: 0.54, flatShading: true }),
            }, 1.25);
        }

        const buildingsByTileId = hasTileMap ? (tacticalTiles?.buildingsByTileId || null) : null;
        const hasTileBuildings = Boolean(buildingsByTileId && Object.keys(buildingsByTileId).length > 0);

        // 4. 战略导弹井（旧版省域回退；微地块模式由第 8 节逐微地块渲染）
        const validMissileItems = hasTileBuildings
            ? []
            : missileTerritories
                .map((id) => resolveRegionAnchor(regionsById[id]))
                .filter(Boolean)
                .map((anchor) => ({
                    wx: anchor.wx + maxHexOffset * 0.48,
                    elev: anchor.elev,
                    wz: anchor.wz - maxHexOffset * 0.54,
                    level: 1,
                    rot: 0.4,
                }));
        if (validMissileItems.length > 0) {
            addTriInstanced(validMissileItems, STRUCTURE_ASSET_IDS.MISSILE_SILO, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x4c5868 : 0x697078, roughness: 0.78, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x375f66 : 0x2f5e58, roughness: 0.58, metalness: 0.36, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xd9e1e8 : 0xe4dfd3, roughness: 0.42, metalness: 0.46, flatShading: true }),
            }, 1.08);
        }

        // 5. 空军基地（旧版省域回退；微地块模式由第 8 节按微地块精确分散渲染）
        const validAirbaseItems = hasTileBuildings
            ? []
            : airbaseIds
                .map((id) => resolveRegionAnchor(regionsById[id]))
                .filter(Boolean)
                .map((anchor) => ({
                    wx: anchor.wx - maxHexOffset * 0.56,
                    elev: anchor.elev,
                    wz: anchor.wz - maxHexOffset * 0.42,
                    level: 1,
                    rot: 0.42,
                }));
        if (validAirbaseItems.length > 0) {
            addTriInstanced(validAirbaseItems, STRUCTURE_ASSET_IDS.AIRBASE, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0x4a5564, roughness: 0.86, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x8e9fb2 : 0xb5c0ca, roughness: 0.56, metalness: 0.34, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xe2e8f0 : 0xf4f1e8, roughness: 0.45, flatShading: true }),
            }, 1.06);
        }

        // 6. 海军军港（旧版省域回退；微地块模式由第 8 节按沿海微地块渲染）
        const validNavalItems = hasTileBuildings
            ? []
            : navalBaseIds
                .map((id) => resolveRegionAnchor(regionsById[id], { preferCoast: true }))
                .filter(Boolean)
                .map((anchor) => ({
                    wx: anchor.wx + maxHexOffset * 0.52,
                    elev: anchor.elev,
                    wz: anchor.wz + maxHexOffset * 0.12,
                    level: 1,
                    rot: -0.35,
                }));
        if (validNavalItems.length > 0) {
            addTriInstanced(validNavalItems, STRUCTURE_ASSET_IDS.NAVAL_BASE, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x354d63 : 0x5d7282, roughness: 0.72, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x94a3b8 : 0xd6cab8, roughness: 0.68, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xd9aa4c : 0xc99638, roughness: 0.48, metalness: 0.44, flatShading: true }),
            }, 1.06);
        }

        // 7. 路线 A 战术微地块前线永备要塞 / 军需补给站 / 防空雷达与 SAM 阵地（精致三层多部件模型）
        if (tileForts.length > 0) {
            const fortItems = tileForts.map(([tid, lv]) => {
                const tile = tilesById[tid];
                if (!tile) return null;
                const elev = tileElevById[tid] ?? regionElevById[tile.stateId] ?? 0.65;
                const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
                return { wx, elev, wz, level: Number(lv) || 1, rot: Math.PI / 6 };
            }).filter(Boolean);
            addTriInstanced(fortItems, STRUCTURE_ASSET_IDS.FORTIFICATION, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x7e8a9c : 0x7c756c, roughness: 0.70, metalness: 0.22, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x52524a : 0xa39273, roughness: 0.88, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0x475569 : 0x39434e, roughness: 0.48, metalness: 0.56, flatShading: true }),
            }, 1.06);
        }

        if (tileDepots.length > 0) {
            const depotItems = tileDepots.map(([tid, lv]) => {
                const tile = tilesById[tid];
                if (!tile) return null;
                const elev = tileElevById[tid] ?? regionElevById[tile.stateId] ?? 0.65;
                const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
                return {
                    wx: wx + 0.24 * scaleMult,
                    elev,
                    wz: wz - 0.20 * scaleMult,
                    level: Number(lv) || 1,
                    rot: 0.35,
                };
            }).filter(Boolean);
            addTriInstanced(depotItems, STRUCTURE_ASSET_IDS.SUPPLY_DEPOT, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0xa3783b : 0xbe8d4c, roughness: 0.66, metalness: 0.18, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x4c6648 : 0x526b49, roughness: 0.68, metalness: 0.24, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xe0b251 : 0xd49b36, roughness: 0.44, metalness: 0.52, flatShading: true }),
            }, 1.02);
        }

        if (tileAirDefs.length > 0) {
            const airDefItems = tileAirDefs.map(([tid, lv]) => {
                const tile = tilesById[tid];
                if (!tile) return null;
                const elev = tileElevById[tid] ?? regionElevById[tile.stateId] ?? 0.65;
                const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
                return {
                    wx: wx - 0.24 * scaleMult,
                    elev,
                    wz: wz + 0.18 * scaleMult,
                    level: Number(lv) || 1,
                    rot: 0.45,
                };
            }).filter(Boolean);
            addTriInstanced(airDefItems, STRUCTURE_ASSET_IDS.AIR_DEFENSE, {
                primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x53626b : 0x626e68, roughness: 0.74, metalness: 0.24, flatShading: true }),
                secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x3b6e84 : 0x375d70, roughness: 0.52, metalness: 0.44, flatShading: true }),
                accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xdbe6ee : 0xe8ecee, roughness: 0.38, metalness: 0.32, flatShading: true }),
            }, 1.06);
        }

        // 8. 微地块独立分散精致建筑群（主城核心楼群 / 三跨锯齿厂房 / 装甲兵工厂 / 智算双塔 / 跑道空军基地 / 港吊军港 / 洲际导弹井）
        if (hasTileBuildings) {
            const slotOffsets = [
                [-0.34, -0.26],
                [0.36, 0.24],
                [-0.30, 0.34],
                [0.34, -0.32],
            ];
            const buckets = {
                main_city: [],
                civilian_factory: [],
                military_factory: [],
                server_node: [],
                airbase: [],
                naval_base: [],
                missile_silo: [],
            };
            Object.entries(buildingsByTileId).forEach(([tid, list]) => {
                const tile = tilesById[tid];
                if (!tile || !Array.isArray(list) || list.length === 0) return;
                const elev = tileElevById[tid] ?? regionElevById[tile.stateId] ?? 0.65;
                const [wx, , wz] = planeToWorld(tile.planeX, tile.planeY, elev);
                let slotIdx = 0;
                list.forEach((b) => {
                    if (!b || !buckets[b.kind]) return;
                    if (b.kind === 'main_city') {
                        buckets.main_city.push({
                            wx,
                            elev,
                            wz,
                            level: Math.max(1, Number(b.level) || 1),
                            rot: ((tile.index || 0) * 0.47) % (Math.PI * 2),
                        });
                        return;
                    }
                    const off = slotOffsets[slotIdx % slotOffsets.length];
                    slotIdx += 1;
                    buckets[b.kind].push({
                        wx: wx + off[0] * maxHexOffset * 1.45,
                        elev,
                        wz: wz + off[1] * maxHexOffset * 1.45,
                        level: Math.max(1, Number(b.level) || 1),
                        rot: (slotIdx * 0.72) % (Math.PI * 2),
                    });
                });
            });

            // 8-0. 行省主城核心建筑（工兵开拓默认产出 + 既有行省主城：暖石灰岩市政厅楼群 + 陶红斜瓦屋顶 + 金饰钟楼）
            if (buckets.main_city.length > 0) {
                addTriInstanced(buckets.main_city, STRUCTURE_ASSET_IDS.URBAN_DISTRICT, {
                    primary: new THREE.MeshStandardMaterial({
                        color: isDark ? 0x7a8ca3 : 0xf0e5cf,
                        roughness: 0.60,
                        metalness: isDark ? 0.28 : 0.08,
                        flatShading: true,
                    }),
                    secondary: new THREE.MeshStandardMaterial({
                        color: isDark ? 0x4b7ba0 : 0xc05234,
                        roughness: 0.64,
                        metalness: isDark ? 0.24 : 0.10,
                        flatShading: true,
                    }),
                    accent: new THREE.MeshStandardMaterial({
                        color: isDark ? 0xf2c864 : 0xdba942,
                        emissive: isDark ? 0x7c4a12 : 0x5c3609,
                        emissiveIntensity: 0.22,
                        roughness: 0.36,
                        metalness: 0.60,
                        flatShading: true,
                    }),
                }, 1.32, 'main_city');
            }

            // 8a. 民用工厂：暖陶砖厂房 + 蓝灰锯齿天窗屋顶与水塔 + 采光窗饰
            if (buckets.civilian_factory.length > 0) {
                addTriInstanced(buckets.civilian_factory, STRUCTURE_ASSET_IDS.CIVILIAN_FACTORY, {
                    primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x856d54 : 0xc08a58, roughness: 0.74, flatShading: true }),
                    secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x3b5369 : 0x4b687c, roughness: 0.64, metalness: 0.22, flatShading: true }),
                    accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xcad9e6 : 0xe9eef2, roughness: 0.38, metalness: 0.25, flatShading: true }),
                }, 1.24);
            }

            // 8b. 军工兵工厂：钢灰装甲铸造大厅 + 陶红炼钢双烟囱与龙门吊 + 古铜行车小车
            if (buckets.military_factory.length > 0) {
                addTriInstanced(buckets.military_factory, STRUCTURE_ASSET_IDS.MILITARY_FACTORY, {
                    primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x4c5866 : 0x5d6772, roughness: 0.70, metalness: 0.30, flatShading: true }),
                    secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x8c4230 : 0x9e4b36, roughness: 0.74, metalness: 0.18, flatShading: true }),
                    accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xd4a246 : 0xc8953a, roughness: 0.44, metalness: 0.56, flatShading: true }),
                }, 1.26);
            }

            // 8c. 算力中心：深蓝智算双塔 + 钢青冷却幕墙翼片 + 古铜金冠顶与碟形天线
            if (buckets.server_node.length > 0) {
                addTriInstanced(buckets.server_node, STRUCTURE_ASSET_IDS.SERVER_NODE, {
                    primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x264669 : 0x2d4d6e, roughness: 0.50, metalness: 0.36, flatShading: true }),
                    secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x496d91 : 0x5c7c99, roughness: 0.44, metalness: 0.48, flatShading: true }),
                    accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xe0b553 : 0xcfa042, roughness: 0.36, metalness: 0.64, flatShading: true }),
                }, 1.24);
            }

            // 8d. 空军基地：沥青主跑道 + 银灰双拱形机库与塔台 + 白色跑道标线与雷达罩
            if (buckets.airbase.length > 0) {
                addTriInstanced(buckets.airbase, STRUCTURE_ASSET_IDS.AIRBASE, {
                    primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0x4a5564, roughness: 0.86, flatShading: true }),
                    secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x8e9fb2 : 0xb8c3cd, roughness: 0.56, metalness: 0.34, flatShading: true }),
                    accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xe2e8f0 : 0xf4f1e8, roughness: 0.42, flatShading: true }),
                }, 1.24);
            }

            // 8e. 海军军港：石砌岸壁突堤码头 + 船坞车间与海岸灯塔 + 门式高架港吊
            if (buckets.naval_base.length > 0) {
                addTriInstanced(buckets.naval_base, STRUCTURE_ASSET_IDS.NAVAL_BASE, {
                    primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x354d63 : 0x5b7182, roughness: 0.72, flatShading: true }),
                    secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x94a3b8 : 0xd6cab6, roughness: 0.66, flatShading: true }),
                    accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xd9aa4c : 0xc99638, roughness: 0.46, metalness: 0.46, flatShading: true }),
                }, 1.24);
            }

            // 8f. 战略导弹发射井：防爆八角混凝土坪 + 滑开装甲井盖与遥测塔 + 洲际战略弹体
            if (buckets.missile_silo.length > 0) {
                addTriInstanced(buckets.missile_silo, STRUCTURE_ASSET_IDS.MISSILE_SILO, {
                    primary: new THREE.MeshStandardMaterial({ color: isDark ? 0x4c5868 : 0x676f78, roughness: 0.78, flatShading: true }),
                    secondary: new THREE.MeshStandardMaterial({ color: isDark ? 0x38666a : 0x2f635c, roughness: 0.56, metalness: 0.38, flatShading: true }),
                    accent: new THREE.MeshStandardMaterial({ color: isDark ? 0xdde5ec : 0xe6e1d5, roughness: 0.40, metalness: 0.44, flatShading: true }),
                }, 1.24);
            }
        }
    }

    clearGroup() {
        while (this.group.children.length > 0) {
            const child = this.group.children[0];
            this.group.remove(child);
            disposeObjectResources(child);
        }
    }

    dispose() {
        this.clearGroup();
    }
}
