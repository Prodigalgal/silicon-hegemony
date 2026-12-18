import { evaluateFormationCombatReadiness } from '../../game/formations/formationApRules.js';
import { resolveTerritoryFieldSupplyState } from '../../game/supplyLineRules.js';
import { hexToRgba } from '../strategicMapThemes.js';
import { getFormationStance } from '../../game/formations/formationCatalog.js';

export function drawSingleFormationFlagCard(ctx, {
    x,
    y,
    w,
    h,
    formation,
    faction,
    territory = null,
    isTileEncircled = false,
    isSelected,
    theme,
    elapsedSec = 0,
    language = 'zh',
}) {
    const factionColor = faction?.color || '#64748b';
    const readiness = evaluateFormationCombatReadiness(formation);
    const { ap, maxAp, profile, hpRatio: strengthRatio, isShattered } = readiness;
    const fieldState = resolveTerritoryFieldSupplyState(territory);
    const isCutOff = Boolean(formation?.factionId && (isTileEncircled || (territory && fieldState.isCutOff)));
    const isLowFieldSupply = Boolean(!isCutOff && formation?.factionId && territory && fieldState.isLowFieldSupply);
    const isBankrupt = Boolean(
        faction
        && (Number(faction.money) || 0) <= 0
        && ((Number(faction.lastUpkeepDeficit) || 0) > 0 || (Number(faction.consecutiveDeficitTicks) || 0) > 0),
    );
    const isOverloaded = Boolean(
        !isCutOff
        && formation?.factionId
        && territory
        && (territory.has_supply_shortage || (Number(territory.supply_load_ratio) || 0) > 1.05),
    );
    const strengthCount = Math.round((formation.metadata?.representedCount || profile.baseStrength) * strengthRatio);
    const strengthText = strengthCount >= 10000
        ? `${Math.round(strengthCount / 1000)}k`
        : (strengthCount >= 1000 ? `${(strengthCount / 1000).toFixed(1)}k` : `${strengthCount}`);
    const symbolKey = profile.symbolKey;
    const isCriticalAlert = isCutOff || isBankrupt || isShattered;
    const slowBreath = 0.5 + 0.5 * Math.sin((elapsedSec || 0) * 2.6);

    ctx.save();

    ctx.fillStyle = theme.flagCardBg;
    roundRect(ctx, x, y, w, h, 4);
    ctx.fill();

    ctx.strokeStyle = isSelected
        ? theme.selectedStroke
        : ((isCutOff || isShattered)
            ? `rgba(185, 28, 28, ${(0.62 + 0.24 * slowBreath).toFixed(2)})`
            : (isBankrupt
                ? `rgba(180, 83, 9, ${(0.65 + 0.22 * slowBreath).toFixed(2)})`
                : (faction ? hexToRgba(factionColor, 0.86) : theme.flagCardBorder)));
    ctx.lineWidth = isSelected ? 2.1 : (isCriticalAlert ? 1.35 : 1.15);
    roundRect(ctx, x, y, w, h, 4);
    ctx.stroke();

    // 左侧势力识别色条与徽记始终保持本国颜色，避免断补/残编时误染成敌军红
    const flagW = 14;
    ctx.save();
    roundRect(ctx, x, y, flagW, h, 3);
    ctx.clip();
    ctx.fillStyle = factionColor;
    ctx.fillRect(x, y, flagW, h);
    drawFactionEmblem(ctx, x + flagW * 0.5, y + h * 0.48, faction?.id);
    ctx.restore();

    const bodyX = x + flagW + 4;
    drawBranchSymbol(ctx, bodyX + 4, y + 7.5, symbolKey, isShattered ? '#b91c1c' : theme.flagCardText);

    ctx.fillStyle = isShattered ? '#b91c1c' : theme.flagCardText;
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(isShattered ? `${strengthText}!` : strengthText, x + w - 3.5, y + 8);

    ctx.fillStyle = hexToRgba(factionColor, 0.2);
    ctx.fillRect(bodyX, y + h - 8.5, w - flagW - 8, 2);
    ctx.fillStyle = strengthRatio > 0.45 ? factionColor : (isShattered ? '#b91c1c' : '#d97706');
    ctx.fillRect(bodyX, y + h - 8.5, Math.max(1.5, (w - flagW - 8) * strengthRatio), 2);

    const pips = Math.min(4, maxAp);
    const pipSpacing = Math.min(6.0, (w - flagW - 20) / Math.max(1, pips));
    const readyCount = Math.floor(ap);
    for (let i = 0; i < pips; i += 1) {
        ctx.fillStyle = isShattered
            ? 'rgba(185, 28, 28, 0.45)'
            : (i < readyCount ? theme.apReadyColor : theme.apEmptyColor);
        ctx.beginPath();
        ctx.arc(bodyX + 2.5 + i * pipSpacing, y + h - 3.6, 1.7, 0, Math.PI * 2);
        ctx.fill();
    }

    const stance = getFormationStance(formation);
    const stanceTag = stance === 'attack' ? '攻' : (stance === 'counterattack' ? '反' : '防');
    ctx.fillStyle = stance === 'attack'
        ? '#f87171'
        : (stance === 'counterattack' ? '#fbbf24' : '#38bdf8');
    ctx.font = '800 7.5px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(stanceTag, x + w - 3.5, y + h - 3.6);

    if (isCriticalAlert) {
        const isEn = language === 'en';
        const pillLabel = isCutOff
            ? (isEn ? 'CUT' : '断补')
            : (isBankrupt
                ? (isEn ? 'DEF' : '缺饷')
                : (isEn ? 'LOW' : '残编'));
        const pillColor = (isCutOff || isShattered) ? '#9f1239' : '#b45309';
        ctx.font = '700 7px "JetBrains Mono", "Noto Sans SC", sans-serif';
        const pillW = Math.max(20, Math.ceil(ctx.measureText(pillLabel).width) + 6);
        const pillH = 9.5;
        const px = Math.round(x + w - pillW - 1);
        const py = Math.round(y - 7.5);
        ctx.fillStyle = pillColor;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
        ctx.lineWidth = 0.65;
        roundRect(ctx, px, py, pillW, pillH, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff7ed';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pillLabel, px + pillW * 0.5, py + pillH * 0.52);
    } else if (isLowFieldSupply) {
        const isEn = language === 'en';
        const pillLabel = isEn ? 'RAT' : `粮${Math.round(fieldState.fieldSupply ?? 0)}%`;
        ctx.font = '700 7px "JetBrains Mono", "Noto Sans SC", sans-serif';
        const pillW = Math.max(22, Math.ceil(ctx.measureText(pillLabel).width) + 6);
        const pillH = 9.5;
        const px = Math.round(x + w - pillW - 1);
        const py = Math.round(y - 7.5);
        ctx.fillStyle = '#d97706';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
        ctx.lineWidth = 0.65;
        roundRect(ctx, px, py, pillW, pillH, 2.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fffbeb';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pillLabel, px + pillW * 0.5, py + pillH * 0.52);
    } else if (isOverloaded) {
        ctx.fillStyle = '#d97706';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.arc(x + w - 2.5, y + 1.5, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    }

    ctx.restore();
}

function drawFactionEmblem(ctx, cx, cy, factionId = '') {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    const num = parseInt(String(factionId).replace(/\D+/g, ''), 10) || 0;
    const mod = num % 4;
    if (mod === 1) {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 4);
        ctx.lineTo(cx + 3.5, cy);
        ctx.lineTo(cx, cy + 4);
        ctx.lineTo(cx - 3.5, cy);
        ctx.closePath();
        ctx.fill();
    } else if (mod === 2) {
        ctx.fillRect(cx - 4, cy - 3, 8, 2);
        ctx.fillRect(cx - 4, cy + 1, 8, 2);
    } else if (mod === 3) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 3.8);
        ctx.lineTo(cx + 3.6, cy + 3);
        ctx.lineTo(cx - 3.6, cy + 3);
        ctx.closePath();
        ctx.fill();
    }
    ctx.restore();
}

function drawBranchSymbol(ctx, cx, cy, symbolKey, strokeColor) {
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = strokeColor;
    ctx.lineWidth = 1.25;
    if (symbolKey === 'infantry' || symbolKey === 'garrison') {
        ctx.beginPath();
        ctx.moveTo(cx - 4.5, cy - 3.2);
        ctx.lineTo(cx + 4.5, cy + 3.2);
        ctx.moveTo(cx + 4.5, cy - 3.2);
        ctx.lineTo(cx - 4.5, cy + 3.2);
        ctx.stroke();
    } else if (symbolKey === 'armor') {
        ctx.beginPath();
        ctx.ellipse(cx, cy, 4.6, 2.7, 0, 0, Math.PI * 2);
        ctx.stroke();
    } else if (symbolKey === 'artillery') {
        ctx.beginPath();
        ctx.arc(cx, cy, 2.3, 0, Math.PI * 2);
        ctx.fill();
    } else if (symbolKey === 'missile') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 4);
        ctx.lineTo(cx + 3, cy + 2);
        ctx.lineTo(cx, cy + 0.5);
        ctx.lineTo(cx - 3, cy + 2);
        ctx.closePath();
        ctx.fill();
    } else if (symbolKey === 'air_defense') {
        ctx.beginPath();
        ctx.arc(cx, cy + 2, 4, Math.PI, 0);
        ctx.stroke();
    } else if (symbolKey === 'fighter') {
        // 制空战机联队：双翼后掠空优符号
        ctx.beginPath();
        ctx.moveTo(cx, cy - 4.2);
        ctx.lineTo(cx + 4.8, cy + 1.8);
        ctx.lineTo(cx + 1.4, cy + 0.8);
        ctx.lineTo(cx, cy + 4.0);
        ctx.lineTo(cx - 1.4, cy + 0.8);
        ctx.lineTo(cx - 4.8, cy + 1.8);
        ctx.closePath();
        ctx.stroke();
    } else if (symbolKey === 'strike_air') {
        // 攻击轰炸联队：三角翼实心突击标
        ctx.beginPath();
        ctx.moveTo(cx, cy - 4.2);
        ctx.lineTo(cx + 4.8, cy + 2.8);
        ctx.lineTo(cx, cy + 1.0);
        ctx.lineTo(cx - 4.8, cy + 2.8);
        ctx.closePath();
        ctx.fill();
    } else if (symbolKey === 'naval') {
        // 海军特混舰队：简洁舰艏铁锚徽标
        ctx.beginPath();
        ctx.moveTo(cx, cy - 3.8);
        ctx.lineTo(cx, cy + 3.6);
        ctx.moveTo(cx - 3.2, cy - 1.4);
        ctx.lineTo(cx + 3.2, cy - 1.4);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy + 0.6, 3.6, 0.25, Math.PI - 0.25);
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.moveTo(cx - 4, cy + 3);
        ctx.lineTo(cx + 4, cy - 3);
        ctx.stroke();
    }
    ctx.restore();
}

export function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}
