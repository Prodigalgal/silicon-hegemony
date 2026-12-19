import { Box, LinearProgress, Stack, Typography } from '@mui/material';
import { useI18n } from '../../i18n/I18nContext.jsx';

const sectionStyle = { p: 1, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'rgba(15, 23, 42, 0.56)' };

export function FactionResearchOverview({ technology, eraResearch }) {
    const { language, t } = useI18n();
    const currentTech = technology?.researching;
    const research = [
        currentTech && { ...currentTech, kind: 'technology', name: t(`technology.${currentTech.id}.name`) },
        eraResearch && { ...eraResearch, kind: 'eraPlan', name: language === 'en' ? eraResearch.nameEn : eraResearch.nameZh },
    ].filter(Boolean);

    return (
        <Stack component="section" spacing={0.65} sx={sectionStyle} data-testid="faction-current-research">
            <Typography variant="subtitle2">{t('faction.researchOverview.title')}</Typography>
            {research.length === 0 && <Typography variant="caption" color="text.secondary">{t('faction.researchOverview.empty')}</Typography>}
            {research.map(item => {
                const progress = Math.max(0, Math.min(100, Math.round(item.progressPercent)));
                return (
                    <Box key={item.kind}>
                        <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={1}>
                            <Typography variant="body2">{item.name}</Typography>
                            <Typography variant="caption" className="sh-mono">{progress}%</Typography>
                        </Stack>
                        <Typography variant="caption" color={item.phase === 'waiting_prerequisites' ? 'warning.light' : 'text.secondary'}>
                            {t(`faction.researchOverview.${item.kind}`)}
                            {item.phase === 'waiting_prerequisites' && ` · ${t('faction.researchOverview.waiting')}`}
                        </Typography>
                        <LinearProgress variant="determinate" value={progress} aria-label={item.name} sx={{ mt: 0.35, borderRadius: 1 }} />
                    </Box>
                );
            })}
        </Stack>
    );
}

export function FactionProductionOverview({ lines, orders }) {
    const { language, t } = useI18n();
    const quantity = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
    const describeOutput = (output) => {
        const items = Object.entries(output);
        return items.length === 0 ? t('faction.productionOverview.noOutput') : items
            .map(([resource, amount]) => `${t(`resources.${resource}`)} +${quantity.format(amount)}`).join(' · ');
    };

    return (
        <Stack component="section" spacing={0.75} sx={sectionStyle} data-testid="faction-production-overview">
            <Typography variant="subtitle2">{t('faction.productionOverview.title')}</Typography>
            {lines.length === 0 && <Typography variant="caption" color="text.secondary">{t('faction.productionOverview.empty')}</Typography>}
            {lines.map(line => (
                <Box component="details" key={line.type} sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 0.6 }}>
                    <Box component="summary" sx={{ cursor: 'pointer', py: 0.3 }}>
                        <Typography component="span" variant="body2" fontWeight={700}>{t(line.nameKey ?? `productionLines.${line.type}.name`)}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ ml: 1.6 }}>
                            {describeOutput(line.output)}
                        </Typography>
                    </Box>
                    <Box component="ul" sx={{ pl: 3, my: 0.5 }}>
                        {line.towns.map(town => (
                            <Typography component="li" variant="caption" key={town.id} sx={{ py: 0.25 }}>
                                {town.name} · {describeOutput(town.output)}
                            </Typography>
                        ))}
                    </Box>
                </Box>
            ))}
            {orders.length > 0 && (
                <Stack spacing={0.45} sx={{ pt: 0.75, borderTop: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="subtitle2">{t('faction.productionOverview.orders')}</Typography>
                    {orders.map(order => (
                        <Stack key={order.id} direction="row" justifyContent="space-between" alignItems="baseline" gap={1}>
                            <Box>
                                <Typography variant="body2">{language === 'en' ? order.nameEn : order.nameZh}{order.quantity > 1 && ` ×${order.quantity}`}</Typography>
                                {order.site && <Typography variant="caption" color="text.secondary">{order.site}</Typography>}
                            </Box>
                            <Typography variant="caption" className="sh-mono" textAlign="right">
                                {order.status === 'paused' ? t('faction.productionOverview.paused')
                                    : order.status === 'queued' ? t('faction.productionOverview.queued') : `${order.progress}%`}
                            </Typography>
                        </Stack>
                    ))}
                </Stack>
            )}
        </Stack>
    );
}
