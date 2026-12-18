import test from 'node:test';
import assert from 'node:assert/strict';
import {
    estimateRegionPlaneRadius,
    resolveFormationAnchorPlane,
} from '../../src/strategic/strategicMapFlagsRenderer.js';

function makeSquarePoly(cx, cy, r) {
    return [
        [cx - r, cy - r],
        [cx + r, cy - r],
        [cx + r, cy + r],
        [cx - r, cy + r],
    ];
}

test('resolveFormationAnchorPlane moves assaulting corps onto advancing battlefront and separates defenders', () => {
    const srcReg = { id: 'reg_src', planeX: 0.30, planeY: 0.50, polygon: makeSquarePoly(0.30, 0.50, 0.05) };
    const dstReg = { id: 'reg_dst', planeX: 0.50, planeY: 0.50, polygon: makeSquarePoly(0.50, 0.50, 0.05) };
    const campaignMap = { regionsById: { reg_src: srcReg, reg_dst: dstReg } };

    const attacker = { id: 'unit_atk', territoryId: 'reg_src', factionId: 'faction_1', missionId: 'm_assault' };
    const idleGuard = { id: 'unit_idle', territoryId: 'reg_src', factionId: 'faction_1', missionId: null };
    const defender = { id: 'unit_def', territoryId: 'reg_dst', factionId: null, missionId: null };

    const sandboxBase = {
        missions: {
            byId: {
                m_assault: {
                    id: 'm_assault',
                    type: 'ASSAULT_TERRITORY',
                    status: 'running',
                    factionId: 'faction_1',
                    sourceTerritoryIds: ['reg_src'],
                    targetTerritoryId: 'reg_dst',
                    progress: 0.35,
                    assignedEntityIds: ['unit_atk'],
                },
            },
        },
        occupation: {
            byTerritoryId: {
                reg_dst: {
                    contested: true,
                    progressByFactionId: { faction_1: 0.20 },
                    frontSourceByFactionId: { faction_1: 'reg_src' },
                },
            },
        },
    };

    const earlyMotion = {
        fronts: new Map([
            ['reg_dst', { invaderId: 'faction_1', sourceTerritoryId: 'reg_src', ratio: 0.20, visualRatio: 0.20, cohesion: 0.7 }],
        ]),
        missions: new Map([['m_assault', { deploy: 1, progress: 0.35 }]]),
    };
    const lateMotion = {
        fronts: new Map([
            ['reg_dst', { invaderId: 'faction_1', sourceTerritoryId: 'reg_src', ratio: 0.65, visualRatio: 0.65, cohesion: 0.4 }],
        ]),
        missions: new Map([['m_assault', { deploy: 1, progress: 0.70 }]]),
    };

    assert.ok(estimateRegionPlaneRadius(dstReg) >= 0.04);

    const idleAnchor = resolveFormationAnchorPlane(idleGuard, { campaignMap, sandbox: sandboxBase, motionState: earlyMotion });
    assert.equal(idleAnchor.planeX, srcReg.planeX);
    assert.equal(idleAnchor.isFrontline, false);

    const earlyAtk = resolveFormationAnchorPlane(attacker, { campaignMap, sandbox: sandboxBase, motionState: earlyMotion });
    const lateAtk = resolveFormationAnchorPlane(attacker, { campaignMap, sandbox: sandboxBase, motionState: lateMotion });
    assert.equal(earlyAtk.isFrontline, true);
    assert.ok(earlyAtk.planeX > srcReg.planeX + 0.1, 'assaulting flag must leave origin territory toward frontline');
    assert.ok(lateAtk.planeX > earlyAtk.planeX, 'assaulting flag must advance deeper as battlefront ratio grows');

    const earlyDef = resolveFormationAnchorPlane(defender, { campaignMap, sandbox: sandboxBase, motionState: earlyMotion });
    assert.ok(earlyDef.planeX > earlyAtk.planeX, 'defending garrison must face attacker across the frontline');
});

test('resolveFormationAnchorPlane advances MOVE corps along route while RECON never drifts ground corps into enemy land', () => {
    const srcReg = { id: 'reg_src', planeX: 0.20, planeY: 0.40, polygon: makeSquarePoly(0.20, 0.40, 0.04) };
    const dstReg = { id: 'reg_dst', planeX: 0.60, planeY: 0.40, polygon: makeSquarePoly(0.60, 0.40, 0.04) };
    const campaignMap = { regionsById: { reg_src: srcReg, reg_dst: dstReg } };

    const movingUnit = { id: 'unit_move', territoryId: 'reg_src', factionId: 'faction_1', missionId: 'm_move' };
    const reconUnit = { id: 'unit_recon', territoryId: 'reg_src', factionId: 'faction_1', missionId: 'm_recon' };
    const sandbox = {
        missions: {
            byId: {
                m_move: {
                    id: 'm_move',
                    type: 'MOVE_TO_TERRITORY',
                    status: 'running',
                    factionId: 'faction_1',
                    sourceTerritoryIds: ['reg_src'],
                    targetTerritoryId: 'reg_dst',
                    progress: 0.5,
                    assignedEntityIds: ['unit_move'],
                },
                m_recon: {
                    id: 'm_recon',
                    type: 'RECON',
                    status: 'running',
                    factionId: 'faction_1',
                    sourceTerritoryIds: ['reg_src'],
                    targetTerritoryId: 'reg_dst',
                    progress: 0.5,
                    assignedEntityIds: ['unit_recon'],
                },
            },
        },
    };

    const moveMid = resolveFormationAnchorPlane(movingUnit, { campaignMap, sandbox });
    assert.equal(moveMid.isMoving, true);
    assert.ok(moveMid.planeX > 0.35 && moveMid.planeX < 0.45);

    const reconAnchor = resolveFormationAnchorPlane(reconUnit, { campaignMap, sandbox });
    assert.equal(reconAnchor.isMoving, false, 'RECON sortie must keep ground corps anchored at base instead of drifting into enemy land');
    assert.equal(reconAnchor.planeX, srcReg.planeX);
});

test('resolveFormationAnchorPlane distributes multi-corps across distinct sectors on Marching Squares frontline curve', () => {
    const srcReg = { id: 'reg_src', planeX: 0.50, planeY: 0.70, polygon: makeSquarePoly(0.50, 0.70, 0.05) };
    const dstReg = { id: 'reg_dst', planeX: 0.50, planeY: 0.45, polygon: makeSquarePoly(0.50, 0.45, 0.05) };
    const campaignMap = { regionsById: { reg_src: srcReg, reg_dst: dstReg } };

    const atkA = { id: 'corps_armor', territoryId: 'reg_src', factionId: 'faction_1', missionId: 'm_assault' };
    const atkB = { id: 'corps_inf', territoryId: 'reg_src', factionId: 'faction_1', missionId: 'm_assault' };
    const defA = { id: 'def_guard', territoryId: 'reg_dst', factionId: 'faction_2', missionId: null };
    const sandbox = {
        missions: {
            byId: {
                m_assault: {
                    id: 'm_assault',
                    type: 'ASSAULT_TERRITORY',
                    status: 'running',
                    factionId: 'faction_1',
                    sourceTerritoryIds: ['reg_src'],
                    targetTerritoryId: 'reg_dst',
                    progress: 0.4,
                    assignedEntityIds: ['corps_armor', 'corps_inf'],
                },
            },
        },
        occupation: {
            byTerritoryId: {
                reg_dst: {
                    contested: true,
                    progressByFactionId: { faction_1: 0.35 },
                    frontSourceByFactionId: { faction_1: 'reg_src' },
                },
            },
        },
    };
    const frontlineAnchors = new Map([
        ['reg_dst', {
            anchorPlane: [0.50, 0.50],
            anchorNormal: [0, -1],
            curveSamples: [
                { px: 0.42, py: 0.52, nx: 0, ny: -1, u: 0 },
                { px: 0.50, py: 0.47, nx: 0, ny: -1, u: 0.5 },
                { px: 0.58, py: 0.53, nx: 0, ny: -1, u: 1 },
            ],
            sectorAssignments: {
                attackerSectorByEntityId: { corps_armor: 1, corps_inf: 4 },
                defenderSectorByEntityId: { def_guard: 2 },
            },
        }],
    ]);
    const motionState = {
        fronts: new Map([['reg_dst', { invaderId: 'faction_1', sourceTerritoryId: 'reg_src', ratio: 0.35, visualRatio: 0.35, cohesion: 0.7 }]]),
        missions: new Map([['m_assault', { deploy: 1, progress: 0.4 }]]),
    };

    const aAnchor = resolveFormationAnchorPlane(atkA, { campaignMap, sandbox, motionState, frontlineAnchors });
    const bAnchor = resolveFormationAnchorPlane(atkB, { campaignMap, sandbox, motionState, frontlineAnchors });
    const dAnchor = resolveFormationAnchorPlane(defA, { campaignMap, sandbox, motionState, frontlineAnchors });

    assert.equal(aAnchor.frontSide, -1);
    assert.equal(bAnchor.frontSide, -1);
    assert.equal(dAnchor.frontSide, 1);
    assert.ok(Math.abs(aAnchor.planeX - bAnchor.planeX) > 0.05, 'two attacking corps in different sectors should spread along the frontline curve');
    assert.notEqual(aAnchor.groupKey, bAnchor.groupKey);
});

test('resolveFormationAnchorPlane routes MOVE corps around enemy territory along routeTerritoryIds with zero airborne arcLift', () => {
    const campaignMap = {
        regionsById: {
            A: { id: 'A', planeX: 0.15, planeY: 0.50, polygon: makeSquarePoly(0.15, 0.50, 0.04) },
            B: { id: 'B', planeX: 0.50, planeY: 0.50, polygon: makeSquarePoly(0.50, 0.50, 0.04) },
            C: { id: 'C', planeX: 0.85, planeY: 0.50, polygon: makeSquarePoly(0.85, 0.50, 0.04) },
            D: { id: 'D', planeX: 0.50, planeY: 0.18, polygon: makeSquarePoly(0.50, 0.18, 0.04) },
        },
        adjacencyById: {
            A: ['B', 'D'],
            B: ['A', 'C'],
            C: ['B', 'D'],
            D: ['A', 'C'],
        },
    };
    const territories = {
        A: { id: 'A', owner: 'faction_1' },
        B: { id: 'B', owner: 'faction_2' },
        C: { id: 'C', owner: 'faction_1' },
        D: { id: 'D', owner: 'faction_1' },
    };
    const movingUnit = { id: 'unit_detour', territoryId: 'A', factionId: 'faction_1', missionId: 'm_detour' };
    const sandbox = {
        missions: {
            byId: {
                m_detour: {
                    id: 'm_detour',
                    type: 'MOVE_TO_TERRITORY',
                    status: 'running',
                    factionId: 'faction_1',
                    sourceTerritoryIds: ['A'],
                    targetTerritoryId: 'C',
                    progress: 0.5,
                    assignedEntityIds: ['unit_detour'],
                    metadata: { routeTerritoryIds: ['A', 'D', 'C'] },
                },
            },
        },
    };

    const anchor = resolveFormationAnchorPlane(movingUnit, { campaignMap, territories, sandbox });
    assert.equal(anchor.isMoving, true);
    assert.equal(anchor.elevHint.arcLift, 0, 'MOVE formation badge must stay grounded on terrain');
    assert.ok(anchor.planeY < 0.25, `MOVE corps at progress=0.5 should pass through northern friendly waypoint D (planeY=${anchor.planeY}), never over enemy B (planeY=0.50)`);
});
