import { INDICATOR_MODES } from './webglIndicatorModes.js';
import * as THREE from 'three';
import { sampleArrowCurveWorld } from './webglIndicatorGeometry.js';
import { spawnCurveActor, spawnOrbitPatrolActor, spawnTargetScanner } from './webglIndicatorActors.js';
import { rebuildIndicators } from './webglIndicatorFactory.js';
import { computeAircraftFlightPose } from './webglAircraftMotion.js';

export { INDICATOR_MODES } from './webglIndicatorModes.js';

const ACTIVE_STATUSES = new Set(['queued', 'preparing', 'running', 'paused']);

const RENDERABLE_ARROW_MISSION_TYPES = new Set([
    'ASSAULT_TERRITORY',
    'AMPHIBIOUS_ASSAULT',
    'AIRBORNE_DROP',
    'AIR_SORTIE',
    'NAVAL_OPERATION',
    'MOVE_TO_TERRITORY',
    'MOVE_TO_POINT',
    'ADVANCE_TO_POINT',
    'MOVE_TO_TILE',
    'ASSAULT_TILE',
    'FRONTLINE_ADVANCE',
    'RECON',
    'SUPPLY_CONVOY',
    'STRATEGIC_STRIKE',
]);

function findFactionPrimaryTerritory(factionId, regionsById, territories, avoidTerritoryId = null) {
    if (!factionId || !territories) return null;
    const owned = Object.values(territories).filter((t) => t && t.owner === factionId && regionsById[t.id]);
    if (owned.length === 0) return null;
    const sorted = owned.sort((a, b) => {
        const aNotAvoid = a.id !== avoidTerritoryId ? 1 : 0;
        const bNotAvoid = b.id !== avoidTerritoryId ? 1 : 0;
        if (aNotAvoid !== bNotAvoid) return bNotAvoid - aNotAvoid;
        const aCapital = a.isCapital || a.hubTier >= 3 ? 1 : 0;
        const bCapital = b.isCapital || b.hubTier >= 3 ? 1 : 0;
        if (aCapital !== bCapital) return bCapital - aCapital;
        return a.id.localeCompare(b.id);
    });
    return sorted[0]?.id || null;
}

export function classifyOperationIndicatorMode(opType) {
    if (!opType) return null;
    if (opType === 'ATTACK') return INDICATOR_MODES.ASSAULT;
    if (opType === 'AMPHIBIOUS_ASSAULT') return INDICATOR_MODES.AMPHIBIOUS;
    if (opType === 'AIRBORNE_DROP') return INDICATOR_MODES.AIRBORNE;
    if (opType === 'AIR_SORTIE') return INDICATOR_MODES.AIR_SORTIE;
    if (opType === 'NAVAL_OPERATION') return INDICATOR_MODES.NAVAL_OP;
    if (opType === 'MOVE') return INDICATOR_MODES.MOVE;
    if (opType === 'MOVE_SUPPLY') return INDICATOR_MODES.SUPPLY;
    if (opType === 'SCOUT') return INDICATOR_MODES.RECON;
    if (opType.startsWith('CYBER_ATTACK') || opType === 'ESPIONAGE') return INDICATOR_MODES.CYBER;
    if (opType.startsWith('PROPOSE_')) return INDICATOR_MODES.DIPLOMACY;
    return null;
}

function easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    const inv = 1 - x;
    return 1 - inv * inv * inv;
}

function setSubtreeOpacityScale(root, factor) {
    const f = Math.max(0, Math.min(1, factor));
    root.traverse?.((obj) => {
        const mat = obj.material;
        if (!mat) return;
        if (mat.uniforms?.uAlpha) {
            if (mat.userData.__baseAlpha === undefined) {
                mat.userData.__baseAlpha = mat.uniforms.uAlpha.value;
            }
            mat.uniforms.uAlpha.value = mat.userData.__baseAlpha * f;
        } else if (typeof mat.opacity === 'number') {
            if (mat.userData.__baseOpacity === undefined) {
                mat.userData.__baseOpacity = mat.opacity;
            }
            mat.opacity = mat.userData.__baseOpacity * f;
        }
    });
}

function disposeSubtree(root) {
    root.traverse?.((obj) => {
        obj.geometry?.dispose?.();
        obj.material?.dispose?.();
    });
}

export class WebglIndicatorsManager {
    constructor() {
        this.group = new THREE.Group();
        this.animatedMaterials = [];
        this.animatedReticles = [];
        this.animatedActors = [];
        this.radarDome = null;
        this.radarBeam = null;
        this.lastSignature = '';
        this.lastDebugArrows = [];
        this.fadingGroups = [];
        this.activeFadeAlpha = 1;
        this.lastElapsedSec = 0;
        this.prevItemIds = new Set();
        this.itemBornAtSec = new Map();
    }

    clearGroup({ retainFadeGhosts = false, elapsedSec = 0 } = {}) {
        if (retainFadeGhosts && this.group.children.length > 0) {
            const ghostGroup = new THREE.Group();
            const moved = [...this.group.children];
            moved.forEach((child) => {
                if (child.userData?.__isFadeGhost) return;
                this.group.remove(child);
                ghostGroup.add(child);
            });
            if (ghostGroup.children.length > 0) {
                ghostGroup.userData.__isFadeGhost = true;
                this.group.add(ghostGroup);
                this.fadingGroups.push({
                    group: ghostGroup,
                    startedAtSec: elapsedSec,
                    durationSec: 0.40,
                });
                // 避免极端高频切换积累过多幽灵层
                while (this.fadingGroups.length > 6) {
                    const oldest = this.fadingGroups.shift();
                    this.group.remove(oldest.group);
                    disposeSubtree(oldest.group);
                }
            }
        } else {
            while (this.group.children.length > 0) {
                const child = this.group.children[0];
                this.group.remove(child);
                disposeSubtree(child);
            }
            this.fadingGroups = [];
        }
        this.animatedMaterials = [];
        this.animatedReticles = [];
        this.animatedActors = [];
        this.radarDome = null;
        this.radarBeam = null;
    }

    sync({
        campaignMap,
        regionElevById = {},
        tileElevById = {},
        factions = {},
        sandbox = {},
        tacticalTiles = null,
        operations = {},
        territories = {},
        selectedTerritoryId = null,
        hoveredTargetPreview = null,
        motionState = null,
        theme,
        elapsedSec = 0,
    }) {
        const regionsById = campaignMap?.regionsById || {};
        const tilesById = campaignMap?.tilesById || {};
        const missionsById = sandbox?.missions?.byId || null;
        const entitiesById = sandbox?.entities?.byId || {};
        const theaterControl = sandbox?.theaterControl || null;
        const hoverFrom = hoveredTargetPreview?.fromTileId || hoveredTargetPreview?.fromTerritoryId || '';
        const hoverTo = hoveredTargetPreview?.toTileId || hoveredTargetPreview?.toTerritoryId || '';
        const themeKey = theme?.key || '';
        const tilesRev = tacticalTiles
            ? `${Number(tacticalTiles.ownerRevision ?? tacticalTiles.revision) || 0}:${Number(tacticalTiles.combatRevision) || 0}`
            : '-1';

        const inputsUnchanged = (
            this._lastMissionsById === missionsById
            && this._lastEntitiesById === entitiesById
            && this._lastTheaterControl === theaterControl
            && this._lastOperations === operations
            && this._lastTerritories === territories
            && this._lastFactions === factions
            && this._lastSelectedId === selectedTerritoryId
            && this._lastHoverFrom === hoverFrom
            && this._lastHoverTo === hoverTo
            && this._lastThemeKey === themeKey
            && this._lastCampaignMap === campaignMap
            && this._lastTilesRev === tilesRev
        );

        if (!inputsUnchanged) {
            this._lastMissionsById = missionsById;
            this._lastEntitiesById = entitiesById;
            this._lastTheaterControl = theaterControl;
            this._lastOperations = operations;
            this._lastTerritories = territories;
            this._lastFactions = factions;
            this._lastSelectedId = selectedTerritoryId;
            this._lastHoverFrom = hoverFrom;
            this._lastHoverTo = hoverTo;
            this._lastThemeKey = themeKey;
            this._lastCampaignMap = campaignMap;
            this._lastTilesRev = tilesRev;

            const hasDynamicRailLogistics = Boolean(tacticalTiles?.railByTileId);
            const missions = Object.values(missionsById || {})
                .filter((m) => (
                    m
                    && ACTIVE_STATUSES.has(m.status)
                    && RENDERABLE_ARROW_MISSION_TYPES.has(m.type)
                    && !(hasDynamicRailLogistics && m.type === 'SUPPLY_CONVOY')
                    && Boolean(m.factionId)
                    && Boolean(factions?.[m.factionId])
                ));

            const resolvedMissionKeys = new Set();
            const missionItems = [];
            missions.forEach((m) => {
                // Real aircraft and vessels already follow their itinerary. Never layer a synthetic group on top.
                if (m.metadata?.airFlightPlansById || m.metadata?.navalVoyagesById) return;
                if (m.type === 'MOVE_TO_TILE' || m.type === 'ASSAULT_TILE' || m.type === 'FRONTLINE_ADVANCE') {
                    const targetTileId = m.metadata?.targetTileId || null;
                    const tTile = targetTileId ? tilesById[targetTileId] : null;
                    const tx = tTile ? tTile.planeX : Number(m.metadata?.targetPlaneX);
                    const ty = tTile ? tTile.planeY : Number(m.metadata?.targetPlaneY);
                    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;

                    // 多方向钳形/多路协同推进：按不同出发六角格去重展开多条进攻箭头（最多 4 路）
                    const axisUnitsByOrigin = new Map();
                    (m.assignedEntityIds || []).forEach((eid) => {
                        const ent = entitiesById[eid];
                        if (!ent || ent.state === 'dead') return;
                        const otid = ent.tileId && tilesById[ent.tileId] ? ent.tileId : null;
                        if (otid && !axisUnitsByOrigin.has(otid)) {
                            axisUnitsByOrigin.set(otid, eid);
                        }
                    });
                    const axisEntries = [...axisUnitsByOrigin.entries()].slice(0, 4);
                    if (axisEntries.length === 0) {
                        const fallbackUnitId = m.assignedEntityIds?.[0] || null;
                        axisEntries.push([m.metadata?.originTileId || null, fallbackUnitId]);
                    }

                    const mode = m.type === 'MOVE_TO_TILE' ? INDICATOR_MODES.MOVE : INDICATOR_MODES.ASSAULT;
                    axisEntries.forEach(([originTileId, repUnitId], axisIdx) => {
                        const oTile = originTileId ? tilesById[originTileId] : null;
                        const ox = oTile ? oTile.planeX : Number(m.metadata?.originPlaneX);
                        const oy = oTile ? oTile.planeY : Number(m.metadata?.originPlaneY);
                        if (!Number.isFinite(ox) || !Number.isFinite(oy)) return;
                        if (Math.hypot(tx - ox, ty - oy) < 0.002) return;

                        let routeTileIds = null;
                        const unitPath = repUnitId ? m.metadata?.unitPathsById?.[repUnitId] : null;
                        if (Array.isArray(unitPath) && unitPath.length > 0) {
                            const cleanPath = unitPath.filter((tid) => Boolean(tilesById[tid]));
                            if (cleanPath.length > 0) {
                                routeTileIds = [...cleanPath];
                                if (targetTileId && tilesById[targetTileId] && routeTileIds[routeTileIds.length - 1] !== targetTileId) {
                                    routeTileIds.push(targetTileId);
                                }
                            }
                        } else if (originTileId && targetTileId && tilesById[originTileId] && tilesById[targetTileId]) {
                            routeTileIds = originTileId === targetTileId ? [originTileId] : [originTileId, targetTileId];
                        }

                        missionItems.push({
                            id: axisEntries.length === 1 ? m.id : `${m.id}:ax${axisIdx}`,
                            sourceKind: 'mission',
                            type: m.type,
                            mode,
                            status: m.status,
                            factionId: m.factionId,
                            srcId: m.sourceTerritoryIds?.[0] || oTile?.stateId || 'tile_src',
                            dstId: m.targetTerritoryId || tTile?.stateId || 'tile_dst',
                            originTileId,
                            targetTileId,
                            originPlane: [ox, oy],
                            targetPlane: [tx, ty],
                            missionId: m.id,
                            routeTerritoryIds: null,
                            routeTileIds,
                        });
                    });
                    return;
                }
                if (m.type === 'MOVE_TO_POINT' || m.type === 'ADVANCE_TO_POINT') {
                    const ox = Number(m.metadata?.originPlaneX);
                    const oy = Number(m.metadata?.originPlaneY);
                    const tx = Number(m.metadata?.targetPlaneX);
                    const ty = Number(m.metadata?.targetPlaneY);
                    if (!Number.isFinite(ox) || !Number.isFinite(oy) || !Number.isFinite(tx) || !Number.isFinite(ty)) return;
                    const mode = m.type === 'ADVANCE_TO_POINT' ? INDICATOR_MODES.ASSAULT : INDICATOR_MODES.MOVE;
                    missionItems.push({
                        id: m.id,
                        sourceKind: 'mission',
                        type: m.type,
                        mode,
                        status: m.status,
                        factionId: m.factionId,
                        srcId: m.sourceTerritoryIds?.[0] || m.targetTerritoryId || 'pt_src',
                        dstId: m.targetTerritoryId || m.sourceTerritoryIds?.[0] || 'pt_dst',
                        originPlane: [ox, oy],
                        targetPlane: [tx, ty],
                        missionId: m.id,
                        routeTerritoryIds: null,
                    });
                    return;
                }
                const fallbackOriginTid = Object.values(m.metadata?.entityOriginsById || {})[0]?.territoryId || null;
                const srcId = m.sourceTerritoryIds?.[0] || fallbackOriginTid;
                const dstId = m.targetTerritoryId;
                if (!srcId || !dstId || srcId === dstId || !regionsById[srcId] || !regionsById[dstId]) return;
                const mode = m.type === 'ASSAULT_TERRITORY'
                    ? INDICATOR_MODES.ASSAULT
                    : (m.type === 'AMPHIBIOUS_ASSAULT'
                        ? INDICATOR_MODES.AMPHIBIOUS
                        : (m.type === 'AIRBORNE_DROP'
                            ? INDICATOR_MODES.AIRBORNE
                            : (m.type === 'AIR_SORTIE'
                                ? INDICATOR_MODES.AIR_SORTIE
                                : (m.type === 'NAVAL_OPERATION'
                                    ? INDICATOR_MODES.NAVAL_OP
                                    : (m.type === 'STRATEGIC_STRIKE'
                                        ? INDICATOR_MODES.STRIKE
                                        : (m.type === 'RECON'
                                            ? INDICATOR_MODES.RECON
                                            : (m.type === 'SUPPLY_CONVOY' ? INDICATOR_MODES.SUPPLY : INDICATOR_MODES.MOVE)))))));
                resolvedMissionKeys.add(`${m.factionId}:${mode}:${srcId}->${dstId}`);
                missionItems.push({
                    id: m.id,
                    sourceKind: 'mission',
                    type: m.type,
                    mode,
                    status: m.status,
                    factionId: m.factionId,
                    srcId,
                    dstId,
                    missionId: m.id,
                    routeTerritoryIds: Array.isArray(m.metadata?.routeTerritoryIds) ? m.metadata.routeTerritoryIds : null,
                    airMission: m.metadata?.airMission ?? null,
                    navalMission: m.metadata?.navalMission ?? null,
                });
            });

            const operationItems = [];
            Object.values(operations || {}).forEach((op) => {
                if (!op || !ACTIVE_STATUSES.has(op.status)) return;
                const factionId = op.factionId;
                if (!factionId || !factions?.[factionId]) return;
                const opType = op.type || op.action?.type;
                const mode = classifyOperationIndicatorMode(opType);
                if (mode === null) return;
                const act = op.action || {};
                const rawDst = act.to_territory_id
                    || act.target_territory_id
                    || (opType.startsWith('PROPOSE_') ? findFactionPrimaryTerritory(act.to_faction_id || act.target_faction_id, regionsById, territories, null) : null)
                    || act.territory_id
                    || null;
                if (!rawDst || !regionsById[rawDst]) return;
                const rawSrc = act.from_territory_id
                    || findFactionPrimaryTerritory(factionId, regionsById, territories, rawDst);
                if (!rawSrc || !regionsById[rawSrc] || rawSrc === rawDst) return;
                const dedupeKey = `${factionId}:${mode}:${rawSrc}->${rawDst}`;
                if (resolvedMissionKeys.has(dedupeKey)) return;
                resolvedMissionKeys.add(dedupeKey);
                operationItems.push({
                    id: op.id,
                    sourceKind: 'operation',
                    type: opType,
                    mode,
                    status: op.status,
                    factionId,
                    srcId: rawSrc,
                    dstId: rawDst,
                    missionId: null,
                });
            });

            const items = [...missionItems, ...operationItems];
            const airSig = Object.entries(theaterControl?.airByTerritoryId || {})
                .filter(([, c]) => c?.factionId)
                .map(([tid, c]) => `air:${tid}:${c.factionId}:${c.mode || ''}`)
                .sort()
                .join(',');
            const seaSig = Object.entries(theaterControl?.seaByTerritoryId || {})
                .filter(([, c]) => c?.factionId)
                .map(([tid, c]) => `sea:${tid}:${c.factionId}:${c.mode || ''}`)
                .sort()
                .join(',');
            const hoverRouteSig = Array.isArray(hoveredTargetPreview?.activeTarget?.routeTileIds)
                ? hoveredTargetPreview.activeTarget.routeTileIds.join('>')
                : (Array.isArray(hoveredTargetPreview?.activeTarget?.routeTerritoryIds)
                    ? hoveredTargetPreview.activeTarget.routeTerritoryIds.join('>')
                    : '');
            const activeSig = [
                themeKey,
                selectedTerritoryId || '',
                hoverFrom,
                hoverTo,
                hoverRouteSig,
                items.map((it) => `${it.sourceKind}:${it.id}:${it.type}:${it.status}:${it.srcId}:${it.dstId}:${it.targetPlane ? it.targetPlane.join(',') : ''}:${Array.isArray(it.routeTileIds) ? it.routeTileIds.join('>') : (Array.isArray(it.routeTerritoryIds) ? it.routeTerritoryIds.join('>') : '')}`).join(','),
                airSig,
                seaSig,
            ].join('|');

            if (activeSig !== this.lastSignature) {
                const nextIdSet = new Set(items.map((it) => `${it.sourceKind}:${it.id}`));
                const hadRemoved = [...this.prevItemIds].some((oldId) => !nextIdSet.has(oldId));
                nextIdSet.forEach((nid) => {
                    if (!this.itemBornAtSec.has(nid)) {
                        this.itemBornAtSec.set(nid, elapsedSec);
                    }
                });
                for (const oldKey of this.itemBornAtSec.keys()) {
                    if (!nextIdSet.has(oldKey)) {
                        this.itemBornAtSec.delete(oldKey);
                    }
                }
                this.prevItemIds = nextIdSet;
                this.lastSignature = activeSig;
                this._rebuild({
                    campaignMap,
                    regionElevById,
                    tileElevById,
                    factions,
                    territories,
                    sandbox,
                    tacticalTiles,
                    selectedTerritoryId,
                    hoveredTargetPreview,
                    items,
                    theme,
                    retainFadeGhosts: hadRemoved,
                    elapsedSec,
                });
            }
        }

        if (
            this.fadingGroups.length === 0
            && this.animatedMaterials.length === 0
            && this.animatedReticles.length === 0
            && this.animatedActors.length === 0
            && !this.radarDome
            && !this.radarBeam
        ) {
            this.lastElapsedSec = elapsedSec;
            return this.lastDebugArrows.length;
        }

        // 平滑衰减正在消散的已完成/取消箭头残影，彻底告别 1 帧生硬闪灭
        for (let i = this.fadingGroups.length - 1; i >= 0; i -= 1) {
            const ghost = this.fadingGroups[i];
            const progress = (elapsedSec - ghost.startedAtSec) / ghost.durationSec;
            if (progress >= 1) {
                this.group.remove(ghost.group);
                disposeSubtree(ghost.group);
                this.fadingGroups.splice(i, 1);
            } else {
                const remain = 1 - easeOutCubic(progress);
                setSubtreeOpacityScale(ghost.group, remain * 0.72);
            }
        }
        this.lastElapsedSec = elapsedSec;

        // 每帧 60 FPS 更新箭头流光、柔顺淡入与展开进度、3D 补给车/弹道导弹/网络数据包与雷达扫描扇区
        for (let i = 0; i < this.animatedMaterials.length; i += 1) {
            const entry = this.animatedMaterials[i];
            entry.mat.uniforms.uTime.value = elapsedSec;
            const bornAt = entry.bornAtSec ?? 0;
            const ageSec = Math.max(0, elapsedSec - bornAt);
            const fadeIn = easeOutCubic(Math.min(1, ageSec / 0.42));
            if (entry.baseAlpha === undefined) {
                entry.baseAlpha = entry.mat.uniforms.uAlpha.value;
            }
            entry.mat.uniforms.uAlpha.value = entry.baseAlpha * Math.max(0.12, fadeIn);
            if (entry.missionId && motionState?.missions?.has(entry.missionId)) {
                entry.mat.uniforms.uDeployT.value = Math.max(0.18, motionState.missions.get(entry.missionId).deploy * fadeIn);
            } else {
                entry.mat.uniforms.uDeployT.value = Math.max(0.24, fadeIn);
            }
        }
        for (let i = 0; i < this.animatedReticles.length; i += 1) {
            const r = this.animatedReticles[i];
            const s = 1 + Math.sin(elapsedSec * 4.5) * 0.08;
            r.scale.set(s, 1, s);
            r.rotation.y = elapsedSec * 1.1;
            r.children.forEach((child) => {
                if (child.userData.bobBeacon) {
                    child.position.y = Math.sin(elapsedSec * 5.2) * 0.22;
                }
            });
        }
        for (let i = 0; i < this.animatedActors.length; i += 1) {
            const actor = this.animatedActors[i];
            if (actor.kind === 'curveFollower' && actor.curve) {
                const rawU = (elapsedSec * actor.speed + actor.phase) % 1;
                const u = rawU < 0 ? rawU + 1 : rawU;
                const pNow = sampleArrowCurveWorld(actor.curve, u);
                const pNext = sampleArrowCurveWorld(actor.curve, Math.min(1, u + 0.02));
                if (actor.shape === 'aircraft') {
                    // 战机/空降运输机沿航线呈现：起飞机头朝上慢慢变大 -> 高空巡航微倾 -> 降落机头朝下慢慢变小！
                    const pose = computeAircraftFlightPose({
                        progress: u,
                        elapsedSec,
                        seed: actor.phase * 10 + i,
                        groundY: pNow.yGround ?? (pNow.yArc - 2.0),
                        cruiseAlt: Math.max(1.4, (pNow.yArc - (pNow.yGround ?? (pNow.yArc - 2.0)))),
                        baseScale: 1.0,
                    });
                    const yaw = Math.atan2(pNext.wx - pNow.wx, pNext.wz - pNow.wz);
                    actor.mesh.position.set(pNow.wx, pNow.yArc + actor.liftBias, pNow.wz);
                    actor.mesh.rotation.order = 'YXZ';
                    actor.mesh.rotation.set(pose.pitchX, yaw, pose.rollZ);
                    actor.mesh.scale.setScalar(pose.scaleFactor);
                } else {
                    actor.mesh.position.set(pNow.wx, pNow.yArc + actor.liftBias, pNow.wz);
                    if (actor.orientAlongCurve) {
                        actor.mesh.lookAt(pNext.wx, pNext.yArc + actor.liftBias, pNext.wz);
                    } else {
                        actor.mesh.rotation.y = elapsedSec * 2.4 + actor.phase * 6.28;
                    }
                }
            } else if (actor.kind === 'orbitPatrol') {
                const angle = elapsedSec * (actor.speed || 1.15) + (actor.phase || 0);
                const nextAngle = angle + 0.14;
                const bobY = Math.sin(elapsedSec * 2.6 + (actor.phase || 0)) * 0.06;
                const xNow = actor.wx + Math.cos(angle) * actor.radius;
                const zNow = actor.wz + Math.sin(angle) * actor.radius;
                const yNow = actor.wy + actor.altitude + bobY;
                actor.mesh.position.set(xNow, yNow, zNow);
                if (actor.shape === 'aircraft') {
                    const xNext = actor.wx + Math.cos(nextAngle) * actor.radius;
                    const zNext = actor.wz + Math.sin(nextAngle) * actor.radius;
                    const yaw = Math.atan2(xNext - xNow, zNext - zNow);
                    const bankSign = (actor.speed || 1.15) >= 0 ? 1 : -1;
                    actor.mesh.rotation.order = 'YXZ';
                    actor.mesh.rotation.set(
                        Math.cos(elapsedSec * 2.6 + (actor.phase || 0)) * 0.05,
                        yaw,
                        bankSign * 0.34,
                    );
                } else {
                    actor.mesh.lookAt(
                        actor.wx + Math.cos(nextAngle) * actor.radius,
                        yNow,
                        actor.wz + Math.sin(nextAngle) * actor.radius,
                    );
                }
            } else if (actor.kind === 'spinner') {
                actor.mesh.rotation.y = elapsedSec * actor.speed;
                if (actor.pulseScale) {
                    const sc = 1 + 0.1 * Math.sin(elapsedSec * 4.0);
                    actor.mesh.scale.set(sc, 1, sc);
                }
            } else if (actor.kind === 'pulseLine' && actor.mesh?.material) {
                const wave = 0.45 + 0.55 * Math.sin(elapsedSec * (actor.speed || 8.0) + (actor.phase || 0));
                actor.mesh.material.opacity = Math.max(0.14, Math.min(0.95, (actor.baseOpacity ?? 0.72) * wave));
            }
        }
        if (this.radarDome) {
            this.radarDome.rotation.y = elapsedSec * 0.42;
        }
        if (this.radarBeam) {
            this.radarBeam.rotation.y = -elapsedSec * 1.6;
        }

        return this.lastDebugArrows.length;
    }

    _spawnCurveActor(...args) {
        return spawnCurveActor(this, ...args);
    }

    _spawnOrbitPatrolActor(...args) {
        return spawnOrbitPatrolActor(this, ...args);
    }

    _spawnTargetScanner(...args) {
        return spawnTargetScanner(this, ...args);
    }

    _rebuild(...args) {
        return rebuildIndicators(this, ...args);
    }

    getDebugSummary() {
        return {
            childrenCount: this.group.children.length,
            arrows: this.lastDebugArrows,
            actorCount: this.animatedActors.length,
            deployTs: this.animatedMaterials.map((e) => e.mat?.uniforms?.uDeployT?.value ?? null),
        };
    }

    dispose() {
        this.clearGroup();
    }
}
