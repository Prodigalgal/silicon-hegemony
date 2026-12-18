export function civilianHousingCapacity(cities, residentialLevels) {
    if (!cities && !residentialLevels) return 0;
    return Math.min(84, Math.max(16, cities * 8 + residentialLevels * 10));
}
