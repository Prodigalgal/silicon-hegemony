import { nextPowerOfTwo, parseHexRgb255 } from '../webglSandtableLayout.js';
import * as THREE from 'three';
import { resolveTerritoryFieldSupplyState } from '@silicon-hegemony/core/game/supplyLineRules.js';
import { computeAdvanceDirection, resolveAllContestedOccupations, resolvePartitionedOccupations } from '@silicon-hegemony/core/strategic/strategicMapFrontMath.js';

export const TEX_ROWS = 8;

export class TerritoryGpuStateTexture {
    constructor(regionIds = [], { isTacticalTileMode = false } = {}) {
        this.regionIds = regionIds;
        this.isTacticalTileMode = Boolean(isTacticalTileMode);
        this.texWidth = Math.max(64, nextPowerOfTwo(Math.max(1, regionIds.length)));
        this.data = new Uint8Array(this.texWidth * TEX_ROWS * 4);
        this.texture = new THREE.DataTexture(
            this.data,
            this.texWidth,
            TEX_ROWS,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        this.texture.minFilter = THREE.NearestFilter;
        this.texture.magFilter = THREE.NearestFilter;
        this.texture.wrapS = THREE.ClampToEdgeWrapping;
        this.texture.wrapT = THREE.ClampToEdgeWrapping;
        this.texture.generateMipmaps = false;
        this.texture.needsUpdate = true;
        this._lastStaticSignature = '';
        this._lastUploadElapsedSec = -Infinity;
        this._prevTileOwnerById = new Map();
        this._tileFlashStartSec = new Map();
    }

    syncTacticalTiles({
        campaignMap,
        tacticalTiles,
        territories = {},
        factions = {},
        sandbox = {},
        mapMode = 'POLITICAL',
        selectedTerritoryId = null,
        selectedTileId = null,
        hoveredTileId = null,
        reachableSet = null,
        visibleTerritoryIds = null,
        visibleTileIds = null,
        elapsedSec = 0,
    }) {
        const tilesById = campaignMap?.tilesById || {};
        const ownerByTileId = tacticalTiles?.ownerByTileId || {};
        const combatByTileId = tacticalTiles?.combatByTileId || {};
        const depotByTileId = tacticalTiles?.depotByTileId || {};
        const fortByTileId = tacticalTiles?.fortByTileId || {};
        const airDefByTileId = tacticalTiles?.airDefByTileId || {};
        const stride = this.texWidth * 4;

        // 检测单格易主并触发 1.35s 局部金色占领冲击波
        if (this._prevTileOwnerById.size > 0) {
            for (let i = 0; i < this.regionIds.length; i += 1) {
                const tid = this.regionIds[i];
                const nextO = ownerByTileId[tid] ?? null;
                if (this._prevTileOwnerById.has(tid) && this._prevTileOwnerById.get(tid) !== nextO) {
                    this._tileFlashStartSec.set(tid, elapsedSec);
                }
                this._prevTileOwnerById.set(tid, nextO);
            }
        } else {
            for (let i = 0; i < this.regionIds.length; i += 1) {
                const tid = this.regionIds[i];
                this._prevTileOwnerById.set(tid, ownerByTileId[tid] ?? null);
            }
        }
        let hasActiveFlash = false;
        for (const [fid, startSec] of this._tileFlashStartSec.entries()) {
            if ((elapsedSec - startSec) >= 1.35) {
                this._tileFlashStartSec.delete(fid);
            } else {
                hasActiveFlash = true;
            }
        }

        const reachSize = reachableSet?.size ?? 0;
        const fogKey = visibleTileIds ? `tfog:${visibleTileIds.size}` : (visibleTerritoryIds ? `fog:${visibleTerritoryIds.size}` : 'nofog');
        const entCount = mapMode === 'MILITARY' ? Object.keys(sandbox?.entities?.byId || {}).length : 0;
        const staticSig = [
            'tile',
            tacticalTiles?.ownerRevision ?? tacticalTiles?.revision ?? 0,
            tacticalTiles?.combatRevision ?? tacticalTiles?.revision ?? 0,
            tacticalTiles?.structureRevision ?? tacticalTiles?.revision ?? 0,
            tacticalTiles?.railRevision ?? 0,
            mapMode,
            selectedTerritoryId || '',
            selectedTileId || '',
            hoveredTileId || '',
            reachSize,
            fogKey,
            entCount,
        ].join('|');
        const staticChanged = staticSig !== this._lastStaticSignature;
        if (!staticChanged && !hasActiveFlash) {
            return;
        }
        const isContinuous = Number.isFinite(elapsedSec) && elapsedSec > 0 && this._lastUploadElapsedSec > -Infinity;
        if (isContinuous && !staticChanged && (elapsedSec - this._lastUploadElapsedSec) < 0.033) {
            return;
        }
        this._lastStaticSignature = staticSig;

        const encircledSet = tacticalTiles?.encircledTileIds?.length
            ? new Set(tacticalTiles.encircledTileIds)
            : null;
        const dynRailMap = tacticalTiles?.railByTileId || null;
        const railTileSet = dynRailMap
            ? null
            : (Array.isArray(campaignMap?.railTileIds) && campaignMap.railTileIds.length > 0
                ? new Set(campaignMap.railTileIds)
                : null);
        let troopCountByTileId = null;
        if (mapMode === 'MILITARY' && sandbox?.entities?.byId) {
            troopCountByTileId = new Map();
            const ents = sandbox.entities.byId;
            for (const eid in ents) {
                if (!Object.hasOwn(ents, eid)) continue;
                const e = ents[eid];
                if (!e || e.state === 'dead' || !e.tileId) continue;
                const hpFrac = e.maxHp > 0 ? Math.max(0.1, (e.hp ?? e.maxHp) / e.maxHp) : 1;
                const rep = Math.round((Number(e.metadata?.representedCount) || 5000) * hpFrac);
                troopCountByTileId.set(e.tileId, (troopCountByTileId.get(e.tileId) || 0) + rep);
            }
        }

        let anyByteChanged = false;
        const writeByte = (idx, val) => {
            if (this.data[idx] !== val) {
                this.data[idx] = val;
                anyByteChanged = true;
            }
        };

        for (let i = 0; i < this.regionIds.length; i += 1) {
            const tid = this.regionIds[i];
            const tile = tilesById[tid] || {};
            const stateId = tile.stateId || null;
            const parentT = stateId ? (territories?.[stateId] || {}) : {};
            const ownerId = ownerByTileId[tid] ?? null;
            const ownerFaction = ownerId ? factions[ownerId] : null;

            // Row 0: 唯一实控势力纯色（零跨界糊边、零错误串色）
            const [oR, oG, oB] = ownerFaction?.color ? parseHexRgb255(ownerFaction.color) : [0, 0, 0];
            const row0 = i * 4;
            writeByte(row0, oR);
            writeByte(row0 + 1, oG);
            writeByte(row0 + 2, oB);
            writeByte(row0 + 3, ownerFaction?.color ? 255 : 0);

            // Row 1 & Row 2: 仅当前正在活跃交火的微地块绘制精确战线推进条纹 + 单格翻色金色冲击波
            const combat = combatByTileId[tid] || null;
            const macroOcc = stateId ? sandbox?.occupation?.byTerritoryId?.[stateId] : null;
            const isMacroContested = Boolean(!combat && macroOcc?.contested);
            const atkId = combat?.attackerFactionId || null;
            const atkHex = (atkId && factions[atkId]?.color) || '#dc2626';
            const [invR, invG, invB] = combat ? parseHexRgb255(atkHex) : [0, 0, 0];
            const prog = combat
                ? Math.max(0.08, Math.min(0.96, Number(combat.progress) || 0))
                : (isMacroContested ? 0.05 : 0);

            let dirX = 1;
            let dirY = 0;
            const srcTid = combat?.sourceTileIds?.[0] || null;
            const srcTile = srcTid ? tilesById[srcTid] : null;
            if (srcTile && tile) {
                const dx = (tile.planeX ?? 0.5) - (srcTile.planeX ?? 0.5);
                const dy = (tile.planeY ?? 0.5) - (srcTile.planeY ?? 0.5);
                const len = Math.hypot(dx, dy) || 1;
                dirX = dx / len;
                dirY = dy / len;
            }

            const flashStart = this._tileFlashStartSec.get(tid);
            const flashVal = flashStart !== undefined
                ? Math.max(0, Math.min(1, 1 - (elapsedSec - flashStart) / 1.35))
                : 0;

            const row1 = stride + i * 4;
            writeByte(row1, invR);
            writeByte(row1 + 1, invG);
            writeByte(row1 + 2, invB);
            writeByte(row1 + 3, Math.max(0, Math.min(255, Math.round(prog * 255))));

            const row2 = stride * 2 + i * 4;
            writeByte(row2, Math.max(0, Math.min(255, Math.round((dirX * 0.5 + 0.5) * 255))));
            writeByte(row2 + 1, Math.max(0, Math.min(255, Math.round((dirY * 0.5 + 0.5) * 255))));
            writeByte(row2 + 2, Math.max(0, Math.min(255, Math.round((1 - prog * 0.6) * 255))));
            writeByte(row2 + 3, Math.max(0, Math.min(255, Math.round(flashVal * 255))));

            // Row 5/6/7 清零，避免旧缓存残影
            for (let r = 5; r <= 7; r += 1) {
                const off = stride * r + i * 4;
                writeByte(off, 0);
                writeByte(off + 1, 0);
                writeByte(off + 2, 0);
                writeByte(off + 3, 0);
            }

            // Row 3: 逐六角格精度的地图模式（补给/经济/军事/赛博）+ 单格/行政省选中/悬停/可达高亮
            let modeRgb = [0, 0, 0];
            let modeAlpha = 0;
            const isEncircled = Boolean(encircledSet?.has(tid));
            const dynRailEntry = dynRailMap ? dynRailMap[tid] : null;
            const isRailBuilt = dynRailMap
                ? Boolean(dynRailEntry && (typeof dynRailEntry === 'number' ? dynRailEntry > 0 : Number(dynRailEntry.level) > 0))
                : Boolean(railTileSet?.has(tid));
            const isRailBuilding = Boolean(dynRailMap && dynRailEntry && typeof dynRailEntry === 'object' && dynRailEntry.underConstruction);
            const isRailDamaged = Boolean(dynRailMap && dynRailEntry && typeof dynRailEntry === 'object' && dynRailEntry.damaged);
            const isRailTile = isRailBuilt && !isRailDamaged && !isRailBuilding;
            const depotLv = Number(depotByTileId[tid]) || 0;
            const fortLv = Number(fortByTileId[tid]) || 0;
            const airDefLv = Number(airDefByTileId[tid]) || 0;
            if (mapMode === 'SUPPLY' && ownerId) {
                const sameAsStateOwner = !parentT.owner || parentT.owner === ownerId;
                const adjTids = campaignMap?.tileAdjacencyById?.[tid] || [];
                const nearFriendlyRail = !isRailTile && adjTids.some((nb) => {
                    if (ownerByTileId[nb] !== ownerId) return false;
                    const nbRail = dynRailMap?.[nb];
                    return Boolean(nbRail && (typeof nbRail === 'number' ? nbRail > 0 : (Number(nbRail.level) > 0 && !nbRail.damaged && !nbRail.underConstruction)));
                });
                if (isEncircled || isRailDamaged) {
                    modeRgb = [204, 48, 48];
                    modeAlpha = 232;
                } else if (isRailBuilding) {
                    modeRgb = [212, 169, 79];
                    modeAlpha = 212;
                } else if (depotLv > 0 || (tile.isHub && parentT.is_capital && sameAsStateOwner)) {
                    modeRgb = [37, 99, 200];
                    modeAlpha = 232;
                } else if (isRailTile) {
                    modeRgb = [56, 152, 184];
                    modeAlpha = 218;
                } else if (sameAsStateOwner) {
                    const fieldState = resolveTerritoryFieldSupplyState(parentT);
                    if (fieldState.isCutOff) {
                        modeRgb = [220, 38, 38];
                        modeAlpha = 235;
                    } else if (fieldState.isLowFieldSupply || parentT.has_supply_shortage) {
                        modeRgb = [234, 88, 12];
                        modeAlpha = 215;
                    } else if (nearFriendlyRail) {
                        modeRgb = [34, 197, 94];
                        modeAlpha = 165;
                    } else {
                        // 远离铁路干线的己方控制区：暖琥珀色提醒玩家延伸修筑铁路以获高速直供
                        modeRgb = [245, 158, 11];
                        modeAlpha = 185;
                    }
                } else {
                    modeRgb = nearFriendlyRail ? [34, 197, 94] : [245, 158, 11];
                    modeAlpha = nearFriendlyRail ? 160 : 175;
                }
            } else if (mapMode === 'ECONOMIC') {
                const baseW = Math.min(1, ((parentT.money_yield || 40) + (parentT.civilian_factories || 0) * 30) / 220);
                const hexBoost = (tile.isHub ? 0.38 : 0) + (isRailTile ? 0.20 : 0) + (depotLv > 0 ? 0.14 : 0);
                const w = Math.min(1, baseW * 0.58 + hexBoost);
                modeRgb = tile.isHub ? [245, 158, 11] : (isRailTile ? [217, 119, 6] : [180, 110, 30]);
                modeAlpha = Math.round(38 + w * 185);
            } else if (mapMode === 'MILITARY') {
                const tileTroops = troopCountByTileId?.get(tid) || 0;
                const combatHeat = combat ? 0.35 : 0;
                const defScore = fortLv * 3500 + airDefLv * 2500;
                const p = Math.min(1, (tileTroops + defScore) / 22000 + combatHeat);
                if (tileTroops > 0 || fortLv > 0 || airDefLv > 0 || combat) {
                    modeRgb = combat ? [239, 68, 68] : (tileTroops > 0 ? [220, 38, 38] : [217, 119, 6]);
                    modeAlpha = Math.round(70 + p * 168);
                } else {
                    modeRgb = [71, 85, 105];
                    modeAlpha = 28;
                }
            } else if (mapMode === 'CYBER') {
                const lvl = Math.min(4, (tile.isHub ? (parentT.server_node_level || 0) : 0) + airDefLv);
                modeRgb = parentT.is_blackout ? [190, 24, 93] : [6, 182, 212];
                modeAlpha = parentT.is_blackout ? 190 : Math.round(18 + lvl * 54 + (isRailTile ? 22 : 0));
            }

            let flags = 0;
            if (selectedTileId ? tid === selectedTileId : (stateId && stateId === selectedTerritoryId)) flags |= 1;
            if (tid === hoveredTileId) flags |= 2;
            const reachInfo = reachableSet?.get(tid);
            if (reachInfo) {
                flags |= reachInfo.isHostile ? 8 : 4;
            }

            const row3 = stride * 3 + i * 4;
            writeByte(row3, modeRgb[0]);
            writeByte(row3 + 1, modeRgb[1]);
            writeByte(row3 + 2, modeRgb[2]);
            writeByte(row3 + 3, (Math.min(15, Math.round(modeAlpha / 17)) << 4) | (flags & 15));

            const momEncoded = combat
                ? Math.max(0, Math.min(255, Math.round((Math.max(-1, Math.min(1, Number(combat.momentum) || 0)) * 0.5 + 0.5) * 255)))
                : 128;
            const isFogged = visibleTileIds
                ? !visibleTileIds.has(tid)
                : Boolean(visibleTerritoryIds && stateId && !visibleTerritoryIds.has(stateId));
            const row4 = stride * 4 + i * 4;
            writeByte(row4, momEncoded);
            writeByte(row4 + 1, combat ? 210 : 0);
            writeByte(row4 + 2, isEncircled ? 220 : 0);
            writeByte(row4 + 3, isFogged ? 56 : 255);
        }

        if (anyByteChanged) {
            this.texture.needsUpdate = true;
        }
        if (Number.isFinite(elapsedSec) && elapsedSec > 0) {
            this._lastUploadElapsedSec = elapsedSec;
        }
    }

    sync({
        campaignMap,
        territories = {},
        factions = {},
        sandbox = {},
        tacticalTiles = null,
        motionState = null,
        mapMode = 'POLITICAL',
        selectedTerritoryId = null,
        selectedTileId = null,
        hoveredTerritoryId = null,
        hoveredTileId = null,
        reachableSet = null,
        visibleTerritoryIds = null,
        visibleTileIds = null,
        elapsedSec = 0,
    }) {
        if (this.isTacticalTileMode && campaignMap?.tilesById && tacticalTiles?.ownerByTileId) {
            this.syncTacticalTiles({
                campaignMap,
                tacticalTiles,
                territories,
                factions,
                sandbox,
                mapMode,
                selectedTerritoryId,
                selectedTileId,
                hoveredTileId,
                reachableSet,
                visibleTerritoryIds,
                visibleTileIds,
                elapsedSec,
            });
            return;
        }
        const regionsById = campaignMap?.regionsById || {};
        const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
        const stride = this.texWidth * 4;
        const reachSize = reachableSet?.size ?? 0;
        const fogKey = visibleTerritoryIds ? `fog:${visibleTerritoryIds.size}` : 'nofog';
        const staticSig = `${mapMode}|${selectedTerritoryId || ''}|${hoveredTerritoryId || ''}|${reachSize}|${fogKey}`;
        const staticChanged = staticSig !== this._lastStaticSignature;

        // 连续 60FPS 动画期间对纯渐进纹理上传做 ~33ms 节流（选区/悬停/模式切换立即上传）
        const isContinuous = Number.isFinite(elapsedSec) && elapsedSec > 0 && this._lastUploadElapsedSec > -Infinity;
        if (isContinuous && !staticChanged && (elapsedSec - this._lastUploadElapsedSec) < 0.033) {
            return;
        }
        this._lastStaticSignature = staticSig;

        const frontsByRegion = new Map();
        if (motionState?.frontsByKey instanceof Map) {
            motionState.frontsByKey.forEach((fObj, key) => {
                if (!fObj || !fObj.invaderId) return;
                const tid = fObj.territoryId || String(key).split('|')[0];
                if (!tid) return;
                let map = frontsByRegion.get(tid);
                if (!map) {
                    map = new Map();
                    frontsByRegion.set(tid, map);
                }
                map.set(fObj.invaderId, fObj);
            });
        } else if (motionState?.fronts instanceof Map) {
            motionState.fronts.forEach((fObj, tid) => {
                if (!fObj || !fObj.invaderId) return;
                let map = frontsByRegion.get(tid);
                if (!map) {
                    map = new Map();
                    frontsByRegion.set(tid, map);
                }
                map.set(fObj.invaderId, fObj);
            });
        }

        let anyByteChanged = false;
        const writeByte = (idx, val) => {
            if (this.data[idx] !== val) {
                this.data[idx] = val;
                anyByteChanged = true;
            }
        };

        for (let i = 0; i < this.regionIds.length; i += 1) {
            const id = this.regionIds[i];
            const t = territories?.[id] || {};
            const region = regionsById[id] || {};
            const ownerFaction = t.owner ? factions[t.owner] : null;

            // Row 0: 拥有势力基色 + 控制强度
            const [oR, oG, oB] = ownerFaction?.color ? parseHexRgb255(ownerFaction.color) : [0, 0, 0];
            const row0 = i * 4;
            writeByte(row0, oR);
            writeByte(row0 + 1, oG);
            writeByte(row0 + 2, oB);
            writeByte(row0 + 3, ownerFaction?.color ? 255 : 0);

            // Row 1 / Row 5 / Row 6 / Row 7: 最多 4 路攻方战线侵蚀或和平分治共管份额
            const occ = occByTerritory[id];
            const regionFronts = frontsByRegion.get(id) || null;
            const occList = resolveAllContestedOccupations(occ, t.owner ?? null);
            const occMap = new Map(occList.map((item) => [item.invaderId, item]));
            const candIds = new Set();
            if (regionFronts) regionFronts.forEach((_, invId) => candIds.add(invId));
            occMap.forEach((_, invId) => candIds.add(invId));

            const contenders = [];
            candIds.forEach((invId) => {
                if (!invId || (t.owner && invId === t.owner)) return;
                const f = regionFronts?.get(invId) || null;
                const c = occMap.get(invId) || null;
                const rVal = f ? (f.visualRatio ?? f.ratio) : (c ? c.ratio : 0);
                if (rVal <= 0.015) return;
                contenders.push({
                    invaderId: invId,
                    front: f,
                    contested: c,
                    ratio: rVal,
                    hasActiveCombat: Boolean(f?.hasActiveCombat),
                });
            });
            contenders.sort((a, b) => {
                if (b.hasActiveCombat !== a.hasActiveCombat) return (b.hasActiveCombat ? 1 : 0) - (a.hasActiveCombat ? 1 : 0);
                return b.ratio - a.ratio || String(a.invaderId).localeCompare(String(b.invaderId));
            });

            // 若当前领土处于和平分治（非交火态），将各分治共管方按占比顺序填入 0..3 槽位，由 GPU 着色器绘制纯净实色分治区块
            if (contenders.length === 0) {
                const partitioned = resolvePartitionedOccupations(occ, t);
                for (let pi = 0; pi < Math.min(4, partitioned.length); pi += 1) {
                    const p = partitioned[pi];
                    contenders.push({
                        invaderId: p.factionId,
                        front: null,
                        contested: null,
                        ratio: p.share,
                        hasActiveCombat: false,
                    });
                }
            }

            const primary = contenders[0] || null;
            const secondary = contenders[1] || null;
            const tertiary = contenders[2] || null;
            const quaternary = contenders[3] || null;
            const ratio = primary ? primary.ratio : 0;
            const cohesion = primary ? (primary.front ? primary.front.cohesion : (primary.contested ? primary.contested.cohesion : 1)) : 1;
            const invaderId = primary ? primary.invaderId : null;
            const invaderHex = (invaderId && factions[invaderId]?.color) || primary?.front?.invaderColor || '#c81e28';
            const [invR, invG, invB] = parseHexRgb255(invaderHex);
            const srcId = primary?.front?.sourceTerritoryId || primary?.contested?.sourceTerritoryId || null;
            const srcRegion = srcId ? regionsById[srcId] : null;
            const [dirX, dirY] = computeAdvanceDirection(srcRegion, region);

            const secInvHex = (secondary?.invaderId && factions[secondary.invaderId]?.color) || secondary?.front?.invaderColor || '#7c3aed';
            const [inv2R, inv2G, inv2B] = secondary ? parseHexRgb255(secInvHex) : [0, 0, 0];
            const ratio2 = secondary ? secondary.ratio : 0;

            const row5 = stride * 5 + i * 4;
            writeByte(row5, inv2R);
            writeByte(row5 + 1, inv2G);
            writeByte(row5 + 2, inv2B);
            writeByte(row5 + 3, Math.max(0, Math.min(255, Math.round(ratio2 * 255))));

            const terInvHex = (tertiary?.invaderId && factions[tertiary.invaderId]?.color) || tertiary?.front?.invaderColor || '#059669';
            const [inv3R, inv3G, inv3B] = tertiary ? parseHexRgb255(terInvHex) : [0, 0, 0];
            const ratio3 = tertiary ? tertiary.ratio : 0;
            const row6 = stride * 6 + i * 4;
            writeByte(row6, inv3R);
            writeByte(row6 + 1, inv3G);
            writeByte(row6 + 2, inv3B);
            writeByte(row6 + 3, Math.max(0, Math.min(255, Math.round(ratio3 * 255))));

            const quaInvHex = (quaternary?.invaderId && factions[quaternary.invaderId]?.color) || quaternary?.front?.invaderColor || '#d97706';
            const [inv4R, inv4G, inv4B] = quaternary ? parseHexRgb255(quaInvHex) : [0, 0, 0];
            const ratio4 = quaternary ? quaternary.ratio : 0;
            const row7 = stride * 7 + i * 4;
            writeByte(row7, inv4R);
            writeByte(row7 + 1, inv4G);
            writeByte(row7 + 2, inv4B);
            writeByte(row7 + 3, Math.max(0, Math.min(255, Math.round(ratio4 * 255))));

            const flash = motionState?.breakthroughs?.get(id);
            let flashVal = 0;
            if (flash && motionState) {
                const age = Math.max(0, (motionState.elapsedSec - flash.startedAtSec) / 1.55);
                flashVal = Math.max(0, Math.min(1, 1 - age));
            }

            const row1 = stride + i * 4;
            writeByte(row1, invR);
            writeByte(row1 + 1, invG);
            writeByte(row1 + 2, invB);
            writeByte(row1 + 3, Math.max(0, Math.min(255, Math.round(ratio * 255))));

            const row2 = stride * 2 + i * 4;
            writeByte(row2, Math.max(0, Math.min(255, Math.round((dirX * 0.5 + 0.5) * 255))));
            writeByte(row2 + 1, Math.max(0, Math.min(255, Math.round((dirY * 0.5 + 0.5) * 255))));
            writeByte(row2 + 2, Math.max(0, Math.min(255, Math.round(cohesion * 255))));
            writeByte(row2 + 3, Math.max(0, Math.min(255, Math.round(flashVal * 255))));

            // Row 3: 地图模式叠色 + 选中 / 悬停 / 可突击 / 可机动标记位
            let modeRgb = [0, 0, 0];
            let modeAlpha = 0;
            if (mapMode === 'SUPPLY' && t.owner) {
                const fieldState = resolveTerritoryFieldSupplyState(t);
                if (fieldState.isCutOff) {
                    modeRgb = [185, 28, 28];
                    modeAlpha = 215;
                } else if (fieldState.isLowFieldSupply || t.has_supply_shortage) {
                    modeRgb = [217, 119, 6];
                    modeAlpha = 190;
                } else if (fieldState.runningOnFieldSupply) {
                    modeRgb = [14, 165, 233];
                    modeAlpha = Math.round(95 + (Math.max(0, fieldState.fieldSupply ?? 100) / 100) * 105);
                } else if (fieldState.supplySource === 'sea') {
                    modeRgb = [13, 148, 136];
                    modeAlpha = Math.round(85 + Math.min(1, (t.supply || 0) / 1000) * 135);
                } else {
                    modeRgb = [16, 185, 129];
                    modeAlpha = Math.round(80 + Math.min(1, (t.supply || 0) / 1000) * 140);
                }
            } else if (mapMode === 'ECONOMIC') {
                const w = Math.min(1, ((t.money_yield || 40) + (t.civilian_factories || 0) * 30) / 200);
                modeRgb = [217, 119, 6];
                modeAlpha = Math.round(50 + w * 170);
            } else if (mapMode === 'MILITARY') {
                const p = Math.min(1, ((t.army?.regulars || 0) + (t.army?.militia || 0)) / 35000);
                modeRgb = [200, 35, 44];
                modeAlpha = Math.round(45 + p * 185);
            } else if (mapMode === 'CYBER') {
                const lvl = Math.min(4, t.server_node_level || 0);
                modeRgb = t.is_blackout ? [190, 24, 93] : [6, 182, 212];
                modeAlpha = t.is_blackout ? 190 : Math.round(25 + lvl * 52);
            }

            let flags = 0;
            if (id === selectedTerritoryId) flags |= 1;
            if (id === hoveredTerritoryId) flags |= 2;
            const reachInfo = reachableSet?.get(id);
            if (reachInfo) {
                flags |= reachInfo.isHostile ? 8 : 4;
            }

            const row3 = stride * 3 + i * 4;
            writeByte(row3, modeRgb[0]);
            writeByte(row3 + 1, modeRgb[1]);
            writeByte(row3 + 2, modeRgb[2]);
            writeByte(row3 + 3, (Math.min(15, Math.round(modeAlpha / 17)) << 4) | (flags & 15));

            // Row 4: 战线动态动量 (momentum: 0.5=僵持拉锯, >0.5=进攻推进, <0.5=守军反推)、交火烈度与守军抗压强度
            const primaryFront = primary?.front || null;
            const primaryContested = primary?.contested || null;
            const rawMom = primaryFront?.momentum ?? (primaryContested?.frontMomentum ?? (ratio > 0 ? 0.35 : 0));
            const momEncoded = Math.max(0, Math.min(255, Math.round((Math.max(-1, Math.min(1, rawMom)) * 0.5 + 0.5) * 255)));
            const intensityVal = primaryFront?.intensity ?? (primaryContested ? Math.max(0.32, primaryContested.resistanceIntensity || 0.4) : 0);
            const resistVal = primaryContested?.resistanceIntensity ?? (primaryFront ? Math.max(0.25, 1 - cohesion * 0.65) : 0);
            const row4 = stride * 4 + i * 4;
            const isFogged = Boolean(visibleTerritoryIds && !visibleTerritoryIds.has(id));
            writeByte(row4, momEncoded);
            writeByte(row4 + 1, Math.max(0, Math.min(255, Math.round(intensityVal * 255))));
            writeByte(row4 + 2, Math.max(0, Math.min(255, Math.round(resistVal * 255))));
            writeByte(row4 + 3, isFogged ? 56 : 255);
        }

        if (anyByteChanged) {
            this.texture.needsUpdate = true;
        }
        if (Number.isFinite(elapsedSec) && elapsedSec > 0) {
            this._lastUploadElapsedSec = elapsedSec;
        }
    }

    dispose() {
        this.texture.dispose();
    }
}
