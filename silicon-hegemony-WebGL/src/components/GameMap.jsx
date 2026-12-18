import React, { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { summarizeSettlementForTerritory, summarizeTerritoryEntities } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import MapRuntimeWebgl3dBridge from './MapRuntimeWebgl3dBridge.jsx';
import TerritoryHoverTooltip from './hud/TerritoryHoverTooltip.jsx';
import TerritoryInspectorCard from './hud/TerritoryInspectorCard.jsx';

import { useI18n } from '../i18n/I18nContext.jsx';

const EMPTY_OBJ = Object.freeze({});
const EMPTY_HOVER = Object.freeze({ position: null, territoryId: null, planePos: null, tileId: null, siteId: null });

const MapHoverPopover = React.memo(forwardRef(function MapHoverPopover({
    data,
    territories,
    factions,
    mapMode,
    selectedTerritoryId,
    selectedTileId,
    selectedFormationId,
}, ref) {
    const [hoverState, setHoverState] = useState(EMPTY_HOVER);
    const boxRef = useRef(null);
    const hoverKeyRef = useRef('');
    const posRef = useRef(null);

    useImperativeHandle(ref, () => ({
        setHover(next) {
            if (!next || !next.position || (!next.territoryId && !next.siteId)) {
                if (hoverKeyRef.current !== '') {
                    hoverKeyRef.current = '';
                    posRef.current = null;
                    setHoverState(EMPTY_HOVER);
                }
                return;
            }
            const qx = Array.isArray(next.planePos) ? Math.round(next.planePos[0] * 1000) : '';
            const qy = Array.isArray(next.planePos) ? Math.round(next.planePos[1] * 1000) : '';
            // 悬停在同一建筑/六角格上微移鼠标时直接通过 GPU transform 更新浮层坐标，零 React 协调开销！
            const contentKey = next.siteId
                ? `site:${next.siteId}`
                : (next.tileId
                    ? `tile:${next.tileId}`
                    : `t:${next.territoryId || ''}:${qx},${qy}`);
            posRef.current = next.position;
            if (contentKey === hoverKeyRef.current && boxRef.current) {
                const { left, top, flipUp } = next.position;
                boxRef.current.style.transform = flipUp
                    ? `translate3d(${left}px, ${top}px, 0) translateY(-100%)`
                    : `translate3d(${left}px, ${top}px, 0)`;
                return;
            }
            hoverKeyRef.current = contentKey;
            setHoverState(next);
        },
        clearHover() {
            if (hoverKeyRef.current !== '') {
                hoverKeyRef.current = '';
                posRef.current = null;
                setHoverState(EMPTY_HOVER);
            }
        },
    }), []);

    const popoverTerritory = territories?.[hoverState.territoryId];
    const popoverFaction = popoverTerritory?.owner ? factions?.[popoverTerritory.owner] : null;
    const popoverEntitySummary = useMemo(
        () => (hoverState.territoryId ? summarizeTerritoryEntities(data.totalWarSandbox, hoverState.territoryId) : null),
        [data.totalWarSandbox, hoverState.territoryId],
    );
    const popoverSettlementSummary = useMemo(
        () => (hoverState.territoryId ? summarizeSettlementForTerritory(data.totalWarSandbox, hoverState.territoryId) : null),
        [data.totalWarSandbox, hoverState.territoryId],
    );

    const pos = posRef.current || hoverState.position;
    const hasValidAnchor = Boolean(pos && Number.isFinite(pos.left) && Number.isFinite(pos.top));
    const isHoveringSelectedTarget = hoverState.tileId
        ? hoverState.tileId === selectedTileId
        : hoverState.territoryId === selectedTerritoryId;
    const isHoveringBuilding = Boolean(hoverState.siteId && data.worldSites?.byId?.[hoverState.siteId]);
    const isOpen = hasValidAnchor && !selectedFormationId && (isHoveringBuilding || !isHoveringSelectedTarget);
    if (!isOpen) return null;

    const transformStr = pos.flipUp
        ? `translate3d(${pos.left}px, ${pos.top}px, 0) translateY(-100%)`
        : `translate3d(${pos.left}px, ${pos.top}px, 0)`;

    return (
        <div
            id="territory-popover"
            ref={boxRef}
            style={{
                position: 'fixed',
                left: 0,
                top: 0,
                transform: transformStr,
                pointerEvents: 'none',
                zIndex: 1300,
                willChange: 'transform',
            }}
        >
            <TerritoryHoverTooltip
                territory={popoverTerritory}
                faction={popoverFaction}
                factions={factions}
                mapMode={mapMode}
                entitySummary={popoverEntitySummary}
                settlementSummary={popoverSettlementSummary}
                totalWarSandbox={data.totalWarSandbox}
                campaignMap={data.campaignMap}
                tacticalTiles={data.tacticalTiles}
                hoveredTileId={hoverState.tileId}
                sovereigntyField={data.sovereigntyField}
                hoveredPlanePos={hoverState.planePos}
                worldSites={data.worldSites}
                hoveredSiteId={hoverState.siteId}
                pixelSandboxEnabled={Boolean(data.pixelSandboxEnabled)}
            />
        </div>
    );
}));

function GameMap({ data, commandDrawerOpen, onOpenMapInspection, civicInspectionRequest }) {
    const { t } = useI18n();
    const { territories, factions } = data;
    const mapMode = useSelector(selectMapMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const selectedTileId = useSelector((state) => state.game.view.selectedTileId);
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const isOnline = useSelector((state) => Boolean(state.room?.isOnline));
    const myOnlineFactionId = useSelector((state) => state.room?.myFactionId ?? null);
    const viewingTurn = useSelector((state) => state.history?.viewingTurn ?? -1);
    const liveOperations = useSelector((state) => state.game?.game?.operations);
    const hoverPopoverRef = useRef(null);

    const mapRenderData = useMemo(() => ({
        campaignMap: data.campaignMap || null,
        factions,
        territories,
        totalWarSandbox: data.totalWarSandbox,
        tacticalTiles: data.tacticalTiles || null,
        sovereigntyField: data.sovereigntyField || null,
        worldSites: data.worldSites || null,
        pixelSandboxEnabled: Boolean(data.pixelSandboxEnabled),
        battlefieldSessionId: data.battlefieldSessionId || null,
        battlefieldSummary: data.battlefieldSummary || null,
        diplomaticTies: data.diplomaticTies || null,
        coalitionTarget: data.coalitionTarget || null,
        operations: viewingTurn === -1 ? (liveOperations || data.operations || EMPTY_OBJ) : (data.operations || EMPTY_OBJ),
        simulationTimeMs: data.simulationTimeMs,
        turnSeed: data.turnSeed,
    }), [data.battlefieldSessionId, data.battlefieldSummary, data.campaignMap, data.coalitionTarget, data.diplomaticTies, data.operations, data.pixelSandboxEnabled, data.simulationTimeMs, data.sovereigntyField, data.tacticalTiles, data.totalWarSandbox, data.turnSeed, data.worldSites, factions, liveOperations, territories, viewingTurn]);

    const getClientPositionFromEvent = useCallback((event) => {
        if (!event) return null;
        if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
            const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
            const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
            const cardW = 278;
            const flipUp = event.clientY > vh - 248;
            const flipLeft = event.clientX > vw - cardW - 64;
            const left = flipLeft
                ? Math.max(14, event.clientX - cardW - 14)
                : Math.min(vw - cardW - 14, event.clientX + 16);
            const top = flipUp
                ? Math.max(58, event.clientY - 14)
                : Math.min(vh - 64, event.clientY + 16);
            return { left, top, flipUp };
        }
        return null;
    }, []);

    const handleTerritoryHover = useCallback((event, territoryId, planePos = null, tileId = null, siteId = null) => {
        const position = getClientPositionFromEvent(event);
        if (!position || (!territoryId && !siteId)) {
            hoverPopoverRef.current?.clearHover();
            return;
        }
        hoverPopoverRef.current?.setHover({ position, territoryId, planePos, tileId, siteId });
    }, [getClientPositionFromEvent]);

    const handleTerritoryOut = useCallback(() => {
        hoverPopoverRef.current?.clearHover();
    }, []);

    const selectedTerritory = territories[selectedTerritoryId];
    const selectedFaction = selectedTerritory?.owner ? factions[selectedTerritory.owner] : null;

    const selectedEntitySummary = useMemo(
        () => summarizeTerritoryEntities(data.totalWarSandbox, selectedTerritoryId),
        [data.totalWarSandbox, selectedTerritoryId],
    );
    const selectedSettlementSummary = useMemo(
        () => summarizeSettlementForTerritory(data.totalWarSandbox, selectedTerritoryId),
        [data.totalWarSandbox, selectedTerritoryId],
    );

    const activeFaction = useMemo(() => (
        isOnline
            ? (myOnlineFactionId && factions?.[myOnlineFactionId]?.isHuman ? factions[myOnlineFactionId] : null)
            : (Object.values(factions || EMPTY_OBJ).find((faction) => faction.isHuman) ?? null)
    ), [factions, isOnline, myOnlineFactionId]);

    return (
        <div style={{ width: '100%', height: '100%', position: 'relative' }}>
            <MapHoverPopover
                ref={hoverPopoverRef}
                data={data}
                territories={territories}
                factions={factions}
                mapMode={mapMode}
                selectedTerritoryId={selectedTerritoryId}
                selectedTileId={selectedTileId}
                selectedFormationId={selectedFormationId}
            />

            {data.campaignMap ? (
                <MapRuntimeWebgl3dBridge
                    data={mapRenderData}
                    commandDrawerOpen={commandDrawerOpen}
                    onOpenMapInspection={onOpenMapInspection}
                    civicInspectionRequest={civicInspectionRequest}
                    onTerritoryHover={handleTerritoryHover}
                    onTerritoryOut={handleTerritoryOut}
                />
            ) : (
                <div
                    aria-label="3D WebGL Sandtable loading"
                    role="status"
                    style={{
                        alignItems: 'center',
                        background: '#050b14',
                        color: '#cbd5e1',
                        display: 'flex',
                        fontSize: 13,
                        fontWeight: 700,
                        height: '100%',
                        justifyContent: 'center',
                        width: '100%',
                    }}
                >
                    {t('map3d.loading')}
                </div>
            )}

            <TerritoryInspectorCard
                territory={selectedTerritory}
                territories={territories}
                factions={factions}
                faction={selectedFaction}
                activeFaction={activeFaction}
                operations={data.operations || EMPTY_OBJ}
                mapMode={mapMode}
                entitySummary={selectedEntitySummary}
                settlementSummary={selectedSettlementSummary}
                totalWarSandbox={data.totalWarSandbox}
                campaignMap={data.campaignMap}
                tacticalTiles={data.tacticalTiles}
                selectedTileId={selectedTileId}
                worldSites={data.worldSites}
            />
        </div>
    );
}

export default React.memo(GameMap);
