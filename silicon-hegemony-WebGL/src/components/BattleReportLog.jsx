/**
 * @file BattleReportLog.jsx
 * @description 一个专门用于渲染结构化战斗报告的UI组件。
 * 它清晰地展示了战斗双方的兵力、战斗力计算过程、运气以及最终结果。
 */
import React from 'react';
import { Box, Typography, Paper, Divider, Stack } from '@mui/material';
import { useI18n } from '../i18n/I18nContext.jsx';

/**
 * @description 单个战斗方的详细信息面板。
 * @param {{combatant: object, color: string}} props
 */
const CombatantInfo = ({ combatant, color }) => {
    const { t } = useI18n();

    return (
        <Stack spacing={1} sx={{ flex: 1, p: 1.5, bgcolor: 'background.paper', borderRadius: 1 }}>
            <Typography variant="h6" component="strong" sx={{ color, mb: 1 }}>{combatant.name}</Typography>
            <Typography variant="caption" color="text.secondary">
                {combatant.from ? t('battle.from', { place: combatant.from }) : t('battle.at', { place: combatant.at })}
            </Typography>
            <Typography variant="body2">
                {t('battle.committed', {
                    militia: combatant.army.militia,
                    regulars: combatant.army.regulars,
                    total: combatant.army.total,
                })}
            </Typography>

        <Box component="ul" sx={{ listStyle: 'none', p: 1.5, pl: 2, m: '8px 0', fontSize: '0.85em', color: 'text.secondary', borderLeft: 2, borderColor: 'divider' }}>
            {combatant.powerCalcs.map((calc, i) => <li key={i} style={{ padding: '2px 0' }}>{calc}</li>)}
        </Box>

            <Paper variant="outlined" sx={{ p: '6px 10px', mt: 1, textAlign: 'center', fontSize: '0.9em', borderStyle: 'dashed' }}>
                {t('battle.rng', { roll: combatant.rng.roll })} <Typography component="span" sx={{ color, fontWeight: 'bold', fontSize: '1.1em' }}>x{combatant.rng.mod}</Typography>
            </Paper>

            <Box sx={{ mt: 'auto', pt: 1.5, borderTop: 2, borderColor: 'divider', fontWeight: 'bold', fontSize: '1.1em', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                {t('battle.finalPower')}
                <Typography component="span" sx={{ color, fontSize: '1.4em', fontWeight: 'bold' }}>{combatant.finalPower.toFixed(0)}</Typography>
            </Box>
        </Stack>
    );
};

/**
 * @description 完整的战斗报告组件。
 * @param {{report: object, factions: object}} props
 */
const BattleReportLog = ({ report, factions }) => {
    const attackerColor = factions[report.attacker.id]?.color || '#ff8a8a';
    const defenderColor = factions[report.defender.id]?.color || '#8a8aff';
    const { t } = useI18n();

    return (
        <Paper elevation={2} sx={{ p: 2, mb: 1.5, fontSize: '0.9em', border: 1, borderColor: 'divider', bgcolor: 'rgba(0,0,0,0.2)' }}>
            <Typography variant="h6" component="h4" sx={{ pb: 1, mb: 2, textAlign: 'center', color: 'text.primary', borderBottom: 2, borderColor: attackerColor }}>
                {report.title}
            </Typography>

            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="center" sx={{ mb: 2 }}>
                <CombatantInfo combatant={report.attacker} color={attackerColor} />
                <Typography variant="h5" sx={{ fontWeight: 'bold', my: { xs: 2, md: 0 } }}>{t('battle.vs')}</Typography>
                <CombatantInfo combatant={report.defender} color={defenderColor} />
            </Stack>

            <Paper variant="outlined" sx={{ p: 1.5, mt: 1, textAlign: 'center' }}>
                <Typography component="p" sx={{ mb: 0.5 }}>
                    <strong>{t('battle.losses')}</strong>
                    <Typography component="span" sx={{ color: attackerColor, mx: 1 }}>{t('battle.attackerLoss', { count: report.outcome.losses.attacker })}</Typography>,
                    <Typography component="span" sx={{ color: defenderColor }}>{t('battle.defenderLoss', { count: report.outcome.losses.defender })}</Typography>
                </Typography>
                <Divider sx={{ my: 1 }}/>
                <Typography component="p"><strong>{t('battle.result', { summary: report.outcome.summary })}</strong></Typography>
            </Paper>
        </Paper>
    );
};

export default BattleReportLog;
