import test from 'node:test';
import assert from 'node:assert/strict';

import { StrategicMotionTracker } from '../../src/strategic/strategicMapMotion.js';

test('StrategicMotionTracker 平滑插值战线侵蚀、箭头展开与崩塌冲击波', () => {
    const tracker = new StrategicMotionTracker();
    const baseData = {
        factions: {
            faction_1: { id: 'faction_1', color: '#c8232c' },
            faction_2: { id: 'faction_2', color: '#1f5fa8' },
        },
        territories: {
            sec_a: { id: 'sec_a', owner: 'faction_2' },
        },
        totalWarSandbox: {
            occupation: {
                byTerritoryId: {
                    sec_a: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.45 },
                        cohesion: 0.55,
                        frontSourceByFactionId: { faction_1: 'sec_src' },
                    },
                },
            },
            missions: {
                byId: {
                    m_1: { id: 'm_1', status: 'running', progress: 0.5 },
                },
            },
            combatEvents: { recent: [] },
        },
    };

    const s0 = tracker.step(0, baseData);
    const f0 = s0.fronts.get('sec_a');
    assert.ok(f0.ratio <= 0.05, `首帧应从低侵蚀起点平滑展开，实际 ${f0.ratio}`);
    assert.ok(s0.missions.get('m_1').deploy < 0.2);

    let latest = s0;
    for (let i = 1; i <= 30; i += 1) {
        latest = tracker.step(i * 0.02, baseData);
    }
    const fMid = latest.fronts.get('sec_a');
    assert.ok(fMid.ratio > 0.25 && fMid.ratio < 0.45, `中段应平滑逼近 0.45，实际 ${fMid.ratio}`);
    assert.equal(latest.missions.get('m_1').deploy, 1);

    const capturedData = {
        ...baseData,
        territories: { sec_a: { id: 'sec_a', owner: 'faction_1' } },
        totalWarSandbox: {
            ...baseData.totalWarSandbox,
            occupation: {
                byTerritoryId: {
                    sec_a: {
                        contested: false,
                        progressByFactionId: { faction_1: 1 },
                        cohesion: 0.72,
                        collapsedAtMs: 5000,
                        collapseReason: 'sudden_collapse',
                    },
                },
            },
            missions: { byId: {} },
        },
    };

    const sBurst = tracker.step(0.64, capturedData);
    assert.ok(sBurst.breakthroughs.has('sec_a'));
    assert.equal(sBurst.breakthroughs.get('sec_a').collapsed, true);

    const sExpired = tracker.step(2.4, capturedData);
    assert.equal(sExpired.breakthroughs.has('sec_a'), false);
});


test('StrategicMotionTracker 在 1 秒逻辑 tick 之间保持连续前推 visualRatio 动量', () => {
    const tracker = new StrategicMotionTracker();
    const baseData = {
        factions: {
            faction_1: { id: 'faction_1', color: '#c8232c' },
            faction_2: { id: 'faction_2', color: '#1f5fa8' },
        },
        territories: {
            sec_src: { id: 'sec_src', owner: 'faction_1' },
            sec_dst: { id: 'sec_dst', owner: 'faction_2' },
        },
        totalWarSandbox: {
            occupation: {
                byTerritoryId: {
                    sec_dst: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.25 },
                        cohesion: 0.55,
                        frontSourceByFactionId: { faction_1: 'sec_src' },
                    },
                },
            },
            missions: {
                byId: {
                    m_assault: {
                        id: 'm_assault',
                        type: 'ASSAULT_TERRITORY',
                        status: 'running',
                        factionId: 'faction_1',
                        sourceTerritoryIds: ['sec_src'],
                        targetTerritoryId: 'sec_dst',
                    },
                },
            },
            combatEvents: { recent: [] },
        },
    };

    tracker.step(0.1, baseData);
    const stepMid = tracker.step(0.5, {
        ...baseData,
        totalWarSandbox: {
            ...baseData.totalWarSandbox,
            occupation: {
                byTerritoryId: {
                    sec_dst: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.34 },
                        cohesion: 0.50,
                        frontSourceByFactionId: { faction_1: 'sec_src' },
                    },
                },
            },
        },
    });
    const frontMid = stepMid.fronts.get('sec_dst');
    assert.ok(frontMid);
    const midVisualRatio = frontMid.visualRatio;
    const midRatio = frontMid.ratio;
    assert.ok(midVisualRatio >= midRatio);

    const stepCoast = tracker.step(0.7, {
        ...baseData,
        totalWarSandbox: {
            ...baseData.totalWarSandbox,
            occupation: {
                byTerritoryId: {
                    sec_dst: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.34 },
                        cohesion: 0.50,
                        frontSourceByFactionId: { faction_1: 'sec_src' },
                    },
                },
            },
        },
    });
    const frontCoast = stepCoast.fronts.get('sec_dst');
    assert.ok(frontCoast.visualRatio > midVisualRatio);
    const coastMomentum = frontCoast.momentum;

    const stepSeesaw = tracker.step(0.9, {
        ...baseData,
        totalWarSandbox: {
            ...baseData.totalWarSandbox,
            occupation: {
                byTerritoryId: {
                    sec_dst: {
                        contested: true,
                        progressByFactionId: { faction_1: 0.34 },
                        cohesion: 0.50,
                        frontSourceByFactionId: { faction_1: 'sec_src' },
                        frontMomentum: -0.45,
                        frontTrend: 'pushed_back',
                    },
                },
            },
            combatEvents: {
                recent: [{ territoryId: 'sec_dst', intensity: 0.9 }],
            },
        },
    });
    const frontSeesawEarly = stepSeesaw.fronts.get('sec_dst');
    assert.equal(frontSeesawEarly.trend, 'pushed_back');
    assert.ok(frontSeesawEarly.momentum < coastMomentum);
    assert.ok(frontSeesawEarly.intensity > 0);

    let stepLate = stepSeesaw;
    for (let t = 1.1; t <= 2.1; t += 0.2) {
        stepLate = tracker.step(t, {
            ...baseData,
            totalWarSandbox: {
                ...baseData.totalWarSandbox,
                occupation: {
                    byTerritoryId: {
                        sec_dst: {
                            contested: true,
                            progressByFactionId: { faction_1: 0.34 },
                            cohesion: 0.50,
                            frontSourceByFactionId: { faction_1: 'sec_src' },
                            frontMomentum: -0.45,
                            frontTrend: 'pushed_back',
                        },
                    },
                },
                combatEvents: {
                    recent: [{ territoryId: 'sec_dst', intensity: 0.9 }],
                },
            },
        });
    }
    const frontSeesaw = stepLate.fronts.get('sec_dst');
    assert.ok(frontSeesaw.momentum < 0);
});
