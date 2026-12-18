import { AMMUNITION_RESOURCE_TYPES, ammunitionBudgetShares, RESOURCE_TYPES as R, resolveUnreservedStorageCap } from './economyResourceCatalog.js';
import { AMMO_WORKSHOP_TYPES, PRODUCTION_LINE_TYPES as LINE } from './productionLineCatalog.js';

// A kiln can still burn timber after the era changes. It uses twice as much
// fuel as the early recipe and produces less than a coal-fired kiln.
const TIMBER_KILN = Object.freeze({ [R.STONE]: 3, [R.LOGS]: 1.6 });
const COAL_GRID = Object.freeze({ [R.COAL]: 0.85 });
const TIMBER_GRID = Object.freeze({ [R.LOGS]: 1.15 });
const MEDICINE_RESERVE = 24;
const TOWN_WOOD = Object.freeze({ [R.WOOD]: 2 });
const TOWN_LOGS = Object.freeze({ [R.LOGS]: 3 });

export function sandboxRecipe(profile, era, levels, stock) {
    if (profile.id === LINE.FOOD_PROCESSING) {
        return era < 2 ? profile.manualHarvestInputPerSlot : profile.harvestInputPerSlot;
    }
    if (era < 2 && AMMO_WORKSHOP_TYPES.includes(profile.id)) {
        // A town without a smelter or sawmill can still use delivered timber.
        const standard = profile.earlyInputPerSlot;
        if (stock.wood >= standard.wood && stock.metal >= standard.metal) return standard;
        return stock.wood >= TOWN_WOOD.wood || stock.wood / TOWN_WOOD.wood >= stock.logs / TOWN_LOGS.logs
            ? TOWN_WOOD : TOWN_LOGS;
    }
    if (era < 2) return profile.earlyInputPerSlot ?? profile.inputPerSlot;
    if (era >= 3 && profile.id === LINE.AMMUNITION_WORKSHOP && stock[R.BULLET_AMMUNITION] < 24
        && (!levels.military_factory || stock.industrial_materials < 4)) {
        // 弹药见底且军工体系缺料（或尚未翻新）时，城镇用木材手工复装少量弹药，
        // 保证前线不会永久断弹，又不会与芯片/建材产线抢占工业材料。
        return TOWN_WOOD;
    }
    if (profile.id === LINE.MASONRY && stock.coal < profile.inputPerSlot.coal && stock.logs >= TIMBER_KILN.logs) {
        return TIMBER_KILN;
    }
    if (profile.id === LINE.CIVIC_POWER_PLANT) {
        const fueled = Math.min(stock.fuel / profile.inputPerSlot[R.FUEL],stock.industrial_materials / profile.inputPerSlot[R.INDUSTRIAL_MATERIALS]);
        return stock.coal / COAL_GRID.coal * 0.8 > fueled ? COAL_GRID : profile.inputPerSlot;
    }
    if (profile.id === LINE.POWER_GRID) {
        const lowSupplies = stock.fuel < 24 || stock.industrial_materials < 24;
        if (lowSupplies && stock.coal >= COAL_GRID.coal) return COAL_GRID;
        // The town can use surplus local timber before its first factory opens.
        const surplusTimber = era >= 3 && levels.city && !levels.civilian_factory && stock.logs >= 24;
        if (levels.forestry_camp > 0 && (surplusTimber || (lowSupplies && stock.logs >= 12))) return TIMBER_GRID;
    }
    return profile.inputPerSlot;
}

export function recipeYield(input) {
    if (input === TOWN_WOOD || input === TOWN_LOGS) return 0.6;
    if (input === TIMBER_KILN) return 0.65;
    if (input === COAL_GRID) return 0.8;
    if (input === TIMBER_GRID) return 0.55;
    return 1;
}

// Supplies needed to commission the first sawmill, mine and smelter.
// Once those sites are running, low stocks of finished goods take priority.
// Limit scheduled work rather than hiding material or inventing a shortage.
export function fitProductionToSupplies(profile, input, slots, stock, levels, era = 2, bindingReserves) {
    if (!slots || !levels.city) return slots;
    const requested = slots;
    const line = profile.id;
    const ammoIndex = AMMO_WORKSHOP_TYPES.indexOf(line);
    const ammoReady = ammoIndex >= 0 && stock[AMMUNITION_RESOURCE_TYPES[ammoIndex]] >= 48 * ammunitionBudgetShares(era)[ammoIndex];
    const plant = line === LINE.MATERIALS_PLANT;
    const chips = line === LINE.CHIP_FAB;
    const limit = (key, floor) => {
        if (!input[key]) return;
        const ceiling = Math.max(0, stock[key] - floor) / input[key];
        if (ceiling < slots) {
            bindingReserves?.clear();
            bindingReserves?.add(key);
        } else if (ceiling === slots && slots < requested) {
            bindingReserves?.add(key);
        }
        slots = Math.min(slots, ceiling);
    };
    if (plant && !levels.sawmill) limit(R.WOOD, 18);
    if (plant && !levels.smelter) limit(R.MASONRY, 12);
    if (input.metal && (!levels.smelter || (chips && stock.chips >= 12)
        || (plant && stock.industrial_materials >= 48)
        || (line === LINE.MACHINE_PARTS && stock.machine_parts >= 24)
        || (line === LINE.INFANTRY_EQUIPMENT && stock.infantry_equipment >= 24)
        || (ammoReady))) {
        limit(R.METAL, 24);
    }
    if (chips && stock.chips >= 12) limit(R.INDUSTRIAL_MATERIALS, 48);
    if (line === LINE.MEDICAL_SUPPLY && stock.medicine >= MEDICINE_RESERVE) limit(R.INDUSTRIAL_MATERIALS, 24);
    if (era >= 3 && ((ammoReady)
        || (line === LINE.FUEL_REFINING && stock.fuel >= 24)
        || (line === LINE.POWER_GRID && stock.power >= 24))) limit(R.INDUSTRIAL_MATERIALS, 24);
    return slots < 0.05 && slots < requested ? 0 : slots;
}

// Only schedule throughput whose output can actually be received. Leave
// electricity near the loss-free threshold instead of burning fuel at capacity.
export function fitProductionToStorage(profile, slots, efficiency, stock, settlement, territory, levels = {}, era = 2) {
    if (slots <= 0 || efficiency <= 0) return 0;
    let scheduled = slots;
    for (const [resource, rate] of Object.entries(profile.outputPerSlot)) {
        if (rate <= 0) continue;
        const cap = resolveUnreservedStorageCap(resource, settlement, territory);
        let target = resource === R.POWER ? cap * 0.70 : cap;
        if (era < 2 && AMMUNITION_RESOURCE_TYPES.includes(resource)) {
            target = Math.min(target, 48 * ammunitionBudgetShares(era)[AMMUNITION_RESOURCE_TYPES.indexOf(resource)]);
        }
        if (levels.city && !levels.civilian_factory && resource === R.CHIPS) target = Math.min(target, 36);
        if (era >= 3 && levels.city && !levels.civilian_factory) {
            if (resource === R.MEDICINE) target = Math.min(target, MEDICINE_RESERVE);
            // Avoid consuming chips to replace compute lost to stockpile decay.
            if (resource === R.COMPUTE) target = cap * 0.70;
        }
        const room = target - stock[resource];
        if (room <= 0) return 0;
        scheduled = Math.min(scheduled, room / (rate * efficiency));
    }
    // Avoid hundredth-unit rounding turning small fractional runs into free output.
    return scheduled < 0.05 && scheduled < slots ? 0 : scheduled;
}
