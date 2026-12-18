/**
 * @file webglSandboxConvoysLayer.js
 * @description 动态像素沙盒自由坐标三栖补给载具精致 3D 动画渲染层（InstancedMesh 合批）：
 * - 空运重型运输机（`air`）：多部件 C-130/Il-76 立体机模 + 三段精致起降动画（起飞昂头爬升由小变大 -> 高空巡航微倾滑翔拉出双翼凝结尾迹 -> 进近低头降落由大变小 + 地面投影动态收敛）；
 * - 公路货运卡车（`road`）：6x6 军用卡车立体机模 + 起步/行驶悬挂起伏 + 车尾柔和扬尘颗粒；
 * - 铁路补给专列（`rail`）：装甲机车 + 随运量动态编组货厢 + 烟囱脉动蒸汽烟羽。
 */

import { CONVOY_ASSET_IDS, getDefaultArtAssetRegistry } from '../assets/index.js';
import * as THREE from 'three';
import { sync } from './convoys/webglConvoyRendering.js';
import { disposeCivicRailRig } from './convoys/civicRailDetailRig.js';
import { initMeshes } from './convoys/webglConvoyMeshes.js';
import { bindTruckRigGeometry, refreshFreightFinish } from './convoys/webglTruckRig.js';
import { freightTailgate } from '../assets/vehicles/freightBody.js';
import { disposeConvoyParts, swapConvoyParts } from './convoys/convoyMovingParts.js';
import { attachAnimStateAttribute, detachAnimStateAttribute } from './units/voxelLimbRig.js';

export class WebglSandboxConvoysLayer {
    constructor({ assetRegistry = null } = {}) {
        this.assetRegistry = assetRegistry || getDefaultArtAssetRegistry();
        this.group = new THREE.Group();
        this.group.name = 'sandtable-sandbox-convoys';
        this.dummy = new THREE.Object3D();
        // 严格采用 YXZ 旋转顺序：先偏航对齐航向，再本地俯仰（负值抬头起飞、正值低头降落），最后本地压坡横滚！
        this.dummy.rotation.order = 'YXZ';
        this.tmpColor = new THREE.Color();
        this.tmpTint = new THREE.Color();
        this._hitFlashColor = new THREE.Color(this.assetRegistry.getUnitPaletteProfiles()?.hitFlash || '#fffbeb');
        this._prevConvoyState = new Map();
        this._prevSortieState = new Map();
        this._seenConvoyIds = new Set();
        this._seenSortieIds = new Set();
        this._lastPausedSig = '';
        this._vfxFrameCounter = 0;
        this._animSec = 0;
        this.renderedCount = 0;
        this.renderedFerries = 0;
        this.renderedAirSorties = 0;
        this.renderedSupplyCrates = 0;
        this.renderedRailTrackSegments = 0;
        this._initMeshes();
        this._unsubAssets = this.assetRegistry.subscribe((evt) => this._handleAssetUpdate(evt));
    }

    _swapMeshGeometry(mesh, nextGeo) {
        if (!mesh || !nextGeo) return;
        const prev = mesh.geometry;
        const sharedAnimAttr = prev?.getAttribute?.('aAnimState') || null;
        if (sharedAnimAttr) {
            const rigState = prev.getAttribute('aRigState');
            const rigControls = prev.getAttribute('aRigControls');
            for (const name of ['aDraftContact', 'aDraftSole', 'aDraftAccent']) {
                const attribute = prev.getAttribute(name);
                if (!attribute) continue;
                prev.deleteAttribute(name);
                nextGeo.setAttribute(name, attribute);
            }
            detachAnimStateAttribute(prev);
            attachAnimStateAttribute(nextGeo, sharedAnimAttr, rigState, rigControls);
        }
        mesh.geometry = nextGeo;
        prev?.dispose?.();
    }

    _handleAssetUpdate(evt) {
        if (!evt) return;
        this._hitFlashColor.set(this.assetRegistry.getUnitPaletteProfiles()?.hitFlash || '#fffbeb');
        if (evt.type !== 'asset_override' || !Array.isArray(evt.assetIds)) return;
        const updated = new Set(evt.assetIds);
        if (updated.has(CONVOY_ASSET_IDS.SUPPORT_TRUCK)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.SUPPORT_TRUCK);
            this._swapMeshGeometry(this.truckMesh, b.primary);
            this._swapMeshGeometry(this.truckTrimMesh, b.secondary);
            bindTruckRigGeometry(b.secondary, this._truckMotionAttr);
            this._swapMeshGeometry(this.truckAccentMesh, b.accent);
            this._swapMeshGeometry(this.truckGateMesh, b.articulated ?? freightTailgate());
            refreshFreightFinish(this.truckTrimMesh);
            refreshFreightFinish(this.truckGateMesh);
            swapConvoyParts(this, CONVOY_ASSET_IDS.SUPPORT_TRUCK, b);
        }
        if (updated.has(CONVOY_ASSET_IDS.WOODEN_CART)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.WOODEN_CART);
            this._swapMeshGeometry(this.cartMesh, b.primary);
            this._swapMeshGeometry(this.cartTrimMesh, b.secondary);
            this._swapMeshGeometry(this.cartAccentMesh, b.accent);
            this._swapMeshGeometry(this.cartHorseLegsAMesh, b.horseLegsA);
            this._swapMeshGeometry(this.cartHorseLegsBMesh, b.horseLegsB);
            this._swapMeshGeometry(this.cartCargoGrainMesh, b.cargoGrain);
            this._swapMeshGeometry(this.cartCargoMatMesh, b.cargoMaterials);
            this._swapMeshGeometry(this.cartCargoAmmoMesh, b.cargoAmmo);
            this._swapMeshGeometry(this.cartCargoTradeMesh, b.cargoTrade);
            this._swapMeshGeometry(this.cartCargoRefugeeMesh, b.cargoRefugee);
        }
        if (updated.has(CONVOY_ASSET_IDS.LOCOMOTIVE)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.LOCOMOTIVE);
            this._swapMeshGeometry(this.trainMesh, b.primary);
            this._swapMeshGeometry(this.trainTrimMesh, b.secondary);
            this._swapMeshGeometry(this.trainAccentMesh, b.accent);
            swapConvoyParts(this, CONVOY_ASSET_IDS.LOCOMOTIVE, b);
        }
        if (updated.has(CONVOY_ASSET_IDS.CARGO_WAGON)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.CARGO_WAGON);
            this._swapMeshGeometry(this.wagonMesh, b.primary);
            this._swapMeshGeometry(this.wagonTrimMesh, b.secondary);
            b.accent?.dispose?.();
            swapConvoyParts(this, CONVOY_ASSET_IDS.CARGO_WAGON, b);
        }
        if (updated.has(CONVOY_ASSET_IDS.CARGO_PLANE)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.CARGO_PLANE);
            this._swapMeshGeometry(this.planeMesh, b.primary);
            this._swapMeshGeometry(this.planeTrimMesh, b.secondary);
            this._swapMeshGeometry(this.planeAccentMesh, b.accent);
            swapConvoyParts(this, CONVOY_ASSET_IDS.CARGO_PLANE, b);
        }
        if (updated.has(CONVOY_ASSET_IDS.STRIKE_DRONE)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.STRIKE_DRONE);
            this._swapMeshGeometry(this.droneMesh, b.primary);
            this._swapMeshGeometry(this.droneTrimMesh, b.secondary);
            this._swapMeshGeometry(this.droneAccentMesh, b.accent);
            swapConvoyParts(this, CONVOY_ASSET_IDS.STRIKE_DRONE, b);
        }
        if (updated.has(CONVOY_ASSET_IDS.AIRDROP_CRATE)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.AIRDROP_CRATE);
            this._swapMeshGeometry(this.supplyCrateMesh, b.crate);
            this._swapMeshGeometry(this.supplyChuteMesh, b.parachute);
            this._swapMeshGeometry(this.supplyBeaconMesh, b.beacon);
        }
        if (updated.has(CONVOY_ASSET_IDS.WOODEN_FERRY)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.WOODEN_FERRY);
            this._swapMeshGeometry(this.woodenFerryMesh, b.primary);
            this._swapMeshGeometry(this.woodenFerryTrimMesh, b.secondary);
            this._swapMeshGeometry(this.woodenFerryAccentMesh, b.accent);
            swapConvoyParts(this, CONVOY_ASSET_IDS.WOODEN_FERRY, b);
        }
        if (updated.has(CONVOY_ASSET_IDS.MODERN_FERRY)) {
            const b = this.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.MODERN_FERRY);
            this._swapMeshGeometry(this.modernFerryMesh, b.primary);
            this._swapMeshGeometry(this.modernFerryTrimMesh, b.secondary);
            this._swapMeshGeometry(this.modernFerryAccentMesh, b.accent);
            swapConvoyParts(this, CONVOY_ASSET_IDS.MODERN_FERRY, b);
        }
    }

    _initMeshes() {
        return initMeshes(this);
    }

    sync(options) {
        return sync(this, options);
    }

    dispose() {
        this._unsubAssets?.();
        this._unsubAssets = null;
        disposeCivicRailRig(this);
        disposeConvoyParts(this);
        [
            this.cartTrimMesh,
            this.cartAccentMesh,
            this.cartHorseLegsAMesh,
            this.cartHorseLegsBMesh,
            this.paratrooperAccentMesh,
            this.paratrooperDarkMesh,
        ].forEach((m) => detachAnimStateAttribute(m?.geometry));
        [
            ...this.roadTroopCoachwork,
            ...this.civicMedicalCoachwork,
            this.recoveryCableMesh,
            this.railBallastMesh,
            this.railSteelMesh,
            this.railSleeperMesh,
            this.railSurveyMesh,
            this.truckMesh,
            this.truckTrimMesh,
            this.truckAccentMesh,
            this.truckGateMesh,
            this.truckCargoMesh,
            this.cartMesh,
            this.cartTrimMesh,
            this.cartAccentMesh,
            this.cartHorseLegsAMesh,
            this.cartHorseLegsBMesh,
            this.cartCargoGrainMesh,
            this.cartBoxesMesh,
            this.cartCargoMatMesh,
            this.cartCargoAmmoMesh,
            this.cartCargoTradeMesh,
            this.cartCargoRefugeeMesh,
            this.trainMesh,
            this.trainTrimMesh,
            this.trainAccentMesh,
            this.wagonMesh,
            this.wagonTrimMesh,
            this.planeMesh,
            this.planeTrimMesh,
            this.planeAccentMesh,
            this.droneMesh,
            this.droneTrimMesh,
            this.droneAccentMesh,
            this.supplyCrateMesh,
            this.supplyChuteMesh,
            this.supplyBeaconMesh,
            this.paratrooperHullMesh,
            this.paratrooperAccentMesh,
            this.paratrooperDarkMesh,
            this.woodenFerryMesh,
            this.woodenFerryTrimMesh,
            this.woodenFerryAccentMesh,
            this.modernFerryMesh,
            this.modernFerryTrimMesh,
            this.modernFerryAccentMesh,
            this.passengerRampMesh,
            this.waterWakeMesh,
            this.planeShadowMesh,
            this.planeContrailMesh,
            this.roadDustMesh,
            this.trainSteamMesh,
        ].forEach((m) => {
            m?.geometry?.dispose();
            m?.material?.dispose();
        });
    }
}
