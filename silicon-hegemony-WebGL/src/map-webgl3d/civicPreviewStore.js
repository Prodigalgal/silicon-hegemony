// Read-only UI projection. Coordinates and the quote key stay in the map runtime.
const listeners=new Set();
let current=null, signature='';
export const getCivicPreview=()=>current;
export const getEmptyCivicPreview=()=>null;
export function subscribeCivicPreview(fn) {
    listeners.add(fn);
    return ()=>listeners.delete(fn);
}
export function publishCivicPreview(preview) {
    const row=preview?{
        toolKey:preview.toolKey,type:preview.type,valid:preview.valid,reason:preview.reason,cost:preview.cost,
        count:preview.count,requested:preview.requested,materialsRequired:preview.materialsRequired,
    }:null;
    const next=JSON.stringify(row);
    if(next===signature) return;
    signature=next; current=row;
    for(const fn of listeners)fn();
}
const reasons={
    own_land:['只允许投放在玩家自己的陆地','Only player-owned land is eligible'],
    bounds:['落点超出地图范围','Point outside the map'],
    terrain:['这里不是可通行地面','No passable ground here'],
    clearance:['须避开建筑并留出安全间距','Keep clear of buildings and leave room between units'],
    occupied:['落点被建筑占用','The point is occupied by a building'],
    no_space:['周围没有合适的空位','No suitable space nearby'],
    count:['投放数量超过范围','Quantity is outside the allowed range'],
    role:['此单位不允许计费投放','This role is not eligible for paid placement'],
    money:['国库不足','Not enough treasury funds'],
    materials:['建造材料不足','Not enough construction material'],
    research:['研发或时代未解锁','Requires an era or research unlock'],
    road_factory:['请选择己方符合条件的车辆厂','Choose one of your eligible vehicle factories'],
    cooldown:['投放冷却中','Placement is cooling down'],
    capacity:['数量已达上限','Unit capacity limit reached'],
    site_exists:['这里已有同类设施，选一处新址','A matching facility is already here; choose a new site'],
    construction_pending:['这个设施仍在施工','This facility is still being built'],
    stale_quote:['落点条件已变化，请重新查看预览','Placement conditions changed; check the new preview'],
    admission:['当前条件不允许投放','Current conditions do not allow placement'],
};
export const civicPreviewReason=(key,isEn)=>Object.hasOwn(reasons,key) ? reasons[key][isEn?1:0] : null;
