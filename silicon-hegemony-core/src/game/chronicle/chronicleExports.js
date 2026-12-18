import { buildMatchStrategicSummary } from './chronicleReport.js';

export function formatMatchChronicleMarkdown(report = {}, { language = 'zh' } = {}) {
    const isEn = language === 'en';
    const lines = [];
    const title = isEn
        ? `# Silicon Hegemony — Match Chronicle & After-Action Report (${report.matchId || 'sandbox'})`
        : `# 硅基霸权 — 战局编年史与战后复盘报告 (${report.matchId || 'sandbox'})`;
    lines.push(title);
    lines.push('');

    const strategic = report.strategicSummary || buildMatchStrategicSummary(report);
    const headlineText = isEn ? strategic.headline?.en : strategic.headline?.zh;
    if (headlineText) {
        lines.push(`> ${headlineText}`);
        lines.push('');
    }

    lines.push(isEn ? '## 1. Executive Summary' : '## 一、 战局核心指标与 AI 战略总评');
    lines.push(
        isEn
            ? `- **Match ID**: \`${report.matchId || 'N/A'}\` | **Duration**: Day ${report.durationDays ?? 1} | **Status**: ${report.isFinished ? 'Finished' : 'In Progress'}`
            : `- **对局编号**: \`${report.matchId || 'N/A'}\` | **推演天数**: 第 ${report.durationDays ?? 1} 日 | **状态**: ${report.isFinished ? '已完结' : '进行中'}`,
    );
    (strategic.overviewBullets || []).forEach((b) => {
        lines.push(`- ${isEn ? b.en : b.zh}`);
    });
    if (strategic.combinedArms) {
        lines.push(`- ${isEn ? strategic.combinedArms.en : strategic.combinedArms.zh}`);
    }
    lines.push('');

    lines.push(isEn ? '## 2. Faction & Model Scorecard' : '## 二、 势力与大模型战力评分卡');
    lines.push(
        isEn
            ? '| Rank | Faction | Model | Tier | Score | Territories (Peak) | Power (Peak) | Captures/Lost | Kills/Losses | Admission | Avg Latency |'
            : '| 排名 | 势力 | 驱动模型 | 评级 | 综合分 | 领土(峰值) | 兵力(峰值) | 攻占/失守 | 歼敌/折损 | 准入率 | 平均耗时 |',
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    (report.factionScorecards || []).forEach((row, idx) => {
        const latencyText = row.avgLatencyMs ? `${(row.avgLatencyMs / 1000).toFixed(1)}s` : '-';
        lines.push(
            `| #${idx + 1} | ${row.factionName}${row.isWinner ? ' 🏆' : ''} | \`${row.modelLabel}\` | **${row.tier}** | **${row.score}** | ${row.finalTerritories} (${row.peakTerritories}) | ${row.finalPower} (${row.peakPower}) | +${row.territoriesCaptured}/-${row.territoriesLost} | ${row.formationsDestroyed}/${row.formationsLost} | ${row.admissionRate}% | ${latencyText} |`,
        );
    });
    lines.push('');

    lines.push(isEn ? '## 3. Combined-Arms & Air-Naval-Amphibious Breakdown' : '## 三、 兵种与海空两栖专项统计');
    lines.push(
        isEn
            ? '| Faction | Active (Inf/Arm/Art/Air/Nav) | Land Kills/Lost (Inf/Arm/Art) | Air (Sorties/Bombings/Kills/Losses) | Naval (Ops/Kills/Losses) | Amphibious (Landings/Captures) | Missiles (Launch/Intercept) | Logistics (Convoys/Cut-off Ticks) |'
            : '| 势力 | 现存编制(步/装/炮/空/海) | 陆战歼敌/折损(步/装/炮) | 空军(出击/轰炸/击毁/折损) | 海军(行动/击沉/折损) | 两栖(登陆/夺岛) | 导弹(发射/拦截) | 后勤(车队/断补周期) |',
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    (report.factionScorecards || []).forEach((r) => {
        const activeStr = `${r.liveInfantryCount ?? 0}/${r.liveArmorCount ?? 0}/${r.liveArtilleryCount ?? 0}/${r.liveAirCount ?? 0}/${r.liveNavalCount ?? 0}`;
        const landStr = `${r.infantryDestroyed ?? 0}-${r.infantryLost ?? 0} / ${r.armorDestroyed ?? 0}-${r.armorLost ?? 0} / ${r.artilleryDestroyed ?? 0}-${r.artilleryLost ?? 0}`;
        const airStr = `${r.airSorties ?? 0} / ${r.strategicBombings ?? 0} / ${r.airKills ?? 0} / ${r.airLosses ?? 0}`;
        const navStr = `${r.navalOperations ?? 0} / ${r.navalKills ?? 0} / ${r.navalLosses ?? 0}`;
        const ampStr = `${r.amphibiousLandings ?? 0} / ${r.amphibiousCaptures ?? 0}`;
        const misStr = `${r.missilesLaunched ?? 0} / ${r.missilesIntercepted ?? 0}`;
        const logStr = `${r.supplyConvoys ?? 0} / ${r.supplyShortageTicks ?? 0}`;
        lines.push(`| ${r.factionName} | ${activeStr} | ${landStr} | ${airStr} | ${navStr} | ${ampStr} | ${misStr} | ${logStr} |`);
    });
    lines.push('');

    lines.push(isEn ? '## 4. Per-Faction AI Commander Dossiers' : '## 四、 各势力指挥官战后评语');
    (strategic.factionDossiers || []).forEach((d) => {
        lines.push(`- **[${d.tier}] ${d.factionName} (\`${d.modelLabel}\` · ${isEn ? d.styleTagEn : d.styleTagZh})**: ${isEn ? d.summaryEn : d.summaryZh}`);
    });
    lines.push('');

    lines.push(isEn ? '## 5. Chronological Milestones' : '## 五、 关键历史节点时间线');
    if (!report.milestones || report.milestones.length === 0) {
        lines.push(isEn ? '_No milestones recorded._' : '_暂无关键历史节点记录。_');
    } else {
        report.milestones.forEach((m) => {
            lines.push(`- **[D${m.day} · ${String(m.category || '').toUpperCase()}] ${m.title}**: ${m.summary}`);
        });
    }
    lines.push('');
    return lines.join('\n');
}

export function formatMatchChronicleCsv(report = {}) {
    const headers = [
        'rank',
        'factionId',
        'factionName',
        'modelLabel',
        'providerLabel',
        'tier',
        'score',
        'isWinner',
        'finalTerritories',
        'peakTerritories',
        'finalPower',
        'peakPower',
        'finalMoney',
        'peakMoney',
        'techCompleted',
        'territoriesCaptured',
        'territoriesLost',
        'capitalsCaptured',
        'formationsDestroyed',
        'formationsLost',
        'infantryDestroyed',
        'infantryLost',
        'armorDestroyed',
        'armorLost',
        'artilleryDestroyed',
        'artilleryLost',
        'airSorties',
        'strategicBombings',
        'airKills',
        'airLosses',
        'navalOperations',
        'navalKills',
        'navalLosses',
        'amphibiousLandings',
        'amphibiousCaptures',
        'missilesLaunched',
        'missilesIntercepted',
        'supplyConvoys',
        'supplyShortageTicks',
        'bankruptcyTicks',
        'warsDeclared',
        'treatiesBroken',
        'decisionsTotal',
        'admissionRate',
        'avgLatencyMs',
    ];
    const escapeCsv = (val) => {
        if (val === null || val === undefined) return '';
        const str = String(val);
        if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    };
    const rows = [headers.join(',')];
    (report.factionScorecards || []).forEach((card, idx) => {
        const values = [
            idx + 1,
            card.factionId,
            card.factionName,
            card.modelLabel,
            card.providerLabel,
            card.tier,
            card.score,
            card.isWinner ? 'true' : 'false',
            card.finalTerritories,
            card.peakTerritories,
            card.finalPower,
            card.peakPower,
            card.finalMoney,
            card.peakMoney,
            card.techCompleted,
            card.territoriesCaptured,
            card.territoriesLost,
            card.capitalsCaptured,
            card.formationsDestroyed,
            card.formationsLost,
            card.infantryDestroyed ?? 0,
            card.infantryLost ?? 0,
            card.armorDestroyed ?? 0,
            card.armorLost ?? 0,
            card.artilleryDestroyed ?? 0,
            card.artilleryLost ?? 0,
            card.airSorties ?? 0,
            card.strategicBombings ?? 0,
            card.airKills ?? 0,
            card.airLosses ?? 0,
            card.navalOperations ?? 0,
            card.navalKills ?? 0,
            card.navalLosses ?? 0,
            card.amphibiousLandings ?? 0,
            card.amphibiousCaptures ?? 0,
            card.missilesLaunched ?? 0,
            card.missilesIntercepted ?? 0,
            card.supplyConvoys ?? 0,
            card.supplyShortageTicks ?? 0,
            card.bankruptcyTicks ?? 0,
            card.warsDeclared ?? 0,
            card.treatiesBroken ?? 0,
            card.decisionsTotal ?? 0,
            card.admissionRate ?? 0,
            card.avgLatencyMs ?? '',
        ];
        rows.push(values.map(escapeCsv).join(','));
    });
    return `\uFEFF${rows.join('\n')}`;
}
