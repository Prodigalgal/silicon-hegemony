import { isComputeEraActive } from '../../../game/eras/eraIndex.js';
import {
    CYBER_CONSTANTS,
    REALTIME_RESOURCE_TUNING,
    resolveGlobalCrisisModifiers,
    SUPPLY_CONSTANTS,
    TAX_RATES,
    TRADE_PACT_BONUS,
} from '../../../game/constants.js';
import { resolveTerritoryTerrainProductionProfile } from '../../../game/terrainProductionBonuses.js';
import { resolveEconomyModifiers } from '../../../game/unifiedModifiers.js';
import { getFactionTerritories } from '../realtimeSelectors.js';
import { getTerritoryControlShare, isAtWar } from '../../../game/diplomacySystem.js';
import { isCivicTradeIncomePaused } from '../../../game/civicTradePolicy.js';
import { FORMATION_BRANCHES, getFormationProfile, isFormationEntity } from '../../../game/formations/formationCatalog.js';
import { resolveFactionResourceShortages } from '../../../game/resourceShortageEffects.js';

const FACILITY_UPKEEP_RATES = Object.freeze({
  militaryFactory: 2.2,
  fortification: 1.6,
  supplyDepot: 1.2,
  serverNode: 1.4,
  propagandaTower: 1.5,
  airDefense: 1.8,
  missileSilo: 2.5,
  airbase: 2.0,
  navalBase: 2.5,
  civilianFactory: 0.8,
});

export function calculateTerritoryEconomyMetrics(state, territory, faction = null, precomputedOwnedCount = null) {
  if (!territory) {
    return {
      rawTaxYield: 0,
      taxIncome: 0,
      facilityUpkeep: 0,
      netContribution: 0,
    };
  }
  const resolvedFaction = faction || (territory.owner ? state?.factions?.[territory.owner] : null);
  const taxRate = TAX_RATES[resolvedFaction?.tax_rate ?? 'MEDIUM']?.rate ?? 1.0;
  const satisfaction = Number.isFinite(Number(territory.satisfaction)) ? Number(territory.satisfaction) : 70;
  const satisfactionModifier = 0.45 + (Math.max(0, Math.min(100, satisfaction)) / 100) * 0.80;

  const facilities = territory.facilities && typeof territory.facilities === 'object' ? territory.facilities : {};
  const civFactories = Math.max(Number(territory.civilian_factories) || 0, Number(facilities.civilianFactory) || 0);
  const milFactories = Math.max(Number(territory.factories) || 0, Number(facilities.militaryFactory) || 0);
  const supplyDepots = Math.max(Number(territory.supply_depots) || 0, Number(facilities.supplyDepot) || 0);
  const serverNodes = Math.max(Number(territory.server_node_level) || 0, Number(facilities.serverNode) || 0);
  const fortLevel = Math.max(Number(territory.fort_level) || 0, Number(facilities.fortification) || 0);
  const propagandaTowers = Math.max(Number(territory.propaganda_towers) || 0, Number(facilities.propagandaTower) || 0);
  const airDefense = Number(facilities.airDefense) || 0;
  const missileSilo = Number(facilities.missileSilo) || 0;
  const airbases = Math.max(Number(territory.airbases) || 0, Number(facilities.airbase) || 0);
  const navalBases = Math.max(Number(territory.naval_bases) || 0, Number(facilities.navalBase) || 0);

  // 民用工厂(+34/级)、补给枢纽(+14/级)、算力节点(+14/级)、军港海贸(+12/级)与首都中央税基(+55)共同构成稳健的开局单省财政
  const capitalCrownYield = territory.is_capital ? 55 : 0;
  const baseAndInfraYield = (Number(territory.money_yield) || 0)
    + capitalCrownYield
    + civFactories * 34
    + supplyDepots * 14
    + serverNodes * 14
    + navalBases * 12;

  const terrainProductionProfile = resolveTerritoryTerrainProductionProfile(state, territory);
  const terrainTaxMult = Number(terrainProductionProfile?.taxMult) || 1.0;

  const sandbox = state?.totalWarSandbox;
  const nowMs = Number(state?.simulationTimeMs) || 0;
  const seaControl = sandbox?.theaterControl?.seaByTerritoryId?.[territory.id] || null;
  const isHostileBlockaded = Boolean(
    seaControl
    && seaControl.mission === 'blockade'
    && seaControl.factionId
    && seaControl.factionId !== territory.owner
    && (seaControl.expiresAtMs ?? Number.POSITIVE_INFINITY) >= nowMs,
  );
  const blockadeYieldMult = isHostileBlockaded ? 0.65 : 1.0;

  const settlementId = sandbox?.settlements?.byTerritoryId?.[territory.id];
  const econSummary = settlementId ? sandbox?.economy?.bySettlementId?.[settlementId] : null;
  const shortages = econSummary?.shortages || {};
  const powerShortage = shortages.power?.severity || 0;
  const foodShortage = shortages.food?.severity || 0;
  const matShortage = shortages.industrial_materials?.severity || 0;
  let resourceHealthMult = 1.0;
  if (territory.is_blackout || powerShortage >= 0.35) {
    resourceHealthMult *= territory.is_blackout ? 0.65 : Math.max(0.68, 1 - powerShortage * 0.32);
  }
  if (matShortage >= 0.35) {
    resourceHealthMult *= Math.max(0.80, 1 - matShortage * 0.20);
  }
  if (foodShortage >= 0.35) {
    resourceHealthMult *= Math.max(0.84, 1 - foodShortage * 0.18);
  }
  if (resourceHealthMult >= 0.999 && econSummary && Object.keys(shortages).length === 0) {
    resourceHealthMult = 1.12;
  }

  const factionId = resolvedFaction?.id ?? territory.owner ?? null;
  const econMods = factionId ? resolveEconomyModifiers(state, factionId, territory.id) : { sabotagedIncomeMult: 1.0, warExhaustionTaxMult: 1.0 };
  const suppressionMult = territory.is_suppressed ? 0.80 : 1.0;
  const crisisMods = resolveGlobalCrisisModifiers(state);
  const crisisTaxMult = crisisMods.taxMult ?? 1.0;

  const rawTaxYield = baseAndInfraYield
    * terrainTaxMult
    * satisfactionModifier
    * taxRate
    * resourceHealthMult
    * (econMods.sabotagedIncomeMult ?? 1.0)
    * suppressionMult
    * blockadeYieldMult
    * crisisTaxMult;

  const facilityUpkeep = Number((
    milFactories * FACILITY_UPKEEP_RATES.militaryFactory
    + fortLevel * FACILITY_UPKEEP_RATES.fortification
    + supplyDepots * FACILITY_UPKEEP_RATES.supplyDepot
    + serverNodes * FACILITY_UPKEEP_RATES.serverNode
    + propagandaTowers * FACILITY_UPKEEP_RATES.propagandaTower
    + airDefense * FACILITY_UPKEEP_RATES.airDefense
    + missileSilo * FACILITY_UPKEEP_RATES.missileSilo
    + airbases * FACILITY_UPKEEP_RATES.airbase
    + navalBases * FACILITY_UPKEEP_RATES.navalBase
    + civFactories * FACILITY_UPKEEP_RATES.civilianFactory
  ).toFixed(2));

  let adminEfficiency = 1.0;
  if (factionId && state?.territories) {
    const tCount = Number.isFinite(precomputedOwnedCount)
      ? precomputedOwnedCount
      : Object.values(state.territories).reduce((n, t) => n + (t?.owner === factionId ? 1 : 0), 0);
    if (tCount > 6) {
      adminEfficiency = (6 + Math.pow(tCount - 6, 0.80)) / tCount;
    }
  }
  const scaledTaxIncome = Math.round(
    rawTaxYield * adminEfficiency * REALTIME_RESOURCE_TUNING.economyIncomeMultiplier * (econMods.warExhaustionTaxMult ?? 1.0),
  );

  return {
    rawTaxYield,
    taxIncome: scaledTaxIncome,
    facilityUpkeep,
    netContribution: Math.round(scaledTaxIncome - facilityUpkeep),
    terrainTaxMult,
    terrainProductionProfile,
  };
}

export function calculateFactionEconomyBreakdown(state, factionId) {
  const faction = state?.factions?.[factionId];
  if (!faction) {
    return {
      grossIncome: 0,
      taxIncome: 0,
      tradeBonus: 0,
      militaryUpkeep: 0,
      supplyOverloadUpkeep: 0,
      facilityUpkeep: 0,
      totalUpkeep: 0,
      netIncome: 0,
      upkeepDeficit: 0,
      bankrupt: false,
      consecutiveDeficitTicks: 0,
    };
  }
  const territories = getFactionTerritories(state, factionId);
  const sandbox = state?.totalWarSandbox;

  let rawTerritoryYield = 0;
  let facilityUpkeep = 0;
  let effectiveTerritoryCount = 0;

  const preOwnedCount = territories.reduce((n, t) => n + (t?.owner === factionId ? 1 : 0), 0);
  territories.forEach((territory) => {
    const share = getTerritoryControlShare(territory, factionId);
    if (share <= 0) return;
    const metrics = calculateTerritoryEconomyMetrics(state, territory, faction, preOwnedCount);
    rawTerritoryYield += metrics.rawTaxYield * share;
    facilityUpkeep += metrics.facilityUpkeep * share;
    effectiveTerritoryCount += share;
  });

  // 大国行政效率边际递减与战争厌倦税率修正（分治共管领土按实控占比折算财政收入与行政负荷）
  const factionMods = resolveEconomyModifiers(state, factionId);
  const tCount = effectiveTerritoryCount;
  const adminEfficiency = tCount > 6
    ? (6 + Math.pow(tCount - 6, 0.80)) / tCount
    : 1.0;
  const scaledGross = rawTerritoryYield * adminEfficiency * REALTIME_RESOURCE_TUNING.economyIncomeMultiplier * factionMods.warExhaustionTaxMult;

  // 贸易协定红利（排除交战方与已灭亡国家；每个有效伙伴 +15%，封顶 3 家 +45%；受声誉惩罚与股灾危机调节）
  const territoryOwners = state?.territories
    ? new Set(Object.values(state.territories).map((t) => t?.owner).filter(Boolean))
    : null;
  const tradePartners = Object.keys(state?.diplomaticTies?.[factionId] || {})
    .filter((pid) => {
      if (state.diplomaticTies[factionId][pid]?.type !== 'TRADE_AGREEMENT') return false;
      if (!state?.factions?.[pid] || isCivicTradeIncomePaused(state,factionId,pid)) return false;
      if (territoryOwners && territoryOwners.size > 0 && !territoryOwners.has(pid)) return false;
      if (sandbox?.diplomacy && isAtWar(state, factionId, pid)) return false;
      return true;
    });
  const baseTradeMult = Math.min(TRADE_PACT_BONUS * 3, tradePartners.length * TRADE_PACT_BONUS);
  const repPenaltyActive = (Number(faction.reputation_penalty?.turns) || 0) > 0 && (Number(faction.reputation_penalty?.value) || 0) < 0;
  const repPenaltyValue = repPenaltyActive ? (Number(faction.reputation_penalty.value) || 0) : 0;
  const reputationMult = Math.max(0.5, 1 + repPenaltyValue / 50);
  const crisisMods = resolveGlobalCrisisModifiers(state);
  const crisisTradeMult = crisisMods.tradeMult ?? 1.0;
  const highTechUpkeepMult = crisisMods.highTechUpkeepMult ?? 1.0;
  const tradeBonus = scaledGross * baseTradeMult * reputationMult * crisisTradeMult;

  // 现役部队军费维护（只要沙盘有存活编制实体即按编制核算；无编制实体则回退按领地 regulars/militia 兵力核算）
  let militaryUpkeep = 0;
  let supplyOverloadUpkeep = 0;
  let countedFormations = 0;
  if (sandbox?.entities?.byId) {
    Object.values(sandbox.entities.byId).forEach((entity) => {
      if (!isFormationEntity(entity) || entity.factionId !== factionId || entity.state === 'dead') return;
      countedFormations += 1;
      const branch = entity.metadata?.formationBranch || entity.type;
      const profile = getFormationProfile(branch);
      const baseUpkeep = Number(profile?.upkeepMoneyPerTick) || 6;
      const baseStr = Math.max(500, profile?.baseStrength || 5000);
      const repStr = Math.max(200, Number(entity.metadata?.representedCount) || baseStr);
      const scaleFactor = Math.max(0.5, repStr / baseStr);
      const homeT = state.territories?.[entity.territoryId];
      const hasDepot = (Number(homeT?.supply_depots) || 0) > 0;
      const activeMult = entity.missionId ? 1.18 : (hasDepot ? 0.72 : 0.90);
      const isHighTech = profile?.id === FORMATION_BRANCHES.ARMORED_DIVISION
        || profile?.id === FORMATION_BRANCHES.MISSILE_BRIGADE
        || profile?.id === FORMATION_BRANCHES.RECON_WING
        || profile?.id === FORMATION_BRANCHES.FIGHTER_WING
        || profile?.id === FORMATION_BRANCHES.STRIKE_WING
        || profile?.id === FORMATION_BRANCHES.NAVAL_FLEET
        || entity.type === 'drone';
      const unitUpkeep = baseUpkeep * scaleFactor * activeMult * (isHighTech ? highTechUpkeepMult : 1.0);
      militaryUpkeep += unitUpkeep;

      const loadRatio = Number(homeT?.supply_load_ratio);
      if (Number.isFinite(loadRatio) && loadRatio > 1.0) {
        const overloadExcess = Math.min(4.0, loadRatio - 1.0);
        supplyOverloadUpkeep += unitUpkeep * overloadExcess * 0.85;
      }
    });
  }
  if (countedFormations === 0) {
    territories.forEach((territory) => {
      const regUpkeep = ((Number(territory.army?.regulars) || 0) / SUPPLY_CONSTANTS.TROOP_SUPPLY_SCALE) * SUPPLY_CONSTANTS.REGULAR_UPKEEP * 0.22;
      const milUpkeep = ((Number(territory.army?.militia) || 0) / SUPPLY_CONSTANTS.TROOP_SUPPLY_SCALE) * SUPPLY_CONSTANTS.MILITIA_UPKEEP * 0.22;
      const hasDepot = (Number(territory.supply_depots) || 0) > 0;
      const territoryMilUpkeep = (regUpkeep + milUpkeep) * (hasDepot ? 0.85 : 1.0);
      militaryUpkeep += territoryMilUpkeep;
      const loadRatio = Number(territory.supply_load_ratio);
      if (Number.isFinite(loadRatio) && loadRatio > 1.0 && territoryMilUpkeep > 0) {
        supplyOverloadUpkeep += territoryMilUpkeep * Math.min(4.0, loadRatio - 1.0) * 0.75;
      }
    });
  }

  // 战场上的零散单位同样需要军饷与装备保养：按战术编制规模从势力财政抽维护费，
  // 与编制维护费、补给超载费共同构成"军队维护消耗金钱"的完整闭环。
  // 数值按每 10 秒经济结算一次校准：成建制 70+ 步兵 + 装甲的军费应占到税收的六成以上，
  // 迫使玩家在扩军、基建与科研之间做真实取舍，避免国库无意义地线性膨胀。
  const FIELD_UNIT_UPKEEP_MONEY = Object.freeze({
    rifleman: 0.35,
    mg_trooper: 0.90,
    archer: 0.30,
    rocket_trooper: 1.00,
    vanguard: 0.75,
    tank: 4.80,
    chariot: 1.50,
    artillery: 3.60,
    aa_vehicle: 3.60,
    sam_vehicle: 6.00,
    militia: 0.15,
  });
  const totals = state.battlefieldSummary?.factionTotals?.[factionId];
  if (totals) {
    for (const [role, upkeep] of Object.entries(FIELD_UNIT_UPKEEP_MONEY)) {
      militaryUpkeep += (Number(totals[role]) || 0) * upkeep;
    }
  }

  const taxIncome = Math.round(scaledGross);
  const roundedTradeBonus = Math.round(tradeBonus);
  const grossIncome = taxIncome + roundedTradeBonus;
  const roundedMilUpkeep = Math.round(militaryUpkeep);
  const roundedOverloadUpkeep = Math.round(supplyOverloadUpkeep);
  const roundedFacilityUpkeep = Math.round(facilityUpkeep);
  const totalUpkeep = roundedMilUpkeep + roundedOverloadUpkeep + roundedFacilityUpkeep;
  const rawNet = grossIncome - totalUpkeep;
  // 移除无限印钞保底：军队规模过大或严重超载时财政会净零甚至陷入赤字耗竭国库
  const netIncome = Math.max(0, rawNet);
  const upkeepDeficit = Math.max(0, -rawNet);
  const bankrupt = (Number(faction.money) || 0) <= 0 && upkeepDeficit > 0;

  return {
    taxIncome,
    grossIncome,
    tradeBonus: roundedTradeBonus,
    militaryUpkeep: roundedMilUpkeep,
    supplyOverloadUpkeep: roundedOverloadUpkeep,
    facilityUpkeep: roundedFacilityUpkeep,
    totalUpkeep,
    netIncome,
    upkeepDeficit,
    bankrupt,
    consecutiveDeficitTicks: Number(faction.consecutiveDeficitTicks) || 0,
    activeTradePartners: tradePartners.length,
    ownedCount: territories.length,
    adminEfficiency: Number(adminEfficiency.toFixed(2)),
    warExhaustionTaxMult: Number((factionMods.warExhaustionTaxMult ?? 1.0).toFixed(2)),
    reputationMult: Number(reputationMult.toFixed(2)),
    crisisTaxMult: Number((crisisMods.taxMult ?? 1.0).toFixed(2)),
  };
}

export function getFactionComputingPowerPerSupplyTick(state, factionId) {
  const faction = state.factions?.[factionId];
  if (!isComputeEraActive(faction)) return 0;
  const totalNodes = getFactionTerritories(state, factionId).reduce((sum, territory) => {
    return sum + (territory.server_node_level ?? 0);
  }, 0);
  // 算力节点产出采用次线性曲线 + 数据中心算力库存加成，并对高额储备算力(>320)施加 6% 自然耗散衰减
  const nodeGain = totalNodes > 0 ? Math.round(Math.pow(totalNodes, 0.78) * CYBER_CONSTANTS.CP_PER_NODE_LEVEL) : 0;
  const computeStock = state?.totalWarSandbox?.economy?.byFactionId?.[factionId]?.production?.compute ?? 0;
  const dataCenterBonus = Math.min(24, Math.round(computeStock * 0.45));
  const currentCp = Number(faction?.computing_power) || 0;
  const decay = currentCp > 320 ? Math.round((currentCp - 320) * 0.08) : 0;
  const crisisMult = resolveGlobalCrisisModifiers(state).computeGainMult ?? 1.0;
  const factionShortages = resolveFactionResourceShortages(state, factionId);
  // 电力与算力资源短缺削弱战略算力产出（绝不转为兵员减员）
  const powerComputeDrag = factionShortages.power >= 0.25 ? Math.max(0.55, 1 - factionShortages.power * 0.42) : 1.0;
  const computeResourceDrag = factionShortages.compute >= 0.25 ? Math.max(0.65, 1 - factionShortages.compute * 0.35) : 1.0;
  return Math.max(0, Math.round((nodeGain + dataCenterBonus - decay) * crisisMult * powerComputeDrag * computeResourceDrag));
}
