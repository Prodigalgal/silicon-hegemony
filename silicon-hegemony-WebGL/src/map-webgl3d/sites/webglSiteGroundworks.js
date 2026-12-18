import * as THREE from 'three';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { hasPhysicalWorldSiteBuilding, WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import {
    getAirfieldApronFootprint, getAirfieldRunwayFootprint, getSiteFootprint, makeRectangularFootprint, siteFootprintDistance, siteFootprintsOverlap,
} from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { getAirfieldApron } from '@silicon-hegemony/core/game/sovereignty/sites/airfieldApronGeometry.js';
import { planeToWorld, SANDTABLE_DEPTH, SANDTABLE_WIDTH, SEA_LEVEL_Y } from '../webglSandtableLayout.js';
import { paintAirfieldApron } from './airfieldApronRendering.js';

const GRADE_CLEARANCE = metresToWorld(0.08);
const BUCKET_SIZE = 4;
const SOIL = new THREE.Color(0x817250);
const GRAVEL = new THREE.Color(0xa1987b);
const ASPHALT = new THREE.Color(0x33383c);
const PAINT = new THREE.Color(0xd0d0be);

function runwayPavingStage(site) {
    if (site.status === 'operational' || site.wasOperational) return 3;
    if (site.buildProgress >= 0.78) return 2;
    return site.buildProgress >= 0.52 ? 1 : 0;
}

function extend(footprint, metres) {
    const radius = footprint.radius + metresToWorld(metres);
    return { ...footprint, scale: footprint.scale * radius / footprint.radius, radius };
}

function localPoint(footprint, x, z, y) {
    const [cx, , cz] = planeToWorld(footprint.x, footprint.y);
    return [cx + footprint.cos * x + footprint.sin * z, y, cz - footprint.sin * x + footprint.cos * z];
}

function outline(footprint, heightAt) {
    return footprint.shape.corners.map(({ x, z }) => {
        const point = localPoint(footprint, x * footprint.scale, z * footprint.scale, 0);
        point[1] = heightAt(point);
        return point;
    });
}

function interpolateEdge(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function bucketKey(x, z) {
    return Math.floor(x / BUCKET_SIZE) + 128 * Math.floor(z / BUCKET_SIZE);
}

function addToBuckets(buckets, bounds, entry, visit = null) {
    for (let z = Math.floor(bounds.minZ / BUCKET_SIZE); z <= Math.floor(bounds.maxZ / BUCKET_SIZE); z += 1) {
        for (let x = Math.floor(bounds.minX / BUCKET_SIZE); x <= Math.floor(bounds.maxX / BUCKET_SIZE); x += 1) {
            const key = x + 128 * z;
            if (!buckets.has(key)) buckets.set(key, []);
            const bucket = buckets.get(key);
            if (visit) bucket.forEach(visit);
            bucket.push(entry);
        }
    }
}

function collectPads(state, terrain) {
    const pads = [];
    for (const site of Object.values(state.worldSites?.byId ?? {})) {
        if (!hasPhysicalWorldSiteBuilding(site) || site.kind === SITE.LANDMINE) continue;
        const eraIndex = getFactionEraIndex(state.factions?.[site.ownerFactionId], 3);
        const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex });
        if (!footprint) continue;
        const isPier = site.kind === SITE.NAVAL_BASE && site.status !== 'ruined';
        // Only the shore footing is filled. The actual pier still spans water
        // on its pilings, with deck height set by the highest terrain it crosses.
        const top = isPier
            ? makeRectangularFootprint(site.planeX, site.planeY, footprint.scale * 0.48, footprint.scale * 0.52, Math.atan2(footprint.sin, footprint.cos))
            : extend(footprint, 0.65);
        const grade = Math.max(terrain.sampleFootprintPeak(isPier ? footprint : top) + GRADE_CLEARANCE,
            isPier ? SEA_LEVEL_Y + 0.14 : -Infinity);
        pads.push({ site, top, toe: extend(top, isPier ? 0.55 : 2.2), grade });
        const runway = getAirfieldRunwayFootprint(site);
        if (runway) {
            const { x, y, yaw, length, width } = site.runway;
            const runwayMargin = (metres) => makeRectangularFootprint(
                x, y, length + 2 * metresToWorld(metres), width + 2 * metresToWorld(metres), yaw,
            );
            const shoulder = runwayMargin(0.9);
            pads.push({ site, top: shoulder, toe: runwayMargin(3.0), runway,
                grade: terrain.sampleFootprintPeak(shoulder) + GRADE_CLEARANCE });
            const apron = getAirfieldApron(site.runway);
            if (apron) {
                const top = getAirfieldApronFootprint(site, 0.5);
                pads.push({ site, top, toe: getAirfieldApronFootprint(site, 2.8), apron,
                    grade: terrain.sampleFootprintPeak(top) + GRADE_CLEARANCE });
            }
        }
    }
    return pads;
}

function joinAdjacentGrades(pads) {
    const buckets = new Map();
    for (const pad of pads) {
        const [x, , z] = planeToWorld(pad.toe.x, pad.toe.y);
        const r = pad.toe.radius;
        const neighbours = new Set();
        const bounds = { minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r };
        addToBuckets(buckets, bounds, pad, (other) => neighbours.add(other));
        const group = { grade: pad.grade, members: [pad] };
        pad.group = group;
        for (const other of neighbours) {
            if (other.group === group || !siteFootprintsOverlap(pad.toe, other.toe)) continue;
            group.grade = Math.max(group.grade, other.group.grade);
            for (const member of other.group.members) {
                member.group = group;
                group.members.push(member);
            }
        }
    }
}

export function buildSiteGroundworks(state, terrain) {
    const pads = collectPads(state, terrain);
    joinAdjacentGrades(pads);
    const positions = [];
    const colors = [];
    const triangles = new Map();
    const grades = new Map();
    const runways = new Map();
    const aprons = new Map();
    let apronCount = 0;
    let parkingBayCount = 0;
    let longestRunway = 0;

    function triangle(a, b, c, color, ground = true) {
        const ux = b[0] - a[0], uz = b[2] - a[2];
        const vx = c[0] - a[0], vz = c[2] - a[2];
        const det = ux * vz - uz * vx;
        if (Math.abs(det) < 1e-8) return;
        positions.push(...a, ...(det < 0 ? b : c), ...(det < 0 ? c : b));
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b, color.r, color.g, color.b);
        if (!ground) return;
        const uy = b[1] - a[1], vy = c[1] - a[1];
        addToBuckets(triangles, {
            minX: Math.min(a[0], b[0], c[0]), maxX: Math.max(a[0], b[0], c[0]),
            minZ: Math.min(a[2], b[2], c[2]), maxZ: Math.max(a[2], b[2], c[2]),
        }, { a, ux, uz, vx, vz, det, uy, vy, slopeX: (uy * vz - vy * uz) / det, slopeZ: (vy * ux - uy * vx) / det });
    }

    function paintStrip(footprint, x0, x1, z0, z1, height, color) {
        const a = localPoint(footprint, x0, z0, height);
        const b = localPoint(footprint, x0, z1, height);
        const c = localPoint(footprint, x1, z1, height);
        const d = localPoint(footprint, x1, z0, height);
        triangle(a, b, c, color, false);
        triangle(a, c, d, color, false);
    }

    for (const pad of pads) {
        const { site, top, toe, runway, apron, group: { grade } } = pad;
        const topRing = outline(top, () => grade);
        const bottomRing = outline(toe, () => 0);
        const paving = runway || apron ? runwayPavingStage(site) : 0;
        const topColor = paving ? GRAVEL : SOIL;
        for (let i = 1; i < topRing.length - 1; i += 1) triangle(topRing[0], topRing[i], topRing[i + 1], topColor);
        for (let i = 0; i < topRing.length; i += 1) {
            const j = (i + 1) % topRing.length;
            const a = bottomRing[i], b = bottomRing[j];
            const segments = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.28));
            let inner = topRing[i];
            let outer = [a[0], rawAt(a), a[2]];
            for (let step = 1; step <= segments; step += 1) {
                const t = step / segments;
                const nextInner = interpolateEdge(topRing[i], topRing[j], t);
                const nextOuter = interpolateEdge(a, b, t);
                nextOuter[1] = rawAt(nextOuter);
                triangle(inner, nextInner, outer, SOIL);
                triangle(nextInner, nextOuter, outer, SOIL);
                inner = nextInner;
                outer = nextOuter;
            }
        }
        if (apron) {
            aprons.set(site.id, getAirfieldApronFootprint(site));
            apronCount += 1;
            if (paving >= 3) parkingBayCount += apron.bays;
            if (paving) paintAirfieldApron(apron, site.runway.width, grade, paving, (a, b, c, d, color) => {
                triangle(a, b, c, color, false);
                triangle(a, c, d, color, false);
            });
            continue;
        }
        if (!runway) {
            grades.set(site.id, grade);
            continue;
        }
        runways.set(site.id, runway);
        longestRunway = Math.max(longestRunway, site.runway.length);
        const halfLength = site.runway.length * 0.5;
        const halfWidth = site.runway.width * 0.5;
        if (paving === 0) continue;
        paintStrip(runway, -halfLength, paving === 1 ? 0 : halfLength, -halfWidth, halfWidth, grade + 0.002, ASPHALT);
        if (paving < 3) continue;
        for (const side of [-1, 1]) {
            const edge = side * (halfWidth - metresToWorld(0.9));
            paintStrip(runway, -halfLength, halfLength, edge - 0.012, edge + 0.012, grade + 0.004, PAINT);
            for (const offset of [-3, -2, -1, 1, 2, 3]) {
                const x = side * (halfLength - metresToWorld(8));
                const z = metresToWorld(offset * 2.3);
                paintStrip(runway, x - 0.21, x + 0.21, z - 0.025, z + 0.025, grade + 0.004, PAINT);
            }
        }
        for (let x = -halfLength + 1.1; x + 0.47 <= halfLength - 1.1; x += 1.0) {
            paintStrip(runway, x, x + 0.47, -0.019, 0.019, grade + 0.004, PAINT);
        }
    }

    function rawAt([x, , z]) {
        return terrain.sampleRawGround(x / SANDTABLE_WIDTH + 0.5, z / SANDTABLE_DEPTH + 0.5) - GRADE_CLEARANCE;
    }

    function findSurface(px, py, out) {
        const ground = terrain.sampleBorderElev(px, py);
        const x = (px - 0.5) * SANDTABLE_WIDTH;
        const z = (py - 0.5) * SANDTABLE_DEPTH;
        const bucket = triangles.get(bucketKey(x, z));
        let grade = ground;
        let surface = null;
        if (bucket) {
            for (const entry of bucket) {
                const { a, ux, uz, vx, vz, det, uy, vy } = entry;
                const dx = x - a[0], dz = z - a[2];
                const u = (dx * vz - dz * vx) / det;
                const v = (ux * dz - uz * dx) / det;
                if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue;
                const y = a[1] + uy * u + vy * v;
                if (y > grade) {
                    grade = y;
                    surface = entry;
                }
            }
        }
        if (!out) return grade;
        if (!surface) return terrain.sampleSurfaceNormal(px, py, out);
        const { slopeX, slopeZ } = surface;
        const length = Math.hypot(slopeX, 1, slopeZ);
        out[0] = -slopeX / length;
        out[1] = 1 / length;
        out[2] = -slopeZ / length;
        return out;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }));
    mesh.name = 'site-groundworks';
    mesh.receiveShadow = true;
    const sampleElev = (x, y) => findSurface(x, y);
    sampleElev.siteGrades = grades;
    const slopeNormal = [0, 1, 0];
    return {
        mesh, grades, runwayCount: runways.size, longestRunway, apronCount, parkingBayCount, sampleElev,
        findAirfieldAt: (x, y) => {
            for (const [siteId, footprint] of runways) {
                if (siteFootprintDistance(footprint, x, y) <= 1e-7) return siteId;
            }
            for (const [siteId, footprint] of aprons) {
                if (siteFootprintDistance(footprint, x, y) <= 1e-7) return siteId;
            }
            return null;
        },
        sampleNormal: (x, y, out = [0, 1, 0]) => findSurface(x, y, out),
        sampleSlope: (x, y) => {
            return 1 - findSurface(x, y, slopeNormal)[1];
        },
    };
}

export function syncSiteGroundworks(runtime) {
    const state = runtime.state.data;
    const sites = state.worldSites;
    const session = state.battlefieldSessionId ?? '';
    const eras = Object.values(state.factions ?? {}).map((faction) => getFactionEraIndex(faction, 3)).join(',');
    const revision = sites?.revision ?? 0;
    const structure = sites?.structureRevision ?? revision;
    const newTerrain = runtime.groundworksTerrain !== runtime.naturalGround;
    if (!newTerrain && sites?.byId === runtime.groundworksSites && revision === runtime.groundworksRevision
        && structure === runtime.groundworksStructure && eras === runtime.groundworksEras
        && session === runtime.groundworksSession) return;
    const paving = Object.values(sites?.byId ?? {}).filter((site) => site?.runway && site.status === 'constructing')
        .map((site) => `${site.id}:${runwayPavingStage(site)}`).join(',');
    const key = `${session}|${structure}|${eras}|${paving}`;
    runtime.groundworksSites = sites?.byId;
    runtime.groundworksRevision = revision;
    runtime.groundworksStructure = structure;
    runtime.groundworksEras = eras;
    runtime.groundworksSession = session;
    runtime.groundworksTerrain = runtime.naturalGround;
    if (!newTerrain && key === runtime.groundworksKey && Boolean(sites?.byId) === runtime.groundworksHasSites) return;
    const old = runtime.siteGroundworks?.mesh;
    if (old) {
        runtime.worldGroup.remove(old);
        old.geometry.dispose();
        old.material.dispose();
    }
    const works = buildSiteGroundworks(state, runtime.naturalGround);
    runtime.worldGroup.add(works.mesh);
    runtime.siteGroundworks = works;
    runtime.groundworksKey = key;
    runtime.groundworksHasSites = Boolean(sites?.byId);
    runtime.sampleSurfaceElev = works.sampleElev;
    runtime.sampleSurfaceNormal = works.sampleNormal;
    runtime.sampleSurfaceSlope = works.sampleSlope;
}
