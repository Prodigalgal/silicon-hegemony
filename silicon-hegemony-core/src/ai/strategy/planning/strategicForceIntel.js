import { CORPS_CONTACT_RETENTION_SEC, getBattlefieldFactionContacts } from '../../../game/battlefield/simulation/battlefieldFactionIntel.js';
import { computeFactionForcePower } from './strategicWorldContext.js';

export function estimateKnownRivalForces(summary, observer, nowSec) {
    const byFaction = new Map();
    function entry(factionId) {
        let report = byFaction.get(factionId);
        if (!report) {
            report = { observed: {}, observedUnits: 0, remembered: {}, confidence: 0 };
            byFaction.set(factionId, report);
        }
        return report;
    }
    function add(counts, contact, weight = 1) {
        for (const [role, count] of Object.entries(contact.countsByRole ?? { rifleman: contact.units })) {
            counts[role] = (counts[role] ?? 0) + (Number(count) || 0) * weight;
        }
    }
    for (const [factionId, contact] of Object.entries(summary?.factionIntel?.visibleLooseForcesByFaction?.[observer] ?? {})) {
        const report = entry(factionId);
        add(report.observed, contact);
        report.observedUnits += contact.units;
        report.confidence = 1;
    }
    for (const contact of getBattlefieldFactionContacts(summary, observer)) {
        const report = entry(contact.factionId);
        if (contact.observationStatus === 'observed') {
            add(report.observed, contact);
            report.observedUnits += contact.units;
            report.confidence = 1;
        } else {
            const age = Math.max(0, nowSec - contact.observedAtSec);
            const remaining = Math.max(0, 1 - age / CORPS_CONTACT_RETENTION_SEC);
            add(report.remembered, contact, remaining);
            report.confidence = Math.max(report.confidence, remaining * 0.7);
        }
    }
    return byFaction;
}

export function estimateRivalPower(report, knownCities, eraIndex) {
    const observedPower = computeFactionForcePower(report?.observed, eraIndex);
    const rememberedPower = computeFactionForcePower(report?.remembered, eraIndex);
    // Public settlements indicate likely reserves, with no assumption about their actual roster.
    const reserveEstimate = computeFactionForcePower({ rifleman: 12 + 6 * Math.max(0, knownCities - 1) }, eraIndex);
    // A detached patrol may have belonged to a last-seen corps. Use the larger estimate.
    return Math.max(observedPower, rememberedPower, reserveEstimate);
}
