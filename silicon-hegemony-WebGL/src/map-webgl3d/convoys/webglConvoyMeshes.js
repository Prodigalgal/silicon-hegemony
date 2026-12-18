import { initVehicleWheelRig, refreshFreightFinish } from './webglTruckRig.js';
import { bindDraftCart } from './draftCartRig.js';
import { CART_BOX_LIMIT } from '@silicon-hegemony/core/game/battlefield/logistics/cartFreight.js';
import { buildCargoCrate } from '../../assets/people/cargoCrate.js';
import { freightTailgate, truckBedFreight } from '../../assets/vehicles/freightBody.js';
import { initConvoyParts } from './convoyMovingParts.js';
import { initRoadTroopCoachwork } from './roadTroopCoachwork.js';
import { initCivicMedicalCoachwork } from './civicMedicalCoachwork.js';
import { createRecoveryCableMesh } from './recoveryCableRendering.js';
import * as THREE from 'three';
import { CONVOY_ASSET_IDS, UNIT_ASSET_IDS } from '../../assets/index.js';
import {
    applyLimbRigShader,
    attachAnimStateAttribute,
    createAnimStateAttribute,
} from '../units/voxelLimbRig.js';

export const MAX_CONVOYS_PER_MODE = 48;

export const MAX_TRAIN_WAGONS = MAX_CONVOYS_PER_MODE * 3;

export const MAX_AIR_SORTIES = 24;

export const MAX_SUPPLY_CRATES = 96;

export const MAX_PARATROOPER_DROPS = 64;

export const MAX_AIR_CONTRAILS = (MAX_CONVOYS_PER_MODE + MAX_AIR_SORTIES) * 6;

export const MAX_GROUND_PUFFS = MAX_CONVOYS_PER_MODE * 4;

export const MAX_WATER_WAKES = MAX_CONVOYS_PER_MODE * 6;

function createAircraftShadowGeometry() {
    // 真实飞翼十字轮廓投影（取代旧版 CircleGeometry！）
    const positions = [
        // 机身纵带
        -0.09, 0, -0.52,  0.09, 0, -0.52,  0.09, 0, 0.56,  -0.09, 0, 0.56,
        // 展开主翼横带
        -0.66, 0, -0.14,  0.66, 0, -0.14,  0.66, 0, 0.08,  -0.66, 0, 0.08,
        // 水平尾翼横带
        -0.28, 0, -0.46,  0.28, 0, -0.46,  0.28, 0, -0.34,  -0.28, 0, -0.34,
    ];
    const indices = [
        0, 1, 2, 0, 2, 3,
        4, 5, 6, 4, 6, 7,
        8, 9, 10, 8, 10, 11,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
}

function makeInst(geo, mat, maxCount, renderOrder = 6, withColor = false) {
    const m = new THREE.InstancedMesh(geo, mat, maxCount);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (withColor) {
        const colAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxCount * 3), 3);
        colAttr.setUsage(THREE.DynamicDrawUsage);
        m.instanceColor = colAttr;
    }
    m.frustumCulled = false;
    m.renderOrder = renderOrder;
    m.count = 0;
    m.visible = false;
    return m;
}

export function initMeshes(convoyLayer) {
    initRoadTroopCoachwork(convoyLayer, makeInst, MAX_CONVOYS_PER_MODE);
    initCivicMedicalCoachwork(convoyLayer, makeInst, MAX_CONVOYS_PER_MODE);
    convoyLayer.recoveryCableMesh = createRecoveryCableMesh();
    convoyLayer._towCables = 0;
    convoyLayer.group.add(convoyLayer.recoveryCableMesh);
    convoyLayer._limbTimeUniform = { value: 0 };
    const limbTimeUniform = convoyLayer._limbTimeUniform;
    // 1. 公路货运卡车（由 ArtAssetRegistry 解析，零硬编码几何体）
    const truckBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.SUPPORT_TRUCK);
    const truckMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.56, metalness: 0.24, flatShading: true });
    const truckTrimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.08, flatShading: true });
    const truckAccentMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xca8a04,
        emissiveIntensity: 0.34,
        roughness: 0.34,
        metalness: 0.42,
        flatShading: true,
    });
    convoyLayer.truckMesh = makeInst(truckBundle.primary, truckMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.truckTrimMesh = makeInst(truckBundle.secondary, truckTrimMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer._truckMotionAttr = initVehicleWheelRig(convoyLayer.truckTrimMesh);
    convoyLayer.truckAccentMesh = makeInst(truckBundle.accent, truckAccentMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.truckGateMesh = makeInst(truckBundle.articulated ?? freightTailgate(), truckTrimMat.clone(), MAX_CONVOYS_PER_MODE, 6);
    refreshFreightFinish(convoyLayer.truckTrimMesh);
    refreshFreightFinish(convoyLayer.truckGateMesh);
    const accessMat = truckTrimMat.clone();
    accessMat.vertexColors = false;
    accessMat.color.setHex(0x637785);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.SUPPORT_TRUCK, truckBundle, accessMat, makeInst, MAX_CONVOYS_PER_MODE, 6, ['access', 'control']);
    convoyLayer.truckCargoMesh = makeInst(truckBedFreight(),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 }), MAX_CONVOYS_PER_MODE, 6);

    // 1b. 原始/古典马拉木轮大车（由 ArtAssetRegistry 解析，支持外部 GLB 热替换，GPU 驱动四条独立马腿+滚动木轮+迎风尾旗！）
    const cartBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.WOODEN_CART);
    bindDraftCart(convoyLayer, cartBundle, MAX_CONVOYS_PER_MODE);
    const cartMat = applyLimbRigShader(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.06, flatShading: true }), limbTimeUniform);
    const cartWoodHorseMat = applyLimbRigShader(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.08,
        flatShading: true,
    }), limbTimeUniform);
    const cartAccentMat = applyLimbRigShader(new THREE.MeshStandardMaterial({
        color: 0xfde68a,
        emissive: 0xb45309,
        emissiveIntensity: 0.28,
        roughness: 0.42,
        metalness: 0.48,
        flatShading: true,
    }), limbTimeUniform);
    const cartCargoMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.12,
        flatShading: true,
    });
    convoyLayer.cartMesh = makeInst(cartBundle.primary, cartMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartTrimMesh = makeInst(cartBundle.secondary, cartWoodHorseMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartAccentMesh = makeInst(cartBundle.accent, cartAccentMat, MAX_CONVOYS_PER_MODE, 6);
    const legMat = applyLimbRigShader(cartWoodHorseMat.clone(), limbTimeUniform);
    legMat.defines = { ...legMat.defines, VOXEL_DRAFT_CONTACT: 1 };
    // Only the merged head/tack/tail mesh needs an extra instance attribute. The leg shader is unchanged.
    cartWoodHorseMat.defines = { ...cartWoodHorseMat.defines, VOXEL_DRAFT_ACCENTS: 1 };
    cartWoodHorseMat.defaultAttributeValues.aDraftAccent = [0, 0, 0, 0];
    convoyLayer.cartHorseLegsAMesh = makeInst(cartBundle.horseLegsA, legMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartHorseLegsBMesh = makeInst(cartBundle.horseLegsB, legMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartCargoGrainMesh = makeInst(cartBundle.cargoGrain, cartCargoMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartBoxesMesh = makeInst(buildCargoCrate(), cartCargoMat, MAX_CONVOYS_PER_MODE * CART_BOX_LIMIT, 6, true);
    convoyLayer.cartCargoMatMesh = makeInst(cartBundle.cargoMaterials, cartCargoMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartCargoAmmoMesh = makeInst(cartBundle.cargoAmmo, cartCargoMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartCargoTradeMesh = makeInst(cartBundle.cargoTrade, cartCargoMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.cartCargoRefugeeMesh = makeInst(cartBundle.cargoRefugee, cartCargoMat, MAX_CONVOYS_PER_MODE, 6);

    // 2. 铁路补给专列（由 ArtAssetRegistry 解析）
    const locoBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.LOCOMOTIVE);
    const locoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.44, metalness: 0.46, flatShading: true });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x262e38, roughness: 0.56, metalness: 0.52, flatShading: true });
    const lampMat = new THREE.MeshStandardMaterial({
        color: 0xfde68a,
        emissive: 0xd97706,
        emissiveIntensity: 0.58,
        roughness: 0.28,
        metalness: 0.55,
        flatShading: true,
    });
    convoyLayer.trainMesh = makeInst(locoBundle.primary, locoMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.trainTrimMesh = makeInst(locoBundle.secondary, ironMat, MAX_CONVOYS_PER_MODE, 6);
    convoyLayer.trainAccentMesh = makeInst(locoBundle.accent, lampMat, MAX_CONVOYS_PER_MODE, 6);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.LOCOMOTIVE, locoBundle, ironMat, makeInst, MAX_CONVOYS_PER_MODE, 6);

    const wagonBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.CARGO_WAGON);
    wagonBundle.accent?.dispose?.();
    const wagonMat = new THREE.MeshStandardMaterial({ color: 0xdfd0a8, roughness: 0.80, metalness: 0.08, flatShading: true });
    const wagonTrimMat = new THREE.MeshStandardMaterial({ color: 0x2a333f, roughness: 0.58, metalness: 0.48, flatShading: true });
    convoyLayer.wagonMesh = makeInst(wagonBundle.primary, wagonMat, MAX_TRAIN_WAGONS, 6);
    convoyLayer.wagonTrimMesh = makeInst(wagonBundle.secondary, wagonTrimMat, MAX_TRAIN_WAGONS, 6);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.CARGO_WAGON, wagonBundle, wagonTrimMat, makeInst, MAX_TRAIN_WAGONS, 6);

    // 3. 高空空运重型四发运输机（由 ArtAssetRegistry 解析）
    const planeBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.CARGO_PLANE);
    const planeMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.14,
        roughness: 0.34,
        metalness: 0.46,
        flatShading: true,
    });
    const planeTrimMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.44,
        metalness: 0.62,
        flatShading: true,
    });
    const planeAccentMat = new THREE.MeshStandardMaterial({
        color: 0xfde68a,
        emissive: 0xb45309,
        emissiveIntensity: 0.38,
        roughness: 0.28,
        metalness: 0.52,
        flatShading: true,
    });
    convoyLayer.planeMesh = makeInst(planeBundle.primary, planeMat, MAX_CONVOYS_PER_MODE, 9);
    convoyLayer.planeTrimMesh = makeInst(planeBundle.secondary, planeTrimMat, MAX_CONVOYS_PER_MODE, 9);
    convoyLayer.planeAccentMesh = makeInst(planeBundle.accent, planeAccentMat, MAX_CONVOYS_PER_MODE, 9);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.CARGO_PLANE, planeBundle, planeTrimMat, makeInst, MAX_CONVOYS_PER_MODE, 9);

    const shadowGeo = createAircraftShadowGeometry();
    const shadowMat = new THREE.MeshBasicMaterial({
        color: 0x09111f,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
    });
    convoyLayer.planeShadowMesh = makeInst(shadowGeo, shadowMat, MAX_CONVOYS_PER_MODE + MAX_AIR_SORTIES, 5);

    // 4. 机场起飞攻击无人机 / 硅基隐身飞翼 UCAV（由 ArtAssetRegistry 解析）
    const droneBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.STRIKE_DRONE);
    const droneMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.36,
        metalness: 0.52,
        flatShading: true,
    });
    const droneTrimMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.48,
        metalness: 0.64,
        flatShading: true,
    });
    const droneAccentMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
    });
    convoyLayer.droneMesh = makeInst(droneBundle.primary, droneMat, MAX_AIR_SORTIES, 9);
    convoyLayer.droneTrimMesh = makeInst(droneBundle.secondary, droneTrimMat, MAX_AIR_SORTIES, 9);
    convoyLayer.droneAccentMesh = makeInst(droneBundle.accent, droneAccentMat, MAX_AIR_SORTIES, 10);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.STRIKE_DRONE, droneBundle, droneTrimMat, makeInst, MAX_AIR_SORTIES, 9);

    // 4b. 实体空投补给物资箱 + 张开降落伞伞盖与伞绳 + 落地微光菱形信号信标（由 ArtAssetRegistry 解耦解析！）
    const crateBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.AIRDROP_CRATE);
    const crateMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.72,
        metalness: 0.16,
        flatShading: true,
    });
    const chuteMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.84,
        metalness: 0.04,
        side: THREE.DoubleSide,
        flatShading: true,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
    });
    convoyLayer.supplyCrateMesh = makeInst(crateBundle.crate, crateMat, MAX_SUPPLY_CRATES, 8);
    convoyLayer.supplyChuteMesh = makeInst(crateBundle.parachute, chuteMat, MAX_SUPPLY_CRATES + MAX_PARATROOPER_DROPS, 9);
    convoyLayer.supplyBeaconMesh = makeInst(crateBundle.beacon, beaconMat, MAX_SUPPLY_CRATES, 10);

    // 4b-2. 空降兵 3D 伞降士兵实体（复用 ArtAssetRegistry 标准步兵模型悬挂于张开的降落伞之下，高空垂腿轻晃+双手拉伞绳！）
    const paraBundle = convoyLayer.assetRegistry.acquireGeometryBundle(UNIT_ASSET_IDS.RIFLEMAN_MODERN);
    convoyLayer._paraAnimAttr = createAnimStateAttribute(MAX_PARATROOPER_DROPS);
    attachAnimStateAttribute(paraBundle.hull, convoyLayer._paraAnimAttr);
    attachAnimStateAttribute(paraBundle.accent, convoyLayer._paraAnimAttr);
    attachAnimStateAttribute(paraBundle.dark, convoyLayer._paraAnimAttr);
    const paraHullMat = applyLimbRigShader(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.14, flatShading: true }), limbTimeUniform);
    const paraAccentMat = applyLimbRigShader(new THREE.MeshStandardMaterial({ color: 0xf4cfa8, roughness: 0.56, metalness: 0.12, flatShading: true }), limbTimeUniform);
    const paraDarkMat = applyLimbRigShader(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78, metalness: 0.24, flatShading: true }), limbTimeUniform);
    convoyLayer.paratrooperHullMesh = makeInst(paraBundle.hull, paraHullMat, MAX_PARATROOPER_DROPS, 9);
    convoyLayer.paratrooperAccentMesh = makeInst(paraBundle.accent, paraAccentMat, MAX_PARATROOPER_DROPS, 9);
    convoyLayer.paratrooperDarkMesh = makeInst(paraBundle.dark, paraDarkMat, MAX_PARATROOPER_DROPS, 9);

    // 4c. 跨岛渡海轮渡船队（Era 0-1 原始木帆独木渡船 + Era 2-4 现代滚装运输渡轮，严格经 ArtAssetRegistry 解耦！）
    const woodFerryBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.WOODEN_FERRY);
    const woodFerryPrimaryMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.70, metalness: 0.08, flatShading: true });
    const woodFerryHullMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.80,
        metalness: 0.08,
        flatShading: true,
    });
    const woodFerryAccentMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xb45309,
        emissiveIntensity: 0.42,
        roughness: 0.34,
        metalness: 0.35,
        flatShading: true,
    });
    convoyLayer.woodenFerryMesh = makeInst(woodFerryBundle.primary, woodFerryPrimaryMat, MAX_CONVOYS_PER_MODE, 7);
    convoyLayer.woodenFerryTrimMesh = makeInst(woodFerryBundle.secondary, woodFerryHullMat, MAX_CONVOYS_PER_MODE, 7);
    convoyLayer.woodenFerryAccentMesh = makeInst(woodFerryBundle.accent, woodFerryAccentMat, MAX_CONVOYS_PER_MODE, 7);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.WOODEN_FERRY, woodFerryBundle, woodFerryHullMat, makeInst, MAX_CONVOYS_PER_MODE, 7);

    const modFerryBundle = convoyLayer.assetRegistry.acquireGeometryBundle(CONVOY_ASSET_IDS.MODERN_FERRY);
    const modFerryPrimaryMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.46, metalness: 0.38, flatShading: true });
    const modFerryHullMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.50,
        metalness: 0.36,
        flatShading: true,
    });
    const modFerryAccentMat = new THREE.MeshStandardMaterial({
        color: 0xfde68a,
        emissive: 0x0284c7,
        emissiveIntensity: 0.45,
        roughness: 0.28,
        metalness: 0.50,
        flatShading: true,
    });
    convoyLayer.modernFerryMesh = makeInst(modFerryBundle.primary, modFerryPrimaryMat, MAX_CONVOYS_PER_MODE, 7);
    convoyLayer.modernFerryTrimMesh = makeInst(modFerryBundle.secondary, modFerryHullMat, MAX_CONVOYS_PER_MODE, 7);
    convoyLayer.modernFerryAccentMesh = makeInst(modFerryBundle.accent, modFerryAccentMat, MAX_CONVOYS_PER_MODE, 7);
    initConvoyParts(convoyLayer, CONVOY_ASSET_IDS.MODERN_FERRY, modFerryBundle, modFerryPrimaryMat, makeInst, MAX_CONVOYS_PER_MODE, 7);
    convoyLayer.passengerRampMesh = makeInst(new THREE.BoxGeometry().translate(0, -0.5, 0),
        new THREE.MeshStandardMaterial({ roughness: 0.82 }), MAX_CONVOYS_PER_MODE * 2, 7);

    // 轮渡船尾 V 字形菱形白色浪花尾迹（纯低模棱面，绝无平面圆环！）
    const wakeGeo = new THREE.OctahedronGeometry(0.11, 0);
    wakeGeo.scale(0.85, 0.14, 1.55);
    const wakeMat = new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.64,
        depthWrite: false,
    });
    convoyLayer.waterWakeMesh = makeInst(wakeGeo, wakeMat, MAX_WATER_WAKES, 6);

    // 5. 连续焊接 3D 贴地铁路系统（碎石梯形路基 + 无缝双轨钢轨 + 贴坡枕木 + 未完工施工勘测路床标桩！）
    // 严格仅从持久化 sim.railCorridors 渲染，绝不由发车临时拼凑，且仅在铺轨进度变更时重建零帧开销！
    convoyLayer._lastRailGeoSig = '';
    convoyLayer.renderedRailTrackSegments = 0;
    convoyLayer.renderedRailSurveySegments = 0;
    const railBallastMat = new THREE.MeshStandardMaterial({
        color: 0x6b645b,
        roughness: 0.94,
        metalness: 0.04,
        flatShading: true,
    });
    const railSteelMat = new THREE.MeshStandardMaterial({
        color: 0xb4c2d0,
        roughness: 0.26,
        metalness: 0.82,
        flatShading: true,
    });
    const railSleeperMat = new THREE.MeshStandardMaterial({
        color: 0x452d1c,
        roughness: 0.88,
        metalness: 0.06,
        flatShading: true,
    });
    const railSurveyMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.05,
        transparent: true,
        opacity: 0.88,
        flatShading: true,
    });
    convoyLayer.railBallastMesh = new THREE.Mesh(new THREE.BufferGeometry(), railBallastMat);
    convoyLayer.railSteelMesh = new THREE.Mesh(new THREE.BufferGeometry(), railSteelMat);
    convoyLayer.railSleeperMesh = new THREE.Mesh(new THREE.BufferGeometry(), railSleeperMat);
    convoyLayer.railSurveyMesh = new THREE.Mesh(new THREE.BufferGeometry(), railSurveyMat);
    [convoyLayer.railBallastMesh, convoyLayer.railSteelMesh, convoyLayer.railSleeperMesh, convoyLayer.railSurveyMesh].forEach((m, idx) => {
        m.frustumCulled = false;
        m.renderOrder = 4 + idx * 0.1;
        m.visible = false;
    });

    const contrailGeo = new THREE.DodecahedronGeometry(0.068, 0);
    const contrailMat = new THREE.MeshBasicMaterial({
        color: 0xf8fafc,
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
    });
    convoyLayer.planeContrailMesh = makeInst(contrailGeo, contrailMat, MAX_AIR_CONTRAILS, 8);

    const dustGeo = new THREE.DodecahedronGeometry(0.064, 0);
    const dustMat = new THREE.MeshBasicMaterial({
        color: 0xdccbb0,
        transparent: true,
        opacity: 0.40,
        depthWrite: false,
    });
    convoyLayer.roadDustMesh = makeInst(dustGeo, dustMat, MAX_GROUND_PUFFS, 6);

    const steamGeo = new THREE.DodecahedronGeometry(0.072, 0);
    const steamMat = new THREE.MeshBasicMaterial({
        color: 0xf1f5f9,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
    });
    convoyLayer.trainSteamMesh = makeInst(steamGeo, steamMat, MAX_GROUND_PUFFS, 7);

    convoyLayer.group.add(
        convoyLayer.railBallastMesh,
        convoyLayer.railSleeperMesh,
        convoyLayer.railSteelMesh,
        convoyLayer.railSurveyMesh,
        convoyLayer.truckMesh,
        convoyLayer.truckTrimMesh,
        convoyLayer.truckAccentMesh,
        ...(convoyLayer.truckGateMesh ? [convoyLayer.truckGateMesh] : []),
        convoyLayer.truckCargoMesh,
        convoyLayer.cartMesh,
        convoyLayer.cartTrimMesh,
        convoyLayer.cartAccentMesh,
        convoyLayer.cartHorseLegsAMesh,
        convoyLayer.cartHorseLegsBMesh,
        convoyLayer.cartCargoGrainMesh,
        convoyLayer.cartBoxesMesh,
        convoyLayer.cartCargoMatMesh,
        convoyLayer.cartCargoAmmoMesh,
        convoyLayer.cartCargoTradeMesh,
        convoyLayer.cartCargoRefugeeMesh,
        convoyLayer.trainMesh,
        convoyLayer.trainTrimMesh,
        convoyLayer.trainAccentMesh,
        convoyLayer.wagonMesh,
        convoyLayer.wagonTrimMesh,
        convoyLayer.planeShadowMesh,
        convoyLayer.planeMesh,
        convoyLayer.planeTrimMesh,
        convoyLayer.planeAccentMesh,
        convoyLayer.droneMesh,
        convoyLayer.droneTrimMesh,
        convoyLayer.droneAccentMesh,
        convoyLayer.supplyCrateMesh,
        convoyLayer.supplyChuteMesh,
        convoyLayer.supplyBeaconMesh,
        convoyLayer.paratrooperHullMesh,
        convoyLayer.paratrooperAccentMesh,
        convoyLayer.paratrooperDarkMesh,
        convoyLayer.woodenFerryMesh,
        convoyLayer.woodenFerryTrimMesh,
        convoyLayer.woodenFerryAccentMesh,
        convoyLayer.modernFerryMesh,
        convoyLayer.modernFerryTrimMesh,
        convoyLayer.modernFerryAccentMesh,
        convoyLayer.passengerRampMesh,
        convoyLayer.waterWakeMesh,
        convoyLayer.planeContrailMesh,
        convoyLayer.roadDustMesh,
        convoyLayer.trainSteamMesh,
    );
}
