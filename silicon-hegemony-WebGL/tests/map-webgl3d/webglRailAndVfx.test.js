import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCampaignMap } from '@silicon-hegemony/core/game/campaignMap/campaignMapGenerator.js';
import { getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import {
    RAIL_FLOW_STATUS,
    WebglRailFlowLayer,
    classifyRailLinkStatus,
} from '../../src/map-webgl3d/webglRailFlowLayer.js';
import { WebglCombatVfxManager } from '../../src/map-webgl3d/webglCombatVfxLayer.js';
import { INDICATOR_MODES } from '../../src/map-webgl3d/webglIndicatorModes.js';
import { WebglIndicatorsManager } from '../../src/map-webgl3d/webglIndicatorsLayer.js';
import { resolveGameHotkeyAction } from '../../src/hooks/gameHotkeyResolver.js';

test('classifyRailLinkStatus distinguishes inactive, flowing, strained, and severed corridors', () => {
    // Neither neutral -> inactive
    assert.equal(classifyRailLinkStatus({ id: 'a', owner: null }, { id: 'b', owner: null }).status, RAIL_FLOW_STATUS.INACTIVE);

    // Same owner healthy, flows from capital/higher hubTier to frontline
    const resFlow = classifyRailLinkStatus(
        { id: 'a', owner: 'f1', is_supplied: true, hubTier: 1 },
        { id: 'b', owner: 'f1', is_supplied: true, is_capital: true, hubTier: 3 },
        {},
    );
    assert.equal(resFlow.status, RAIL_FLOW_STATUS.FLOWING);
    assert.equal(resFlow.flowDir, -1);

    // Strained by blackout or high load
    const resStrained = classifyRailLinkStatus(
        { id: 'a', owner: 'f1', is_supplied: true, is_blackout: true },
        { id: 'b', owner: 'f1', is_supplied: true },
        {},
    );
    assert.equal(resStrained.status, RAIL_FLOW_STATUS.STRAINED);

    // Severed by hostile border, contested combat, or unsupplied pocket
    assert.equal(
        classifyRailLinkStatus({ id: 'a', owner: 'f1', is_supplied: true }, { id: 'b', owner: 'f2', is_supplied: true }).status,
        RAIL_FLOW_STATUS.SEVERED,
    );
    assert.equal(
        classifyRailLinkStatus({ id: 'a', owner: 'f1', is_supplied: false }, { id: 'b', owner: 'f1', is_supplied: true }).status,
        RAIL_FLOW_STATUS.SEVERED,
    );
    assert.equal(
        classifyRailLinkStatus(
            { id: 'a', owner: 'f1', is_supplied: true },
            { id: 'b', owner: 'f1', is_supplied: true },
            { b: { contested: true } },
        ).status,
        RAIL_FLOW_STATUS.SEVERED,
    );
});

test('WebglRailFlowLayer builds, animates, toggles, and disposes rail ribbons cleanly', () => {
    const campaignMap = generateCampaignMap({
        seed: 'RAIL-FLOW-TEST',
        regionCount: 28,
        archetype: 'continental',
    });
    const territories = {};
    Object.values(campaignMap.regionsById).forEach((reg, idx) => {
        territories[reg.id] = {
            id: reg.id,
            owner: idx % 2 === 0 ? 'f1' : 'f2',
            is_supplied: true,
            is_capital: idx === 0 || idx === 1,
        };
    });

    const layer = new WebglRailFlowLayer();
    const segs = layer.sync({
        campaignMap,
        territories,
        factions: { f1: { id: 'f1', color: '#ef4444' }, f2: { id: 'f2', color: '#3b82f6' } },
        theme: getStrategicTheme('paper_staff'),
        elapsedSec: 1.5,
        enabled: true,
    });
    assert.equal(layer.group.visible, true);
    assert.equal(segs, campaignMap.rails.length);

    layer.sync({
        campaignMap,
        territories,
        factions: { f1: { id: 'f1', color: '#ef4444' }, f2: { id: 'f2', color: '#3b82f6' } },
        theme: getStrategicTheme('dark_ops'),
        elapsedSec: 2.0,
        enabled: false,
    });
    assert.equal(layer.group.visible, false);

    layer.dispose();
    assert.equal(layer.lastSegmentCount, 0);
});

test('WebglCombatVfxManager.triggerStrategicMissileEvent creates contrails, SAM intercepts, and impacts with cap', () => {
    const campaign = generateCampaignMap({ seed: 'MISSILE-VFX-TEST', regionCount: 24, archetype: 'continental' });
    const ids = campaign.regionIds;
    const srcId = ids[0];
    const dstId = ids[Math.min(6, ids.length - 1)];
    const samId = ids[Math.min(5, ids.length - 1)];
    const vfx = new WebglCombatVfxManager();

    const launched = vfx.triggerStrategicMissileEvent({
        kind: 'missile_launched',
        sourceTerritoryId: srcId,
        targetTerritoryId: dstId,
        regionsById: campaign.regionsById,
        elapsedSec: 1.0,
    });
    assert.equal(launched, true);
    assert.equal(vfx.missileContrails.length, 1);

    const intercepted = vfx.triggerStrategicMissileEvent({
        kind: 'missile_intercepted',
        sourceTerritoryId: srcId,
        targetTerritoryId: dstId,
        interceptorTerritoryIds: [samId],
        regionsById: campaign.regionsById,
        elapsedSec: 2.0,
    });
    assert.equal(intercepted, true);
    assert.equal(vfx.missileContrails.length, 2);
    assert.equal(vfx.shockwaveRings.size >= 2, true);
    const interceptGroup = vfx.missileContrails[1].group;
    const contrailLines = interceptGroup.children.filter((c) => c?.isLine);
    assert.equal(contrailLines.length >= 2, true);
    contrailLines.forEach((ln) => {
        assert.equal(ln.material.vertexColors, true);
        assert.ok(ln.geometry.getAttribute('color'));
    });

    const impact = vfx.triggerStrategicMissileEvent({
        kind: 'strategic_impact',
        sourceTerritoryId: srcId,
        targetTerritoryId: dstId,
        regionsById: campaign.regionsById,
        elapsedSec: 3.0,
    });
    assert.equal(impact, true);
    assert.equal(vfx.missileContrails.length, 3);

    // Cap enforcement (MAX_CONTRAILS = 12)
    for (let i = 0; i < 15; i += 1) {
        vfx.triggerStrategicMissileEvent({
            kind: 'strategic_impact',
            sourceTerritoryId: srcId,
            targetTerritoryId: dstId,
            regionsById: campaign.regionsById,
            elapsedSec: 4.0 + i * 0.1,
        });
    }
    assert.equal(vfx.missileContrails.length, 12);

    // Contrails expire & cleanup at elapsedSec >= 12
    vfx.sync({ dt: 0.016, elapsedSec: 12.0, campaignMap: campaign });
    assert.equal(vfx.missileContrails.length, 0);

    vfx.dispose();
});

test('resolveGameHotkeyAction handles chronicleOpen Escape waterfall and hotkey suppression', () => {
    assert.deepEqual(
        resolveGameHotkeyAction({ key: 'Escape' }, { chronicleOpen: true, crisisAlertOpen: true }),
        { type: 'CLOSE_CHRONICLE' },
    );
    assert.equal(resolveGameHotkeyAction({ key: ' ' }, { chronicleOpen: true }), null);
});

test('WebglCombatVfxManager handles air, naval, and amphibious events cleanly alongside new indicator modes', () => {
    assert.equal(INDICATOR_MODES.AIR_SORTIE, 7);
    assert.equal(INDICATOR_MODES.NAVAL_OP, 8);
    assert.equal(INDICATOR_MODES.AMPHIBIOUS, 9);

    const campaign = generateCampaignMap({ seed: 'AIR-NAVAL-VFX-TEST', regionCount: 24, archetype: 'archipelago' });
    const ids = campaign.regionIds;
    const srcId = ids[0];
    const dstId = ids[ids.length - 1];
    const vfx = new WebglCombatVfxManager();

    ['air_superiority_established', 'air_strike_impact', 'air_intercepted', 'naval_engagement', 'naval_bombardment', 'naval_blockade_active', 'amphibious_landing'].forEach((kind, idx) => {
        const triggered = vfx.triggerAirNavalEvent({
            kind,
            sourceTerritoryId: srcId,
            targetTerritoryId: dstId,
            interceptorTerritoryIds: [ids[1]],
            regionsById: campaign.regionsById,
            elapsedSec: 1.0 + idx * 0.1,
        });
        assert.equal(triggered, true, `expected ${kind} VFX to trigger`);
    });

    vfx.dispose();

    const indMgr = new WebglIndicatorsManager();
    const theme = getStrategicTheme('paper_staff');
    const arrowCount = indMgr.sync({
        campaignMap: campaign,
        factions: {
            f1: { id: 'f1', color: '#dc2626' },
            f2: { id: 'f2', color: '#2563eb' },
        },
        territories: {
            [srcId]: { id: srcId, owner: 'f1', isCapital: true },
            [dstId]: { id: dstId, owner: 'f2', isCapital: true },
        },
        sandbox: {
            entities: {
                byId: {
                    aa_1: { id: 'aa_1', type: 'air_defense_site', factionId: 'f2', territoryId: dstId, state: 'idle' },
                },
            },
            missions: {
                byId: {
                    m_air: {
                        id: 'm_air',
                        type: 'AIR_SORTIE',
                        status: 'running',
                        factionId: 'f1',
                        sourceTerritoryIds: [srcId],
                        targetTerritoryId: dstId,
                        metadata: { airMission: 'cas' },
                    },
                    m_amph: {
                        id: 'm_amph',
                        type: 'AMPHIBIOUS_ASSAULT',
                        status: 'running',
                        factionId: 'f1',
                        sourceTerritoryIds: [srcId],
                        targetTerritoryId: dstId,
                    },
                },
            },
            theaterControl: {
                airByTerritoryId: {
                    [srcId]: { factionId: 'f1', mode: 'air_superiority' },
                },
                seaByTerritoryId: {
                    [dstId]: { factionId: 'f1', mode: 'blockade' },
                },
            },
        },
        theme,
        elapsedSec: 2.0,
    });
    assert.equal(arrowCount, 2);
    const actorLabels = indMgr.animatedActors.map((a) => a.kindLabel || a.kind);
    assert.ok(actorLabels.includes('aircraft'));
    assert.ok(actorLabels.includes('landing_craft'));
    assert.ok(actorLabels.includes('escort_warship'));
    assert.ok(actorLabels.includes('cap_orbit_aircraft'));
    assert.ok(actorLabels.includes('blockade_patrol_ship'));
    assert.ok(actorLabels.includes('pulseLine'));
    indMgr.dispose();
});
