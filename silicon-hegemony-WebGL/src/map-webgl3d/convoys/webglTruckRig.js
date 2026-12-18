import * as THREE from 'three';
import { ROAD_LOADING, ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { ROAD_TRUCK_AXLE_DISTANCE } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { lerpAngle } from '../units/voxelUnitMatrices.js';
import { LIMB_IDS } from '../../assets/rig/rigConstants.js';

const backGate = new THREE.Matrix4();
const pivot = new THREE.Matrix4();
const gateResult = new THREE.Matrix4();
const { axleZ, radius, halfTrack } = ROAD_WHEELS.truck;
const tandemSplit = (axleZ[1] + axleZ[2]) / 2;

export function refreshFreightFinish(mesh) {
    const colors = mesh.geometry.hasAttribute('color');
    mesh.material.vertexColors = colors;
    mesh.material.color.setHex(colors ? 0xffffff : 0x58636c);
    mesh.material.needsUpdate = true;
}

export function writeTruckCargoGate(layer, index, truckMatrix, convoy, alpha) {
    if (!layer.truckGateMesh) return;
    const ramp = convoy.passengerTransfer?.ramp;
    const end = ramp?.deployment ?? convoy.gateProgress ?? 0;
    const start = ramp?.prevDeployment ?? convoy.prevGateProgress ?? end;
    const progress = start + (end - start) * alpha;
    const open = progress * progress * (3 - 2 * progress);
    const { hingeY, hingeZ } = ROAD_LOADING.tailgate;
    backGate.makeTranslation(0, hingeY, hingeZ)
        .multiply(pivot.makeRotationX(-open * Math.PI / 2)).multiply(pivot.makeTranslation(0, -hingeY, -hingeZ));
    layer.truckGateMesh.setMatrixAt(index, gateResult.multiplyMatrices(truckMatrix, backGate));
}

export function bindTruckRigGeometry(geometry, attribute) {
    const positions = geometry.getAttribute('position');
    const pivots = new Float32Array(positions.count * 4);
    const tagged = geometry.getAttribute('aLimbMeta');
    const anchors = geometry.getAttribute('aLimbPivot');
    for (let i = 0; i < positions.count; i += 1) {
        if (tagged && anchors) {
            if (tagged.getX(i) === LIMB_IDS.ROAD_WHEEL) {
                pivots[i * 4] = anchors.getX(i);
                pivots[i * 4 + 1] = anchors.getY(i);
                pivots[i * 4 + 2] = anchors.getZ(i);
                pivots[i * 4 + 3] = tagged.getZ(i) ? 2 : 1;
            }
            continue;
        }
        // Legacy external meshes can predate the authored wheel anchors.
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        if (Math.abs(x) < 0.131 || y > 0.1301 || y < -0.0001) continue;
        pivots[i * 4] = Math.sign(x) * halfTrack;
        pivots[i * 4 + 1] = radius;
        pivots[i * 4 + 2] = z > 0.19 ? axleZ[0] : (z < tandemSplit ? axleZ[2] : axleZ[1]);
        pivots[i * 4 + 3] = z > 0.19 ? 2 : 1;
    }
    geometry.setAttribute('aWheelPivot', new THREE.BufferAttribute(pivots, 4));
    geometry.setAttribute('aTruckMotion', attribute);
    if (attribute.axles) geometry.setAttribute('aAxleAngles', attribute.axles);
    if (attribute.frontMiddle) geometry.setAttribute('aFrontMiddleTravel', attribute.frontMiddle);
    if (attribute.rear) geometry.setAttribute('aRearTravel', attribute.rear);
}

export function initVehicleWheelRig(mesh, bind = bindTruckRigGeometry) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 2), 2);
    attribute.setUsage(THREE.DynamicDrawUsage);
    const truck = bind === bindTruckRigGeometry;
    if (truck) {
        for (const [key, size] of [['axles', 4], ['frontMiddle', 4], ['rear', 2]]) {
            attribute[key] = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * size), size);
            attribute[key].setUsage(THREE.DynamicDrawUsage);
        }
    }
    bind(mesh.geometry, attribute);
    mesh.material.customProgramCacheKey = () => truck ? 'truck-six-contact-suspension' : 'vehicle-wheel-steering-and-roll';
    mesh.material.onBeforeCompile = (shader) => {
        shader.vertexShader = /* glsl */ `
            attribute vec4 aWheelPivot;
            attribute vec2 aTruckMotion;
            ${truck ? `attribute vec4 aAxleAngles;
            attribute vec4 aFrontMiddleTravel;
            attribute vec2 aRearTravel;
            float truckLift() {
                if (aWheelPivot.w < 0.5) return 0.0;
                vec2 delta = aWheelPivot.w > 1.5 ? aFrontMiddleTravel.xy
                    : (aWheelPivot.z < ${tandemSplit} ? aRearTravel : aFrontMiddleTravel.zw);
                return aWheelPivot.x < 0.0 ? delta.x : delta.y;
            }` : ''}
            vec3 truckWheelRotation(vec3 point) {
                if (aWheelPivot.w < 0.5) return point;
                float spin = aTruckMotion.x;
                ${truck ? `vec2 axle = aWheelPivot.w > 1.5 ? aAxleAngles.zw : aAxleAngles.xy;
                spin = aWheelPivot.x < 0.0 ? axle.x : axle.y;` : ''}
                float turn = tan(aTruckMotion.y);
                float steer = aWheelPivot.w > 1.5
                    ? atan(turn, max(0.1, 1.0 - turn * aWheelPivot.x / ${ROAD_TRUCK_AXLE_DISTANCE}))
                    : 0.0;
                float c = cos(spin), s = sin(spin);
                point.yz = vec2(c * point.y - s * point.z, s * point.y + c * point.z);
                c = cos(steer);
                s = sin(steer);
                point.xz = vec2(c * point.x + s * point.z, c * point.z - s * point.x);
                return point;
            }
        ` + shader.vertexShader
            .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = truckWheelRotation(objectNormal);')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = aWheelPivot.xyz + truckWheelRotation(transformed - aWheelPivot.xyz);'
                + (truck ? '\ntransformed.y += truckLift();' : ''));
    };
    return attribute;
}

export function initPartWheelRig(mesh) {
    const geometry = mesh.geometry;
    if (!(geometry.userData.wheelRadius > 0) || !geometry.getAttribute('aWheelPivot')) return;
    mesh.userData.wheels = initVehicleWheelRig(mesh, (geo, attr) => geo.setAttribute('aTruckMotion', attr));
}

export function writeTruckMotion(attribute, index, convoy, alpha, travel) {
    const angle = convoy.wheelAngle ?? 0;
    const steer = convoy.steerAngle ?? 0;
    const previousSteer = convoy.prevSteerAngle ?? steer;
    attribute.setXY(index, lerpAngle(convoy.prevWheelAngle ?? angle, angle, alpha),
        previousSteer + (steer - previousSteer) * alpha);
    if (!attribute.axles) return;
    attribute.frontMiddle.setXYZW(index, travel?.[0] ?? 0, travel?.[1] ?? 0, travel?.[2] ?? 0, travel?.[3] ?? 0);
    attribute.rear.setXY(index, travel?.[4] ?? 0, travel?.[5] ?? 0);
    for (let i = 0; i < 4; i++) {
        const current = convoy.axleAngles?.[i] ?? angle;
        const previous = convoy.prevAxleAngles?.[i] ?? convoy.prevWheelAngle ?? current;
        attribute.axles.array[index * 4 + i] = lerpAngle(previous, current, alpha);
    }
}
