import { syncCivicShuttleDisplay } from './units/webglCivicShuttles.js';
import { syncCivilPlacementPreview } from './civilPlacementPreview.js';
import { syncMedicalOffloadSigns } from './units/webglMedicalOffloadSigns.js';
import { syncCivicFeedback } from './civicFeedback.js';
import { syncCivicFreightTrail,disposeCivicFreightTrail } from './civicFreightTrail.js';
import { makeCivicAudioObserverProjection } from './civicAudioLiveSource.js';
import { AmbientPresentation, readPresentationProfile } from './ambientPresentation.js';
import { getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { isFormationEntity, isPhysicalStrategicUnit } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getVisibleTerritoryIds } from '@silicon-hegemony/core/game/mapUtils.js';
import { getAlliedFactionIds } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { computeFactionIntelSuppression } from '@silicon-hegemony/core/game/cognitiveWarfare.js';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { sampleBattlefieldPresentation } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldPresentationReplica.js';
import { renderWebglOverlayFrame } from './WebglOverlayCanvas.js';
import { tacticalAudio } from '../services/tacticalAudio.js';

export function renderFrame(runtime, elapsedSec, dt, actionSec = dt) {
    // 关闭全地图相机晃动，仅在被占领/突破地块原地触发局部光环冲击波，避免全图抖动眩晕。
    runtime.cameraCtrl.setShakeEnabled(false);

    runtime.flushPanAccum?.();
    const cameraMoving = runtime.cameraCtrl.step(dt);

    const campaignMap = runtime.state.data?.campaignMap;
    const territories = runtime.state.data?.territories || {};
    const factions = runtime.state.data?.factions || {};
    const sandbox = runtime.state.data?.totalWarSandbox || {};
    const theme = getStrategicTheme(runtime.state.themeKey);

    const recentEvents = runtime.state.data?.totalWarSandbox?.combatEvents?.recent;
    const simNow = Number(runtime.state.data?.simulationTimeMs);
    if (Array.isArray(recentEvents) && runtime.seenCombatEventKeys && recentEvents !== runtime._lastRecentEventsRef) {
        runtime._lastRecentEventsRef = recentEvents;
        const localPulseEnabled = typeof document === 'undefined'
            || (document.documentElement?.dataset?.screenShake !== 'false'
                && document.documentElement?.dataset?.reducedMotion !== 'true');
        for (const ev of recentEvents) {
            if ((!ev?.territoryId && !ev?.tileId) || !ev?.type) continue;
            const evKey = `${ev.at ?? ev.occurredAtMs ?? ''}:${ev.tileId || ev.territoryId}:${ev.type}`;
            if (runtime.seenCombatEventKeys.has(evKey)) continue;
            runtime.seenCombatEventKeys.add(evKey);
            if (runtime.seenCombatEventKeys.size > 160) {
                const firstKey = runtime.seenCombatEventKeys.values().next().value;
                runtime.seenCombatEventKeys.delete(firstKey);
                runtime.eventWallClockByKey?.delete(firstKey);
            }
            const isFresh = Number.isFinite(ev.at)
                ? (Date.now() - Number(ev.at) >= 0 && Date.now() - Number(ev.at) < 3500)
                : (Number.isFinite(ev.occurredAtMs)
                    ? (!Number.isFinite(simNow) || Math.abs(simNow - Number(ev.occurredAtMs)) <= 8000)
                    : false);
            if (isFresh) {
                runtime.eventWallClockByKey?.set(evKey, Date.now());
                const isMajorEvent = ev.type === 'formation_annihilated'
                    || ev.type === 'occupation_changed'
                    || ev.type === 'BREAKTHROUGH'
                    || ev.type === 'COLLAPSE'
                    || ev.type === 'rail_train_intercepted';
                const isMissileEvent = ev.type === 'missile_launched'
                    || ev.type === 'missile_intercepted'
                    || ev.type === 'strategic_impact';
                const isAirNavalEvent = ev.type === 'air_superiority_established'
                    || ev.type === 'air_strike_impact'
                    || ev.type === 'air_intercepted'
                    || ev.type === 'naval_engagement'
                    || ev.type === 'naval_bombardment'
                    || ev.type === 'naval_blockade_active'
                    || ev.type === 'amphibious_landing'
                    || ev.type === 'airborne_drop';
                if (isMissileEvent && campaignMap?.regionsById) {
                    runtime.combatVfxMgr?.triggerStrategicMissileEvent?.({
                        kind: ev.type,
                        sourceTerritoryId: ev.sourceTerritoryId ?? null,
                        targetTerritoryId: ev.territoryId,
                        interceptorTerritoryIds: ev.interceptorTerritoryIds ?? [],
                        regionsById: campaignMap.regionsById,
                        regionElevById: runtime.regionElevById,
                        elapsedSec,
                    });
                } else if (isAirNavalEvent && campaignMap?.regionsById) {
                    runtime.combatVfxMgr?.triggerAirNavalEvent?.({
                        kind: ev.type,
                        sourceTerritoryId: ev.sourceTerritoryId ?? null,
                        targetTerritoryId: ev.territoryId,
                        interceptorTerritoryIds: ev.interceptorTerritoryIds ?? [],
                        regionsById: campaignMap.regionsById,
                        regionElevById: runtime.regionElevById,
                        elapsedSec,
                    });
                } else if (isMajorEvent && localPulseEnabled && campaignMap?.regionsById) {
                    const pulseColor = factions[ev.factionId || territories[ev.territoryId]?.owner]?.color || '#d9a84e';
                    runtime.combatVfxMgr?.triggerTerritoryPulse?.({
                        territoryId: ev.territoryId,
                        tileId: ev.tileId ?? null,
                        regionsById: campaignMap.regionsById,
                        regionElevById: runtime.regionElevById,
                        tilesById: campaignMap.tilesById || null,
                        tileElevById: runtime.tileElevById,
                        color: pulseColor,
                        kind: ev.type,
                        elapsedSec,
                    });
                }
                const shouldPlayOccAlert = ev.type === 'occupation_changed' && (!ev.isTileCapture || Boolean(ev.stateFlipped));
                if (
                    ev.type === 'formation_annihilated'
                    || shouldPlayOccAlert
                    || ev.type === 'missile_intercepted'
                    || ev.type === 'strategic_impact'
                    || ev.type === 'air_strike_impact'
                    || ev.type === 'naval_bombardment'
                    || ev.type === 'amphibious_landing'
                    || ev.type === 'rail_train_intercepted'
                ) {
                    tacticalAudio.playAlert();
                }
            }
        }
    }

    const tacticalTiles = runtime.state.data?.tacticalTiles || null;
    const hasTacticalTiles = Boolean(runtime.isTacticalTileMesh && tacticalTiles?.ownerByTileId);
    const sovereigntyField = runtime.state.data?.sovereigntyField || null;
    const hasSovereignty = !hasTacticalTiles && Boolean(sovereigntyField?.chunks);
    const isPixelSandbox = Boolean(runtime.isPixelSandboxMesh && runtime.state.data?.pixelSandboxEnabled);
    if ((!isPixelSandbox || !campaignMap?.regionsById) && runtime.ambientPresentation) {
        runtime.ambientPresentation.dispose();
        runtime.ambientPresentation=null;
    }

    const motionState = (!hasTacticalTiles && !isPixelSandbox && campaignMap?.regionsById)
        ? runtime.motionTracker.step(elapsedSec, { territories, factions, totalWarSandbox: sandbox })
        : null;

    const selectedFormation = runtime.state.selectedFormationId
        ? sandbox?.entities?.byId?.[runtime.state.selectedFormationId] || null
        : null;

    // 仅在选中编队/悬停地块/领土/外交变更时重建悬停预览与可达映射，避免 60fps 重复 BFS
    let hoveredTargetPreview = null;
    let reachableSet = null;
    if (isFormationEntity(selectedFormation) || isPhysicalStrategicUnit(selectedFormation)) {
        const hoverKey = `${selectedFormation.id}|${selectedFormation.tileId || selectedFormation.territoryId}|${runtime.state.hoveredTileId || runtime.state.hoveredTerritoryId || ''}|${runtime.state.selectedTileId || ''}|${runtime.state.frontlineOrderMode ? 1 : 0}|${tacticalTiles?.ownerRevision ?? tacticalTiles?.revision ?? 0}|${runtime.state.language}`;
        if (
            runtime._hoverPreviewCache
            && runtime._hoverPreviewCache.key === hoverKey
            && runtime._hoverPreviewCache.territoriesRef === territories
            && runtime._hoverPreviewCache.diplomacyRef === sandbox?.diplomacy
            && runtime._hoverPreviewCache.formationRef === selectedFormation
        ) {
            hoveredTargetPreview = runtime._hoverPreviewCache.preview;
            reachableSet = runtime._hoverPreviewCache.reachableSet;
        } else {
            hoveredTargetPreview = runtime.buildHoverOrderPreview(selectedFormation);
            reachableSet = hoveredTargetPreview
                ? new Map((hoveredTargetPreview.reachableTargets || []).map((item) => [item.tileId || item.territoryId, item]))
                : null;
            runtime._hoverPreviewCache = {
                key: hoverKey,
                territoriesRef: territories,
                diplomacyRef: sandbox?.diplomacy,
                formationRef: selectedFormation,
                preview: hoveredTargetPreview,
                reachableSet,
            };
        }
    } else {
        runtime._hoverPreviewCache = null;
    }

    if (hasTacticalTiles && runtime.dynamicFrontlineEngine) {
        runtime.dynamicFrontlineEngine.sync({
            tacticalTiles,
            factions,
            sandbox,
            diplomaticTies: runtime.state.data?.diplomaticTies || null,
            coalitionTarget: runtime.state.data?.coalitionTarget || null,
            elapsedSec,
        });
    } else if (hasSovereignty && runtime.sovereigntyRenderer && campaignMap?.regionsById) {
        runtime.sovereigntyRenderer.sync({
            sovereigntyField,
            factions,
            sandbox,
            diplomaticTies: runtime.state.data?.diplomaticTies || null,
            coalitionTarget: runtime.state.data?.coalitionTarget || null,
            skipBorderCurves: isPixelSandbox,
        });
    }
    if (!hasTacticalTiles && runtime.frontlineField && campaignMap?.regionsById) {
        runtime.frontlineField.sync({
            territories,
            factions,
            sandbox,
            diplomaticTies: runtime.state.data?.diplomaticTies || null,
            coalitionTarget: runtime.state.data?.coalitionTarget || null,
            motionState,
            elapsedSec,
        });
    }
    const humanFaction = (runtime.state.humanFactionId && factions?.[runtime.state.humanFactionId])
        ? factions[runtime.state.humanFactionId]
        : (Object.values(factions || {}).find((f) => f?.isHuman) || null);
    let visibleTerritoryIds = null;
    let visibleTileIds = null;
    if (runtime.state.fogOfWarEnabled && humanFaction?.id) {
        const simBucket = Math.floor((Number.isFinite(simNow) ? simNow : 0) / 2000);
        const ownerRev = hasTacticalTiles ? (Number(tacticalTiles?.ownerRevision ?? tacticalTiles?.revision) || 0) : -1;
        const fogCache = runtime._fogCache;
        if (
            fogCache
            && fogCache.humanId === humanFaction.id
            && fogCache.territoriesRef === territories
            && fogCache.factionsRef === factions
            && fogCache.tiesRef === runtime.state.data?.diplomaticTies
            && fogCache.diploRef === sandbox?.diplomacy
            && fogCache.cogRef === sandbox?.cognitiveOps
            && fogCache.simBucket === simBucket
            && fogCache.ownerRev === ownerRev
        ) {
            visibleTerritoryIds = fogCache.visible;
            visibleTileIds = fogCache.visibleTiles;
        } else {
            const fullStateCtx = {
                factions,
                territories,
                totalWarSandbox: sandbox,
                diplomaticTies: runtime.state.data?.diplomaticTies || {},
                coalitionTarget: runtime.state.data?.coalitionTarget || null,
                simulationTimeMs: Number(runtime.state.data?.simulationTimeMs) || 0,
            };
            const intelStatus = computeFactionIntelSuppression(fullStateCtx, humanFaction.id);
            visibleTerritoryIds = getVisibleTerritoryIds(
                humanFaction.id,
                territories,
                Array.isArray(humanFaction.scouted_territories) ? humanFaction.scouted_territories : [],
                { maxHops: intelStatus.effectiveVisibilityHops },
            );
            // 军事同盟共享战区侦察视野
            const allies = getAlliedFactionIds(fullStateCtx, humanFaction.id);
            allies.forEach((allyId) => {
                const allyVis = getVisibleTerritoryIds(allyId, territories, [], { maxHops: Math.max(1, intelStatus.effectiveVisibilityHops - 1) });
                allyVis.forEach((tid) => visibleTerritoryIds.add(tid));
            });

            if (hasTacticalTiles && campaignMap?.tileAdjacencyById) {
                const friendlySet = new Set([humanFaction.id, ...allies]);
                const scoutedSet = new Set(Array.isArray(humanFaction.scouted_territories) ? humanFaction.scouted_territories : []);
                const maxTileHops = Math.max(2, (intelStatus.effectiveVisibilityHops || 1) * 2);
                const seenTiles = new Set();
                const queue = [];
                const ownerByTileId = tacticalTiles.ownerByTileId;
                for (const tid in ownerByTileId) {
                    if (!Object.hasOwn(ownerByTileId, tid)) continue;
                    const own = ownerByTileId[tid];
                    const tile = campaignMap.tilesById?.[tid];
                    if ((own && friendlySet.has(own)) || (tile && scoutedSet.has(tile.stateId))) {
                        seenTiles.add(tid);
                        queue.push([tid, 0]);
                    }
                }
                const entitiesById = sandbox?.entities?.byId || {};
                for (const eid in entitiesById) {
                    if (!Object.hasOwn(entitiesById, eid)) continue;
                    const ent = entitiesById[eid];
                    if (ent && ent.state !== 'dead' && ent.tileId && friendlySet.has(ent.factionId) && !seenTiles.has(ent.tileId)) {
                        seenTiles.add(ent.tileId);
                        queue.push([ent.tileId, 0]);
                    }
                }
                for (let head = 0; head < queue.length; head += 1) {
                    const [curTid, dist] = queue[head];
                    if (dist >= maxTileHops) continue;
                    const nbs = campaignMap.tileAdjacencyById[curTid] || [];
                    for (let i = 0; i < nbs.length; i += 1) {
                        const nb = nbs[i];
                        if (!seenTiles.has(nb)) {
                            seenTiles.add(nb);
                            queue.push([nb, dist + 1]);
                        }
                    }
                }
                visibleTileIds = seenTiles;
            }

            runtime._fogCache = {
                humanId: humanFaction.id,
                territoriesRef: territories,
                factionsRef: factions,
                tiesRef: runtime.state.data?.diplomaticTies,
                diploRef: sandbox?.diplomacy,
                cogRef: sandbox?.cognitiveOps,
                simBucket,
                ownerRev,
                visible: visibleTerritoryIds,
                visibleTiles: visibleTileIds,
            };
        }
    } else {
        runtime._fogCache = null;
    }

    const skipStateTextureInPixelPolitical = isPixelSandbox && (runtime.state.mapMode || 'POLITICAL') === 'POLITICAL';
    if (runtime.stateTexture && campaignMap?.regionsById && !skipStateTextureInPixelPolitical) {
        runtime.stateTexture.sync({
            campaignMap,
            territories,
            factions,
            sandbox,
            tacticalTiles,
            motionState,
            mapMode: runtime.state.mapMode,
            selectedTerritoryId: runtime.state.selectedTerritoryId,
            selectedTileId: runtime.state.selectedTileId,
            hoveredTerritoryId: runtime.state.hoveredTerritoryId,
            hoveredTileId: runtime.state.hoveredTileId,
            reachableSet,
            visibleTerritoryIds,
            visibleTileIds,
            elapsedSec,
        });
    }
    if (runtime.baseProps?.seaMat?.uniforms?.uTime) {
        runtime.baseProps.seaMat.uniforms.uTime.value = elapsedSec;
    }
    if (runtime.structuresMgr?.group?.userData?.windTimeUniform) {
        runtime.structuresMgr.group.userData.windTimeUniform.value = elapsedSec;
    }
    const showTerritoryOverlay = runtime.state.showTerritoryOverlay !== false;
    if (runtime.terrainMaterial) {
        runtime.terrainMaterial.uniforms.uTime.value = elapsedSec;
        if (runtime.terrainMaterial.uniforms.uHasSovereignty) {
            const useDynSov = Boolean((hasTacticalTiles && runtime.dynamicFrontlineEngine) || hasSovereignty);
            runtime.terrainMaterial.uniforms.uHasSovereignty.value = useDynSov ? 1 : 0;
        }
        if (runtime.terrainMaterial.uniforms.uShowTerritoryOverlay) {
            runtime.terrainMaterial.uniforms.uShowTerritoryOverlay.value = showTerritoryOverlay ? 1 : 0;
        }
    }
    if (runtime.tileSeamLines) {
        // 仅在武装“铺设铁路 / 前线工事”建造模式时轻柔浮现内部微地块定位网格，平时保持自然真实地貌！
        runtime.tileSeamLines.visible = Boolean(runtime.state.armedBuildSiteKind);
    }

    if (campaignMap?.regionsById) {
        // 彻底移除防线/战线丝带渲染，仅保留干净自然的实控疆域地貌染色！
        if (runtime.frontlineLayer?.group) {
            runtime.frontlineLayer.group.visible = false;
        }
        const showLegacyHexRails = !isPixelSandbox && runtime.state.showRailFlow !== false;
        const isSimPaused = Boolean(runtime.state.isPaused || runtime.state.data?.isPaused || runtime.state.data?.gameStatus === 'paused');
        const simSpeed = Number(runtime.state.simulationSpeed ?? runtime.state.data?.simulationSpeed ?? 1);
        if (showLegacyHexRails) {
            runtime._legacyRailsHidden = false;
            runtime.lastRenderedRailSegments = runtime.railFlowLayer?.sync({
                campaignMap,
                territories,
                factions,
                sandbox,
                tacticalTiles,
                regionElevById: runtime.regionElevById,
                tileElevById: runtime.tileElevById,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                theme,
                elapsedSec,
                enabled: true,
            }) ?? 0;
            runtime.lastActiveRailTrains = runtime.railTrainLayer?.sync({
                campaignMap,
                tacticalTiles,
                factions,
                regionElevById: runtime.regionElevById,
                tileElevById: runtime.tileElevById,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                elapsedSec,
                dt,
                isPaused: isSimPaused,
                simulationSpeed: simSpeed,
                enabled: true,
            }) ?? 0;
        } else if (!runtime._legacyRailsHidden) {
            runtime._legacyRailsHidden = true;
            if (runtime.railFlowLayer?.group) runtime.railFlowLayer.group.visible = false;
            if (runtime.railTrainLayer?.group) runtime.railTrainLayer.group.visible = false;
            runtime.lastRenderedRailSegments = 0;
            runtime.lastActiveRailTrains = 0;
        }
        if (runtime.riversGroup) {
            const hideStaticRails = isPixelSandbox || (runtime.state.showRailFlow !== false && runtime.lastRenderedRailSegments > 0);
            if (hideStaticRails !== runtime._lastHideStaticRails) {
                runtime._lastHideStaticRails = hideStaticRails;
                runtime.riversGroup.children.forEach((child) => {
                    if (child?.userData?.isStaticRails) {
                        child.visible = !hideStaticRails;
                    }
                });
            }
        }
        const battlefieldSim = isPixelSandbox
            ? getBattlefieldSimulation(runtime.state.data?.battlefieldSessionId)
            : null;
        runtime.structuresMgr.sync({
            campaignMap,
            territories,
            sandbox,
            tacticalTiles,
            worldSites: runtime.state.data?.worldSites || null,
            pixelSandboxEnabled: isPixelSandbox,
            sampleSurfaceElev: runtime.sampleSurfaceElev,
            sampleSurfaceSlope: runtime.sampleSurfaceSlope,
            regionElevById: runtime.regionElevById,
            tileElevById: runtime.tileElevById,
            theme,
        });
        if (battlefieldSim?.isLocalWorkerReplica) {
            sampleBattlefieldPresentation(battlefieldSim, performance.now(), isSimPaused);
        } else if (isPixelSandbox && battlefieldSim && !isSimPaused && runtime.state.data?.campaignMap) {
            const rate = Number.isFinite(simSpeed) && simSpeed > 0 ? simSpeed : 1;
            battlefieldSim.advanceRenderFrame(actionSec * rate, runtime.state.data);
        }
        runtime.renderedMedicalOffloadSigns = syncMedicalOffloadSigns(runtime,
            isPixelSandbox && !hasTacticalTiles ? battlefieldSim : null, humanFaction?.id);
        runtime.renderedCivicShuttles = syncCivicShuttleDisplay(runtime,
            isPixelSandbox && !hasTacticalTiles ? battlefieldSim : null, humanFaction?.id);
        const civicFrameProfile = isPixelSandbox && battlefieldSim ? readPresentationProfile() : null;
        // Resolve shared door transforms before hands and feet, including the first frame after an upgrade.
        if (!hasTacticalTiles) {
            runtime.worldSitesLayer?.sync({
                campaignMap,
                worldSites: runtime.state.data?.worldSites || null,
                factions,
                regionElevById: runtime.regionElevById,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                theme,
            });
            runtime.worldSitesLayer?.animate?.({
                elapsedSec,
                dt,
                isPaused: isSimPaused,
                gpuParticles: runtime.gpuParticlesLayer,
                battlefieldSim,
                interactionsOnly: cameraMoving, // A hand still needs its door handle while the camera pans.
                managedAmbient: isPixelSandbox,
                civicData: runtime.state.data,
                reducedCivicMotion: !civicFrameProfile?.motion,
                viewerFactionId: humanFaction?.id,
            });
        } else if (runtime.worldSitesLayer?.staticGroup?.children?.length > 0) {
            runtime.worldSitesLayer.clear?.();
        }
        if (!isPixelSandbox || !battlefieldSim) {
            if(runtime._civicFreightTrail)disposeCivicFreightTrail(runtime);
            if(runtime.ambientPresentation)runtime.ambientPresentation.reset();
            runtime.civicFrameProfile=null;
        }
        if (isPixelSandbox && battlefieldSim) {
            runtime.civicFrameProfile = civicFrameProfile;
            if (!cameraMoving) runtime.footpathLayer?.sync(battlefieldSim, elapsedSec);
            let resolvedSelUnitIdx = -1;
            const selUnit = runtime.state.selectedUnit;
            if (selUnit) {
                if (
                    Number.isInteger(selUnit.unitIdx)
                    && selUnit.unitIdx >= 0
                    && battlefieldSim.alive?.[selUnit.unitIdx]
                    && (!selUnit.unitUid || battlefieldSim.unitUid?.[selUnit.unitIdx] === selUnit.unitUid)
                ) {
                    resolvedSelUnitIdx = selUnit.unitIdx;
                } else if (selUnit.unitUid && typeof battlefieldSim.findUnitIdxByUid === 'function') {
                    resolvedSelUnitIdx = battlefieldSim.findUnitIdxByUid(selUnit.unitUid);
                }
                if (
                    runtime.state.followSelectedUnit
                    && resolvedSelUnitIdx >= 0
                    && battlefieldSim.alive?.[resolvedSelUnitIdx]
                    && typeof runtime.cameraCtrl?.panTargetTowardsPlane === 'function'
                ) {
                    runtime.cameraCtrl.panTargetTowardsPlane(battlefieldSim.x[resolvedSelUnitIdx], battlefieldSim.y[resolvedSelUnitIdx], Math.min(1, dt * 5.0));
                } else if (runtime.state.followSelectedUnit && resolvedSelUnitIdx >= 0 && battlefieldSim.alive?.[resolvedSelUnitIdx]) {
                    runtime.focusPlane?.(battlefieldSim.x[resolvedSelUnitIdx], battlefieldSim.y[resolvedSelUnitIdx], { immediate: false });
                }
            }
            const groundBounds = typeof runtime.cameraCtrl?.computeGroundPlaneBounds === 'function'
                ? runtime.cameraCtrl.computeGroundPlaneBounds(0.05)
                : null;
            const ambient=runtime.ambientPresentation ??= new AmbientPresentation(runtime.scene);
            ambient.step({ profile:civicFrameProfile, bounds:groundBounds, chimneyAnchors:runtime.worldSitesLayer?._chimneyAnchors,
                dt, paused:isSimPaused, dpr:runtime.dpr, cameraDistance:runtime.cameraCtrl.distance, visibility:visibleTerritoryIds });
            const visualState = runtime.state.data;
            const civicCursor = runtime.readCivicAudioSnapshot ? runtime.readCivicAudioSnapshot() : visualState;
            const civicProjection = runtime.civicAudioProjection ??= makeCivicAudioObserverProjection();
            const civicState = civicProjection(visualState, civicCursor);
            syncCivicFeedback(runtime, { sim:battlefieldSim, state:civicState ?? visualState,
                factionId:humanFaction?.id, bounds:groundBounds, visibility:visibleTerritoryIds,
                paused:!civicState || isSimPaused || Boolean(civicCursor?.isPaused), elapsedSec, profile:civicFrameProfile });
            syncCivicFreightTrail(runtime,{sim:battlefieldSim,state:visualState,factionId:humanFaction?.id,
                bounds:groundBounds,visibility:visibleTerritoryIds,paused:isSimPaused,allowLive:Boolean(civicState),profile:civicFrameProfile});
            runtime.lastRenderedVoxelUnits = runtime.voxelUnitsLayer?.sync({
                battlefieldSim,
                residentialDoors: runtime.worldSitesLayer?.residentialDoors,
                factions,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                sampleSurfaceNormal: runtime.sampleSurfaceNormal || null,
                detailScale: runtime.cameraCtrl.getDetailScale(),
                gpuParticles: runtime.gpuParticlesLayer,
                volumetricVfx: runtime.volumetricVfxLayer,
                ribbonTrails: runtime.ribbonTrailsLayer,
                selectedUnitIdx: resolvedSelUnitIdx,
                medicalAudio: { camera: runtime.cameraCtrl.camera, factionId: humanFaction?.id ?? null, bounds: groundBounds },
                elapsedSec,
                renderDt: dt,
                isPaused: isSimPaused,
                simulationSpeed: simSpeed,
                groundBounds,
                enabled: true,
            }) ?? 0;
            runtime.lastRenderedSandboxConvoys = runtime.sandboxConvoysLayer?.sync({
                battlefieldSim,
                factions,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                sampleSurfaceNormal: runtime.sampleSurfaceNormal || null,
                gpuParticles: runtime.gpuParticlesLayer,
                volumetricVfx: runtime.volumetricVfxLayer,
                ribbonTrails: runtime.ribbonTrailsLayer,
                elapsedSec,
                renderDt: dt,
                isPaused: isSimPaused,
                simulationSpeed: simSpeed,
                groundBounds,
                enabled: true,
            }) ?? 0;
            runtime.lastRenderedProjectiles = runtime.projectilesLayer?.sync({
                runtime,
                battlefieldSim,
                factions,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                gpuParticles: runtime.gpuParticlesLayer,
                volumetricVfx: runtime.volumetricVfxLayer,
                ribbonTrails: runtime.ribbonTrailsLayer,
                elapsedSec,
                renderDt: dt,
                isPaused: isSimPaused,
                groundBounds,
                enabled: true,
            }) ?? 0;
            runtime.volumetricVfxLayer?.step(dt, elapsedSec, isSimPaused);
            runtime.ribbonTrailsLayer?.syncAndStep({
                battlefieldSim,
                sampleSurfaceElev: runtime.sampleSurfaceElev,
                projectilesLayer: runtime.projectilesLayer,
                dt,
                isPaused: isSimPaused,
            });
            const nextRailVer = battlefieldSim?.railCorridorVersion ?? 0;
            if (nextRailVer !== runtime._lastTreeRailClearVer && Array.isArray(battlefieldSim?.railCorridors) && battlefieldSim.railCorridors.length > 0) {
                runtime._lastTreeRailClearVer = nextRailVer;
                runtime.structuresMgr?.group?.userData?.clearTreesAroundWorldSites?.(runtime.state.data?.worldSites, battlefieldSim.railCorridors);
            }
        } else {
            if (runtime.voxelUnitsLayer?.group) runtime.voxelUnitsLayer.group.visible = false;
            if (runtime.projectilesLayer?.group) runtime.projectilesLayer.group.visible = false;
            if (runtime.sandboxConvoysLayer?.group) runtime.sandboxConvoysLayer.group.visible = false;
            runtime.lastRenderedProjectiles = 0;
            runtime.lastRenderedSandboxConvoys = 0;
        }
        const strategicModelCount = runtime.unitsLayer?.sync({
            campaignMap,
            territories,
            factions,
            sandbox,
            worldSites: runtime.state.data?.worldSites,
            tacticalTiles,
            regionElevById: runtime.regionElevById,
            tileElevById: runtime.tileElevById,
            sampleSurfaceElev: runtime.sampleSurfaceElev,
            motionState,
            frontlineField: hasTacticalTiles ? runtime.dynamicFrontlineEngine : runtime.frontlineField,
            visibleTerritoryIds,
            visibleTileIds,
            humanFactionId: humanFaction?.id ?? null,
            elapsedSec,
            dt,
            isPaused: isSimPaused,
            simulationSpeed: simSpeed,
            onlySpecialized: isPixelSandbox,
            battlefieldSim,
        }) ?? 0;
        runtime.lastRenderedUnitModels = strategicModelCount
            + (isPixelSandbox && battlefieldSim ? runtime.lastRenderedVoxelUnits : 0);
        if (runtime.gpuParticlesLayer) {
            runtime.lastRenderedGpuParticles = runtime.gpuParticlesLayer.step({
                dt,
                elapsedSec,
                pixelRatio: runtime.dpr || 1.5,
                cameraCtrl: runtime.cameraCtrl,
                isDark: theme.key === 'dark_ops',
                isPaused: isSimPaused,
                ambientMotes: !isPixelSandbox,
            });
            // 将爆炸 / 近战 / 时代跃迁强光请求分配给 3 盏动态点光源，真实照亮周遭地形与建筑立面！
            if (Array.isArray(runtime.flashLightSlots) && runtime.flashLightSlots.length > 0) {
                const flashes = runtime.gpuParticlesLayer.consumeFlashLights();
                for (let f = 0; f < flashes.length; f += 1) {
                    const req = flashes[f];
                    let bestSlot = runtime.flashLightSlots[0];
                    for (let s = 1; s < runtime.flashLightSlots.length; s += 1) {
                        if (runtime.flashLightSlots[s].light.intensity < bestSlot.light.intensity) {
                            bestSlot = runtime.flashLightSlots[s];
                        }
                    }
                    if (req.intensity >= bestSlot.light.intensity * 0.7) {
                        bestSlot.light.color.setHex(req.colorHex || 0xfb923c);
                        bestSlot.light.position.set(req.wx, req.wy, req.wz);
                        bestSlot.light.distance = req.distance || 14;
                        bestSlot.peakIntensity = req.intensity || 6;
                        bestSlot.duration = Math.max(0.12, req.decaySec || 0.35);
                        bestSlot.age = 0;
                        bestSlot.light.intensity = bestSlot.peakIntensity;
                        bestSlot.light.visible = bestSlot.peakIntensity > 0.01;
                    }
                }
                const safeDt = isSimPaused ? 0 : Math.min(0.05, Math.max(0, dt));
                for (let s = 0; s < runtime.flashLightSlots.length; s += 1) {
                    const slot = runtime.flashLightSlots[s];
                    if (slot.light.intensity <= 0.01) {
                        if (slot.light.visible) slot.light.visible = false;
                        continue;
                    }
                    slot.age += safeDt;
                    const u = Math.max(0, Math.min(1, slot.age / slot.duration));
                    const decay = (1 - u) * (1 - u);
                    const nextI = u >= 1 ? 0 : slot.peakIntensity * decay;
                    slot.light.intensity = nextI;
                    slot.light.visible = nextI > 0.01;
                }
            }
        }
        if (isPixelSandbox) {
            if (runtime.indicatorsMgr?.group) runtime.indicatorsMgr.group.visible = false;
            runtime.lastRenderedArrowCount = 0;
        } else {
            if (runtime.indicatorsMgr?.group) runtime.indicatorsMgr.group.visible = true;
            runtime.lastRenderedArrowCount = runtime.indicatorsMgr.sync({
                campaignMap,
                regionElevById: runtime.regionElevById,
                tileElevById: runtime.tileElevById,
                factions,
                sandbox,
                tacticalTiles,
                operations: runtime.state.data?.operations || {},
                territories,
                selectedTerritoryId: runtime.state.selectedTerritoryId,
                hoveredTargetPreview,
                motionState,
                theme,
                elapsedSec,
            });
        }
        if (!isPixelSandbox || (runtime.combatVfxMgr?.pulses?.length > 0) || (runtime.combatVfxMgr?.missiles?.length > 0) || (runtime.combatVfxMgr?.airNavalEvents?.length > 0)) {
            runtime.combatVfxMgr.sync({
                dt,
                elapsedSec,
                campaignMap,
                regionElevById: runtime.regionElevById,
                tileElevById: runtime.tileElevById,
                territories,
                factions,
                sandbox,
                tacticalTiles,
                motionState,
                frontlineField: hasTacticalTiles ? runtime.dynamicFrontlineEngine : runtime.frontlineField,
            });
        }
    }

    syncCivilPlacementPreview(runtime);
    runtime.renderer.render(runtime.scene, runtime.cameraCtrl.camera);

    const nextBubbleHitBoxes = runtime._bubbleHitBoxesScratch || (runtime._bubbleHitBoxesScratch = []);
    nextBubbleHitBoxes.length = 0;
    const overlayArgs = runtime._overlayFrameArgs || (runtime._overlayFrameArgs = {});
    overlayArgs.width = runtime.width;
    overlayArgs.height = runtime.height;
    overlayArgs.dpr = runtime.dpr;
    overlayArgs.camera = runtime.cameraCtrl;
    overlayArgs.campaignMap = campaignMap;
    overlayArgs.regionElevById = runtime.regionElevById;
    overlayArgs.tileElevById = runtime.tileElevById;
    overlayArgs.territories = territories;
    overlayArgs.factions = factions;
    overlayArgs.sandbox = sandbox;
    overlayArgs.tacticalTiles = tacticalTiles;
    overlayArgs.simulationTimeMs = Number(runtime.state.data?.simulationTimeMs) || 0;
    overlayArgs.selectedTerritoryId = runtime.state.selectedTerritoryId;
    overlayArgs.selectedFormationId = runtime.state.selectedFormationId;
    overlayArgs.selectedFormationIds = runtime.state.selectedFormationIds;
    overlayArgs.hoveredTargetPreview = hoveredTargetPreview;
    overlayArgs.hoveredPlanePos = runtime.state.hoveredPlanePos;
    overlayArgs.hoveredTileId = runtime.state.hoveredTileId;
    overlayArgs.hoveredSiteId = runtime.state.hoveredSiteId || null;
    overlayArgs.armedBuildSiteKind = runtime.state.armedBuildSiteKind;
    overlayArgs.sovereigntyField = sovereigntyField;
    overlayArgs.worldSites = runtime.state.data?.worldSites || null;
    overlayArgs.pixelSandboxEnabled = isPixelSandbox;
    overlayArgs.battlefieldSim = isPixelSandbox ? getBattlefieldSimulation(runtime.state.data?.battlefieldSessionId) : null;
    overlayArgs.battlefieldSummary = runtime.state.data?.battlefieldSummary || null;
    overlayArgs.sampleSurfaceElev = runtime.sampleSurfaceElev || null;
    overlayArgs.selectedCorpsId = runtime.state.selectedCorpsId ?? null;
    overlayArgs.sandboxOrderTool = runtime.state.sandboxOrderTool || null;
    overlayArgs.frontlineDraft = runtime.frontlineDraft || null;
    overlayArgs.diplomaticTies = runtime.state.data?.diplomaticTies || null;
    overlayArgs.coalitionTarget = runtime.state.data?.coalitionTarget || null;
    overlayArgs.motionState = motionState;
    overlayArgs.frontlineField = hasTacticalTiles ? runtime.dynamicFrontlineEngine : runtime.frontlineField;
    overlayArgs.sovereigntyAnchors = runtime.sovereigntyRenderer?.partitionAnchorsByKey || null;
    overlayArgs.unitsLayer = runtime.unitsLayer || null;
    overlayArgs.cardSmoothingMap = runtime.cardSmoothingMap;
    overlayArgs.bubbleSmoothingMap = runtime.bubbleSmoothingMap;
    overlayArgs.dt = dt;
    overlayArgs.theme = theme;
    overlayArgs.language = runtime.state.language;
    overlayArgs.mapMode = runtime.state.mapMode;
    overlayArgs.elapsedSec = elapsedSec;
    overlayArgs.broadcastBubbles = runtime.state.broadcastBubbles;
    overlayArgs.showAiBubbles = runtime.state.showAiBubbles !== false;
    overlayArgs.visibleTerritoryIds = visibleTerritoryIds;
    overlayArgs.visibleTileIds = visibleTileIds;
    overlayArgs.humanFactionId = humanFaction?.id ?? null;
    overlayArgs.civicFreightRoute = runtime.state.civicFreightRoute;
    overlayArgs.civicFreightTelemetry = runtime.civicFreightTelemetry || (runtime.civicFreightTelemetry = { drawn: false });
    overlayArgs.marqueeBox = runtime.marqueeBox;
    overlayArgs.eventWallClockByKey = runtime.eventWallClockByKey;
    overlayArgs.outBubbleHitBoxes = nextBubbleHitBoxes;
    overlayArgs.overlayCache = runtime._overlayCache || null;
    overlayArgs.isPaused = Boolean(runtime.state.isPaused || runtime.state.data?.isPaused || runtime.state.data?.gameStatus === 'paused');
    runtime.flagHitBoxes = renderWebglOverlayFrame(runtime.overlayCtx, overlayArgs);
    runtime.civicFreightLinkDrawn = runtime.civicFreightTelemetry.drawn;
    runtime.bubbleHitBoxes = nextBubbleHitBoxes;

    const debugKey = `${runtime.cameraCtrl.preset}|${runtime.cameraCtrl.getZoomPercent()}|${runtime.cameraCtrl.getPitchDeg()}|${runtime.cameraCtrl.isAtMinZoom?.() ? 1 : 0}|${runtime.cameraCtrl.isAtMaxZoom?.() ? 1 : 0}`;
    const nowMs = performance.now();
    const justSettled = !cameraMoving && runtime.wasCameraMoving;
    runtime.wasCameraMoving = cameraMoving;
    if (justSettled || (debugKey !== runtime.lastEmittedDebugKey && (!cameraMoving || nowMs - runtime.lastEmittedTelemetryMs > 55))) {
        runtime.lastEmittedDebugKey = debugKey;
        runtime.lastEmittedTelemetryMs = nowMs;
        runtime.emitDebug();
    }
}
