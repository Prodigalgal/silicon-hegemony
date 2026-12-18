// Offline test scene. Give the driver a destination or an initial rest
// stop. The crew and the replacement are advanced by the simulation.
export async function createShift({ name, sim, state, i, era, R, m, W, H }) {
    const { orderChariotCrew } = await import('/core/game/battlefield/simulation/chariotRelief.js');
    const { describeEquipmentCrew } = await import('/core/game/battlefield/simulation/equipmentCrew.js');
    const { groundLongitudinalSpeed, groundSpeedToPlane, integrateGroundDrive, getGroundDriveProfile }
        = await import('/core/game/battlefield/simulation/groundVehicleMotion.js');
    const { getEraRoleSpec } = await import('/core/game/eraCatalog.js');
    const drive = getGroundDriveProfile(R.CHARIOT, era, getEraRoleSpec(R.CHARIOT, era));
    const crew = sim.equipmentCrews.get(i);
    const [old, other] = crew.members;
    const change = name.startsWith('relief');
    let sub, parked = false, recalled = false, issued = false;
    if (change) {
        sub = sim.spawnUnit({ role: R.ARCHER, eraIndex: era, factionId: 'blue', x: 0.5 - 0.54 * m / W,
            y: 0.5 - 6.15 * m / H, exactPosition: true });
        sim.yaw[sub] = sim.prevYaw[sub] = 0;
        sim.fatigue[old.index] = 0.93;
        sim.lastThreatAge[i] = 12;
    } else {
        [sim.vx[i], sim.vy[i]] = groundSpeedToPlane(3.6, 0);
    }
    sim._syncSiteSpatialCache(state);
    const seen = new Set();
    function send(mode) {
        const result = orderChariotCrew(sim, state, 'blue', sim.unitUid[i], mode);
        if (!result.ok) throw new Error(result.error);
    }
    return {
        crew,
        marks: change ? [27, 91, 232, 394] : [12, 84, 213, 394],
        before(t) {
            if (!change && !issued && t >= 0.55) { send('park'); issued = true; }
            if (crew.parked) parked = true;
            if (parked && !recalled && t >= 7.45) { send('resume'); recalled = true; }
            sim._rebuildSpatialHash();
        },
        after(dt) {
            let speed = groundLongitudinalSpeed(sim.vx[i], sim.vy[i], sim.yaw[i]);
            const ready = crew.members.every(m => m?.phase === 'seated') && !crew.deckOrder;
            if (change && crew.members[1]?.uid !== other.uid) throw new Error('Wrong replacement');
            if (ready) {
                const target = change && crew.members[0].index === old.index ? 0 : 3.6;
                const [vx, vy] = groundSpeedToPlane(target, 0);
                const next = integrateGroundDrive({ x: sim.x[i], y: sim.y[i], yaw: 0, speed, vx, vy, dt, drive });
                speed = next.speed;
                sim.x[i] = next.x;
                sim.y[i] = next.y;
                [sim.vx[i], sim.vy[i]] = groundSpeedToPlane(speed, 0);
            }
            return speed;
        },
        label() {
            const { deckStatus, stations } = describeEquipmentCrew(sim, i);
            seen.add(deckStatus);
            for (const station of stations) seen.add(station.phase);
            return ({ braking: '减速停车', parked: '空车停放', leaving: '扶栏下车', incoming: '疲劳换班 · 等候替班者',
                waiting: '等待替班', blocked: '车尾受阻' })[deckStatus] ??
                (stations.some(s => !s.ready) ? '召集乘员' : change && crew.members[0].index === sub ? '换班完成' : '满员就位');
        },
        rows() {
            const { stations } = describeEquipmentCrew(sim, i);
            const labels = { approach: '接近车尾', seated: '已就位', vacant: '空缺', mounting: '登车中',
                dismounting: '下车中', clearing: '让开踏板', stowing: '收好装备', unpacking: '取回装备' };
            return stations.map(s => (s.uid ? '#' + s.uid + '  ' : '') + labels[s.phase]);
        },
        verify() {
            const required = ['dismounting', 'unpacking', 'clearing', 'mounting', 'stowing', change ? 'incoming' : 'parked'];
            if (!required.every(p => seen.has(p)) || !crew.members.every(m => m?.phase === 'seated')
                || (change && crew.members[0].index !== sub) || (!change && !recalled)) {
                throw new Error('Incomplete shift: ' + JSON.stringify([...seen]));
            }
            return [...seen];
        },
    };
}
