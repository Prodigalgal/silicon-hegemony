/* global process */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Popover } from '@mui/material';
import { useSelector } from 'react-redux';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { summarizeSettlementForTerritory, summarizeTerritoryEntities } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import MapRuntimeBridge from './MapRuntimeBridge.jsx';
import MapRuntimeV3Bridge from './MapRuntimeV3Bridge.jsx';
import MapRuntimeStrategicBridge from './MapRuntimeStrategicBridge.jsx';
import TerritoryHoverTooltip from './hud/TerritoryHoverTooltip.jsx';
import TerritoryInspectorCard from './hud/TerritoryInspectorCard.jsx';

const LegacyGpuGlobeMap = dynamic(() => import('./legacy/GpuGlobeMap.jsx'), {
    loading: LegacyMapFallback,
    ssr: false,
});

function resolveMapRuntimeVersion() {
    const envRuntime = process.env.NEXT_PUBLIC_MAP_RUNTIME;
    if (envRuntime === 'v2' || envRuntime === 'v3') return envRuntime;
    if (typeof window === 'undefined') return 'v3';
    try {
        const runtimeParam = new URLSearchParams(window.location.search).get('mapRuntime');
        if (runtimeParam === 'v2' || runtimeParam === 'v3' || runtimeParam === 'legacy') return runtimeParam;
        const storedRuntime = window.localStorage?.getItem('SILICON_HEGEMONY_MAP_RUNTIME');
        if (storedRuntime === 'v2' || storedRuntime === 'v3' || storedRuntime === 'legacy') return storedRuntime;
    } catch {
        // ignore storage errors
    }
    return 'v3';
}

function LegacyMapFallback() {
    return (
        <div
            aria-label="Legacy GPU globe loading"
            role="status"
            style={{
                alignItems: 'center',
                background: '#050b14',
                color: '#cbd5e1',
                display: 'flex',
                fontSize: 12,
                fontWeight: 700,
                height: '100%',
                justifyContent: 'center',
                width: '100%',
            }}
        >
            Loading map runtime...
        </div>
    );
}

function buildFactionVisualSignature(factions = {}) {
    return Object.keys(factions || {}).sort().map((id) => {
        const f = factions[id] || {};
        return `${id}:${f.name || ''}:${f.color || ''}`;
    }).join('|');
}

function buildTerritoryVisualSignature(territories = {}, mapMode = 'POLITICAL') {
    const trackSupply = mapMode === 'SUPPLY';
    return Object.keys(territories || {}).sort().map((id) => {
        const t = territories[id] || {};
        return `${id}:${t.owner || ''}:${t.satisfaction ?? ''}:${trackSupply ? t.supply ?? 0 : ''}:${t.is_capital ? 1 : 0}:${t.is_blackout ? 1 : 0}`;
    }).join('|');
}

export default function GameMap({ data }) {
    const { territories, factions } = data;
    const mapMode = useSelector(selectMapMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const [mapRuntimeVersion] = useState(resolveMapRuntimeVersion);
    const [popoverState, setPopoverState] = useState({ position: null, territoryId: null });
    const legacyCacheRef = useRef({ factionSig: '', factions: {}, territorySig: '', territories: {} });

    const mapRenderData = useMemo(() => {
        if (data.campaignMap) {
            return {
                campaignMap: data.campaignMap,
                factions,
                territories,
                totalWarSandbox: data.totalWarSandbox,
                turnSeed: data.turnSeed,
            };
        }
        // V3 使用 SoA RenderDataPlane 与哈希修订门控，无需全量克隆 4500 地块。
        if (mapRuntimeVersion === 'v3') {
            return {
                factions,
                mapDisplayTerritoryIds: data.mapDisplayTerritoryIds ?? null,
                playableTerritoryIds: data.playableTerritoryIds ?? null,
                startView: data.startView ?? null,
                territories,
                totalWarSandbox: data.totalWarSandbox,
                turnSeed: data.turnSeed,
            };
        }

        const fSig = buildFactionVisualSignature(factions);
        if (legacyCacheRef.current.factionSig !== fSig) {
            legacyCacheRef.current.factionSig = fSig;
            legacyCacheRef.current.factions = Object.fromEntries(
                Object.entries(factions || {}).map(([id, f]) => [id, { color: f.color, id: f.id || id, name: f.name }]),
            );
        }
        const tSig = buildTerritoryVisualSignature(territories, mapMode);
        if (legacyCacheRef.current.territorySig !== tSig) {
            legacyCacheRef.current.territorySig = tSig;
            legacyCacheRef.current.territories = Object.fromEntries(
                Object.entries(territories || {}).map(([id, t]) => [id, { ...t, id: t.id || id }]),
            );
        }
        return {
            factions: legacyCacheRef.current.factions,
            mapDisplayTerritoryIds: data.mapDisplayTerritoryIds ? [...data.mapDisplayTerritoryIds] : null,
            playableTerritoryIds: data.playableTerritoryIds ? [...data.playableTerritoryIds] : null,
            startView: data.startView ? { ...data.startView } : null,
            territories: legacyCacheRef.current.territories,
            totalWarSandbox: data.totalWarSandbox,
            turnSeed: data.turnSeed,
        };
    }, [data, factions, mapMode, mapRuntimeVersion, territories]);

    const getClientPositionFromEvent = useCallback((event) => {
        if (!event) return null;
        if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
            return { left: event.clientX + 18, top: event.clientY + 18 };
        }
        const global = event.global || event.data?.global;
        const canvasRect = event.currentTarget?.canvas?.getBoundingClientRect?.();
        if (!global || !canvasRect) return null;
        return { left: canvasRect.left + global.x + 18, top: canvasRect.top + global.y + 18 };
    }, []);

    const handleTerritoryHover = useCallback((event, territoryId) => {
        const position = getClientPositionFromEvent(event);
        if (!position || !territoryId) {
            setPopoverState({ position: null, territoryId: null });
            return;
        }
        setPopoverState({ position, territoryId });
    }, [getClientPositionFromEvent]);

    const handleTerritoryOut = useCallback(() => {
        setPopoverState({ position: null, territoryId: null });
    }, []);

    const popoverTerritory = territories[popoverState.territoryId];
    const popoverFaction = popoverTerritory?.owner ? factions[popoverTerritory.owner] : null;
    const selectedTerritory = territories[selectedTerritoryId];
    const selectedFaction = selectedTerritory?.owner ? factions[selectedTerritory.owner] : null;

    const popoverEntitySummary = useMemo(
        () => summarizeTerritoryEntities(data.totalWarSandbox, popoverState.territoryId),
        [data.totalWarSandbox, popoverState.territoryId],
    );
    const popoverSettlementSummary = useMemo(
        () => summarizeSettlementForTerritory(data.totalWarSandbox, popoverState.territoryId),
        [data.totalWarSandbox, popoverState.territoryId],
    );
    const selectedEntitySummary = useMemo(
        () => summarizeTerritoryEntities(data.totalWarSandbox, selectedTerritoryId),
        [data.totalWarSandbox, selectedTerritoryId],
    );
    const selectedSettlementSummary = useMemo(
        () => summarizeSettlementForTerritory(data.totalWarSandbox, selectedTerritoryId),
        [data.totalWarSandbox, selectedTerritoryId],
    );

    const activeFaction = Object.values(factions || {}).find((faction) => faction.isHuman) ?? null;
    const hasValidAnchor = Boolean(
        popoverState.position
        && Number.isFinite(popoverState.position.left)
        && Number.isFinite(popoverState.position.top),
    );

    return (
        <div style={{ width: '100%', height: '100%', position: 'relative' }}>
            <Popover
                id="territory-popover"
                open={hasValidAnchor && !selectedFormationId && popoverState.territoryId !== selectedTerritoryId}
                anchorReference="anchorPosition"
                anchorPosition={hasValidAnchor ? popoverState.position : { top: 0, left: 0 }}
                onClose={handleTerritoryOut}
                anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
                transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                disableRestoreFocus
                sx={{ pointerEvents: 'none' }}
            >
                <TerritoryHoverTooltip
                    territory={popoverTerritory}
                    faction={popoverFaction}
                    factions={factions}
                    mapMode={mapMode}
                    entitySummary={popoverEntitySummary}
                    settlementSummary={popoverSettlementSummary}
                />
            </Popover>

            {data.campaignMap ? (
                <MapRuntimeStrategicBridge data={mapRenderData} onTerritoryHover={handleTerritoryHover} onTerritoryOut={handleTerritoryOut} />
            ) : mapRuntimeVersion === 'v3' ? (
                <MapRuntimeV3Bridge data={mapRenderData} onTerritoryHover={handleTerritoryHover} onTerritoryOut={handleTerritoryOut} />
            ) : mapRuntimeVersion === 'v2' ? (
                <MapRuntimeBridge data={mapRenderData} onTerritoryHover={handleTerritoryHover} onTerritoryOut={handleTerritoryOut} />
            ) : (
                <LegacyGpuGlobeMap data={mapRenderData} onTerritoryHover={handleTerritoryHover} onTerritoryOut={handleTerritoryOut} />
            )}

            <TerritoryInspectorCard
                territory={selectedTerritory}
                territories={territories}
                factions={factions}
                faction={selectedFaction}
                activeFaction={activeFaction}
                operations={data.operations || {}}
                mapMode={mapMode}
                entitySummary={selectedEntitySummary}
                settlementSummary={selectedSettlementSummary}
                totalWarSandbox={data.totalWarSandbox}
                campaignMap={data.campaignMap}
            />
        </div>
    );
}
