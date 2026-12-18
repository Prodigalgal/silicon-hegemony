/**
 * @file strategicMapThemes.js
 * @description 参谋态势素板双主题（经典纸面参谋军图风 vs 现代暗色参谋沙盘风）色彩与制图规格。
 */

export const STRATEGIC_MAP_THEMES = Object.freeze({
    PAPER_STAFF: 'paper_staff',
    DARK_OPS: 'dark_ops',
});

export function hexToRgba(hex = '#64748b', alpha = 1) {
    const clean = String(hex || '').replace('#', '').trim();
    if (clean.length !== 6) {
        return `rgba(100, 116, 139, ${alpha})`;
    }
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const THEME_CONFIGS = Object.freeze({
    [STRATEGIC_MAP_THEMES.PAPER_STAFF]: Object.freeze({
        key: STRATEGIC_MAP_THEMES.PAPER_STAFF,
        labelZh: '文明彩绘',
        labelEn: 'Painterly Atlas',
        canvasBg: '#22597d',
        seaFill: '#33769c',
        seaCoastHalo: 'rgba(164, 212, 224, 0.34)',
        gridStroke: 'rgba(241, 236, 225, 0.11)',
        frameStroke: '#b28a3d',
        neutralTerrain: {
            PLAINS: '#8fa868',
            FOREST: '#4e774c',
            SWAMP: '#5e7f6a',
            URBAN: '#bfb49d',
            MOUNTAIN: '#847e72',
            MOUNTAINS: '#847e72',
            DESERT: '#cfb37b',
        },
        factionFillAlpha: 0.28,
        factionEdgeAlpha: 0.86,
        selectedFillAlpha: 0.40,
        selectedStroke: '#d4a94f',
        borderStroke: 'rgba(34, 42, 48, 0.42)',
        coastStroke: '#d9e7dc',
        riverStroke: '#3b88b5',
        riverHighlight: 'rgba(205, 232, 242, 0.56)',
        railBase: '#45382c',
        railTie: '#c8b89a',
        seaLaneStroke: 'rgba(205, 228, 238, 0.44)',
        labelColor: '#1b242c',
        capitalLabelColor: '#b52a2e',
        labelHalo: 'rgba(248, 244, 234, 0.92)',
        hubStroke: '#24303c',
        hubFill: '#f9f5eb',
        defenseLineColor: '#2a5a96',
        assaultArrow: '#c82d3e',
        assaultHighlight: '#f8d2d6',
        moveArrow: '#2272a8',
        supplyArrow: '#2a8552',
        reconArrow: '#c27c22',
        strikeArrow: '#b92e2e',
        previewValidFill: 'rgba(42, 133, 82, 0.22)',
        previewAttackFill: 'rgba(200, 45, 62, 0.24)',
        flagCardBg: 'rgba(248, 244, 234, 0.95)',
        flagCardBorder: '#b28a3d',
        flagCardText: '#18212b',
        flagCardSubText: '#4c5b6b',
        apReadyColor: '#2a8552',
        apEmptyColor: '#c9c2b2',
    }),
    [STRATEGIC_MAP_THEMES.DARK_OPS]: Object.freeze({
        key: STRATEGIC_MAP_THEMES.DARK_OPS,
        labelZh: '深海参谋',
        labelEn: 'Deep Navy Ops',
        canvasBg: '#0c1a2e',
        seaFill: '#10263e',
        seaCoastHalo: 'rgba(77, 168, 196, 0.20)',
        gridStroke: 'rgba(182, 196, 212, 0.08)',
        frameStroke: 'rgba(212, 169, 79, 0.36)',
        neutralTerrain: {
            PLAINS: '#264438',
            FOREST: '#1a382e',
            SWAMP: '#1e3c40',
            URBAN: '#313a4a',
            MOUNTAIN: '#343b48',
            MOUNTAINS: '#343b48',
            DESERT: '#4c402c',
        },
        factionFillAlpha: 0.26,
        factionEdgeAlpha: 0.78,
        selectedFillAlpha: 0.38,
        selectedStroke: '#d4a94f',
        borderStroke: 'rgba(148, 163, 184, 0.26)',
        coastStroke: '#386884',
        riverStroke: '#4da8c4',
        riverHighlight: 'rgba(130, 196, 218, 0.22)',
        railBase: '#8c99aa',
        railTie: '#101a28',
        seaLaneStroke: 'rgba(77, 168, 196, 0.30)',
        labelColor: '#eae6dc',
        capitalLabelColor: '#e56b6f',
        labelHalo: 'rgba(12, 22, 38, 0.88)',
        hubStroke: '#d4a94f',
        hubFill: '#0e1d33',
        defenseLineColor: '#4da8c4',
        assaultArrow: '#dc4955',
        assaultHighlight: '#f8d0d4',
        moveArrow: '#4da8c4',
        supplyArrow: '#3ba574',
        reconArrow: '#d4a94f',
        strikeArrow: '#d97236',
        previewValidFill: 'rgba(77, 168, 196, 0.18)',
        previewAttackFill: 'rgba(220, 73, 85, 0.22)',
        flagCardBg: 'rgba(13, 24, 41, 0.94)',
        flagCardBorder: 'rgba(212, 169, 79, 0.45)',
        flagCardText: '#f1ece1',
        flagCardSubText: '#9db0c4',
        apReadyColor: '#3ba574',
        apEmptyColor: '#2d3c52',
    }),
});

export function getStrategicTheme(themeKey) {
    return THEME_CONFIGS[themeKey] || THEME_CONFIGS[STRATEGIC_MAP_THEMES.PAPER_STAFF];
}
