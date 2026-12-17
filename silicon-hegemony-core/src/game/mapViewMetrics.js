import { SUPPLY_CONSTANTS } from './constants.js';

export const MAP_VIEW_MODES = Object.freeze({
    POLITICAL: 'POLITICAL',
    ECONOMIC: 'ECONOMIC',
    MILITARY: 'MILITARY',
    SUPPLY: 'SUPPLY',
    CYBER: 'CYBER',
});

const FALLBACK_COLOR = 0x1b2636;
const SELECTED_COLOR = 0xffd700;

const LEGEND_DEFINITIONS = Object.freeze({
    POLITICAL: [
        { color: '#6d7887', labelKey: 'map.metric.political.neutral', min: null, max: null },
        { color: '#00e5ff', labelKey: 'map.metric.political.owner', min: null, max: null },
        { color: '#ffd700', labelKey: 'map.metric.political.selected', min: null, max: null },
    ],
    ECONOMIC: [
        { color: '#5b4637', labelKey: 'map.metric.economic.veryLow', min: 0, max: 119 },
        { color: '#8a6b2a', labelKey: 'map.metric.economic.low', min: 120, max: 219 },
        { color: '#c5902d', labelKey: 'map.metric.economic.medium', min: 220, max: 359 },
        { color: '#ffd166', labelKey: 'map.metric.economic.high', min: 360, max: 519 },
        { color: '#fff3a3', labelKey: 'map.metric.economic.veryHigh', min: 520, max: null },
    ],
    MILITARY: [
        { color: '#3a414b', labelKey: 'map.metric.military.none', min: 0, max: 9999 },
        { color: '#6f5b69', labelKey: 'map.metric.military.low', min: 10000, max: 29999 },
        { color: '#a8475f', labelKey: 'map.metric.military.medium', min: 30000, max: 69999 },
        { color: '#ff5d75', labelKey: 'map.metric.military.high', min: 70000, max: 119999 },
        { color: '#ffd1dc', labelKey: 'map.metric.military.extreme', min: 120000, max: null },
    ],
    SUPPLY: [
        { color: '#ff4d4d', labelKey: 'map.metric.supply.shortage', min: null, max: -1 },
        { color: '#ffb703', labelKey: 'map.metric.supply.tight', min: 0, max: 24 },
        { color: '#69f0ae', labelKey: 'map.metric.supply.stable', min: 25, max: 74 },
        { color: '#59e8ff', labelKey: 'map.metric.supply.surplus', min: 75, max: null },
    ],
    CYBER: [
        { color: '#57204c', labelKey: 'map.metric.cyber.blackout', min: null, max: null },
        { color: '#163047', labelKey: 'map.metric.cyber.none', min: 0, max: 0 },
        { color: '#1b5f80', labelKey: 'map.metric.cyber.node1', min: 1, max: 1 },
        { color: '#00bcd4', labelKey: 'map.metric.cyber.node2', min: 2, max: 2 },
        { color: '#8cf8ff', labelKey: 'map.metric.cyber.node3', min: 3, max: null },
    ],
});

const COLOR_BY_HEX = new Map();

function hexToNumber(hex) {
    if (COLOR_BY_HEX.has(hex)) {
        return COLOR_BY_HEX.get(hex);
    }

    const parsed = Number.parseInt(String(hex).replace('#', ''), 16);
    const value = Number.isFinite(parsed) ? parsed : FALLBACK_COLOR;
    COLOR_BY_HEX.set(hex, value);
    return value;
}

function clampMode(mapMode) {
    return MAP_VIEW_MODES[mapMode] ? mapMode : MAP_VIEW_MODES.POLITICAL;
}

function getTotalArmy(territory = {}) {
    return Math.max(0, territory.army?.regulars || 0) + Math.max(0, territory.army?.militia || 0);
}

export function getTerritorySupplyDemand(territory = {}) {
    if (Number.isFinite(Number(territory.supply_capacity)) && Number.isFinite(Number(territory.supply_demand))) {
        const capacity = Math.max(0, Number(territory.supply_capacity) || 0);
        const demand = Math.max(0, Number(territory.supply_demand) || 0);
        const balance = capacity - demand;
        const ratio = demand > 0 ? (balance / demand) * 100 : (capacity > 0 ? 100 : 0);
        return { supply: capacity, demand, balance, ratio };
    }
    const regularDemand = Math.max(0, territory.army?.regulars || 0)
        / SUPPLY_CONSTANTS.TROOP_SUPPLY_SCALE
        * SUPPLY_CONSTANTS.REGULAR_UPKEEP;
    const militiaDemand = Math.max(0, territory.army?.militia || 0)
        / SUPPLY_CONSTANTS.TROOP_SUPPLY_SCALE
        * SUPPLY_CONSTANTS.MILITIA_UPKEEP;
    const demand = regularDemand + militiaDemand;
    const supply = Math.max(0, territory.supply || 0);
    const balance = supply - demand;
    const ratio = demand > 0 ? (balance / demand) * 100 : (supply > 0 ? 100 : 0);
    return { supply, demand, balance, ratio };
}

export function buildMapViewMetric(territory, factions = {}, mapMode = MAP_VIEW_MODES.POLITICAL) {
    const mode = clampMode(mapMode);
    if (!territory) {
        return {
            mode,
            color: FALLBACK_COLOR,
            labelKey: 'map.metric.unknown',
            value: 0,
            valueLabel: '--',
            band: null,
        };
    }

    if (mode === MAP_VIEW_MODES.ECONOMIC) {
        const value = Math.round(
            Math.max(0, territory.money_yield || 0)
            + Math.max(0, territory.factories || 0) * 80
            + Math.max(0, territory.civilian_factories || 0) * 45
            + Math.max(0, territory.supply_depots || 0) * 35,
        );
        const band = pickBand(LEGEND_DEFINITIONS.ECONOMIC, value);
        return {
            mode,
            color: hexToNumber(band.color),
            labelKey: band.labelKey,
            value,
            valueLabel: `${value}`,
            band,
        };
    }

    if (mode === MAP_VIEW_MODES.MILITARY) {
        const value = Math.round(
            Math.max(0, territory.army?.regulars || 0)
            + Math.max(0, territory.army?.militia || 0) * 0.5
            + Math.max(0, territory.fort_level || 0) * 5000,
        );
        const band = pickBand(LEGEND_DEFINITIONS.MILITARY, value);
        return {
            mode,
            color: hexToNumber(band.color),
            labelKey: band.labelKey,
            value,
            valueLabel: value.toLocaleString(),
            band,
        };
    }

    if (mode === MAP_VIEW_MODES.SUPPLY) {
        const supplyStatus = getTerritorySupplyDemand(territory);
        const value = Math.round(supplyStatus.ratio);
        let band;
        if (territory.has_supply_shortage || supplyStatus.balance < 0) {
            band = LEGEND_DEFINITIONS.SUPPLY[0];
        } else if (supplyStatus.ratio < 25) {
            band = LEGEND_DEFINITIONS.SUPPLY[1];
        } else if (supplyStatus.ratio < 75) {
            band = LEGEND_DEFINITIONS.SUPPLY[2];
        } else {
            band = LEGEND_DEFINITIONS.SUPPLY[3];
        }
        return {
            mode,
            color: hexToNumber(band.color),
            labelKey: band.labelKey,
            value,
            valueLabel: `${supplyStatus.balance >= 0 ? '+' : ''}${Math.round(supplyStatus.balance)}`,
            band,
            details: supplyStatus,
        };
    }

    if (mode === MAP_VIEW_MODES.CYBER) {
        const nodeLevel = Math.max(0, territory.server_node_level || 0);
        const band = territory.is_blackout
            ? LEGEND_DEFINITIONS.CYBER[0]
            : pickBand(LEGEND_DEFINITIONS.CYBER.slice(1), nodeLevel);
        return {
            mode,
            color: hexToNumber(band.color),
            labelKey: band.labelKey,
            value: nodeLevel,
            valueLabel: territory.is_blackout ? 'BLACKOUT' : `L${nodeLevel}`,
            band,
        };
    }

    const owner = territory.owner ? factions[territory.owner] : null;
    const color = owner?.color ? hexToNumber(owner.color) : FALLBACK_COLOR;
    return {
        mode: MAP_VIEW_MODES.POLITICAL,
        color,
        labelKey: owner ? 'map.metric.political.owner' : 'map.metric.political.neutral',
        value: getTotalArmy(territory),
        valueLabel: owner?.name || '',
        band: owner ? LEGEND_DEFINITIONS.POLITICAL[1] : LEGEND_DEFINITIONS.POLITICAL[0],
    };
}

export function resolveMapViewColor(territory, factions = {}, mapMode = MAP_VIEW_MODES.POLITICAL, isSelected = false) {
    if (isSelected) {
        return SELECTED_COLOR;
    }

    return buildMapViewMetric(territory, factions, mapMode).color;
}

export function getMapViewLegend(mapMode = MAP_VIEW_MODES.POLITICAL) {
    return LEGEND_DEFINITIONS[clampMode(mapMode)] || LEGEND_DEFINITIONS.POLITICAL;
}

function pickBand(bands, value) {
    return bands.find((band) => {
        const minOk = band.min === null || value >= band.min;
        const maxOk = band.max === null || value <= band.max;
        return minOk && maxOk;
    }) || bands[bands.length - 1];
}
