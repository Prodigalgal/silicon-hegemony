const economic = new Set(['economy','construction','logistics','resources','industry']);
const research = new Set(['technology','research','science']);
const diplomacy = new Set(['diplomacy','trade','relations']);
export const COMMAND_CHRONICLE_FILTERS = Object.freeze(['all','economy','research','diplomacy']);
export function commandChronicleGroup(raw) {
    const tag = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (economic.has(tag)) return 'economy';
    if (research.has(tag)) return 'research';
    if (diplomacy.has(tag)) return 'diplomacy';
    return 'other';
}
export function commandChronicleTime(ms) {
    if (!Number.isFinite(ms) || ms < 0) return null;
    const seconds = Math.floor(ms/1000);
    return { seconds, text: String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0') };
}
export function selectCommandChronicleRows(events, filter = 'all') {
    const source = Array.isArray(events) ? events : [];
    const selected = COMMAND_CHRONICLE_FILTERS.includes(filter) ? filter : 'all';
    return source.flatMap((row,index) => {
        if (!row || typeof row.title!=='string' || !row.title.trim()) return [];
        const group = commandChronicleGroup(row.category);
        if (selected !== 'all' && selected !== group) return [];
        const summary = typeof row.summary==='string' ? row.summary.trim() : '';
        const title = row.title.trim();
        return [{ id:row.id ?? index, title, detail:summary!==title?summary:'', group,
            time:commandChronicleTime(row.occurredAtMs), important:row.severity==='warning'||row.severity==='error' }];
    });
}
