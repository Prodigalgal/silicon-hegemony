import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CIVILIAN_TECH_IDS,
    TECHNOLOGY_DOMAINS,
    TECHNOLOGY_IDS,
    listTechnologyProfiles,
} from '@silicon-hegemony/core/game/technologyCatalog.js';
import { getTechnologyProgressView } from '@silicon-hegemony/core/game/technologySystem.js';
import { getEraStrategicPlans } from '@silicon-hegemony/core/game/eraCatalog.js';
import {
    describeCivicResearchGraph,
    describeEraResearchGraph,
    describeFullDomainResearchGraph,
    describeTechLockReasons,
    describeTechNodeDetail,
} from '../../src/components/hud/civilianResearchGraph.js';
import {
    WEBGL_UI_TRANSLATIONS,
    buildDiplomacyIaSummary,
    buildStrategicWeaponsIaSummary,
    translateReasonCode,
    translateUi,
} from '../../src/i18n/translations.js';

test('full-domain research graph covers all 7 active domains, dependencies, and preserves cross-domain edges under filter', () => {
    const faction = {
        id: 'f1',
        technology: {
            completed: [TECHNOLOGY_IDS.DRONE_COORDINATION],
            researching: { technologyId: TECHNOLOGY_IDS.SMART_GRID, progress: 40, cost: 95 },
            progressByTechnologyId: { [TECHNOLOGY_IDS.SMART_GRID]: 40 },
        },
    };
    const progressCatalog = getTechnologyProgressView(faction, { pixelSandboxEnabled: true, worldSites: { byId: {} }, territories: {} });
    const graph = describeFullDomainResearchGraph(progressCatalog, { language: 'en' });

    const expectedDomains = new Set(Object.values(TECHNOLOGY_DOMAINS));
    const graphDomains = new Set(graph.domains.map((d) => d.id));
    assert.deepEqual(graphDomains, expectedDomains);
    assert.equal(graph.allNodes.length, listTechnologyProfiles().length);
    assert.equal(graph.counts.completed, 1);

    // Military & strategic edges are present alongside civilian/industrial edges
    assert.deepEqual(graph.nextById.get(TECHNOLOGY_IDS.DRONE_COORDINATION), [TECHNOLOGY_IDS.PRECISION_FIRES]);
    assert.deepEqual(graph.nextById.get(TECHNOLOGY_IDS.INTEGRATED_AIR_DEFENSE), [TECHNOLOGY_IDS.STRATEGIC_DETERRENCE_PROTOCOL]);
    assert.deepEqual(graph.nextById.get(TECHNOLOGY_IDS.SMART_GRID), [TECHNOLOGY_IDS.AUTOMATED_LOGISTICS]);
    assert.deepEqual(graph.nextById.get(TECHNOLOGY_IDS.AI_COMMAND_ASSIST), [TECHNOLOGY_IDS.SEMICONDUCTOR_FABRICATION]);

    // Precision fires is waiting (prereq done, but Smart Grid occupies the single slot)
    assert.equal(graph.allById.get(TECHNOLOGY_IDS.PRECISION_FIRES).status, 'waiting');
    // Strategic deterrence is locked behind integrated_air_defense
    const detDetail = describeTechNodeDetail(TECHNOLOGY_IDS.STRATEGIC_DETERRENCE_PROTOCOL, graph, { language: 'en' });
    assert.equal(detDetail.status, 'locked');
    assert.equal(detDetail.canStart, false);
    assert.ok(detDetail.lockReasons.some((r) => r.kind === 'prerequisite'));
    assert.ok(detDetail.modifiers.some((m) => m.key === 'escalationControl'));
    assert.ok(detDetail.risks.some((r) => r.key === 'arms_race_pressure'));

    // Category filter keeps only strategic weapons in visible nodes while preserving full index
    const strategicOnly = describeFullDomainResearchGraph(progressCatalog, { category: 'strategic', language: 'zh' });
    assert.equal(strategicOnly.domains.length, 1);
    assert.equal(strategicOnly.domains[0].id, TECHNOLOGY_DOMAINS.STRATEGIC_WEAPONS);
    assert.equal(strategicOnly.nodes.length, 2);
    assert.equal(strategicOnly.allNodes.length, progressCatalog.length);

    // Existing civilian graph contract remains intact
    const civicOnly = describeCivicResearchGraph(listTechnologyProfiles());
    assert.deepEqual(new Set(civicOnly.nodes.map((n) => n.id)), new Set(CIVILIAN_TECH_IDS));
});

test('tech lock reasons report simultaneous prerequisite and missing facility blockers plus paused state', () => {
    const dualBlocked = describeTechLockReasons({
        id: 'civic_materials_standards',
        available: false,
        missingPrerequisites: ['smart_grid'],
        missingFacilities: [
            { type: 'facility', id: 'masonry_kiln', status: 'missing' },
            { type: 'facility', id: 'quarry', status: 'damaged' },
        ],
    }, { language: 'en' });

    assert.equal(dualBlocked.status, 'locked');
    assert.equal(dualBlocked.isBlocked, true);
    assert.equal(dualBlocked.canStart, false);
    assert.ok(dualBlocked.reasons.some((r) => r.kind === 'prerequisite'));
    assert.ok(dualBlocked.reasons.some((r) => r.kind === 'facility' && r.label.includes('too damaged to operate')));

    const paused = describeTechLockReasons({
        id: 'civic_materials_standards',
        researching: true,
        available: false,
        missingFacilities: [{ type: 'facility', id: 'quarry', status: 'disabled' }],
    }, { currentResearchId: 'civic_materials_standards', language: 'zh' });

    assert.equal(paused.status, 'paused');
    assert.equal(paused.isBlocked, true);
    assert.ok(paused.reasons.some((r) => r.kind === 'facility' && r.label.includes('已停用')));
});

test('era research graph builds multi-tier DAG with cross-branch edges and facility locks', () => {
    const indPlans = getEraStrategicPlans(2);
    const graph = describeEraResearchGraph(indPlans, {
        completedIds: [],
        activePlanId: 'ind_laboratory_assay',
        progressById: { ind_laboratory_assay: 30 },
        getMissingFacilities: (planId) => (planId === 'ind_laboratory_assay'
            ? [{ type: 'facility', id: 'quarry', status: 'missing' }]
            : []),
        aheadEfficiency: 0.55,
        language: 'en',
    });

    assert.equal(graph.branches.length, 4);
    assert.ok(graph.edges.some((e) => e.crossDomain), 'specialization branches depend on foundation plans');
    const assay = graph.allById.get('ind_laboratory_assay');
    assert.equal(assay.status, 'paused');
    assert.ok(assay.lock.reasons.some((r) => r.kind === 'facility'));
    assert.ok(assay.lock.reasons.some((r) => r.kind === 'ahead_efficiency' && r.percent === 55));

    const defenseBranch = graph.branches.find((b) => b.id === 'defense');
    assert.ok(defenseBranch.tiers.length >= 2, 'specialization chains produce multi-tier DAG depth');
    const detail = describeTechNodeDetail(defenseBranch.nodes[0].id, graph, { language: 'en' });
    assert.ok(detail.prerequisites.length > 0);
    assert.ok(detail.prerequisites.some((p) => p.crossDomain));
});

test('WEBGL_UI_TRANSLATIONS maintains 100% ZH/EN key parity and placeholder alignment', () => {
    const zhKeys = Object.keys(WEBGL_UI_TRANSLATIONS.zh).sort();
    const enKeys = Object.keys(WEBGL_UI_TRANSLATIONS.en).sort();
    assert.deepEqual(zhKeys, enKeys);

    const placeholderSet = (str) => [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of zhKeys) {
        const zhVal = WEBGL_UI_TRANSLATIONS.zh[key];
        const enVal = WEBGL_UI_TRANSLATIONS.en[key];
        assert.equal(typeof zhVal, 'string');
        assert.equal(typeof enVal, 'string');
        assert.ok(zhVal.trim().length > 0, `empty zh value for ${key}`);
        assert.ok(enVal.trim().length > 0, `empty en value for ${key}`);
        assert.deepEqual(placeholderSet(zhVal), placeholderSet(enVal), `placeholder mismatch for ${key}`);
    }

    assert.equal(translateUi('zh', 'strategic.launchersSummary', { ready: 2, total: 3 }), '2/3 就绪');
    assert.equal(translateUi('en', 'strategic.launchersSummary', { ready: 2, total: 3 }), '2/3 Ready');
    assert.equal(translateReasonCode('en', 'border_pressure'), 'Border pressure');
    assert.equal(translateReasonCode('zh', 'war_goal_achieved'), '战争目标已达成');
});

test('defensive diplomacy IA surfaces war goals, sanctions status, ceasefire countdown, and outcomes', () => {
    const game = {
        simulationTimeMs: 120000,
        factions: {
            us: { id: 'us', name: 'Pacific Union' },
            eu: { id: 'eu', name: 'Euro Bloc' },
            ea: { id: 'ea', name: 'East Pact' },
        },
        territories: {
            t1: { id: 't1', name: 'North Pass', owner: 'us' },
            t2: { id: 't2', name: 'Iron Coast', owner: 'ea' },
        },
        totalWarSandbox: {
            diplomacy: {
                relations: {
                    'ea::us': {
                        state: 'war',
                        tension: 100,
                        warStartedAtMs: 60000,
                        lastChangeReason: 'border_pressure',
                        lossRatio: 1.85,
                        sanctions: {
                            active: true,
                            imposedBy: ['us'],
                            tradePenalty: 0.35,
                            untilMs: 240000,
                            reason: 'sanctions_imposed',
                        },
                    },
                    'eu::us': {
                        state: 'ceasefire',
                        tension: 25,
                        ceasefireUntilMs: 210000,
                        ceasefireReason: 'high_casualties',
                    },
                },
                warGoals: {
                    g1: {
                        id: 'g1',
                        type: 'border',
                        status: 'active',
                        attackerFactionId: 'us',
                        defenderFactionId: 'ea',
                        targetTerritoryIds: ['t1', 't2'],
                        reason: 'border_pressure',
                    },
                    g_done: {
                        id: 'g_done',
                        type: 'resource',
                        status: 'achieved',
                        attackerFactionId: 'us',
                        defenderFactionId: 'eu',
                        targetTerritoryIds: ['t1'],
                        outcomeReason: 'war_goal_achieved',
                        resolvedAtMs: 110000,
                    },
                },
                recentEvents: [
                    {
                        id: 'ev1',
                        type: 'ceasefire_agreed',
                        factionIds: ['us', 'eu'],
                        reason: 'high_casualties',
                        occurredAtMs: 115000,
                    },
                ],
            },
        },
    };

    const summary = buildDiplomacyIaSummary(game, 'us', { language: 'en' });
    assert.equal(summary.sanctionCount, 1);
    assert.equal(summary.ceasefireCount, 1);

    const eaRel = summary.relationsByFactionId.ea;
    assert.equal(eaRel.atWar, true);
    assert.equal(eaRel.ceasefireEligible, true);
    assert.equal(eaRel.sanctions.active, true);
    assert.equal(eaRel.sanctions.direction, 'imposed');
    assert.equal(eaRel.sanctions.tradePenaltyPct, 35);
    assert.equal(eaRel.sanctions.remainingText, '2m');
    assert.equal(eaRel.reasonText, 'Border pressure');

    const euRel = summary.relationsByFactionId.eu;
    assert.equal(euRel.state, 'ceasefire');
    assert.equal(euRel.ceasefireRemainingText, '1m 30s');
    assert.equal(euRel.reasonText, 'High war casualties');

    assert.equal(summary.goalMetaById.g1.progress, 50);
    assert.equal(summary.goalMetaById.g1.controlledCount, 1);
    assert.equal(summary.goalMetaById.g1.reasonText, 'Border pressure');
    assert.ok(summary.resolvedOutcomes.length >= 2);

    // Defensive on null/empty game state
    const empty = buildDiplomacyIaSummary(null, 'us', { language: 'zh' });
    assert.equal(empty.sanctionCount, 0);
    assert.equal(empty.ceasefireCount, 0);
    assert.deepEqual(empty.resolvedOutcomes, []);
});

test('defensive strategic weapons IA surfaces launcher counts, stockpiles, intercept risk, and power degradation', () => {
    const game = {
        simulationTimeMs: 50000,
        factions: {
            us: { id: 'us', name: 'Pacific Union', isHuman: true },
            ea: { id: 'ea', name: 'East Pact', isHuman: false },
        },
        territories: {
            src: { id: 'src', name: 'West Base', owner: 'us', latitude: 35, longitude: 110 },
            tgt_defended: { id: 'tgt_defended', name: 'Citadel', owner: 'ea', latitude: 36, longitude: 112 },
            tgt_open: { id: 'tgt_open', name: 'Outpost', owner: 'ea', latitude: 20, longitude: 120 },
        },
        totalWarSandbox: {
            economy: {
                byFactionId: {
                    us: { stockpile: { missile_ammunition: 140, bullet_ammunition: 99, shell_ammunition: 22 } },
                },
            },
            settlements: {
                byTerritoryId: { tgt_defended: 'set:tgt_defended' },
                byId: {
                    'set:tgt_defended': {
                        id: 'set:tgt_defended',
                        territoryId: 'tgt_defended',
                        resourceShortages: { power: { severity: 0.7 } },
                    },
                },
            },
            entities: {
                byTerritoryId: {
                    src: ['silo1', 'tel1', 'tel_empty'],
                    tgt_defended: ['sam1', 'sam2'],
                    tgt_open: [],
                },
                byId: {
                    silo1: { id: 'silo1', factionId: 'us', territoryId: 'src', type: 'missile_silo', state: 'idle', metadata: { missileStockpile: 3 } },
                    tel1: { id: 'tel1', factionId: 'us', territoryId: 'src', type: 'mobile_missile_launcher', state: 'idle', metadata: { missileStockpile: 2 } },
                    tel_empty: { id: 'tel_empty', factionId: 'us', territoryId: 'src', type: 'mobile_missile_launcher', state: 'idle', metadata: { missileStockpile: 0 } },
                    sam1: { id: 'sam1', factionId: 'ea', territoryId: 'tgt_defended', type: 'air_defense_site', state: 'idle', metadata: { interceptorAmmo: 4 } },
                    sam2: { id: 'sam2', factionId: 'ea', territoryId: 'tgt_defended', type: 'air_defense_site', state: 'idle', metadata: { interceptorAmmo: 4 } },
                },
            },
            combatEvents: {
                recent: [
                    { id: 'ce1', type: 'missile_launched', territoryId: 'tgt_defended', occurredAtMs: 48000 },
                    { id: 'ce2', type: 'missile_intercepted', territoryId: 'tgt_defended', occurredAtMs: 49000 },
                ],
            },
        },
    };

    const summary = buildStrategicWeaponsIaSummary(game, 'us', {
        language: 'en',
        weaponType: 'strategic_icbm',
        targetTerritoryId: 'tgt_defended',
    });

    assert.equal(summary.launchers.total, 3);
    assert.equal(summary.launchers.ready, 2);
    assert.equal(summary.launchers.emptyStockpile, 1);
    assert.equal(summary.launchers.silos, 1);
    assert.equal(summary.launchers.mobile, 2);
    assert.equal(summary.stockpile.totalMissiles, 5);
    assert.equal(summary.stockpile.missileAmmunition, 140);

    const icbm = summary.availableWeapons.find((w) => w.id === 'strategic_icbm');
    const cruise = summary.availableWeapons.find((w) => w.id === 'cruise_missile');
    assert.equal(icbm.compatibleCount, 1);
    assert.equal(icbm.readyCount, 1);
    assert.equal(cruise.compatibleCount, 3);
    assert.equal(cruise.readyCount, 2);

    assert.ok(summary.selectedTargetAssessment);
    assert.equal(summary.selectedTargetAssessment.interceptorCount, 2);
    assert.equal(summary.selectedTargetAssessment.powerDegraded, true);
    assert.ok(summary.selectedTargetAssessment.estimatedInterceptionChance < summary.selectedTargetAssessment.baseInterceptionChance);
    assert.equal(summary.recentEvents.length, 2);
    assert.equal(summary.recentEvents[0].type, 'missile_intercepted');

    // Defensive on null game
    const empty = buildStrategicWeaponsIaSummary(null, 'us');
    assert.equal(empty.launchers.total, 0);
    assert.equal(empty.stockpile.totalMissiles, 0);
});
