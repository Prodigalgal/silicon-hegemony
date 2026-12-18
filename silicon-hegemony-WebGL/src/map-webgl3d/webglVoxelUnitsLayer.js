import { readPresentationProfile } from './ambientPresentation.js';
/**
 * 批量提交实体、接触道具与临时姿势。动作由仿真时间驱动，
 * 模型、骨架和动作配置由资源注册表提供，拾取与画面共用同一姿势。
 */

import { getDefaultArtAssetRegistry } from '../assets/index.js';
import * as THREE from 'three';
import { BATTLEFIELD_STEP_DT, MAX_BATTLEFIELD_UNITS } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { writeLivingUnitInstances } from './units/renderLivingUnits.js';
import { renderGroundVehicleHazards } from './units/renderVehicleHazards.js';
import { renderConstructionBoxes } from './units/constructionBoxes.js';
import { disposeSupplyParcels, syncSupplyParcels } from './units/supplyParcels.js';
import { pickPosedUnit } from './units/posedUnitPicking.js';
import { renderBattlefieldUnitWrecks, trackBattlefieldUnitDeaths } from './units/renderUnitWrecks.js';
import { createRagdollTexture } from './units/ragdollPhysics.js';
import { collectRagdollEvents } from './units/renderRagdolls.js';
import { initMedicalVisuals, syncMedicalVisuals } from './units/renderMedicalActions.js';
import { syncHeldProps } from './units/heldPropPose.js';
import { createHandInteractions, commitHandInteractions, disposeHandInteractions } from './units/handInteractions.js';
import { commitInstancedRange } from './webglSandtableLayout.js';
import { commitAnimStateRange, detachAnimStateAttribute } from '../assets/rigAssetCatalog.js';
import { writeBattlefieldUnitMarkers } from './units/renderUnitMarkers.js';
import { commitCorpsStandards, createCorpsStandards, disposeCorpsStandards } from './units/corpsStandards.js';
import {
    allocAnimBuffers,
    ensureFactionPalette,
    ensureUnitEraBucket,
    handleAssetUpdate,
    initBuckets,
    initCarryCrates,
    initContactShadows,
    initRallyRings,
    MAX_DEATH_ANIMS,
    syncPaletteColors,
} from './units/voxelUnitResources.js';

export class WebglVoxelUnitsLayer {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-voxel-units';
        this.dummy = new THREE.Object3D();
        this.dummy.rotation.order = 'YXZ';
        this.tmpColor = new THREE.Color();
        const bucketSpecs = this.assetRegistry.getUnitBucketSpecs();
        let maxRoleIdx = 15;
        for (let i = 0; i < bucketSpecs.modern.length; i += 1) {
            if (bucketSpecs.modern[i].role > maxRoleIdx) maxRoleIdx = bucketSpecs.modern[i].role;
        }
        for (let i = 0; i < bucketSpecs.ancient.length; i += 1) {
            if (bucketSpecs.ancient[i].role > maxRoleIdx) maxRoleIdx = bucketSpecs.ancient[i].role;
        }
        const slotCount = Math.max(16, maxRoleIdx + 1);
        this.buckets = new Array(slotCount);
        this.ancientBuckets = new Array(slotCount);
        this.renderedCount = 0;
        this.renderedCargoCrates = 0;
        this.renderedDeathAnims = 0;

        this._allocAnimBuffers(MAX_BATTLEFIELD_UNITS);
        this._grainColor = new THREE.Color();
        this._matCrateColor = new THREE.Color();
        this._hitFlashColor = new THREE.Color();
        this._energyFlashColor = new THREE.Color();
        this._emberColor = new THREE.Color();
        this._charColor = new THREE.Color();
        this._syncPaletteColors();

        this._deathPool = [];
        this._ragdollUniform = createRagdollTexture();
        this._medicalVisuals = initMedicalVisuals(this);
        this._hands = createHandInteractions();
        this._corpsStandards = createCorpsStandards(this.group);
        this._hadAliveLastFrame = false;
        this._dustFrameCounter = 0;
        this._drawnCapRingsSet = new Set();
        // 缓存阵营 RGB 调色板与暂停/静止帧指纹（彻底消除每帧 30+ 个 THREE.Color 分配与暂停态重复上传！）
        this._paletteFactionsRef = null;
        this._paletteFCount = -1;
        this._paletteAssetRev = -1;
        this._facRgb = new Float32Array(0);
        this._indRgb = new Float32Array(0);
        this._silRgb = new Float32Array(0);
        this._civRgb = new Float32Array(0);
        this._wrkRgb = new Float32Array(0);
        this._milRgb = new Float32Array(0);
        this._lastStaticSyncSig = '';
        this._lastDeathCheckStep = -1;
        this._initBuckets();
        this._initContactShadows();
        this._initRallyRings();
        this._initCarryCrates();
        this._unsubAssets = this.assetRegistry.subscribe((evt) => this._handleAssetUpdate(evt));
    }

    _ensureFactionPalette(battlefieldSim, factions) {
        return ensureFactionPalette(this, battlefieldSim, factions);
    }

    _syncPaletteColors() {
        return syncPaletteColors(this);
    }

    _handleAssetUpdate(evt) {
        return handleAssetUpdate(this, evt);
    }

    _allocAnimBuffers(cap) {
        return allocAnimBuffers(this, cap);
    }

    _initContactShadows() {
        return initContactShadows(this);
    }

    _initBuckets() {
        return initBuckets(this);
    }

    ensureUnitEraBucket(role, eraIndex = 3) {
        return ensureUnitEraBucket(this, role, eraIndex);
    }

    getUnitBucket(role, eraIndex = 3) {
        return ensureUnitEraBucket(this, role, eraIndex);
    }

    pickUnit(raycaster, battlefieldSim) {
        return pickPosedUnit(this, raycaster, battlefieldSim);
    }

    _initRallyRings() {
        return initRallyRings(this);
    }

    _initCarryCrates() {
        return initCarryCrates(this);
    }

    sync({
        battlefieldSim = null,
        residentialDoors = null,
        factions = {},
        sampleSurfaceElev = null,
        sampleSurfaceNormal = null,
        detailScale = 1.0,
        gpuParticles = null,
        volumetricVfx = null,
        ribbonTrails = null,
        elapsedSec = 0,
        renderDt = 0.016,
        isPaused = false,
        simulationSpeed = 1,
        selectedUnitIdx = -1,
        groundBounds = null,
        medicalAudio = null,
        enabled = true,
    }) {
        if (!enabled || !battlefieldSim || (battlefieldSim.activeCount <= 0 && this._deathPool.length === 0 && !this._hadAliveLastFrame
            && !battlefieldSim.ragdollEvents?.length)) {
            this.group.visible = false;
            this.renderedCount = 0;
            this.renderedCargoCrates = 0;
            this.renderedDeathAnims = 0;
            this._lastStaticSyncSig = '';
            return 0;
        }
        this._hadAliveLastFrame = battlefieldSim.activeCount > 0;
        this.group.visible = true;

        // 暂停态若仿真步数/残骸数量/选中单位/缩放/视野均未变化，直接 O(1) 零上传复用上一帧 GPU 缓冲！
        const gbKey = groundBounds
            ? `${Math.round(groundBounds.minPx * 200)}:${Math.round(groundBounds.maxPx * 200)}:${Math.round(groundBounds.minPy * 200)}:${Math.round(groundBounds.maxPy * 200)}`
            : 'all';
        if (isPaused && this._hasSyncedOnce && sampleSurfaceElev === this._terrainSampler && residentialDoors === this._doors) {
            const staticSig = `${battlefieldSim.stepCount}|${battlefieldSim.summaryRevision}|${battlefieldSim.activeCount}|${this._deathPool.length}|${selectedUnitIdx}|${Math.round((detailScale || 1) * 100)}|${gbKey}|${this.assetRegistry.revision}|${+readPresentationProfile().motion}`;
            if (staticSig === this._lastStaticSyncSig) {
                return this.renderedCount;
            }
            this._lastStaticSyncSig = staticSig;
        } else {
            this._lastStaticSyncSig = '';
        }

        this._dustFrameCounter += 1;
        this._doors = residentialDoors;
        const poseTime = battlefieldSim.simTimeSec == null ? elapsedSec
            : battlefieldSim.simTimeSec + Math.min(BATTLEFIELD_STEP_DT, Math.max(0, battlefieldSim.accumulatorSec || 0));
        if (this._limbTimeUniform) this._limbTimeUniform.value = poseTime;

        const allBuckets = this._allBuckets || [];
        for (let bi = 0; bi < allBuckets.length; bi += 1) {
            allBuckets[bi].cursor = 0;
            allBuckets[bi].liveCount = 0;
        }

        const lodScale = Math.max(0.82, Math.min(1.32, 0.90 + (1.0 - Math.min(1, detailScale || 1)) * 0.44));
        const alpha = Math.max(0, Math.min(1, (battlefieldSim.accumulatorSec || 0) / BATTLEFIELD_STEP_DT));
        const animSpeedCap = Math.min(1.85, Math.max(0.6, Math.sqrt(Math.max(0.25, simulationSpeed || 1))));
        const rawRenderDt = Math.min(0.05, Math.max(0, renderDt || 0.016));
        const animDt = isPaused ? 0 : rawRenderDt * animSpeedCap;

        if (this._animPhase.length < battlefieldSim.capacity) {
            this._allocAnimBuffers(battlefieldSim.capacity);
        }

        this._ensureFactionPalette(battlefieldSim, factions);
        if (sampleSurfaceElev !== this._terrainSampler) {
            this._terrainSampler = sampleSurfaceElev;
            this._elevCacheValid.fill(0);
        }

        this._corpsStandards.count = 0;
        this._medicalVisuals.renderedModes = Object.create(null);
        const { totalRendered, crateCursor, shadowCursor } = writeLivingUnitInstances({
            unitLayer: this, battlefieldSim, detailScale, sampleSurfaceElev, sampleSurfaceNormal, groundBounds,
            animDt, alpha, rawRenderDt, elapsedSec: poseTime, isPaused, volumetricVfx, ribbonTrails, gpuParticles,
        });
        commitCorpsStandards(this._corpsStandards, poseTime);
        const vehicleHazards = renderGroundVehicleHazards(this, battlefieldSim, sampleSurfaceElev, groundBounds, gpuParticles, isPaused);
        trackBattlefieldUnitDeaths({ unitLayer: this, battlefieldSim, vehicleHazards, volumetricVfx, ribbonTrails, gpuParticles });
        collectRagdollEvents(this, battlefieldSim, sampleSurfaceElev, MAX_DEATH_ANIMS);
        renderBattlefieldUnitWrecks({ unitLayer: this, vehicleHazards, isPaused, rawRenderDt, sampleSurfaceElev, ribbonTrails, gpuParticles, volumetricVfx, elapsedSec });
        this.renderedDeathAnims = this._deathPool.length;
        syncMedicalVisuals(this._medicalVisuals, battlefieldSim, sampleSurfaceElev, gpuParticles, isPaused, medicalAudio ?? undefined);
        renderConstructionBoxes(this, battlefieldSim, sampleSurfaceElev);
        syncSupplyParcels(this, battlefieldSim, poseTime);
        syncHeldProps(this, poseTime);
        commitHandInteractions(this._hands);

        commitInstancedRange(this.contactShadowMesh, shadowCursor, false);
        commitInstancedRange(this.carryCrateMesh, crateCursor, true);
        this.renderedCargoCrates = crateCursor;

        const quality = detailScale >= 2.15 ? 2 : detailScale >= 1.05 ? 1 : 0;
        for (let bi = 0; bi < this._allBuckets.length; bi += 1) {
            const b = this._allBuckets[bi];
            if (b.mount) {
                b.mount.count.value = b.mount.rig ? b.liveCount : 0;
                if (b.mount.count.value) b.mount.texture.value.needsUpdate = true;
                for (const [id, track] of b.mount.tracks) {
                    if (track.slot >= b.liveCount || b.unitIndices[track.slot] !== id) b.mount.tracks.delete(id);
                }
            }
            if (b.cursor > 0) {
                for (const mesh of [b.hullMesh, b.accentMesh, b.darkMesh]) {
                    const counts = mesh.geometry.userData.detailVertexCounts;
                    if (counts) mesh.geometry.setDrawRange(0, counts[quality]);
                }
            }
            commitInstancedRange(b.hullMesh, b.cursor, true);
            commitInstancedRange(b.accentMesh, b.cursor, false);
            commitInstancedRange(b.darkMesh, b.cursor, false);
            commitAnimStateRange(b.animStateAttr, b.cursor);
            commitAnimStateRange(b.rigStateAttr, b.cursor);
            commitAnimStateRange(b.rigControlsAttr, b.cursor);
            commitAnimStateRange(b.leftFootAttr, b.cursor);
            commitAnimStateRange(b.rightFootAttr, b.cursor);
        }

        writeBattlefieldUnitMarkers({ unitLayer: this, battlefieldSim, alpha, sampleSurfaceElev, elapsedSec, lodScale, selectedUnitIdx });

        this.renderedCount = totalRendered;
        return totalRendered;
    }

    dispose() {
        disposeCorpsStandards(this._corpsStandards);
        this._ragdollDynamics?.dispose();
        this._ragdollDynamics = null;
        this._wreckDynamics?.dispose();
        this._wreckDynamics = null;
        disposeSupplyParcels(this);
        disposeHandInteractions(this._hands);
        this._ragdollUniform.value.dispose();
        for (const mesh of [this._medicalVisuals.cloth, this._medicalVisuals.rails]) {
            mesh.geometry.dispose();
            mesh.material.dispose();
            mesh.dispose();
        }
        this._unsubAssets?.();
        this._unsubAssets = null;
        const disposeBucket = (b) => {
            if (!b) return;
            b.mount?.texture.value.dispose();
            b.mount?.tracks.clear();
            detachAnimStateAttribute(b.accentMesh?.geometry);
            detachAnimStateAttribute(b.darkMesh?.geometry);
            [b.hullMesh, b.accentMesh, b.darkMesh].forEach((m) => {
                m.geometry?.dispose();
                m.material?.dispose();
            });
        };
        for (let bi = 0; bi < (this._allBuckets?.length || 0); bi += 1) {
            disposeBucket(this._allBuckets[bi]);
        }
        this.contactShadowMesh?.geometry?.dispose();
        this.contactShadowMesh?.material?.dispose();
        this.rallyRingMesh?.geometry?.dispose();
        this.rallyRingMesh?.material?.dispose();
        this.carryCrateMesh?.geometry?.dispose();
        this.carryCrateMesh?.material?.dispose();
    }
}
