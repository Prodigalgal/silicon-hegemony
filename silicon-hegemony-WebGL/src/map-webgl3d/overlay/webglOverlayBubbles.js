const BUBBLE_WRAP_CACHE = new Map();

export const _projOutScratch = { x: 0, y: 0, visible: false, depthScale: 1 };

const BUBBLE_CATEGORY_META = Object.freeze({
    strategy: { zh: '战略', en: 'STRAT', paper: '#0369a1', dark: '#38bdf8' },
    diplomacy: { zh: '外交', en: 'DIPLO', paper: '#b45309', dark: '#fbbf24' },
    betrayal: { zh: '背刺', en: 'BETRAY', paper: '#be123c', dark: '#fb7185' },
    combat: { zh: '战报', en: 'COMBAT', paper: '#c2410c', dark: '#fb923c' },
    strike: { zh: '打击', en: 'STRIKE', paper: '#be123c', dark: '#f43f5e' },
    crisis: { zh: '危机', en: 'CRISIS', paper: '#7e22ce', dark: '#c084fc' },
    economy: { zh: '财政', en: 'ECON', paper: '#a16207', dark: '#facc15' },
});

function withHexAlpha(hex, alpha = 1) {
    const clean = String(hex || '').replace('#', '').trim();
    if (clean.length === 3) {
        const r = parseInt(clean[0] + clean[0], 16) || 100;
        const g = parseInt(clean[1] + clean[1], 16) || 116;
        const b = parseInt(clean[2] + clean[2], 16) || 139;
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    if (clean.length === 6) {
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
            return `rgba(${r}, ${g}, ${b}, ${alpha})`;
        }
    }
    return `rgba(100, 116, 139, ${alpha})`;
}

function wrapBubbleText(ctx, text, maxWidth, maxLines = 2) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const cacheKey = `${ctx.font}|${maxWidth}|${maxLines}|${clean}`;
    const cached = BUBBLE_WRAP_CACHE.get(cacheKey);
    if (cached) return cached;

    const lines = [];
    let current = '';
    for (let i = 0; i < clean.length; i += 1) {
        const ch = clean[i];
        const test = current + ch;
        if (ctx.measureText(test).width > maxWidth && current.length > 0) {
            lines.push(current.trimEnd());
            current = ch === ' ' ? '' : ch;
            if (lines.length === maxLines) {
                const last = lines[maxLines - 1];
                lines[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : `${last}…`;
                if (BUBBLE_WRAP_CACHE.size > 256) BUBBLE_WRAP_CACHE.clear();
                BUBBLE_WRAP_CACHE.set(cacheKey, lines);
                return lines;
            }
        } else {
            current = test;
        }
    }
    if (current.trim().length > 0 && lines.length < maxLines) {
        lines.push(current.trim());
    }
    if (BUBBLE_WRAP_CACHE.size > 256) BUBBLE_WRAP_CACHE.clear();
    BUBBLE_WRAP_CACHE.set(cacheKey, lines);
    return lines;
}

function rectIntersectionArea(ax, ay, aw, ah, b, pad = 0) {
    const bx = b.x - pad;
    const by = b.y - pad;
    const bw = b.w + pad * 2;
    const bh = b.h + pad * 2;
    const ix = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
    const iy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
    return ix * iy;
}

export function drawMapBroadcastBubbles(ctx, {
    width,
    height,
    campaignMap,
    broadcastBubbles = [],
    obstacleRects = [],
    projectRegionScreen,
    theme,
    language,
    elapsedSec,
    outBubbleHitBoxes = null,
}) {
    if (!Array.isArray(broadcastBubbles) || broadcastBubbles.length === 0) return;
    const regionsById = campaignMap?.regionsById || {};
    const isEn = language === 'en';
    const isPaper = theme?.key === 'paper_staff';
    const placedRects = [];
    const cardObstacles = (Array.isArray(obstacleRects) ? obstacleRects : [])
        .filter((r) => r && Number.isFinite(r.x) && Number.isFinite(r.y) && r.w > 0 && r.h > 0)
        .map((r) => ({
            x: r.x - 4,
            y: r.y - 10,
            w: r.w + 8,
            h: r.h + 14,
        }));

    // 每次同屏最多显示 1 条最高优先级的 AI 战略播报气泡，避免多张卡片堆积遮挡战场视野！
    broadcastBubbles.slice(0, 1).forEach((bubble, idx) => {
        if (!bubble?.territoryId || !bubble?.text) return;
        const reg = regionsById[bubble.territoryId];
        if (!reg) return;
        const pt = projectRegionScreen(reg, 0.58);
        if (!pt || pt.x < 10 || pt.x > width - 10 || pt.y < 10 || pt.y > height - 10) return;

        const wallAge = Math.max(0, Date.now() - (Number(bubble.wallCreatedAtMs) || 0));
        if (wallAge > 9000) return;
        const fadeIn = Math.min(1, wallAge / 260);
        const fadeOut = wallAge > 7200 ? Math.max(0, 1 - (wallAge - 7200) / 1800) : 1;
        const alpha = 0.90 * Math.max(0.15, fadeIn * fadeOut);
        const bobY = Math.sin((elapsedSec || 0) * 2.0 + idx * 1.4) * 0.9;
        const catMeta = BUBBLE_CATEGORY_META[bubble.category] || BUBBLE_CATEGORY_META.strategy;
        const catLabel = isEn ? catMeta.en : catMeta.zh;
        const catTone = isPaper ? catMeta.paper : catMeta.dark;
        const factionHex = bubble.factionColor || catTone;

        ctx.save();
        ctx.font = '500 10px "Inter", "Noto Sans SC", sans-serif';
        const lines = wrapBubbleText(ctx, bubble.text, 198, 2);
        if (lines.length === 0) {
            ctx.restore();
            return;
        }

        ctx.font = '700 8.5px "Inter", "Noto Sans SC", sans-serif';
        const catW = Math.ceil(ctx.measureText(catLabel).width) + 10;
        ctx.font = '700 9.5px "Inter", "Noto Sans SC", sans-serif';
        const nameLabel = String(bubble.factionName || '').slice(0, 12);
        const nameW = ctx.measureText(nameLabel).width;
        ctx.font = '600 8px "JetBrains Mono", monospace';
        const modelLabel = bubble.modelBadge || 'AI';
        const modelW = Math.ceil(ctx.measureText(modelLabel).width) + 10;

        ctx.font = '500 10px "Inter", "Noto Sans SC", sans-serif';
        const longestBodyW = Math.max(...lines.map((ln) => ctx.measureText(ln).width), 96);
        const headerNeedW = catW + nameW + modelW + 26;
        const boxW = Math.min(224, Math.max(154, Math.max(longestBodyW + 22, headerNeedW)));
        const headerH = 20;
        const lineH = 13.5;
        const boxH = headerH + 6 + lines.length * lineH + 6;

        const candidates = [
            [pt.x - boxW * 0.5, pt.y - boxH - 48 + bobY],
            [pt.x + 42, pt.y - boxH - 22 + bobY],
            [pt.x - boxW - 42, pt.y - boxH - 22 + bobY],
            [pt.x + 42, pt.y + 18 + bobY],
            [pt.x - boxW - 42, pt.y + 18 + bobY],
            [pt.x - boxW * 0.5, pt.y - boxH * 2 - 58 + bobY],
        ];
        let bx = Math.max(12, Math.min(width - boxW - 12, candidates[0][0]));
        let by = Math.max(56, Math.min(height - boxH - 64, candidates[0][1]));
        let bestPenalty = Infinity;
        for (let c = 0; c < candidates.length; c += 1) {
            const cx = Math.max(12, Math.min(width - boxW - 12, candidates[c][0]));
            const cy = Math.max(56, Math.min(height - boxH - 64, candidates[c][1]));
            let bubblePenalty = 0;
            for (let p = 0; p < placedRects.length; p += 1) {
                bubblePenalty += rectIntersectionArea(cx, cy, boxW, boxH, placedRects[p], 8);
            }
            let cardPenalty = 0;
            for (let k = 0; k < cardObstacles.length; k += 1) {
                cardPenalty += rectIntersectionArea(cx, cy, boxW, boxH, cardObstacles[k], 4);
            }
            const penalty = bubblePenalty * 4 + cardPenalty;
            if (penalty < bestPenalty) {
                bestPenalty = penalty;
                bx = cx;
                by = cy;
                if (penalty === 0) break;
            }
        }
        placedRects.push({ x: bx, y: by, w: boxW, h: boxH });

        ctx.globalAlpha = alpha;
        // 精细短距指示线与锚点微点
        const anchorX = Math.max(bx + 12, Math.min(bx + boxW - 12, pt.x));
        const anchorY = pt.y < by ? by : (pt.y > by + boxH ? by + boxH : Math.max(by + 8, Math.min(by + boxH - 8, pt.y)));
        const tipX = pt.x;
        const tipY = pt.y - 3;
        if (Math.hypot(tipX - anchorX, tipY - anchorY) < 130) {
            ctx.strokeStyle = withHexAlpha(factionHex, isPaper ? 0.52 : 0.65);
            ctx.lineWidth = 1.05;
            ctx.beginPath();
            ctx.moveTo(anchorX, anchorY);
            ctx.lineTo(tipX, tipY);
            ctx.stroke();

            ctx.fillStyle = factionHex;
            ctx.strokeStyle = isPaper ? 'rgba(253, 250, 243, 0.92)' : 'rgba(10, 17, 30, 0.92)';
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.arc(tipX, tipY, 2.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }

        // 参谋简报卡片底板与双层轻量偏移阴影（免 CPU 高斯 shadowBlur 开销！）
        ctx.fillStyle = isPaper ? 'rgba(15, 23, 42, 0.08)' : 'rgba(0, 0, 0, 0.24)';
        ctx.beginPath();
        ctx.roundRect(bx - 1, by + 4, boxW + 2, boxH + 2, 8);
        ctx.fill();
        ctx.fillStyle = isPaper ? 'rgba(15, 23, 42, 0.12)' : 'rgba(0, 0, 0, 0.34)';
        ctx.beginPath();
        ctx.roundRect(bx, by + 2, boxW, boxH + 1, 7.5);
        ctx.fill();
        ctx.fillStyle = isPaper ? 'rgba(253, 250, 243, 0.96)' : 'rgba(10, 17, 30, 0.93)';
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 7);
        ctx.fill();

        ctx.strokeStyle = isPaper ? 'rgba(71, 85, 105, 0.28)' : 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 7);
        ctx.stroke();

        // 左侧圆角势力识别色条
        ctx.fillStyle = factionHex;
        ctx.beginPath();
        ctx.roundRect(bx + 4.5, by + 6, 3, boxH - 12, 1.5);
        ctx.fill();

        // 顶部栏：柔 tinted 类别胶囊 + 势力名 + 大模型角标
        const chipX = bx + 11.5;
        const chipY = by + 5.5;
        ctx.fillStyle = withHexAlpha(catTone, isPaper ? 0.13 : 0.18);
        ctx.strokeStyle = withHexAlpha(catTone, isPaper ? 0.35 : 0.45);
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.roundRect(chipX, chipY, catW, 13.5, 3.5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = catTone;
        ctx.font = '700 8.5px "Inter", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(catLabel, chipX + catW * 0.5, chipY + 7);

        ctx.fillStyle = isPaper ? '#0f172a' : '#f1f5f9';
        ctx.font = '700 10px "Inter", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(nameLabel, chipX + catW + 5.5, chipY + 7);

        const badgeX = bx + boxW - modelW - 7;
        ctx.fillStyle = isPaper ? 'rgba(15, 23, 42, 0.055)' : 'rgba(56, 189, 248, 0.10)';
        ctx.strokeStyle = isPaper ? 'rgba(15, 23, 42, 0.14)' : 'rgba(56, 189, 248, 0.28)';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.roundRect(badgeX, chipY, modelW, 13.5, 3.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isPaper ? '#334155' : '#93c5fd';
        ctx.font = '600 8px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(modelLabel, badgeX + modelW * 0.5, chipY + 7);

        // 顶栏精致分隔发丝线
        ctx.strokeStyle = isPaper ? 'rgba(15, 23, 42, 0.09)' : 'rgba(148, 163, 184, 0.15)';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.moveTo(bx + 11, by + headerH + 2);
        ctx.lineTo(bx + boxW - 8, by + headerH + 2);
        ctx.stroke();

        // 正文 1-2 行声明
        ctx.fillStyle = isPaper ? '#1e293b' : '#cbd5e1';
        ctx.font = '500 10.5px "Inter", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((line, lIdx) => {
            ctx.fillText(line, bx + 11.5, by + headerH + 6 + lIdx * lineH);
        });

        ctx.restore();

        if (Array.isArray(outBubbleHitBoxes)) {
            outBubbleHitBoxes.push({
                bubbleId: bubble.id,
                territoryId: bubble.territoryId,
                factionId: bubble.factionId ?? null,
                x: bx,
                y: by,
                w: boxW,
                h: boxH,
            });
        }
    });
}

export function drawFrontlineBattleBubble(ctx, {
    sx,
    sy,
    ratio,
    cohesion,
    trend,
    attackerColor,
    defenderColor,
    contenderColors = [],
    alpha = 1,
}) {
    const a = Math.max(0, Math.min(1, alpha));
    if (a <= 0.02) return;
    const scale = 0.84 + 0.16 * a;
    const r = (contenderColors.length >= 3 ? 13.4 : 11.8) * scale;
    const pct = Math.max(1, Math.min(99, Math.round(ratio * 100)));
    const cohFrac = Math.max(0, Math.min(1, cohesion));
    const isCritical = cohFrac <= 0.42;
    const startAngle = -Math.PI * 0.5;
    const splitAngle = startAngle + Math.PI * 2 * Math.max(0.04, Math.min(0.96, ratio));

    // HOI4 经典绿/黄/红态势配色：推进占优为战术翠绿，胶着拉锯为琥珀金，受阻反推为深绯红
    const coreFill = contenderColors.length >= 3
        ? 'rgba(88, 28, 135, 0.94)'
        : (trend === 'pushed_back'
            ? 'rgba(136, 19, 55, 0.94)'
            : (trend === 'stalemate' ? 'rgba(146, 64, 14, 0.94)' : 'rgba(20, 83, 45, 0.94)'));
    const rimAccent = trend === 'pushed_back'
        ? '#f43f5e'
        : (trend === 'stalemate' ? '#f59e0b' : '#22c55e');

    ctx.save();
    ctx.globalAlpha = a;

    // 外层深钢金属护圈（无软件阴影模糊开销）
    ctx.fillStyle = 'rgba(9, 14, 24, 0.96)';
    ctx.beginPath();
    ctx.arc(sx, sy, r + 1.5, 0, Math.PI * 2);
    ctx.fill();

    // 内核态势底盘
    ctx.fillStyle = coreFill;
    ctx.beginPath();
    ctx.arc(sx, sy, r - 1.6, 0, Math.PI * 2);
    ctx.fill();

    // 外缘多方交战分割色环（两方显示双色弧，3+方混战按参战势力分色绘制分段圆弧）
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'butt';
    if (contenderColors.length >= 3) {
        const span = (Math.PI * 2) / contenderColors.length;
        contenderColors.forEach((col, i) => {
            ctx.strokeStyle = col || '#38bdf8';
            ctx.beginPath();
            ctx.arc(sx, sy, r - 0.3, startAngle + i * span, startAngle + (i + 1) * span);
            ctx.stroke();
        });
    } else {
        ctx.strokeStyle = defenderColor || '#3b6ea5';
        ctx.beginPath();
        ctx.arc(sx, sy, r - 0.3, splitAngle, startAngle + Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = isCritical ? '#fbbf24' : (attackerColor || rimAccent);
        ctx.beginPath();
        ctx.arc(sx, sy, r - 0.3, startAngle, splitAngle);
        ctx.stroke();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(contenderColors.length >= 3 ? `${contenderColors.length}P` : `${pct}`, sx, sy + 0.5);
    ctx.restore();
}
