import { useMemo } from 'react';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { pillBtnStyle } from './sandtableButtonStyles.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { buildBarClosed, buildBarToggled } from '@silicon-hegemony/core/store/uiSlice.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { AutonomyGoalsMenu } from '../hud/AutonomyGoalsControls.jsx';

export function BattlefieldCommandBar({ isPaused, humanFactionForBuild, data, language, setSandboxOrderTool, isPaper, sandboxOrderTool, selectedCorpsId, handleSandboxLogistics, setFleetBarOpen, dispatch, buildBarOpen, fleetBarOpen, handleSandboxRetreat, strategicCommand }) {
    const activeRebels = useMemo(() => {
        const facs = data?.factions;
        if (!facs) return 0;
        let count = 0;
        for (const id in facs) {
            if (Object.hasOwn(facs, id)) {
                const f = facs[id];
                if (f && !f.isDefeated && f.isRebelFaction) count += 1;
            }
        }
        return count;
    }, [data?.factions]);
    return (
        <div
            data-testid="pixel-sandbox-command-bar"
            className="sh-mono"
            style={{
                alignItems: 'center',
                background: 'rgba(11, 22, 39, 0.92)',
                border: '1px solid rgba(212, 169, 79, 0.48)',
                borderRadius: 7,
                boxShadow: '0 8px 22px rgba(3, 10, 22, 0.45)',
                color: '#f1ece1',
                display: 'flex',
                fontSize: 11,
                fontWeight: 700,
                gap: 6,
                left: '50%',
                padding: '4px 10px',
                pointerEvents: 'auto',
                position: 'absolute',
                top: isPaused ? 96 : 54,
                transform: 'translateX(-50%)',
                whiteSpace: 'nowrap',
                zIndex: 23,
            }}
        >
            <span style={{ color: '#f0d38a' }}>
                {(() => {
                    const ownTotals = humanFactionForBuild?.id
                        ? data?.battlefieldSummary?.factionTotals?.[humanFactionForBuild.id]
                        : null;
                    if (!ownTotals) {
                        return language === 'en'
                            ? `Units: ${data?.battlefieldSummary?.totalAlive ?? 0}`
                            : `活体: ${data?.battlefieldSummary?.totalAlive ?? 0}`;
                    }
                    return language === 'en'
                        ? `Reg ${ownTotals.regulars ?? 0} · Mil ${ownTotals.militia ?? 0} · Wkr ${ownTotals.worker ?? 0} · Civ ${ownTotals.civilian ?? 0}`
                        : `正规 ${ownTotals.regulars ?? 0} · 民兵 ${ownTotals.militia ?? 0} · 工 ${ownTotals.worker ?? 0} · 民 ${ownTotals.civilian ?? 0}`;
                })()}
            </span>
            {Boolean(humanFactionForBuild) && (() => {
                const stab = Math.round(Number(humanFactionForBuild.stability ?? 82));
                const stabColor = stab < 35 ? '#f87171' : (stab < 60 ? '#fbbf24' : '#86efac');
                return (
                    <>
                        <span
                            data-testid="sandbox-stability-badge"
                            style={{ color: stabColor }}
                            title={language === 'en' ? 'Political stability (low stability sparks rebellions/schisms)' : '国家政治稳定度（过低将诱发军团哗变或地方分裂）'}
                        >
                            {language === 'en' ? `Stab ${stab}%` : `稳 ${stab}%`}
                        </span>
                        {activeRebels > 0 && (
                            <span
                                data-testid="sandbox-rebel-count-badge"
                                style={{ color: '#fb7185' }}
                                title={language === 'en' ? 'Active breakaway rebel factions (inherited parent AI endpoints)' : '当前活跃的叛变/分裂阵营（已自动继承原阵营 AI 指挥端点）'}
                            >
                                {language === 'en' ? `⚡Splinter ${activeRebels}` : `⚡分裂 ${activeRebels}`}
                            </span>
                        )}
                    </>
                );
            })()}
            {(data?.battlefieldSummary?.activeProjectiles ?? 0) > 0 && (
                <span style={{ color: '#fdba74' }}>
                    {language === 'en'
                        ? `Rounds: ${data.battlefieldSummary.activeProjectiles}`
                        : `在途弹药: ${data.battlefieldSummary.activeProjectiles}`}
                </span>
            )}
            {(data?.battlefieldSummary?.activeConvoys ?? 0) > 0 && (
                <span style={{ color: '#7dd3fc' }}>
                    {language === 'en'
                        ? `Logistics: ${data.battlefieldSummary.activeConvoys}`
                        : `在途物流: ${data.battlefieldSummary.activeConvoys}`}
                </span>
            )}
            {(data?.battlefieldSummary?.zombieCount ?? 0) > 0 && (
                <span
                    data-testid="sandbox-zombie-count-badge"
                    style={{ color: '#a3e635', fontWeight: 800 }}
                    title={language === 'en' ? 'Active infected zombies on the battlefield (one hit infects exposed units)' : '战场当前活跃丧尸数量（活体单位被攻击一次即刻感染转化，封闭装甲载具免疫感染）'}
                >
                    {language === 'en'
                        ? `☣ Zombies: ${data.battlefieldSummary.zombieCount}`
                        : `☣ 丧尸: ${data.battlefieldSummary.zombieCount}`}
                </span>
            )}
            {Boolean(humanFactionForBuild) && <AutonomyGoalsMenu factionId={humanFactionForBuild.id} style={pillBtnStyle(isPaper)} />}
            {Boolean(humanFactionForBuild) && !strategicCommand && (
                <>
                    <button
                        data-testid="sandbox-hold-line-btn"
                        type="button"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool(prev => prev === 'hold_line' ? null : 'hold_line');
                        }}
                        style={pillBtnStyle(isPaper)}
                        aria-pressed={sandboxOrderTool === 'hold_line'}
                        title={language === 'en' ? 'Drag to draw a defensive line' : '在地图上拖画防线'}
                    >
                        {sandboxOrderTool === 'hold_line'
                            ? (language === 'en' ? 'Draw line…' : '拖画防线…')
                            : (language === 'en' ? 'Hold line' : '守住防线')}
                    </button>
                    <button
                        data-testid="sandbox-assault-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool((prev) => (prev === 'assault' ? null : 'assault'));
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: sandboxOrderTool === 'assault' ? 'rgba(220, 38, 38, 0.42)' : 'rgba(220, 38, 38, 0.16)',
                            border: sandboxOrderTool === 'assault' ? '1px solid #f87171' : '1px solid rgba(248, 113, 113, 0.48)',
                            color: '#fecaca',
                        }}
                        title={language === 'en' ? 'Click any land coordinate to rally a Captain & combined-arms corps to assault' : '点击任意陆地坐标，由军团长举旗集结步坦炮混编部队绕山突击'}
                        type="button"
                    >
                        {sandboxOrderTool === 'assault'
                            ? (language === 'en' ? 'Click Target...' : '请点击进攻坐标...')
                            : (language === 'en' ? 'Rally Assault' : '集结进攻')}
                    </button>
                    <button
                        data-testid="sandbox-patrol-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool((prev) => (prev === 'patrol' ? null : 'patrol'));
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: sandboxOrderTool === 'patrol' ? 'rgba(16, 185, 129, 0.40)' : 'rgba(16, 185, 129, 0.14)',
                            border: sandboxOrderTool === 'patrol' ? '1px solid #34d399' : '1px solid rgba(52, 211, 153, 0.42)',
                            color: '#a7f3d0',
                        }}
                        title={language === 'en' ? 'Click any pass or flank to assign a patrol corps' : '点击山口或侧翼部署区域巡逻警戒团'}
                        type="button"
                    >
                        {sandboxOrderTool === 'patrol'
                            ? (language === 'en' ? 'Click Sector...' : '点选巡逻区...')
                            : (language === 'en' ? 'Patrol' : '区域巡逻')}
                    </button>
                    <button
                        data-testid="sandbox-found-city-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool((prev) => (prev === 'found_city' ? null : 'found_city'));
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: sandboxOrderTool === 'found_city' ? 'rgba(245, 158, 11, 0.40)' : 'rgba(245, 158, 11, 0.14)',
                            border: sandboxOrderTool === 'found_city' ? '1px solid #fbbf24' : '1px solid rgba(251, 191, 36, 0.42)',
                            color: '#fde68a',
                        }}
                        title={language === 'en' ? 'Click passable unclaimed wilderness to send pioneers to found a new Main City ($360)' : '点击合法无主荒野，派工兵绕山建立 ★ 主城（$360）'}
                        type="button"
                    >
                        {sandboxOrderTool === 'found_city'
                            ? (language === 'en' ? 'Click Wilderness...' : '点选荒野坐标...')
                            : (language === 'en' ? 'Found City' : '工兵拓主城')}
                    </button>
                    <button
                        data-testid="sandbox-logistics-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            if (selectedCorpsId !== null) {
                                handleSandboxLogistics({ corpsId: selectedCorpsId, mode: 'auto', cargoScale: 1.4 });
                            } else {
                                setSandboxOrderTool((prev) => (prev === 'logistics' ? null : 'logistics'));
                            }
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: sandboxOrderTool === 'logistics' ? 'rgba(56, 189, 248, 0.40)' : 'rgba(56, 189, 248, 0.14)',
                            border: sandboxOrderTool === 'logistics' ? '1px solid #38bdf8' : '1px solid rgba(56, 189, 248, 0.42)',
                            color: '#e0f2fe',
                        }}
                        title={language === 'en' ? 'Dispatch road/rail/air ammo supply convoy to frontline or selected corps' : '向前线坐标或已选军团派遣公路/铁路/空运弹药补给'}
                        type="button"
                    >
                        {sandboxOrderTool === 'logistics'
                            ? (language === 'en' ? 'Click Front...' : '点选补给点...')
                            : (language === 'en' ? 'Supply' : '三栖补弹')}
                    </button>
                    <button
                        data-testid="sandbox-road-troops-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool((prev) => (prev === 'road_troops' ? null : 'road_troops'));
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: sandboxOrderTool === 'road_troops' ? 'rgba(14, 165, 233, 0.38)' : 'rgba(14, 165, 233, 0.16)',
                            border: sandboxOrderTool === 'road_troops' ? '1px solid #7dd3fc' : '1px solid rgba(125, 211, 252, 0.40)',
                            color: '#bae6fd',
                        }}
                        title={language === 'en' ? 'Click a destination to carry nearby infantry overland. Requires a motor pool and an idle road vehicle.'
                            : '点选陆路目的地，停车场附近的闲置步兵集合登车。需要已完工停车场和空闲公路载具。'}
                        type="button"
                    >
                        {sandboxOrderTool === 'road_troops'
                            ? (language === 'en' ? 'Click Destination…' : '点选调兵目的地…')
                            : (language === 'en' ? 'Troop Transport' : '陆路运兵')}
                    </button>
                    {getFactionEraIndex(humanFactionForBuild, 3) >= 3 && (
                        <button
                            data-testid="sandbox-airdrop-btn"
                            onClick={() => {
                                tacticalAudio.playClick();
                                setSandboxOrderTool((prev) => (prev === 'airdrop' ? null : 'airdrop'));
                            }}
                            style={{
                                ...pillBtnStyle(isPaper),
                                height: 22,
                                lineHeight: '20px',
                                background: sandboxOrderTool === 'airdrop' ? 'rgba(168, 85, 247, 0.42)' : 'rgba(168, 85, 247, 0.16)',
                                border: sandboxOrderTool === 'airdrop' ? '1px solid #c084fc' : '1px solid rgba(192, 132, 252, 0.48)',
                                color: '#f3e8ff',
                            }}
                            title={language === 'en'
                                ? 'Click target land: soldiers board at airbase, fly & parachute drop (orbiting until empty; shot down = all onboard KIA!)'
                                : '点击着陆目标：士兵赴机场集合登机并空投突击（抵近提前投放、未投完转圈巡航投完；中途坠毁则全员阵亡！）'}
                            type="button"
                        >
                            {sandboxOrderTool === 'airdrop'
                                ? (language === 'en' ? 'Click Drop Zone...' : '点选空降区...')
                                : (language === 'en' ? 'Airdrop' : '空降突击')}
                        </button>
                    )}
                    <button
                        data-testid="sandbox-build-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool(null);
                            setFleetBarOpen(false);
                            dispatch(buildBarToggled());
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: buildBarOpen ? 'rgba(16, 185, 129, 0.40)' : 'rgba(16, 185, 129, 0.14)',
                            border: buildBarOpen ? '1px solid #34d399' : '1px solid rgba(52, 211, 153, 0.42)',
                            color: '#a7f3d0',
                        }}
                        title={language === 'en' ? 'Order warehouses, farmsteads, barracks & factories (Workers haul materials & build)' : '规划农庄、粮仓、建材仓库、弹药库、油料库、征兵营与工厂（工人自动搬料修建）'}
                        type="button"
                    >
                        {language === 'en' ? 'Build' : '建造建筑'}
                    </button>
                    <button
                        data-testid="sandbox-fleet-btn"
                        onClick={() => {
                            tacticalAudio.playClick();
                            setSandboxOrderTool(null);
                            if (!fleetBarOpen && buildBarOpen) {
                                dispatch(buildBarClosed());
                            }
                            setFleetBarOpen((prev) => !prev);
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: fleetBarOpen ? 'rgba(56, 189, 248, 0.40)' : 'rgba(56, 189, 248, 0.14)',
                            border: fleetBarOpen ? '1px solid #38bdf8' : '1px solid rgba(56, 189, 248, 0.42)',
                            color: '#bae6fd',
                        }}
                        title={language === 'en' ? 'Build & manage physical transport fleet (carts/trucks, trains, ferries & cargo planes)' : '建造并管理实体交通工具（马车/卡车、铁路专列、跨岛渡船、重型运输机）'}
                        type="button"
                    >
                        {(() => {
                            const hf = humanFactionForBuild?.id
                                ? data?.battlefieldSummary?.transportFleet?.[humanFactionForBuild.id]
                                : null;
                            const totalOwned = hf
                                ? ((hf.road?.total || 0) + (hf.rail?.total || 0) + (hf.sea?.total || 0) + (hf.air?.total || 0))
                                : 0;
                            return language === 'en' ? `Fleet (${totalOwned})` : `车船机队 (${totalOwned})`;
                        })()}
                    </button>
                    <button
                        data-testid="sandbox-zombie-outbreak-btn"
                        onClick={async () => {
                            tacticalAudio.playClick();
                            const actorId = humanFactionForBuild?.id;
                            if (!actorId) return;
                            await dispatch(submitPlayerOperations({
                                factionId: actorId,
                                actions: [{ type: ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK }],
                            }));
                        }}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 22,
                            lineHeight: '20px',
                            background: (data?.battlefieldSummary?.zombieCount ?? 0) > 0 ? 'rgba(132, 204, 22, 0.36)' : 'rgba(132, 204, 22, 0.14)',
                            border: (data?.battlefieldSummary?.zombieCount ?? 0) > 0 ? '1px solid #a3e635' : '1px solid rgba(163, 230, 53, 0.45)',
                            color: '#d9f99d',
                        }}
                        title={language === 'en'
                            ? 'Trigger a zombie outbreak. Any exposed unit attacked once turns into a zombie immediately. Armored vehicles resist infection.'
                            : '触发丧尸事件：活体单位只要被丧尸攻击一次就会立即感染转化！封闭装甲载具免疫感染。'}
                        type="button"
                    >
                        {language === 'en' ? '☣ Zombie' : '☣ 丧尸事件'}
                    </button>
                    {selectedCorpsId !== null && (
                        <button
                            data-testid="sandbox-retreat-btn"
                            onClick={() => handleSandboxRetreat(selectedCorpsId)}
                            style={{
                                ...pillBtnStyle(isPaper),
                                height: 22,
                                lineHeight: '20px',
                                background: 'rgba(245, 158, 11, 0.24)',
                                border: '1px solid rgba(251, 191, 36, 0.6)',
                                color: '#fde68a',
                            }}
                            type="button"
                        >
                            {language === 'en' ? `Retreat #${selectedCorpsId}` : `回撤第${selectedCorpsId}团`}
                        </button>
                    )}
                </>
            )}
        </div>
    );
}
