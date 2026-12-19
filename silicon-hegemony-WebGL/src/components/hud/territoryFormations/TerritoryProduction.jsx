import { Box, Button, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import { getFormationProductionQuote, MAX_TRAINING_QUEUE_PER_TERRITORY } from '@silicon-hegemony/core/game/formations/armyProductionSystem.js';
import { FORMATION_BRANCH_PROFILES } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { getPixelModeledUnitName } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { getStrategicCrewRequirement } from '@silicon-hegemony/core/game/battlefield/logistics/equipmentFactoryRules.js';

export function TerritoryProduction({ isEn, territoryProdOrders, canTrainHere, showAdvancedBranches, setShowAdvancedBranches, activeFaction, submittingFront, handleCancelProductionOrder, visibleBranches, worldProductionState, territory, selectedTileId, handleProduceFormation }) {
    return (
        <Box
            data-testid="army-production-panel"
            sx={{
                mb: 1.1,
                p: 0.9,
                borderRadius: '6px',
                border: '1px solid rgba(212, 169, 79, 0.36)',
                bgcolor: 'rgba(14, 27, 47, 0.84)',
            }}
        >
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.55 }}>
                <Typography variant="caption" sx={{ color: '#f0d38a', fontWeight: 800, letterSpacing: '0.03em' }}>
                    {isEn
                        ? `ARMY PRODUCTION (${territoryProdOrders.length}/${MAX_TRAINING_QUEUE_PER_TERRITORY})`
                        : `军队生产与整训营 (${territoryProdOrders.length}/${MAX_TRAINING_QUEUE_PER_TERRITORY})`}
                </Typography>
                {canTrainHere && (
                    <Chip
                        size="small"
                        clickable
                        variant="outlined"
                        label={showAdvancedBranches ? (isEn ? 'Less' : '精简兵种') : (isEn ? 'All Branches' : '更多特战兵种')}
                        onClick={() => setShowAdvancedBranches((v) => !v)}
                        sx={{ height: 18, fontSize: '0.60rem', borderColor: 'rgba(212, 169, 79, 0.42)', color: '#f0d38a' }}
                    />
                )}
            </Stack>

            {territoryProdOrders.length > 0 && (
                <Stack spacing={0.5} sx={{ mb: canTrainHere ? 0.7 : 0 }}>
                    {territoryProdOrders.map((order) => {
                        const pct = Math.max(2, Math.min(100, Math.round((Number(order.progress) || 0) * 100)));
                        const remSec = Math.max(0.1, ((Number(order.durationMs) || 5000) - (Number(order.elapsedMs) || 0)) / 1000);
                        const isOwnOrder = Boolean(activeFaction?.isHuman && order.factionId === activeFaction.id);
                        return (
                            <Box
                                key={order.id}
                                data-testid={`training-order-${order.id}`}
                                sx={{
                                    px: 0.75,
                                    py: 0.5,
                                    borderRadius: '5px',
                                    border: '1px solid rgba(212, 169, 79, 0.28)',
                                    bgcolor: 'rgba(11, 22, 39, 0.78)',
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={0.5}>
                                    <Typography variant="caption" fontWeight={700} sx={{ color: '#f1ece1', fontSize: '0.67rem' }} noWrap>
                                        {isEn ? (order.enTitle || order.branch) : (order.zhTitle || order.branch)}
                                        {order.speedMult && order.speedMult !== 1 ? ` · ×${order.speedMult}` : ''}
                                    </Typography>
                                    <Stack direction="row" alignItems="center" spacing={0.5}>
                                        <Typography variant="caption" className="sh-mono" sx={{ color: '#f0d38a', fontSize: '0.62rem', fontWeight: 700 }}>
                                            {pct}% · {remSec.toFixed(1)}s
                                        </Typography>
                                        {isOwnOrder && (
                                            <Button
                                                size="small"
                                                variant="outlined"
                                                color="warning"
                                                disabled={submittingFront}
                                                data-testid={`cancel-training-btn-${order.id}`}
                                                onClick={() => handleCancelProductionOrder(order.id)}
                                                sx={{ minWidth: 0, px: 0.55, py: 0, height: 17, fontSize: '0.57rem', lineHeight: 1 }}
                                            >
                                                {isEn ? 'Cancel' : '取消退75%'}
                                            </Button>
                                        )}
                                    </Stack>
                                </Stack>
                                <LinearProgress
                                    variant="determinate"
                                    value={pct}
                                    color="primary"
                                    sx={{ mt: 0.35, height: 4, borderRadius: 2, bgcolor: 'rgba(148, 163, 184, 0.18)' }}
                                />
                            </Box>
                        );
                    })}
                </Stack>
            )}

            {canTrainHere && (
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 0.5 }}>
                    {visibleBranches.map((branchId) => {
                        const quote = getFormationProductionQuote(
                            worldProductionState,
                            activeFaction.id,
                            territory.id,
                            branchId,
                            selectedTileId,
                        );
                        const prof = quote.profile || FORMATION_BRANCH_PROFILES[branchId];
                        if (!prof) return null;
                        const etaSec = ((quote.durationMs || prof.trainDurationMs || 7000) / 1000).toFixed(1);
                        const people = worldProductionState.pixelSandboxEnabled
                            ? (quote.crewRequired ?? getStrategicCrewRequirement(prof)) : (quote.manpowerCost ?? prof.manpowerCost);
                        const staffing = people < 1000 ? people + (isEn ? ' crew' : ' 人') : (people / 1000).toFixed(1) + 'k';
                        const titleText = worldProductionState.pixelSandboxEnabled
                            ? getPixelModeledUnitName(prof, isEn ? 'en' : 'zh')
                            : (isEn ? prof.enTitle : prof.zhTitle);
                        const costSummary = `$${quote.moneyCost ?? prof.deployCostMoney} · ${quote.materialsCost ?? prof.materialsCost}${isEn ? 'm' : '物'} · ${etaSec}s`;
                        const lockReason = isEn ? (quote.errorEn ?? quote.error) : quote.error;
                        return (
                            <Button
                                key={branchId}
                                size="small"
                                variant="outlined"
                                color={quote.ok ? 'primary' : 'inherit'}
                                disabled={!quote.ok || submittingFront}
                                data-testid={`produce-formation-${branchId}`}
                                title={quote.ok
                                    ? (isEn
                                        ? `${titleText} · $${quote.moneyCost}, ${quote.materialsCost} mat, ${staffing}, ${etaSec}s (Speed ×${quote.totalSpeedMult})`
                                        : `生产${titleText} · 资金 $${quote.moneyCost}、物资 ${quote.materialsCost}、${worldProductionState.pixelSandboxEnabled ? '操作乘员' : '人力'} ${staffing}、工期 ${etaSec}秒（整训速率 ×${quote.totalSpeedMult}）`)
                                    : (lockReason || undefined)}
                                onClick={() => handleProduceFormation(branchId)}
                                sx={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'flex-start',
                                    textTransform: 'none',
                                    px: 0.75,
                                    py: 0.45,
                                    minHeight: 38,
                                    borderColor: quote.ok ? 'rgba(212, 169, 79, 0.42)' : 'rgba(148, 163, 184, 0.18)',
                                    bgcolor: quote.ok ? 'rgba(15, 31, 54, 0.72)' : 'rgba(15, 23, 42, 0.35)',
                                }}
                            >
                                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ width: '100%' }}>
                                    <Typography variant="caption" fontWeight={800} sx={{ fontSize: '0.67rem', color: quote.ok ? '#f1ece1' : 'text.disabled', lineHeight: 1.15 }} noWrap>
                                        {titleText}
                                    </Typography>
                                    <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.57rem', color: '#f0d38a', lineHeight: 1 }}>
                                        {staffing}
                                    </Typography>
                                </Stack>
                                <Typography variant="caption" className="sh-mono" sx={{ fontSize: '0.58rem', color: 'text.secondary', mt: 0.15, lineHeight: 1.2, textAlign: 'left' }}>
                                    {quote.ok ? costSummary : lockReason}
                                </Typography>
                            </Button>
                        );
                    })}
                </Box>
            )}
        </Box>
    );
}
