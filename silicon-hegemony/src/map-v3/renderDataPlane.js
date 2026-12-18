import { collectChangedEntityIdsSince } from '@silicon-hegemony/core/engine/renderDeltaTracker.js';
import { resolveStrategicEntityCoverage } from '@silicon-hegemony/core/game/strategicCoverage.js';
import {
    ENTITY_ACTION_DEFINITIONS,
    ENTITY_FACING_OCTANTS,
    ENTITY_MOVEMENT_SAMPLE_LIMIT,
    ENTITY_POINT_LIMIT,
    ENTITY_SQUAD_MOTION_STYLE,
    LOCAL_DETAIL_BUILDING_TYPES,
    clamp,
    roundDebugNumber,
} from './mapV3Constants.js';
import { nextPowerOfTwo, syncMapV3SoAToDynamicBuffer } from './mapV3DynamicBuffer.js';
import { buildMapV3VisualEntityDescriptorSignature } from './mapV3EntityBuffers.js';
import {
    accumulateMapV3VisualEntitySummary,
    buildMapV3VisualEntitySamples,
    createEmptyMapV3EntityActionFrameSummary,
    createEmptyMapV3EntityAnimationSummary,
    createEmptyMapV3EntityGlyphSummary,
    createEmptyMapV3EntityPositionSourceCounts,
    createEmptyMapV3VisualEntitySummary,
    createMapV3EntityActionDescriptorIndex,
    createMapV3EntityLayerComposition,
    createMapV3MovingEntitySample,
    pushMapV3VisualEntitySampleCandidate,
    resolveEntityColor,
    resolveEntitySpread,
    resolveMapV3EntityActionCode,
    resolveMapV3EntityAnimPhase,
    resolveMapV3EntityFacingOctant,
    resolveMapV3EntityGlyphIndex,
    resolveMapV3EntityHpRatio,
    resolveMapV3EntityPosition,
    resolveMapV3EntityRgb,
    resolveMapV3EntitySquadMotion,
    resolveMapV3EntityStateCode,
    resolveMapV3EntityWalkIntensity,
    selectMapV3VisualEntitySamples,
} from './mapV3EntityHelpers.js';

const CAT_UNKNOWN = 0;
const CAT_UNIT = 1;
const CAT_VEHICLE = 2;
const CAT_BUILDING = 3;

const POS_EXPLICIT = 1;
const POS_TERRITORY = 2;
const POS_INVALID = 3;

function resolveCategoryCode(category) {
    if (category === 'unit') return CAT_UNIT;
    if (category === 'vehicle') return CAT_VEHICLE;
    if (category === 'building') return CAT_BUILDING;
    return CAT_UNKNOWN;
}

function resolvePosSourceCode(source) {
    if (source === 'explicitPosition') return POS_EXPLICIT;
    if (source === 'territoryFallback') return POS_TERRITORY;
    return POS_INVALID;
}

function resolveEntityPlaneZ(glyphIndex, stateCode) {
    if (stateCode >= 1 && stateCode < 5) return 0.037;
    if (glyphIndex >= 5.5) return 0.028;
    if (glyphIndex >= 1.5) return 0.034;
    return 0.031;
}

function buildFactionColorSig(factions = {}) {
    let sig = '';
    for (const id in factions) {
        if (!Object.prototype.hasOwnProperty.call(factions, id)) continue;
        sig += `${id}:${factions[id]?.color || ''}|`;
    }
    return sig;
}

function buildActionDescriptorsSignature(actionDescriptors = [], simulationTimeMs = null) {
    if (!Array.isArray(actionDescriptors) || actionDescriptors.length === 0) return '';
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    let sig = '';
    for (let i = 0; i < actionDescriptors.length; i += 1) {
        const d = actionDescriptors[i];
        const expired = nowMs !== null && Number.isFinite(d?.actionUntilMs) && d.actionUntilMs < nowMs;
        if (expired) continue;
        sig += `${d?.id || ''}:${d?.actorEntityId || ''}:${d?.actionCode ?? ''}|`;
    }
    return sig;
}

const WALK_TIER_VALUES = [1.0, 0.88, 0.72, 0.4, 0.22, 0.12];

function resolveWalkTierIndex(walk) {
    if (walk >= 0.99) return 0;
    if (walk >= 0.85) return 1;
    if (walk >= 0.70) return 2;
    if (walk >= 0.38) return 3;
    if (walk >= 0.20) return 4;
    if (walk >= 0.10) return 5;
    return -1;
}

/**
 * Phase 3 SoA 增量渲染数据平面。
 * 维护固定槽位 typed arrays 与增量派生索引（coverageEntityIds / localDetailBuildingIds），
 * 使正常仿真 tick 只重写变更的实体槽位，避免 1.8 万实体的全量重排与 Buffer 重建。
 */
export class MapV3RenderDataPlane {
    constructor(initialCapacity = 1024) {
        this.capacity = 0;
        this.liveCount = 0;
        this.visualCount = 0;
        this.slotIds = [];
        this.idToSlot = new Map();

        this.hasInitialized = false;
        this.lastEntityRevision = null;
        this.lastMissionRevision = null;
        this.lastEntitiesRef = null;
        this.lastFactionsSig = '';
        this.lastMapMode = '';
        this.lastActionSig = '';
        this.lastVisualSig = '';
        this.lastActionEntityMap = new Map();

        this.coverageEntityIds = new Set();
        this.localDetailBuildingIds = new Set();
        this.activeSampleIds = new Set();
        this.coverageVersion = 0;
        this.localDetailBuildingVersion = 0;

        this.glyphSummary = createEmptyMapV3EntityGlyphSummary();
        this.animationSummary = createEmptyMapV3EntityAnimationSummary();
        this.actionFrameSummary = createEmptyMapV3EntityActionFrameSummary();
        this.positionSourceCounts = createEmptyMapV3EntityPositionSourceCounts();
        this.squadActiveCount = 0;
        this.squadWalkSum = 0;
        this.squadMovingFormations = 0;
        this.squadLastOffset = null;
        this.walkTierCounts = [0, 0, 0, 0, 0, 0];

        this.visualEntitySummary = createEmptyMapV3VisualEntitySummary();
        this.visualEntitySamples = [];
        this.movingEntitySamples = [];

        this.allocateCapacity(initialCapacity);
    }

    allocateCapacity(requiredCapacity) {
        const nextCapacity = Math.max(256, nextPowerOfTwo(requiredCapacity));
        if (nextCapacity <= this.capacity) {
            return false;
        }
        const prevCount = this.liveCount + this.visualCount;
        const growF32 = (oldArr, stride = 1) => {
            const nextArr = new Float32Array(nextCapacity * stride);
            if (oldArr && prevCount > 0) {
                nextArr.set(oldArr.subarray(0, prevCount * stride));
            }
            return nextArr;
        };
        const growU8 = (oldArr) => {
            const nextArr = new Uint8Array(nextCapacity);
            if (oldArr && prevCount > 0) {
                nextArr.set(oldArr.subarray(0, prevCount));
            }
            return nextArr;
        };

        this.positions = growF32(this.positions, 3);
        this.colors = growF32(this.colors, 3);
        this.actionCodes = growF32(this.actionCodes, 1);
        this.animPhases = growF32(this.animPhases, 1);
        this.facingOctants = growF32(this.facingOctants, 1);
        this.glyphIndexes = growF32(this.glyphIndexes, 1);
        this.hpRatios = growF32(this.hpRatios, 1);
        this.squadOffsets = growF32(this.squadOffsets, 1);
        this.stateCodes = growF32(this.stateCodes, 1);
        this.walkIntensities = growF32(this.walkIntensities, 1);

        // 每槽位的紧凑摘要增量记录（用于 O(1) 撤销与重算摘要，零对象分配）
        this.recCategory = growU8(this.recCategory);
        this.recStateFlags = growU8(this.recStateFlags); // bit0:attack, 1:construct, 2:disabled, 3:moving, 4:mission, 5:damaged, 6:lowHp
        this.recActionCode = growU8(this.recActionCode);
        this.recFacing = growU8(this.recFacing);
        this.recPosSource = growU8(this.recPosSource);
        this.recWalkIntensity = growF32(this.recWalkIntensity, 1);
        this.recFormationFlag = growU8(this.recFormationFlag);

        this.scalarMap = {
            actionCode: this.actionCodes,
            animPhase: this.animPhases,
            facingOctant: this.facingOctants,
            glyphIndex: this.glyphIndexes,
            hpRatio: this.hpRatios,
            squadOffset: this.squadOffsets,
            stateCode: this.stateCodes,
            walkIntensity: this.walkIntensities,
        };
        this.capacity = nextCapacity;
        return true;
    }

    undoSlotSummary(slot) {
        const cat = this.recCategory[slot];
        const flags = this.recStateFlags[slot];
        const actionCode = this.recActionCode[slot];
        const facing = this.recFacing[slot];
        const posSource = this.recPosSource[slot];
        const walk = this.recWalkIntensity[slot];
        const stateCode = this.stateCodes[slot];

        this.glyphSummary.total = Math.max(0, this.glyphSummary.total - 1);
        if (cat === CAT_UNIT) this.glyphSummary.units -= 1;
        else if (cat === CAT_VEHICLE) this.glyphSummary.vehicles -= 1;
        else if (cat === CAT_BUILDING) this.glyphSummary.buildings -= 1;
        else this.glyphSummary.unknown -= 1;

        if (flags & 1) this.glyphSummary.attacking -= 1;
        if (flags & 2) this.glyphSummary.constructing -= 1;
        if (flags & 4) this.glyphSummary.disabled -= 1;
        if (flags & 8) this.glyphSummary.moving -= 1;
        if (flags & 16) this.glyphSummary.withMission -= 1;
        if (flags & 32) this.glyphSummary.damaged -= 1;
        if (flags & 64) this.glyphSummary.lowHp -= 1;

        this.actionFrameSummary.total = Math.max(0, this.actionFrameSummary.total - 1);
        const actionKey = ENTITY_ACTION_DEFINITIONS[actionCode]?.key || ENTITY_ACTION_DEFINITIONS[0].key;
        this.actionFrameSummary.actionCounts[actionKey] -= 1;
        const dirKey = ENTITY_FACING_OCTANTS[facing]?.key || ENTITY_FACING_OCTANTS[0].key;
        this.actionFrameSummary.directionCounts[dirKey] -= 1;

        if (posSource === POS_EXPLICIT) this.positionSourceCounts.explicitPosition -= 1;
        else if (posSource === POS_TERRITORY) this.positionSourceCounts.territoryFallback -= 1;
        else if (posSource === POS_INVALID) this.positionSourceCounts.invalid -= 1;

        if (cat === CAT_UNIT || cat === CAT_VEHICLE) {
            this.animationSummary.active -= 1;
            if (stateCode === 3) this.animationSummary.attacking -= 1;
            if (stateCode === 2) this.animationSummary.moving -= 1;
            if (walk > 0.2) this.animationSummary.walking -= 1;
            else this.animationSummary.breathing -= 1;

            this.squadActiveCount -= 1;
            this.squadWalkSum = Math.max(0, this.squadWalkSum - clamp(walk, 0, 1));
            const oldTier = resolveWalkTierIndex(walk);
            if (oldTier >= 0) this.walkTierCounts[oldTier] = Math.max(0, this.walkTierCounts[oldTier] - 1);
            if (this.recFormationFlag[slot]) this.squadMovingFormations -= 1;
        }
    }

    applySlotSummary(slot, { actionCode, cat, facing, flags, hasFormation, posSourceCode, stateCode, walk }) {
        this.recCategory[slot] = cat;
        this.recStateFlags[slot] = flags;
        this.recActionCode[slot] = actionCode;
        this.recFacing[slot] = facing;
        this.recPosSource[slot] = posSourceCode;
        this.recWalkIntensity[slot] = walk;
        this.recFormationFlag[slot] = hasFormation ? 1 : 0;

        this.glyphSummary.total += 1;
        if (cat === CAT_UNIT) this.glyphSummary.units += 1;
        else if (cat === CAT_VEHICLE) this.glyphSummary.vehicles += 1;
        else if (cat === CAT_BUILDING) this.glyphSummary.buildings += 1;
        else this.glyphSummary.unknown += 1;

        if (flags & 1) this.glyphSummary.attacking += 1;
        if (flags & 2) this.glyphSummary.constructing += 1;
        if (flags & 4) this.glyphSummary.disabled += 1;
        if (flags & 8) this.glyphSummary.moving += 1;
        if (flags & 16) this.glyphSummary.withMission += 1;
        if (flags & 32) this.glyphSummary.damaged += 1;
        if (flags & 64) this.glyphSummary.lowHp += 1;

        this.actionFrameSummary.total += 1;
        const actionKey = ENTITY_ACTION_DEFINITIONS[actionCode]?.key || ENTITY_ACTION_DEFINITIONS[0].key;
        this.actionFrameSummary.actionCounts[actionKey] += 1;
        const dirKey = ENTITY_FACING_OCTANTS[facing]?.key || ENTITY_FACING_OCTANTS[0].key;
        this.actionFrameSummary.directionCounts[dirKey] += 1;

        if (posSourceCode === POS_EXPLICIT) this.positionSourceCounts.explicitPosition += 1;
        else if (posSourceCode === POS_TERRITORY) this.positionSourceCounts.territoryFallback += 1;
        else this.positionSourceCounts.invalid += 1;

        if (cat === CAT_UNIT || cat === CAT_VEHICLE) {
            this.animationSummary.active += 1;
            if (stateCode === 3) this.animationSummary.attacking += 1;
            if (stateCode === 2) this.animationSummary.moving += 1;
            if (walk > 0.2) this.animationSummary.walking += 1;
            else this.animationSummary.breathing += 1;

            this.squadActiveCount += 1;
            this.squadWalkSum += clamp(walk, 0, 1);
            const newTier = resolveWalkTierIndex(walk);
            if (newTier >= 0) this.walkTierCounts[newTier] += 1;
            if (hasFormation) this.squadMovingFormations += 1;
            this.squadLastOffset = roundDebugNumber(this.squadOffsets[slot]);
        }
    }

    writeSlotData(slot, entity, { entityActionById, factions, mapMode, missionById, territories }) {
        const territory = territories[entity.territoryId];
        const { position, source } = resolveMapV3EntityPosition(entity, territory);
        const spread = resolveEntitySpread(0, entity.id);
        const mission = entity.missionId ? missionById[entity.missionId] : null;
        const actionDescriptor = entity.visualActionDescriptor || entityActionById.get(entity.id) || null;
        const actionCode = resolveMapV3EntityActionCode(entity, mission, actionDescriptor);
        const facing = resolveMapV3EntityFacingOctant(entity, position, territories, mission, actionDescriptor);
        const glyphIndex = resolveMapV3EntityGlyphIndex(entity);
        const hpRatio = resolveMapV3EntityHpRatio(entity);
        const stateCode = resolveMapV3EntityStateCode(entity);
        const walk = resolveMapV3EntityWalkIntensity(entity, actionDescriptor);
        const squadOffset = resolveMapV3EntitySquadMotion(entity, 0);

        this.positions[slot * 3] = position.x + spread.x;
        this.positions[slot * 3 + 1] = position.y + spread.y;
        this.positions[slot * 3 + 2] = entity.isVisualOnly ? 0.039 : resolveEntityPlaneZ(glyphIndex, stateCode);
        resolveMapV3EntityRgb(resolveEntityColor(entity, factions, mapMode), this.colors, slot * 3);
        this.actionCodes[slot] = actionCode;
        this.animPhases[slot] = resolveMapV3EntityAnimPhase(entity.id, 0);
        this.facingOctants[slot] = facing;
        this.glyphIndexes[slot] = glyphIndex;
        this.hpRatios[slot] = hpRatio;
        this.squadOffsets[slot] = squadOffset;
        this.stateCodes[slot] = stateCode;
        this.walkIntensities[slot] = walk;

        if (!entity.isVisualOnly) {
            const cat = resolveCategoryCode(entity.category);
            let flags = 0;
            if (entity.state === 'attacking') flags |= 1;
            if (entity.state === 'building') flags |= 2;
            if (entity.state === 'disabled') flags |= 4;
            if (entity.state === 'moving') flags |= 8;
            if (entity.missionId) flags |= 16;
            if (hpRatio < 1) flags |= 32;
            if (hpRatio > 0 && hpRatio <= 0.35) flags |= 64;

            const hasFormation = walk > 0.5 || Boolean(entity.missionId) || entity.state === 'moving';
            this.applySlotSummary(slot, {
                actionCode,
                cat,
                facing,
                flags,
                hasFormation,
                posSourceCode: resolvePosSourceCode(source),
                stateCode,
                walk,
            });

            if (entity.state !== 'disabled' && resolveStrategicEntityCoverage(entity).length > 0) {
                this.coverageEntityIds.add(entity.id);
                this.coverageVersion += 1;
            } else if (this.coverageEntityIds.delete(entity.id)) {
                this.coverageVersion += 1;
            }

            if (entity.category === 'building' && LOCAL_DETAIL_BUILDING_TYPES.has(entity.type)) {
                this.localDetailBuildingIds.add(entity.id);
                this.localDetailBuildingVersion += 1;
            } else if (this.localDetailBuildingIds.delete(entity.id)) {
                this.localDetailBuildingVersion += 1;
            }

            if (actionDescriptor || entity.missionId || entity.state === 'moving' || entity.state === 'attacking') {
                this.activeSampleIds.add(entity.id);
            } else {
                this.activeSampleIds.delete(entity.id);
            }
        }
        return { actionCode, actionDescriptor, facing, position, source, squadOffset };
    }

    copySlotRecord(fromSlot, toSlot) {
        this.positions.copyWithin(toSlot * 3, fromSlot * 3, fromSlot * 3 + 3);
        this.colors.copyWithin(toSlot * 3, fromSlot * 3, fromSlot * 3 + 3);
        this.actionCodes[toSlot] = this.actionCodes[fromSlot];
        this.animPhases[toSlot] = this.animPhases[fromSlot];
        this.facingOctants[toSlot] = this.facingOctants[fromSlot];
        this.glyphIndexes[toSlot] = this.glyphIndexes[fromSlot];
        this.hpRatios[toSlot] = this.hpRatios[fromSlot];
        this.squadOffsets[toSlot] = this.squadOffsets[fromSlot];
        this.stateCodes[toSlot] = this.stateCodes[fromSlot];
        this.walkIntensities[toSlot] = this.walkIntensities[fromSlot];

        this.recCategory[toSlot] = this.recCategory[fromSlot];
        this.recStateFlags[toSlot] = this.recStateFlags[fromSlot];
        this.recActionCode[toSlot] = this.recActionCode[fromSlot];
        this.recFacing[toSlot] = this.recFacing[fromSlot];
        this.recPosSource[toSlot] = this.recPosSource[fromSlot];
        this.recWalkIntensity[toSlot] = this.recWalkIntensity[fromSlot];
        this.recFormationFlag[toSlot] = this.recFormationFlag[fromSlot];
    }

    removeLiveSlot(entityId) {
        const slot = this.idToSlot.get(entityId);
        if (slot === undefined) {
            return false;
        }
        this.undoSlotSummary(slot);
        this.idToSlot.delete(entityId);
        if (this.coverageEntityIds.delete(entityId)) this.coverageVersion += 1;
        if (this.localDetailBuildingIds.delete(entityId)) this.localDetailBuildingVersion += 1;
        this.activeSampleIds.delete(entityId);

        const lastLiveSlot = this.liveCount - 1;
        if (slot !== lastLiveSlot) {
            const movedId = this.slotIds[lastLiveSlot];
            this.copySlotRecord(lastLiveSlot, slot);
            this.slotIds[slot] = movedId;
            this.idToSlot.set(movedId, slot);
        }
        this.liveCount = lastLiveSlot;
        this.slotIds.length = lastLiveSlot;
        return true;
    }

    upsertLiveEntity(entityId, entity, context) {
        const alive = Boolean(entity?.id && entity.state !== 'dead');
        const existingSlot = this.idToSlot.get(entityId);
        if (!alive) {
            return this.removeLiveSlot(entityId);
        }
        if (existingSlot !== undefined) {
            this.undoSlotSummary(existingSlot);
            this.writeSlotData(existingSlot, entity, context);
            return true;
        }
        if (this.liveCount >= ENTITY_POINT_LIMIT) {
            return false;
        }
        const targetSlot = this.liveCount;
        this.allocateCapacity(targetSlot + Math.max(8, this.visualCount) + 1);
        this.liveCount += 1;
        this.slotIds[targetSlot] = entityId;
        this.idToSlot.set(entityId, targetSlot);
        this.writeSlotData(targetSlot, entity, context);
        return true;
    }

    resetAll() {
        this.liveCount = 0;
        this.visualCount = 0;
        this.slotIds.length = 0;
        this.idToSlot.clear();
        this.coverageEntityIds.clear();
        this.localDetailBuildingIds.clear();
        this.activeSampleIds.clear();
        this.coverageVersion += 1;
        this.localDetailBuildingVersion += 1;
        this.glyphSummary = createEmptyMapV3EntityGlyphSummary();
        this.animationSummary = createEmptyMapV3EntityAnimationSummary();
        this.actionFrameSummary = createEmptyMapV3EntityActionFrameSummary();
        this.positionSourceCounts = createEmptyMapV3EntityPositionSourceCounts();
        this.squadActiveCount = 0;
        this.squadWalkSum = 0;
        this.squadMovingFormations = 0;
        this.squadLastOffset = null;
        this.walkTierCounts.fill(0);
    }

    refreshVisualTail(data, descriptors, context) {
        const visualEntities = buildMapV3VisualEntitySamples(
            descriptors?.visualEntityDescriptors,
            data?.simulationTimeMs,
        ).slice(0, Math.max(0, ENTITY_POINT_LIMIT - this.liveCount));

        this.visualCount = visualEntities.length;
        this.allocateCapacity(this.liveCount + this.visualCount + 1);

        const summary = createEmptyMapV3VisualEntitySummary();
        const sampleCandidates = [];
        for (let i = 0; i < visualEntities.length; i += 1) {
            const entity = visualEntities[i];
            const slot = this.liveCount + i;
            const info = this.writeSlotData(slot, entity, context);
            accumulateMapV3VisualEntitySummary(summary, entity);
            pushMapV3VisualEntitySampleCandidate(
                sampleCandidates,
                createMapV3MovingEntitySample(entity, info.position, info.source, {
                    actionCode: info.actionCode,
                    actionEventId: info.actionDescriptor?.eventId || null,
                    actionKind: info.actionDescriptor?.actionKind || null,
                    actionSource: info.actionDescriptor?.source || null,
                    actionUntilMs: info.actionDescriptor?.actionUntilMs ?? null,
                    facingOctant: info.facing,
                    squadMotion: info.squadOffset,
                }),
            );
        }
        this.visualEntitySummary = summary;
        this.visualEntitySamples = selectMapV3VisualEntitySamples(sampleCandidates);
    }

    buildMovingSamples(entitiesById, missionById, entityActionById, territories) {
        const samples = [];
        for (const entityId of this.activeSampleIds) {
            if (samples.length >= ENTITY_MOVEMENT_SAMPLE_LIMIT) break;
            const slot = this.idToSlot.get(entityId);
            const entity = entitiesById[entityId];
            if (slot === undefined || !entity) continue;
            const territory = territories[entity.territoryId];
            const { position, source } = resolveMapV3EntityPosition(entity, territory);
            const actionDescriptor = entityActionById.get(entityId) || null;
            samples.push(createMapV3MovingEntitySample(entity, position, source, {
                actionCode: this.actionCodes[slot],
                actionEventId: actionDescriptor?.eventId || null,
                actionKind: actionDescriptor?.actionKind || null,
                actionSource: actionDescriptor?.source || null,
                actionUntilMs: actionDescriptor?.actionUntilMs ?? null,
                facingOctant: this.facingOctants[slot],
                squadMotion: this.squadOffsets[slot],
            }));
        }
        if (samples.length < ENTITY_MOVEMENT_SAMPLE_LIMIT) {
            for (let i = 0; i < this.visualEntitySamples.length && samples.length < ENTITY_MOVEMENT_SAMPLE_LIMIT; i += 1) {
                samples.push(this.visualEntitySamples[i]);
            }
        }
        return samples;
    }

    readSquadMotionSummary() {
        let maxWalk = 0;
        for (let i = 0; i < WALK_TIER_VALUES.length; i += 1) {
            if (this.walkTierCounts[i] > 0) {
                maxWalk = WALK_TIER_VALUES[i];
                break;
            }
        }
        const avgWalk = this.squadActiveCount > 0
            ? roundDebugNumber(this.squadWalkSum / this.squadActiveCount, 3)
            : 0;
        return {
            active: this.squadActiveCount,
            averageWalkIntensity: avgWalk,
            lastSquadOffset: this.squadLastOffset,
            maxWalkIntensity: this.squadActiveCount > 0 ? roundDebugNumber(maxWalk, 3) : 0,
            movingFormations: this.squadMovingFormations,
            shaderDriven: true,
            style: ENTITY_SQUAD_MOTION_STYLE,
        };
    }

    sync({ data = {}, mapMode = 'POLITICAL', descriptors = null, entityPointBuffer = null } = {}) {
        const sandbox = data?.totalWarSandbox || {};
        const renderRoot = sandbox.render || null;
        const entitiesById = sandbox.entities?.byId || {};
        const missionById = sandbox.missions?.byId || {};
        const factions = data?.factions || {};
        const territories = data?.territories || {};

        const factionsSig = buildFactionColorSig(factions);
        const actionSig = buildActionDescriptorsSignature(descriptors?.entityActionDescriptors, data?.simulationTimeMs);
        const visualSig = buildMapV3VisualEntityDescriptorSignature(
            descriptors?.visualEntityDescriptors,
            data?.simulationTimeMs,
        );

        const globalVisualChanged = !this.hasInitialized
            || mapMode !== this.lastMapMode
            || factionsSig !== this.lastFactionsSig;
        const actionChanged = actionSig !== this.lastActionSig;
        const visualTailChanged = visualSig !== this.lastVisualSig;

        let deltaResult;
        if (globalVisualChanged) {
            deltaResult = { mode: 'full', toRevision: Number(renderRoot?.entityRevision) || 0 };
        } else if (renderRoot) {
            deltaResult = collectChangedEntityIdsSince(renderRoot, this.lastEntityRevision);
        } else if (entitiesById !== this.lastEntitiesRef) {
            deltaResult = { mode: 'full', toRevision: null };
        } else {
            deltaResult = { mode: 'unchanged', toRevision: null };
        }

        const missionRevChanged = renderRoot && Number(renderRoot.missionRevision) !== this.lastMissionRevision;
        if (
            deltaResult.mode === 'unchanged'
            && !actionChanged
            && !visualTailChanged
            && !missionRevChanged
        ) {
            return { changed: false, mode: 'unchanged' };
        }

        const entityActionById = createMapV3EntityActionDescriptorIndex(
            descriptors?.entityActionDescriptors,
            data?.simulationTimeMs,
        );
        const context = { data, entityActionById, factions, mapMode, missionById, territories };
        const prevLiveCount = this.liveCount;

        if (deltaResult.mode === 'full') {
            this.resetAll();
            for (const entityId in entitiesById) {
                if (!Object.prototype.hasOwnProperty.call(entitiesById, entityId)) continue;
                const entity = entitiesById[entityId];
                if (!entity?.id || entity.state === 'dead') continue;
                this.upsertLiveEntity(entityId, entity, context);
            }
        } else {
            const changedSet = new Set(deltaResult.entityIds || []);
            if (actionChanged) {
                for (const id of this.lastActionEntityMap.keys()) changedSet.add(id);
                for (const id of entityActionById.keys()) changedSet.add(id);
            }
            if (missionRevChanged) {
                for (const id of this.activeSampleIds) changedSet.add(id);
            }
            for (const entityId of changedSet) {
                this.upsertLiveEntity(entityId, entitiesById[entityId], context);
            }
        }

        if (visualTailChanged || this.liveCount !== prevLiveCount || deltaResult.mode === 'full') {
            this.refreshVisualTail(data, descriptors, context);
        }

        this.hasInitialized = true;
        this.lastEntityRevision = renderRoot ? Number(renderRoot.entityRevision) : null;
        this.lastMissionRevision = renderRoot ? Number(renderRoot.missionRevision) : null;
        this.lastEntitiesRef = entitiesById;
        this.lastFactionsSig = factionsSig;
        this.lastMapMode = mapMode;
        this.lastActionSig = actionSig;
        this.lastVisualSig = visualSig;
        this.lastActionEntityMap = entityActionById;
        this.movingEntitySamples = this.buildMovingSamples(entitiesById, missionById, entityActionById, territories);

        const totalPointCount = this.liveCount + this.visualCount;
        const upload = entityPointBuffer
            ? syncMapV3SoAToDynamicBuffer(entityPointBuffer, this, totalPointCount)
            : { reallocated: false, vertexCount: totalPointCount };

        return {
            changed: true,
            deltaCount: deltaResult.entityIds?.size ?? this.liveCount,
            mode: deltaResult.mode,
            reallocated: upload.reallocated,
            totalPointCount,
        };
    }

    readSummaries() {
        return {
            actionFrameSummary: {
                ...this.actionFrameSummary,
                actionCounts: { ...this.actionFrameSummary.actionCounts },
                directionCounts: { ...this.actionFrameSummary.directionCounts },
            },
            animationSummary: { ...this.animationSummary },
            glyphSummary: { ...this.glyphSummary },
            layerComposition: createMapV3EntityLayerComposition(
                this.liveCount,
                this.visualCount,
                this.liveCount + this.visualCount,
            ),
            livePointCount: this.liveCount,
            movingEntitySamples: this.movingEntitySamples,
            positionSourceCounts: { ...this.positionSourceCounts },
            squadMotionSummary: this.readSquadMotionSummary(),
            visualEntitySamples: this.visualEntitySamples,
            visualEntitySummary: this.visualEntitySummary,
            visualPointCount: this.visualCount,
        };
    }
}
