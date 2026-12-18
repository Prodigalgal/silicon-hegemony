import { CIVILIAN_TECH_IDS } from '@silicon-hegemony/core/game/technologyCatalog.js';
import { isCivicWorksite } from '@silicon-hegemony/core/game/battlefield/autonomy/civicWorkPolicy.js';

const freight = new Set(['food','medicine','grain','fuel','wood','logs','industrial_materials','masonry','stone','machine_parts','coal']);
const output = new Set([...freight,'power','chips','compute']);
const kinds = new Set(['restore_settlement','stockpile_target','production_target','build_structures','research','none']);

export function selectLocalCivicReviews({online, pixelSandbox, factions, records}) {
    if (online || !pixelSandbox) return [];
    return Object.values(records ?? {}).flatMap(record => {
        const entry = record?.civicReview;
        const faction = factions?.[record?.factionId];
        if (!entry || record.source !== 'local_rule' || faction?.isHuman !== false || !kinds.has(entry.kind)) return [];
        if (entry.kind === 'stockpile_target' && !freight.has(entry.resourceType)) return [];
        if (entry.kind === 'production_target' && !output.has(entry.resourceType)) return [];
        if (entry.kind === 'build_structures' && !isCivicWorksite({kind:entry.siteKind})) return [];
        if (entry.kind === 'research' && !CIVILIAN_TECH_IDS.includes(entry.technologyId)) return [];
        if (!Number.isFinite(record.createdAtMs) || record.createdAtMs < 0 || typeof record.id !== 'string') return [];
        return [{
            id:record.id, factionName:faction.name, createdAtMs:record.createdAtMs,
            kind:entry.kind,
            ...(entry.kind==='stockpile_target' || entry.kind==='production_target' ? {resourceType:entry.resourceType} : {}),
            ...(entry.kind==='build_structures' ? {siteKind:entry.siteKind} : {}),
            ...(entry.kind==='research' ? {technologyId:entry.technologyId} : {}),
            reasonCode:entry.reasonCode, status:entry.status, blockedReasonCode:entry.blockedReasonCode,
            nextReviewAtMs:Number.isFinite(entry.nextReviewAtMs) && entry.nextReviewAtMs >= record.createdAtMs
                ? entry.nextReviewAtMs : null,
        }];
    }).sort((a,b) => b.createdAtMs-a.createdAtMs || b.id.localeCompare(a.id))
        .filter((row,index,rows) => row.kind!=='none' || !rows.slice(0,index).some(newer=>newer.kind==='none'))
        .slice(0,6);
}

export function formatCivicSimTime(milliseconds) {
    const seconds=Math.floor(milliseconds/1000);
    return [Math.floor(seconds/60),seconds%60].map(number=>String(number).padStart(2,'0')).join(':');
}
