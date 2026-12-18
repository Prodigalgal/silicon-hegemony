/**
 * @file ArtAssetRegistry.js
 * @description 硅基霸权统一美术、骨骼与特效资产注册与热替换引擎：
 * - 实现渲染系统（Unit / Site / SiteTurret / Convoy / Projectile / Structure / Indicator）与具体美术/骨骼实现彻底解耦；
 * - 0ms 同步启动（默认自动回退至 proceduralAssetPack，无白屏阻塞）；
 * - 异步加载外部 `public/assets/art-manifest.json` 及任意外部 `.glb/.gltf` 模型，自动校验槽位与骨骼属性、补齐非绑定模型安全刚体骨骼并热替换实时 `InstancedMesh.geometry`；
 * - 统一提供全 5 时代单位路由 (`resolveUnitArchetype`)、骨骼动画档案 (`getUnitRigProfile`) 与 37 套武器发射物/特效配方 (`getProjectileVisualProfile`)！
 */

import {
    resolvePublicAssetUrl,
    validateGeometryBundle,
} from './artAssetContracts.js';
import {
    DEFAULT_ART_ASSET_MANIFEST,
    mergeArtAssetManifest,
} from './artAssetManifest.js';
import { getProceduralAssetEntry, listProceduralAssetIds } from './proceduralAssetPack.js';
import { loadGltfGeometryBundle } from './gltfBundleLoader.js';
import { normalizeUnitRigBundle, resolveUnitRigProfile } from './rigAssetCatalog.js';
import { resolveProjectileVisualProfile } from './projectileVisualCatalog.js';
import { resolveUnitCombatVfxProfile } from './vfxProfileCatalog.js';
import { resolveUnitAnimation } from './animation/unitAnimation.js';
import { buildProceduralBinding, stageUnitBindings } from './unitBindingCache.js';
import { checkFormationSockets } from './rig/formationRig.js';

function cloneGeometryBundle(bundle) {
    if (!bundle || typeof bundle !== 'object') return null;
    const cloned = {};
    for (const [slot, geo] of Object.entries(bundle)) {
        cloned[slot] = typeof geo?.clone === 'function' ? geo.clone() : geo;
        if (cloned[slot] !== geo && geo.userData) {
            // Three shares BufferGeometry.userData. Joint anchors belong to the instance that owns the buffer.
            cloned[slot].userData = structuredClone(geo.userData);
        }
    }
    return cloned;
}

function disposeGeometryBundle(bundle) {
    if (!bundle || typeof bundle !== 'object') return;
    for (const geo of Object.values(bundle)) {
        geo?.dispose?.();
    }
}

export class ArtAssetRegistry {
    constructor({ manifestPatch = null, modelLoader = loadGltfGeometryBundle } = {}) {
        this._manifest = mergeArtAssetManifest(DEFAULT_ART_ASSET_MANIFEST, manifestPatch);
        this._cache = stageUnitBindings(new Map(), DEFAULT_ART_ASSET_MANIFEST, this._manifest);
        this._listeners = new Set();
        this._modelLoader = modelLoader;
        this._requests = new Map();
        this._manifestRequest = null;
        this._manifestLoadedFromUrl = null;
        this._lastLoadErrors = [];
        this._revision = 1;
        this._disposed = false;
        this._unitArchetypeByEra = [];
        this._rebuildUnitArchetypeIndex();
    }

    get manifest() {
        return this._manifest;
    }

    get revision() {
        return this._revision;
    }

    _rebuildUnitArchetypeIndex() {
        const eraMap = this._manifest.unitEraArchetypes || {};
        this._unitArchetypeByEra = [];
        for (let era = 0; era <= 4; era += 1) {
            const byRole = [];
            const list = eraMap[era] || [];
            for (let i = 0; i < list.length; i += 1) {
                byRole[list[i].role] = list[i];
            }
            this._unitArchetypeByEra[era] = byRole;
        }
    }

    /**
     * 订阅资产或清单热更新事件：`listener({ type, assetIds, revision })`
     */
    subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        this._listeners.add(listener);
        return () => {
            this._listeners.delete(listener);
        };
    }

    _emitUpdate(type, assetIds = []) {
        this._revision += 1;
        const evt = { type, assetIds, revision: this._revision };
        for (const fn of this._listeners) {
            try {
                fn(evt);
            } catch {
                // 单个渲染订阅者异常不阻断其它层更新
            }
        }
    }

    getUnitBucketSpecs() {
        return this._manifest.unitBuckets;
    }

    getUnitEraArchetypeSpecs() {
        return this._manifest.unitEraArchetypes;
    }

    /**
     * O(1) 解析任意 `(role, eraIndex)` 在 5 个时代下的专属建模、骨骼档案与材质规格。
     */
    resolveUnitArchetype(role, eraIndex = 3) {
        const era = Math.max(0, Math.min(4, Number.isFinite(eraIndex) ? (eraIndex | 0) : 3));
        const byRole = this._unitArchetypeByEra[era];
        if (byRole && byRole[role]) return byRole[role];
        return this._unitArchetypeByEra[3]?.[role] || this._unitArchetypeByEra[0]?.[role] || null;
    }

    getUnitRigProfile(rigProfileId) {
        return resolveUnitRigProfile(this._manifest.rigProfiles, rigProfileId);
    }

    getUnitAnimation(assetId) {
        return resolveUnitAnimation(this._manifest, assetId);
    }

    getProjectileVisualProfile(weaponStyle = 0, projectileKind = 0, isEnergy = false) {
        return resolveProjectileVisualProfile(this._manifest.projectileVisuals, weaponStyle, projectileKind, isEnergy);
    }

    getSiteArchetypeSpecs() {
        return this._manifest.siteArchetypes;
    }

    getRuinAssetSpec() {
        return this._manifest.ruinAsset;
    }

    getUnitPaletteProfiles() {
        return this._manifest.palettes;
    }

    getUnitCombatVfxProfile({ role, era = 3 }) {
        return resolveUnitCombatVfxProfile(this._manifest.vfxProfiles?.units, { role, era });
    }

    getConvoyVfxProfile(profileKey) {
        const map = this._manifest.vfxProfiles?.convoys || {};
        return map[profileKey] || map.armored_convoy || null;
    }

    /**
     * 按建筑实体与时代解析匹配的资产条目与材质参数。
     */
    resolveSiteArchetype(site, eraIndex = 3) {
        if (!site) return null;
        const kind = site.kind;
        const isCapital = Boolean(site.isCapital);
        const era = Number.isFinite(eraIndex) ? eraIndex : 3;
        const list = this._manifest.siteArchetypes || [];
        for (let i = 0; i < list.length; i += 1) {
            const rule = list[i];
            if (rule.siteKind !== kind) continue;
            if (rule.isCapital !== undefined && Boolean(rule.isCapital) !== isCapital) continue;
            if (rule.hasRunway && !site.runway) continue;
            if (era >= rule.minEra && era <= rule.maxEra) return rule;
        }
        return null;
    }

    /**
     * 获取标准槽位几何体包（默认返回独立 clone 供渲染层安全持有与 dispose，不影响注册表主缓存）。
     */
    acquireGeometryBundle(assetId, { clone = true } = {}) {
        const cached = this._cache.get(assetId);
        if (cached?.bundle) {
            return clone ? cloneGeometryBundle(cached.bundle) : cached.bundle;
        }
        const procEntry = getProceduralAssetEntry(assetId);
        if (!procEntry) {
            throw new Error(`[ArtAssetRegistry] unknown assetId: "${assetId}"`);
        }
        const built = buildProceduralBinding(assetId, this._manifest);
        const check = validateGeometryBundle(assetId, built, procEntry.schema);
        if (!check.valid) {
            disposeGeometryBundle(built);
            throw new Error(`[ArtAssetRegistry] procedural asset invalid: ${check.errors.join('; ')}`);
        }
        this._cache.set(assetId, {
            bundle: built,
            source: 'procedural',
            schema: procEntry.schema,
            url: null,
            updatedAt: Date.now(),
        });
        return clone ? cloneGeometryBundle(built) : built;
    }

    // Check the active bundle, not a manifest declaration or a source label
    // supplied by a runtime caller. Some overrides clone built-in slots.
    usesBuiltInGeometry(assetId) {
        const entry = this._cache.get(assetId);
        return entry?.source === 'procedural' && entry.runtimeOverride !== true;
    }

    /**
     * 运行时直接热替换单个资产的几何体包（自动校验槽位与骨骼并补齐外部非绑定模型的刚体骨骼）。
     */
    registerRuntimeBundleOverride(assetId, bundle, { schema = null, source = 'runtime_override', url = null } = {}) {
        if (this._disposed) return false;
        const procEntry = getProceduralAssetEntry(assetId);
        const manifestEntry = this._manifest.assets?.[assetId];
        const targetSchema = schema || manifestEntry?.schema || procEntry?.schema;
        if (procEntry && targetSchema !== procEntry.schema) {
            throw new TypeError(`Cannot change slot schema for "${assetId}"`);
        }
        if (!targetSchema) {
            throw new Error(`[ArtAssetRegistry] cannot determine slot schema for asset "${assetId}"`);
        }
        const check = validateGeometryBundle(assetId, bundle, targetSchema);
        if (!check.valid) {
            throw new Error(`[ArtAssetRegistry] override rejected for "${assetId}": ${check.errors.join('; ')}`);
        }
        if (targetSchema === 'vehicle_tri') checkFormationSockets(bundle, this._manifest.unitPresentation?.[assetId]);
        const cloned = cloneGeometryBundle(bundle);
        if (targetSchema === 'unit_voxel') {
            normalizeUnitRigBundle(cloned);
        }
        this._requests.delete(assetId);
        const prev = this._cache.get(assetId);
        this._cache.set(assetId, {
            bundle: cloned,
            source,
            runtimeOverride: true,
            schema: targetSchema,
            url,
            updatedAt: Date.now(),
        });
        if (prev?.bundle) {
            disposeGeometryBundle(prev.bundle);
        }
        this._emitUpdate('asset_override', [assetId]);
        return true;
    }

    /**
     * 应用清单补丁（更新骨骼档案 / 发射物视觉 / VFX 配方 / 色板 / 材质参数 / 外部 GLB 来源）并按需异步加载新的外部 GLB。
     */
    async applyManifestPatch(manifestPatch, { loadExternalModels = true, manifestUrl = null } = {}) {
        if (this._disposed) return { loadedExternal: 0, errors: [] };
        const next = mergeArtAssetManifest(this._manifest, manifestPatch);
        const staged = stageUnitBindings(this._cache, this._manifest, next, manifestPatch?.assets);
        const requested = new Set(Object.keys(manifestPatch?.assets ?? {}));
        this._manifestRequest = null;
        if (manifestUrl) this._manifestLoadedFromUrl = manifestUrl;
        for (const id of requested) this._requests.delete(id);
        for (const [id, entry] of staged) {
            if (this._requests.delete(id)) requested.add(id);
            disposeGeometryBundle(this._cache.get(id)?.bundle);
            this._cache.set(id, entry);
        }
        this._manifest = next;
        this._rebuildUnitArchetypeIndex();
        this._emitUpdate('manifest_updated', [...staged.keys()]);

        if (!loadExternalModels) {
            return { loadedExternal: 0, errors: [] };
        }
        return this._loadDeclaredExternalAssets(requested);
    }

    /**
     * 从静态路径（默认 `/assets/art-manifest.json`）异步加载外部声明式美术资产清单并热替换外部 GLB。
     */
    async loadManifestFromUrl(manifestPath = '/assets/art-manifest.json', { fetchImpl = null } = {}) {
        if (this._disposed) return { ok: false, loadedExternal: 0, errors: [] };
        const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
        if (!doFetch) {
            return { ok: false, loadedExternal: 0, errors: ['fetch unavailable in current runtime'] };
        }
        const url = resolvePublicAssetUrl(manifestPath);
        const token = this._manifestRequest = {};
        try {
            const resp = await doFetch(url, { cache: 'no-cache' });
            if (!resp || !resp.ok) {
                return { ok: false, loadedExternal: 0, errors: [`HTTP ${resp?.status || 'ERR'} loading ${url}`] };
            }
            const json = await resp.json();
            if (this._disposed || this._manifestRequest !== token) return { ok: false, superseded: true, loadedExternal: 0, errors: [] };
            const res = await this.applyManifestPatch(json, { loadExternalModels: true, manifestUrl: url });
            return { ok: true, url, ...res };
        } catch (err) {
            const msg = String(err?.message || err);
            this._lastLoadErrors.push(msg);
            return { ok: false, loadedExternal: 0, errors: [msg] };
        }
    }

    async _loadDeclaredExternalAssets(requested) {
        const entries = Array.from(requested, id => [id, this._manifest.assets[id]]);
        const externalTasks = entries.filter(([, cfg]) => cfg && cfg.source === 'gltf' && typeof cfg.url === 'string' && cfg.url.trim());
        if (externalTasks.length === 0) {
            return { loadedExternal: 0, errors: [] };
        }
        let loadedExternal = 0;
        const errors = [];

        await Promise.all(externalTasks.map(async ([assetId, cfg]) => {
            if (this._disposed) return;
            const procEntry = getProceduralAssetEntry(assetId);
            const schema = cfg.schema || procEntry?.schema;
            if (!schema) return;
            const resolvedUrl = resolvePublicAssetUrl(cfg.url);
            const token = {};
            this._requests.set(assetId, token);
            let bundle, fallback;
            try {
                fallback = procEntry ? buildProceduralBinding(assetId, this._manifest) : null;
                bundle = await this._modelLoader(resolvedUrl, schema, {
                    assetId,
                    transform: cfg.transform || null,
                    rigSockets: cfg.rigSockets ?? null,
                    bakeMaterialColor: cfg.bakeMaterialColor !== false,
                    fallbackBundle: fallback,
                });
                if (this._disposed || this._requests.get(assetId) !== token) return;
                this.registerRuntimeBundleOverride(assetId, bundle, {
                    schema,
                    source: 'gltf',
                    url: resolvedUrl,
                });
                loadedExternal += 1;
            } catch (err) {
                if (this._disposed || this._requests.get(assetId) !== token) return;
                const msg = `[${assetId}] GLTF load failed, keeping current geometry (${resolvedUrl}): ${err?.message || err}`;
                errors.push(msg);
                this._lastLoadErrors.push(msg);
            } finally {
                if (this._requests.get(assetId) === token) this._requests.delete(assetId);
                disposeGeometryBundle(bundle);
                disposeGeometryBundle(fallback);
            }
        }));

        return { loadedExternal, errors };
    }

    /**
     * 输出供调试面板 / 自动化测试检查的美术与骨骼资产盘点快照。
     */
    getInventorySnapshot() {
        const proceduralCount = listProceduralAssetIds().length;
        let cachedCount = 0;
        let externalGltfCount = 0;
        let runtimeOverrideCount = 0;
        for (const entry of this._cache.values()) {
            cachedCount += 1;
            if (entry.source === 'gltf') externalGltfCount += 1;
            else if (entry.source === 'runtime_override') runtimeOverrideCount += 1;
        }
        return {
            packId: this._manifest.packId,
            packVersion: this._manifest.packVersion,
            revision: this._revision,
            manifestUrl: this._manifestLoadedFromUrl,
            registeredProceduralAssets: proceduralCount,
            cachedAssets: cachedCount,
            externalGltfAssets: externalGltfCount,
            runtimeOverrides: runtimeOverrideCount,
            rigProfilesCount: Object.keys(this._manifest.rigProfiles || {}).length,
            projectileVisualProfilesCount: Object.keys(this._manifest.projectileVisuals || {}).length,
            unitVfxProfiles: Object.keys(this._manifest.vfxProfiles?.units || {}),
            convoyVfxProfiles: Object.keys(this._manifest.vfxProfiles?.convoys || {}),
            recentErrors: this._lastLoadErrors.slice(-5),
        };
    }

    dispose() {
        this._disposed = true;
        this._requests.clear();
        this._manifestRequest = null;
        this._listeners.clear();
        for (const entry of this._cache.values()) {
            disposeGeometryBundle(entry.bundle);
        }
        this._cache.clear();
    }
}

let defaultRegistrySingleton = null;

export function getDefaultArtAssetRegistry() {
    if (!defaultRegistrySingleton) {
        defaultRegistrySingleton = new ArtAssetRegistry();
    }
    return defaultRegistrySingleton;
}
