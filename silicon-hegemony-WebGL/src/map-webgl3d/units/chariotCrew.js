import { chariotDeck, CHARIOT_DECKS } from '@silicon-hegemony/core/game/battlefield/logistics/chariotDeck.js';
import { deckGrips, deckSole, deckStance } from '../../assets/animation/chariotBoarding.js';
import { sampleHandPositions } from './unitCarriedCargo.js';
import { writeMountedReins } from './mountedReins.js';
import { Matrix4, Vector3 } from 'three';
import { WORLD_UNITS_PER_METRE as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { positionRider } from './openSeatPose.js';

const car = new Matrix4(), plane = new Matrix4(), inverse = new Matrix4(), scale = new Vector3();
const hands = [new Vector3(), new Vector3()], grips = [new Vector3(), new Vector3()];

export function ridesOpenDeck(sim, crew, member) {
    const vehicle = member?.equipment;
    return Boolean(member && chariotDeck(crew) && sim.alive[vehicle] && crew.uid === sim.unitUid[vehicle]
        && sim.unitEra[vehicle] === crew.era && sim.role[vehicle] === crew.role
        && crew.members[member.seat] === member && sim.alive[member.index] && member.uid === sim.unitUid[member.index]
        && sim.factionIdx[member.index] === crew.factionIdx);
}

// Render the original individuals in their own role/era buckets. Use the
// finished vehicle transform even when a crew index precedes its vehicle.
export function writeChariotCrew(layer, sim, cart, slot, vehicle, alpha, time, surface) {
    const crew = sim.equipmentCrews?.get(vehicle);
    cart.deckShooter ??= new Int16Array(cart.cfg.maxCount);
    cart.deckShooter[slot] = -1;
    const deck = CHARIOT_DECKS[cart.eraIndex];
    const { widthScale, heightScale, lengthScale, bodyCenterX, bodyCenterZ } = cart;
    car.fromArray(cart.hullMesh.instanceMatrix.array, slot * 16);
    inverse.copy(car).invert();
    plane.makeTranslation(bodyCenterX, 0, bodyCenterZ)
        .scale(scale.set(m / widthScale, m / heightScale, m / lengthScale)).premultiply(car);
    const yaw = Math.atan2(plane.elements[8], plane.elements[10]);
    // Unattended reins are looped over the rail.
    for (let side = 0; side < 2; side++) {
        grips[side].set(-deck.stance + (side ? 0.15 : -0.15), deck.floor + 1.025, deck.rail).applyMatrix4(plane);
    }
    let count = 0;
    for (const member of crew?.members ?? []) {
        if (!member || (member.phase !== 'seated' && member.phase !== 'mounting' && member.phase !== 'dismounting')
            || !ridesOpenDeck(sim, crew, member)) continue;
        const i = member.index;
        if (sim.equipmentCrewByUnit.get(i) !== member || (member.phase === 'seated' && sim.embarkedFerryId[i] !== crew.cabinId)) continue;
        const bucket = layer.eraBuckets[sim.unitEra[i]]?.[sim.role[i]] ?? layer.ensureUnitEraBucket(sim.role[i], sim.unitEra[i]);
        if (!bucket || bucket.cursor >= bucket.cfg.maxCount) continue;
        const j = bucket.cursor++;
        const body = deckStance(deck, member, alpha, cart.animStateAttr.getX(slot), cart.animStateAttr.getY(slot), yaw);
        positionRider(layer, sim, bucket, j, deck, member, body, surface, plane, deckSole, deckGrips);
        if (!member.seat && body.settle > 0 && sampleHandPositions(bucket, j, time, hands[0], hands[1])) {
            grips[0].lerp(hands[0], body.settle);
            grips[1].lerp(hands[1], body.settle);
        }
        const color = cart.hullMesh.instanceColor.array;
        bucket.hullMesh.instanceColor.array.set(color.subarray(slot * 3, slot * 3 + 3), j * 3);
        bucket.liveCount = bucket.cursor;
        bucket.unitIndices[j] = i;
        bucket.unitUids[j] = member.uid;
        if (member.seat === 1 && member.phase === 'seated') {
            layer._unitBuckets[i] = bucket;
            layer._unitSlots[i] = j;
            cart.deckShooter[slot] = i;
        }
        count++;
    }
    if (cart.mount.rig.reins) {
        for (const grip of grips) grip.applyMatrix4(inverse);
        writeMountedReins(cart, slot, time, grips);
    }
    return count;
}
