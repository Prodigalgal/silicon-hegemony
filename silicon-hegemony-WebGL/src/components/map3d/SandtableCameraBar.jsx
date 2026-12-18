import React, { forwardRef, useImperativeHandle, useState } from 'react';
import { useMediaQuery } from '@mui/material';
import { CAMERA_PRESETS, MAX_ZOOM_PERCENT, MIN_ZOOM_PERCENT } from '../../map-webgl3d/WebglSandtableCamera.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { PILL_BTN_BASE_STYLE, pillBtnStyle } from './sandtableButtonStyles.js';
import { aiBubblesToggled, armedBuildSiteKindSet, buildBarClosed, buildBarToggled, railFlowToggled } from '@silicon-hegemony/core/store/uiSlice.js';

const ZOOM_BUTTON_STEP = 12;

// 独立隔离高频相机缩放/俯仰遥测，拖拽缩放镜头时零重渲染整个 1700 行桥接组件！
const CameraZoomPresetControls = React.memo(forwardRef(function CameraZoomPresetControls({ runtimeRef, t, compact }, ref) {
    const [camState, setCamState] = useState({
        viewPreset: CAMERA_PRESETS.SANDTABLE,
        zoomPercent: 100,
        cameraPitchDeg: 33,
        atMinZoom: false,
        atMaxZoom: false,
    });

    useImperativeHandle(ref, () => ({
        updateTelemetry(next) {
            if (!next) return;
            const vp = next.viewPreset || CAMERA_PRESETS.SANDTABLE;
            const zp = next.zoomPercent ?? 100;
            const pitch = next.cameraPitchDeg ?? 33;
            const atMin = Boolean(next.atMinZoom) || zp <= MIN_ZOOM_PERCENT;
            const atMax = Boolean(next.atMaxZoom) || zp >= MAX_ZOOM_PERCENT;
            setCamState((prev) => (
                prev.viewPreset === vp
                && prev.zoomPercent === zp
                && prev.cameraPitchDeg === pitch
                && prev.atMinZoom === atMin
                && prev.atMaxZoom === atMax
                    ? prev
                    : { viewPreset: vp, zoomPercent: zp, cameraPitchDeg: pitch, atMinZoom: atMin, atMaxZoom: atMax }
            ));
        },
    }), []);

    const isTopdown = camState.viewPreset === CAMERA_PRESETS.TOPDOWN;
    const isAtMinZoom = camState.atMinZoom || camState.zoomPercent <= MIN_ZOOM_PERCENT;
    const isAtMaxZoom = camState.atMaxZoom || camState.zoomPercent >= MAX_ZOOM_PERCENT;
    return (
        <>
            <button
                aria-label={t('map3d.zoomOut')}
                data-testid="camera-zoom-out"
                disabled={isAtMinZoom}
                onClick={() => {
                    if (isAtMinZoom) return;
                    tacticalAudio.playClick();
                    runtimeRef.current?.zoomByPercent(-ZOOM_BUTTON_STEP);
                }}
                style={isAtMinZoom ? { ...PILL_BTN_BASE_STYLE, cursor: 'not-allowed', opacity: 0.4 } : PILL_BTN_BASE_STYLE}
                type="button"
            >
                -
            </button>
            <span
                className="sh-mono"
                data-testid="camera-zoom-percent"
                style={{
                    color: '#f0d38a',
                    display: 'inline-block',
                    fontSize: 11,
                    fontWeight: 700,
                    lineHeight: '24px',
                    minWidth: 48,
                    textAlign: 'center',
                }}
            >
                {camState.zoomPercent}%
            </span>
            <button
                aria-label={t('map3d.zoomIn')}
                data-testid="camera-zoom-in"
                disabled={isAtMaxZoom}
                onClick={() => {
                    if (isAtMaxZoom) return;
                    tacticalAudio.playClick();
                    runtimeRef.current?.zoomByPercent(ZOOM_BUTTON_STEP);
                }}
                style={isAtMaxZoom ? { ...PILL_BTN_BASE_STYLE, cursor: 'not-allowed', opacity: 0.4 } : PILL_BTN_BASE_STYLE}
                type="button"
            >
                +
            </button>

            <span style={{ background: 'rgba(217, 168, 78, 0.28)', height: 14, width: 1 }} />

            <button
                aria-label={t('map3d.cameraControlsTooltip')}
                data-testid="toggle-camera-preset"
                onClick={() => {
                    tacticalAudio.playTab();
                    runtimeRef.current?.setCameraPreset(isTopdown ? CAMERA_PRESETS.SANDTABLE : CAMERA_PRESETS.TOPDOWN);
                }}
                style={{
                    ...PILL_BTN_BASE_STYLE,
                    background: isTopdown
                        ? 'rgba(82, 168, 200, 0.22)'
                        : 'rgba(212, 169, 79, 0.16)',
                    border: isTopdown
                        ? '1px solid rgba(82, 168, 200, 0.52)'
                        : '1px solid rgba(212, 169, 79, 0.45)',
                    color: isTopdown ? '#9bd4ea' : '#f0d38a',
                }}
                title={`${t('hud.cameraPresetToggle')} [V]`}
                type="button"
            >
                {isTopdown ? t('map3d.topdownLabel') : t('map3d.sandtableLabel')}
                {!compact && ` ${camState.cameraPitchDeg}° [V]`}
            </button>
        </>
    );
}));

export function SandtableCameraBar({ camTelemetryRef, runtimeRef, t, isPaper, language, showTerritoryOverlay, setShowTerritoryOverlay, showAiBubbles, dispatch, showRailFlow, humanFactionForBuild, data, buildBarOpen, armedBuildSiteKind, strategicCommand }) {
    const compact=useMediaQuery('(max-width: 780px)');
    const isEn=language==='en';
    const layers=<div className="game-camera-layer-actions" role="group" aria-label={isEn?'Map layers':'地图图层'}>
            <button
                aria-label={language === 'en' ? 'Toggle Faction Territory Borders & Fill' : '打开/关闭势力领土范围显示'}
                aria-pressed={showTerritoryOverlay}
                data-testid="toggle-territory-overlay"
                onClick={() => {
                    tacticalAudio.playClick();
                    setShowTerritoryOverlay((prev) => !prev);
                }}
                style={{
                    ...pillBtnStyle(isPaper),
                    background: showTerritoryOverlay ? 'rgba(52, 211, 153, 0.22)' : 'rgba(148, 163, 184, 0.10)',
                    border: showTerritoryOverlay ? '1px solid rgba(52, 211, 153, 0.56)' : '1px solid rgba(148, 163, 184, 0.25)',
                    color: showTerritoryOverlay ? '#a7f3d0' : '#94a3b8',
                }}
                title={language === 'en' ? 'Show/Hide Faction Territory Shading & Borders' : '打开或关闭各势力领土染色与国界范围显示（关闭后呈现纯净自然地貌）'}
                type="button"
            >
                {language === 'en' ? 'Territory' : '领土范围'}
            </button>

            <button
                aria-label={t('map3d.toggleBubbles')}
                aria-pressed={showAiBubbles}
                data-testid="toggle-ai-bubbles"
                onClick={() => {
                    tacticalAudio.playClick();
                    dispatch(aiBubblesToggled());
                }}
                style={{
                    ...pillBtnStyle(isPaper),
                    background: showAiBubbles ? 'rgba(82, 168, 200, 0.20)' : 'rgba(148, 163, 184, 0.10)',
                    border: showAiBubbles ? '1px solid rgba(82, 168, 200, 0.50)' : '1px solid rgba(148, 163, 184, 0.25)',
                    color: showAiBubbles ? '#9bd4ea' : '#94a3b8',
                }}
                title={t('map3d.toggleBubbles')}
                type="button"
            >
                {t('map3d.bubblesShort')}
            </button>

            <button
                aria-label={language === 'en' ? 'Toggle Railway & Supply Trains' : '显示/隐藏铁路网与补给专列'}
                aria-pressed={showRailFlow}
                data-testid="toggle-rail-flow"
                onClick={() => {
                    tacticalAudio.playClick();
                    dispatch(railFlowToggled());
                }}
                style={{
                    ...pillBtnStyle(isPaper),
                    background: showRailFlow ? 'rgba(229, 184, 88, 0.22)' : 'rgba(148, 163, 184, 0.10)',
                    border: showRailFlow ? '1px solid rgba(229, 184, 88, 0.58)' : '1px solid rgba(148, 163, 184, 0.25)',
                    color: showRailFlow ? '#fae09b' : '#94a3b8',
                }}
                title={language === 'en' ? 'Toggle Railway, Road Convoys & Airlift Logistics' : '开关实体铁路网、公路车队与空中运输机物流动画'}
                type="button"
            >
                {language === 'en' ? 'Logistics' : '交通/物流'}
            </button>

            {Boolean(humanFactionForBuild && data?.tacticalTiles && !data?.pixelSandboxEnabled) && (
                <button
                    aria-label={language === 'en' ? 'Dispatch Pioneer to Found Province' : '派工兵拓荒建省'}
                    aria-pressed={buildBarOpen && armedBuildSiteKind === 'found_province'}
                    data-testid="quick-found-province-btn"
                    onClick={() => {
                        tacticalAudio.playClick();
                        if (buildBarOpen && armedBuildSiteKind === 'found_province') {
                            dispatch(armedBuildSiteKindSet(null));
                            dispatch(buildBarClosed());
                        } else {
                            if (!buildBarOpen) dispatch(buildBarToggled());
                            dispatch(armedBuildSiteKindSet('found_province'));
                        }
                    }}
                    style={{
                        ...pillBtnStyle(isPaper),
                        background: (buildBarOpen && armedBuildSiteKind === 'found_province') ? 'rgba(212, 169, 79, 0.34)' : 'rgba(212, 169, 79, 0.14)',
                        border: (buildBarOpen && armedBuildSiteKind === 'found_province') ? '1px solid #f0d38a' : '1px solid rgba(212, 169, 79, 0.45)',
                        color: '#f0d38a',
                    }}
                    title={language === 'en' ? 'Dispatch Engineer Pioneer Corps to unclaimed wilderness to found a new province' : '派遣工兵开拓队前往无主荒野建立新行省，并自动纳管周边微地块'}
                    type="button"
                >
                    {language === 'en' ? 'Found Prov' : '工兵建省'}
                </button>
            )}

            {Boolean(humanFactionForBuild && data?.tacticalTiles && !data?.pixelSandboxEnabled) && (
                <button
                    aria-label={language === 'en' ? 'Quick Build Railway' : '快捷铺设/抢修铁路'}
                    aria-pressed={buildBarOpen && armedBuildSiteKind === 'railway'}
                    data-testid="quick-build-railway-btn"
                    onClick={() => {
                        tacticalAudio.playClick();
                        if (buildBarOpen && armedBuildSiteKind === 'railway') {
                            dispatch(armedBuildSiteKindSet(null));
                            dispatch(buildBarClosed());
                        } else {
                            if (!buildBarOpen) dispatch(buildBarToggled());
                            dispatch(armedBuildSiteKindSet('railway'));
                        }
                    }}
                    style={{
                        ...pillBtnStyle(isPaper),
                        background: (buildBarOpen && armedBuildSiteKind === 'railway') ? 'rgba(212, 169, 79, 0.34)' : 'rgba(212, 169, 79, 0.14)',
                        border: (buildBarOpen && armedBuildSiteKind === 'railway') ? '1px solid #f0d38a' : '1px solid rgba(212, 169, 79, 0.45)',
                        color: '#f0d38a',
                    }}
                    title={language === 'en' ? 'Click friendly tiles to lay or repair railway tracks (2.25x troop speed & 50% AP savings)' : '点击己方微地块铺设或抢修铁路（通车后部队 2.25x 提速、省 50% AP）'}
                    type="button"
                >
                    {language === 'en' ? 'Rail/Fix' : '铺轨/抢修'}
                </button>
            )}

            {!strategicCommand && Boolean(humanFactionForBuild && (data?.tacticalTiles || data?.sovereigntyField)) && (
                <button
                    aria-label={t('map3d.pointBuildTooltip')}
                    aria-pressed={buildBarOpen}
                    data-testid="toggle-point-build-bar"
                    onClick={() => {
                        tacticalAudio.playClick();
                        dispatch(buildBarToggled());
                    }}
                    style={{
                        ...pillBtnStyle(isPaper),
                        background: buildBarOpen ? 'rgba(46, 196, 134, 0.24)' : 'rgba(148, 163, 184, 0.12)',
                        border: buildBarOpen ? '1px solid rgba(52, 211, 153, 0.65)' : '1px solid rgba(212, 169, 79, 0.34)',
                        color: buildBarOpen ? '#a7f3d0' : '#f1ece1',
                    }}
                    title={data?.tacticalTiles ? (language === 'en' ? 'Select any micro-tile to construct buildings, railways, or found provinces' : '在微地块内自由选址建造工厂、军港、空军基地、铁路与前线工事') : t('map3d.pointBuildTooltip')}
                    type="button"
                >
                    {data?.tacticalTiles ? (language === 'en' ? 'Build' : '微地块建造') : t('map3d.pointBuildShort')}
                </button>
            )}
    </div>;
    return <div className="game-camera-pod game-map-zoom-controls" data-testid="camera-and-map-controls"
        role="group" aria-label={isEn?'Map and camera controls':'地图和镜头控件'}>
        <div className="game-camera-main-actions" role="group" aria-label={isEn?'Camera':'镜头'}>
            <CameraZoomPresetControls ref={camTelemetryRef} runtimeRef={runtimeRef} t={t} compact={compact}/>
            <button
                aria-label={t('map3d.resetCameraTooltip')}
                onClick={() => {
                    tacticalAudio.playClick();
                    runtimeRef.current?.resetView();
                }}
                style={pillBtnStyle(isPaper)}
                title={t('map3d.resetCameraTooltip')}
                type="button"
            >
                R
            </button>
        </div>
        {compact ? <details className="game-camera-layer-disclosure">
            <summary data-testid="camera-layers-disclosure">{isEn?'Layers':'图层'}</summary>
            {layers}
        </details> : layers}
    </div>;
}

