import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CHRONICLE_CATEGORIES,
    CHRONICLE_MILESTONE_LIMIT,
    buildMatchChronicleReport,
    formatMatchChronicleCsv,
    formatMatchChronicleMarkdown,
    mergeMatchIntoPersistentLadder,
    recordChronicleDecision,
    recordChronicleFormationLoss,
    recordChronicleMilestone,
    resolveFactionModelIdentity,
} from '../../src/game/matchChronicleAnalytics.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) {
        return obj;
    }
    Object.freeze(obj);
    Object.values(obj).forEach((val) => deepFreeze(val));
    return obj;
}

test('recordChronicleMilestone deduplicates by key, enforces limit, and respects frozen state', () => {
    const state = { turnSeed: 'SEED1', factions: { f1: { id: 'f1' } }, simulationTimeMs: 120000 };
    const frozen = deepFreeze(structuredClone(state));
    assert.equal(recordChronicleMilestone(frozen, { title: 'Nope' }), null);

    const m1 = recordChronicleMilestone(state, {
        dedupeKey: 'war:1',
        category: CHRONICLE_CATEGORIES.WAR,
        title: 'First War',
    });
    assert.ok(m1);
    assert.equal(m1.day, 3);
    assert.equal(recordChronicleMilestone(state, { dedupeKey: 'war:1', title: 'Duplicate' }), null);

    for (let i = 0; i < CHRONICLE_MILESTONE_LIMIT + 15; i += 1) {
        recordChronicleMilestone(state, {
            dedupeKey: `ev:${i}`,
            title: `Event ${i}`,
            timeMs: 120000 + i * 1000,
        });
    }
    assert.equal(state.matchChronicle.milestones.length, CHRONICLE_MILESTONE_LIMIT);
});

test('RealtimeSimulationEngine accumulates chronicle decision stats safely across frozen transitions', () => {
    installMockTerritoryCatalog();
    const initial = createInitialGameState([
        { name: 'Crimson', isHuman: false },
        { name: 'Azure', isHuman: false },
    ]);
    const engine = new RealtimeSimulationEngine();
    let state = engine.initializeState(initial);
    const [f1, f2] = Object.keys(state.factions);

    state = engine.submitAiDecision(deepFreeze(structuredClone(state)), f1, {
        proposals: [{ action: { type: 'SET_TAX_RATE', rate: 'LOW' } }],
        reasoningSummary: 'Lower tax to raise stability.',
    }, {
        source: 'llm',
        model: 'qwen-max',
        providerLabel: 'Alibaba',
        latencyMs: 800,
    });

    state = engine.markAiFailure(deepFreeze(structuredClone(state)), f2, 'Timeout');

    const s1 = state.matchChronicle.factionStats[f1];
    assert.equal(s1.decisionsTotal, 1);
    assert.equal(s1.model, 'qwen-max');
    assert.equal(s1.proposalsAccepted >= 1, true);

    const s2 = state.matchChronicle.factionStats[f2];
    assert.equal(s2.decisionsTotal, 1);
    assert.equal(s2.decisionsFailed, 1);
});

test('buildMatchChronicleReport computes composite scores, S-D tiers, and telemetry/worldEvents fallbacks', () => {
    const game = {
        turnSeed: 'CHRON-9',
        simulationTimeMs: 360000,
        turn: { number: 7 },
        gameStatus: 'finished',
        winner: { id: 'f1', name: 'Crimson' },
        factions: {
            f1: { id: 'f1', name: 'Crimson', color: '#ef4444', money: 2400, totalArmy: { regulars: 60000, militia: 10000 }, technology: { completed: ['t1', 't2'] } },
            f2: { id: 'f2', name: 'Azure', color: '#3b82f6', money: 0, isDefeated: true, totalArmy: { regulars: 0, militia: 0 }, technology: { completed: [] } },
        },
        territories: {
            a: { id: 'a', owner: 'f1', is_capital: true },
            b: { id: 'b', owner: 'f1' },
            c: { id: 'c', owner: 'f1' },
            d: { id: 'd', owner: 'f1' },
        },
        matchChronicle: {
            matchId: 'CHRON-9_f1-f2',
            milestones: [
                { id: 'm1', dedupeKey: 'w1', day: 2, timeMs: 65000, category: 'war', title: 'War Declared', factionIds: ['f1', 'f2'] },
            ],
            factionStats: {
                f1: {
                    model: 'claude-3-7-sonnet',
                    providerLabel: 'Anthropic',
                    decisionsTotal: 10,
                    proposalsAccepted: 9,
                    proposalsRejected: 1,
                    capitalsCaptured: 1,
                    formationsDestroyed: 4,
                    peakTerritories: 5,
                    peakMoney: 3600,
                },
                f2: {
                    decisionsTotal: 6,
                    proposalsAccepted: 2,
                    proposalsRejected: 4,
                    treatiesBroken: 2,
                    bankruptcyTicks: 8,
                    formationsLost: 4,
                },
            },
        },
        worldEvents: [
            { id: 'we1', category: 'diplomacy', watchPriority: 90, title: 'Treaty Broken', summary: 'Azure betrayed pact', occurredAtMs: 90000, dedupeKey: 'nap_broken:f2:f1:1', factionIds: ['f2', 'f1'] },
        ],
    };

    const telemetrySeries = [
        { simDay: 3, factions: { f1: { territory_count: 6, totalArmy: 80000, money: 5000 }, f2: { territory_count: 4, totalArmy: 25000, money: 500 } } },
    ];

    const report = buildMatchChronicleReport(game, {
        telemetrySeries,
        factionsConfig: { f2: { aiConfig: { model: 'llama-3.3-70b', providerLabel: 'Groq' } } },
    });

    assert.equal(report.isFinished, true);
    assert.equal(report.durationDays, 7);
    assert.equal(report.milestones.length, 2);
    assert.equal(report.summary.warsCount, 1);
    assert.equal(report.summary.betrayalsCount, 1);

    const winnerCard = report.factionScorecards[0];
    assert.equal(winnerCard.factionId, 'f1');
    assert.equal(winnerCard.isWinner, true);
    assert.equal(winnerCard.tier, 'S');
    assert.equal(winnerCard.peakTerritories, 6);
    assert.equal(winnerCard.admissionRate, 90);

    const loserCard = report.factionScorecards[1];
    assert.equal(loserCard.factionId, 'f2');
    assert.equal(loserCard.modelLabel, 'llama-3.3-70b');
    assert.equal(loserCard.treatiesBroken, 2);
    assert.ok(winnerCard.score > loserCard.score);

    assert.deepEqual(
        resolveFactionModelIdentity({ id: 'h1', isHuman: true }),
        { controlType: 'human', modelKey: 'human:commander', modelLabel: 'Human Commander', providerLabel: 'Human' },
    );

    // Persistent cross-match ladder idempotency & multi-match accumulation
    const ledger1 = mergeMatchIntoPersistentLadder(null, report);
    assert.equal(ledger1.recordedMatchIds.length, 1);
    const model1 = ledger1.models['llm:Anthropic:claude-3-7-sonnet'];
    assert.equal(model1.wins, 1);
    assert.equal(model1.winRate, 100);

    // Re-merging same matchId is a strict no-op
    const ledgerDup = mergeMatchIntoPersistentLadder(ledger1, report);
    assert.equal(ledgerDup, ledger1);

    // Merging a second match accumulates stats
    const report2 = {
        ...report,
        matchId: 'CHRON-10_f1-f2',
        modelLadder: report.modelLadder.map((m) => (
            m.modelKey === 'llm:Anthropic:claude-3-7-sonnet'
                ? { ...m, wins: 0, avgScore: 500, bestTier: 'A', avgAdmissionRate: 70 }
                : m
        )),
    };
    const ledger2 = mergeMatchIntoPersistentLadder(ledger1, report2);
    assert.equal(ledger2.recordedMatchIds.length, 2);
    assert.equal(ledger2.models['llm:Anthropic:claude-3-7-sonnet'].matchesPlayed, 2);
    assert.equal(ledger2.models['llm:Anthropic:claude-3-7-sonnet'].wins, 1);
    assert.equal(ledger2.models['llm:Anthropic:claude-3-7-sonnet'].winRate, 50);
    assert.equal(ledger2.models['llm:Anthropic:claude-3-7-sonnet'].avgAdmissionRate, 80);

    // Unused helper sanity check
    const tmp = { matchChronicle: { factionStats: {} } };
    recordChronicleDecision(tmp, 'fx', { model: 'gpt-5', accepted: 3, rejected: 1 });
    assert.equal(tmp.matchChronicle.factionStats.fx.proposalsAccepted, 3);

    // Branch/Air/Naval loss classification & Strategic AAR + Markdown/CSV export verification
    recordChronicleFormationLoss(game, {
        killerFactionId: 'f1',
        victimFactionId: 'f2',
        entity: { id: 'e_arm', metadata: { formationBranch: 'armored_division' } },
    });
    recordChronicleFormationLoss(game, {
        killerFactionId: 'f1',
        victimFactionId: 'f2',
        entity: { id: 'e_air', metadata: { formationBranch: 'fighter_wing' } },
    });
    recordChronicleFormationLoss(game, {
        killerFactionId: 'f1',
        victimFactionId: 'f2',
        entity: { id: 'e_nav', metadata: { formationBranch: 'naval_task_force' } },
    });

    const enrichedReport = buildMatchChronicleReport(game, { telemetrySeries });
    const f1Card = enrichedReport.factionScorecards.find((c) => c.factionId === 'f1');
    const f2Card = enrichedReport.factionScorecards.find((c) => c.factionId === 'f2');
    assert.equal(f1Card.armorDestroyed, 1);
    assert.equal(f1Card.airKills, 1);
    assert.equal(f1Card.navalKills, 1);
    assert.equal(f2Card.armorLost, 1);
    assert.equal(f2Card.airLosses, 1);
    assert.equal(f2Card.navalLosses, 1);
    assert.ok(enrichedReport.strategicSummary?.headline?.zh.includes('Crimson'));
    assert.equal(enrichedReport.strategicSummary?.factionDossiers?.length, 2);

    const md = formatMatchChronicleMarkdown(enrichedReport, { language: 'zh' });
    assert.ok(md.includes('硅基霸权'));
    assert.ok(md.includes('兵种与海空两栖专项统计'));
    const csv = formatMatchChronicleCsv(enrichedReport);
    assert.ok(csv.startsWith('\uFEFFrank,factionId,factionName'));
    assert.ok(csv.includes('Crimson'));
});
