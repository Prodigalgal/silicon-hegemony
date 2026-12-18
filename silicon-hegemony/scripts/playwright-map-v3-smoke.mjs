process.env.MAP_RUNTIME = 'v3';
process.env.TARGET_ZOOM_PERCENT = process.env.TARGET_ZOOM_PERCENT || '92';

await import('./playwright-map-high-zoom-probe.mjs');
