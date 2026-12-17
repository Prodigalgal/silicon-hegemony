export function pickDefaultTheaterCountry(countries = []) {
    if (!Array.isArray(countries) || countries.length === 0) return 'China';
    const preferred = ['China', 'United States of America', 'Russia', 'Germany', 'France', 'Japan', 'India'];
    for (const name of preferred) {
        if (countries.some((country) => country.countryName === name)) return name;
    }
    const sorted = [...countries].sort((a, b) => (b.territoryCount || 0) - (a.territoryCount || 0));
    return sorted[0]?.countryName || countries[0].countryName;
}
