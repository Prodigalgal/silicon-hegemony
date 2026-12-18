const statuses = new Set(['active','withdrawn','expired']);
const time = value => Number.isFinite(value) && value >= 0;

export function civicTradeTimeline(policy,viewerId,peerId) {
    if (!policy || !viewerId || !peerId || viewerId===peerId) return [];
    const inPair = row => (row.issuerFactionId===viewerId && row.targetFactionId===peerId)
        || (row.issuerFactionId===peerId && row.targetFactionId===viewerId);
    const seen=new Set();
    const rows=[];
    for(const row of [policy.selfPolicy,policy.peerPolicy,...(policy.history??[])]) {
        if(!row || typeof row.id!=='string' || !row.id || !inPair(row) || !statuses.has(row.status)
            || !time(row.startedAtMs) || !time(row.intendedEndAtMs) || row.intendedEndAtMs < row.startedAtMs
            || (row.status!=='active' && (!time(row.endedAtMs) || row.endedAtMs<row.startedAtMs))
            || (row.status==='active' && row.endedAtMs!=null) || seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
    }
    return rows.sort((a,b)=>(b.endedAtMs??b.startedAtMs)-(a.endedAtMs??a.startedAtMs)
        || b.startedAtMs-a.startedAtMs || b.id.localeCompare(a.id));
}
export function civicTradeClock(milliseconds) {
    const n=Math.floor(milliseconds/1000);
    return [Math.floor(n/60),n%60].map(v=>String(v).padStart(2,'0')).join(':');
}
