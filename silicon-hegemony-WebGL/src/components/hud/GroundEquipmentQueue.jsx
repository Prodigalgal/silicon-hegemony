import { getUnitProductionResearch } from '@silicon-hegemony/core/game/eras/unitProductionResearch.js';
import { GROUND_EQUIPMENT_PROFILES, getGroundEquipmentMaterials } from '@silicon-hegemony/core/game/battlefield/logistics/groundEquipmentProduction.js';
import { findOperationalFactory } from '@silicon-hegemony/core/game/battlefield/logistics/equipmentFactoryRules.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint } from '@silicon-hegemony/core/game/battlefield/logistics/settlementCargo.js';
import { INDUSTRY_SITE_PROFILES, getIndustryResearchStatus } from '@silicon-hegemony/core/game/industryCatalog.js';
import { getGroundEquipmentCrewProfile } from '@silicon-hegemony/core/game/battlefield/equipmentCrewCatalog.js';
import { Box, Button, Stack, Typography } from '@mui/material';
import { useI18n } from '../../i18n/I18nContext.jsx';

export function GroundEquipmentQueue({ gameState, factionId, era, money, onBuildVehicle }) {
    const { t, language } = useI18n();
    const english = language === 'en';
    if (!gameState || !factionId) return null;
    const faction = gameState.factions?.[factionId];
    const ownQueue = gameState.battlefieldSummary?.groundEquipmentOrders?.filter((order) => order.factionId === factionId) ?? [];
    return (
        <Box sx={{ pt: 0.5, borderTop: '1px solid', borderColor: 'divider' }}>
            <Typography variant="caption" color="info.light">{english ? 'Ground equipment' : '地面装备制造'}</Typography>
            <Stack direction="row" sx={{ gap: 0.6, mt: 0.35, flexWrap: 'wrap' }}>
                {Object.entries(GROUND_EQUIPMENT_PROFILES).filter(([, p]) => era >= p.minEra).map(([mode, profile]) => {
                    const license = getUnitProductionResearch(faction, mode);
                    const name = english ? (license.plan?.unitEn ?? profile.en) : (license.plan?.unitZh ?? profile.zh);
                    const factoryName = INDUSTRY_SITE_PROFILES[profile.kind][language === 'en' ? 'en' : 'zh'];
                    const research = getIndustryResearchStatus(faction, profile.kind, era);
                    const site = findOperationalFactory(gameState, factionId, profile.kind);
                    const materials = getGroundEquipmentMaterials(mode, era);
                    const crewSize = getGroundEquipmentCrewProfile(profile.role, era)?.stations.length ?? 0;
                    const stock = site ? getSettlementCargoEndpoint(gameState, site.regionId) : null;
                    const queued = ownQueue.filter((order) => order.mode === mode);
                    const factoryFull = site && ownQueue.filter((order) => order.siteId === site.id).length >= 5;
                    const ready = license.ok && site && !factoryFull && canSpendSettlementCargo(stock, materials) && money >= profile.money;
                    let status = '';
                    if (!license.ok) status = english ? license.errorEn : license.error;
                    else if (!research.unlocked) status = english ? 'Research required' : '待科研';
                    else if (!site) status = english ? `Needs ${factoryName}` : `缺${factoryName}`;
                    else if (factoryFull) status = english ? 'Queue full' : '队列已满';
                    else if (money < profile.money) status = english ? 'Insufficient funds' : '资金不足';
                    else if (!canSpendSettlementCargo(stock, materials)) status = english ? 'Stock shortfall' : '库存不足';
                    const inputs = Object.entries(materials).map(([resource, amount]) => `${t(`resources.${resource}`)} ${amount}`).join(' · ');
                    return (
                        <Box key={mode}>
                            <Button size="small" variant="outlined" data-testid={`build-vehicle-${mode}`} disabled={!ready}
                                onClick={() => onBuildVehicle?.(mode, 1, { siteId: site.id })} sx={{ textTransform: 'none' }}>
                                {name} ${profile.money}
                            </Button>
                            <Typography variant="caption" display="block" color="text.secondary" title={inputs}>
                                {queued.length ? `${queued.length} ${english ? 'queued' : '在产'} · ${queued[0].progress}%` : (status || inputs)}
                                {crewSize > 0 && ` · ${english ? `Crew ${crewSize}` : `${crewSize} 人操作`}`}
                            </Typography>
                        </Box>
                    );
                })}
            </Stack>
        </Box>
    );
}
