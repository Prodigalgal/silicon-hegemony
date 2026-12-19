/**
 * @file SandboxToolbar.jsx
 * @description AI 沙盒与上帝模式万能工具栏：支持 9 种军队编制、9 类战略设施（含宣传塔与铁路）、8 大现代物资+财政/人口/民心、主权划转与 10 套全球剧本即时干预。
 */
import React, { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
    Box,
    Button,
    Chip,
    FormControl,
    IconButton,
    MenuItem,
    Paper,
    Select,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
    useMediaQuery,
} from '@mui/material';
import AddCircleIcon from '@mui/icons-material/AddCircle';
import AnchorIcon from '@mui/icons-material/Anchor';
import AttachMoneyIcon from '@mui/icons-material/AttachMoney';
import BoltIcon from '@mui/icons-material/Bolt';
import BuildIcon from '@mui/icons-material/Build';
import CellTowerIcon from '@mui/icons-material/CellTower';
import CloseIcon from '@mui/icons-material/Close';
import ConnectingAirportsIcon from '@mui/icons-material/ConnectingAirports';
import DirectionsBoatIcon from '@mui/icons-material/DirectionsBoat';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import DomainIcon from '@mui/icons-material/Domain';
import EngineeringIcon from '@mui/icons-material/Engineering';
import FactoryIcon from '@mui/icons-material/Factory';
import FlightIcon from '@mui/icons-material/Flight';
import FlightTakeoffIcon from '@mui/icons-material/FlightTakeoff';
import FortIcon from '@mui/icons-material/Fort';
import GpsFixedIcon from '@mui/icons-material/GpsFixed';
import GroupsIcon from '@mui/icons-material/Groups';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import LocalShippingIcon from '@mui/icons-material/LocalShipping';
import MemoryIcon from '@mui/icons-material/Memory';
import TerrainIcon from '@mui/icons-material/Terrain';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import MoodIcon from '@mui/icons-material/Mood';
import PublicIcon from '@mui/icons-material/Public';
import RadarIcon from '@mui/icons-material/Radar';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import SecurityIcon from '@mui/icons-material/Security';
import ShieldIcon from '@mui/icons-material/Shield';
import TrackChangesIcon from '@mui/icons-material/TrackChanges';
import VisibilityIcon from '@mui/icons-material/Visibility';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { useI18n } from '../i18n/I18nContext.jsx';
import { listCrisisProfiles } from '@silicon-hegemony/core/game/crisisCatalog.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '@silicon-hegemony/core/game/economyResourceCatalog.js';
import { BATTLEFIELD_ROLES, ROLE_SPEC_BY_CODE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ERA_ORDER, getEraDefinition, getEraRoleSpec, getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { BUILDABLE_SITE_COST_MAP, SITE_KIND_LABELS, WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import {
    SANDBOX_INJECTION_KINDS,
    SANDBOX_RESOURCE_TYPES,
    SANDBOX_TARGET_MODES,
} from '@silicon-hegemony/core/engine/realtime/realtimeSandboxGodMode.js';
import { SANDBOX_WORLD_ACTIONS } from '@silicon-hegemony/core/engine/realtime/realtimeSandboxWorldEditor.js';
import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { CIVIC_ROAD_TOOL, CIVIC_SITE_TYPES, CIVIC_SPREADS_METRES, CIVIC_UNIT_PRICE } from '@silicon-hegemony/core/engine/realtime/civilSandboxPlacement.js';
import { applySandboxInjection } from '@silicon-hegemony/core/store/gameSlice.js';
import { sandboxToolChanged, selectSandboxTool, showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import KbdHint from './ui/KbdHint.jsx';
import { tacticalAudio } from '../services/tacticalAudio.js';
import { civicPreviewReason,getCivicPreview,getEmptyCivicPreview,subscribeCivicPreview } from '../map-webgl3d/civicPreviewStore.js';

const SANDBOX_COUNTS = Object.freeze([1, 2, 3, 5, 10]);

const ARMY_TOOLS = Object.freeze([
    { key: 'army:infantry', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: UNIT_ENTITY_TYPES.INFANTRY, icon: ShieldIcon, labelZh: '步兵师', labelEn: 'Infantry Div' },
    { key: 'army:tank', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.TANK, icon: MilitaryTechIcon, labelZh: '装甲师', labelEn: 'Armored Div' },
    { key: 'army:armored_car', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.ARMORED_CAR, icon: GpsFixedIcon, labelZh: '重炮机械旅', labelEn: 'Artillery Brig' },
    { key: 'army:militia', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: UNIT_ENTITY_TYPES.MILITIA, icon: SecurityIcon, labelZh: '地方守备旅', labelEn: 'Garrison Brig' },
    { key: 'army:engineer', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: UNIT_ENTITY_TYPES.ENGINEER, icon: EngineeringIcon, labelZh: '工程防空旅', labelEn: 'Air Defense Brig' },
    { key: 'army:missile', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER, icon: RocketLaunchIcon, labelZh: '战略火箭旅', labelEn: 'Missile Brig' },
    { key: 'army:recon', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: UNIT_ENTITY_TYPES.RECON, icon: VisibilityIcon, labelZh: '侦察联队', labelEn: 'Recon Wing' },
    { key: 'army:supply_truck', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, icon: LocalShippingIcon, labelZh: '后勤纵队', labelEn: 'Logistics Corps' },
    { key: 'army:drone', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.DRONE, icon: RadarIcon, labelZh: '无人机集群', labelEn: 'Drone Swarm' },
    { key: 'army:fighter_aircraft', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT, icon: FlightIcon, labelZh: '制空战机联队', labelEn: 'Fighter Wing' },
    { key: 'army:bomber_aircraft', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT, icon: FlightTakeoffIcon, labelZh: '攻击轰炸联队', labelEn: 'Strike Wing' },
    { key: 'army:warship', kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType: VEHICLE_ENTITY_TYPES.WARSHIP, icon: DirectionsBoatIcon, labelZh: '海军特混舰队', labelEn: 'Naval Fleet' },
]);

const BUILDING_TOOLS = Object.freeze([
    { key: 'bldg:military_factory', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.MILITARY_FACTORY, icon: FactoryIcon, labelZh: '兵工厂', labelEn: 'Mil. Factory' },
    { key: 'bldg:civilian_factory', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY, icon: DomainIcon, labelZh: '民工厂', labelEn: 'Civ. Factory' },
    { key: 'bldg:supply_depot', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.SUPPLY_DEPOT, icon: LocalShippingIcon, labelZh: '补给枢纽', labelEn: 'Supply Depot' },
    { key: 'bldg:fortification', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.FORTIFICATION, icon: FortIcon, labelZh: '永备工事', labelEn: 'Fortification' },
    { key: 'bldg:air_defense_site', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE, icon: RadarIcon, labelZh: '防空网', labelEn: 'Air Defense' },
    { key: 'bldg:missile_silo', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.MISSILE_SILO, icon: RocketLaunchIcon, labelZh: '导弹阵地', labelEn: 'Missile Silo' },
    { key: 'bldg:airbase', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.AIRBASE, icon: ConnectingAirportsIcon, labelZh: '空军基地', labelEn: 'Airbase' },
    { key: 'bldg:naval_base', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.NAVAL_BASE, icon: AnchorIcon, labelZh: '军港', labelEn: 'Naval Base' },
    { key: 'bldg:server_node', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.SERVER_NODE, icon: MemoryIcon, labelZh: '算力节点', labelEn: 'Server Node' },
    { key: 'bldg:propaganda_tower', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: BUILDING_ENTITY_TYPES.PROPAGANDA_TOWER, icon: CellTowerIcon, labelKey: 'sandbox.propagandaTowerLabel' },
    { key: 'bldg:rail', kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType: 'rail', icon: DirectionsCarIcon, labelKey: 'sandbox.railLabel' },
]);

const RESOURCE_TOOLS = Object.freeze([
    { key: 'res:all_supplies', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: SANDBOX_RESOURCE_TYPES.ALL_SUPPLIES, icon: Inventory2Icon, labelKey: 'sandbox.resource.all_supplies' },
    { key: 'res:food', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.FOOD, icon: Inventory2Icon, labelKey: 'sandbox.resource.food' },
    { key: 'res:power', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.POWER, icon: BoltIcon, labelKey: 'sandbox.resource.power' },
    { key: 'res:fuel', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.FUEL, icon: LocalShippingIcon, labelKey: 'sandbox.resource.fuel' },
    { key: 'res:industrial_materials', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.INDUSTRIAL_MATERIALS, icon: FactoryIcon, labelKey: 'sandbox.resource.industrial_materials' },
    ...AMMUNITION_RESOURCE_TYPES.map(resourceType => ({
        key: 'res:' + resourceType, kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType,
        icon: GpsFixedIcon, labelKey: 'sandbox.resource.' + resourceType,
    })),
    { key: 'res:medicine', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.MEDICINE, icon: ShieldIcon, labelKey: 'sandbox.resource.medicine' },
    { key: 'res:chips', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.CHIPS, icon: MemoryIcon, labelKey: 'sandbox.resource.chips' },
    { key: 'res:compute', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: RESOURCE_TYPES.COMPUTE, icon: MemoryIcon, labelKey: 'sandbox.resource.compute' },
    { key: 'res:money', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: SANDBOX_RESOURCE_TYPES.MONEY, icon: AttachMoneyIcon, labelKey: 'sandbox.resource.money' },
    { key: 'res:computing_power', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: SANDBOX_RESOURCE_TYPES.COMPUTING_POWER, icon: MemoryIcon, labelKey: 'sandbox.resource.computing_power' },
    { key: 'res:satisfaction', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: SANDBOX_RESOURCE_TYPES.SATISFACTION, icon: MoodIcon, labelKey: 'sandbox.resource.satisfaction' },
    { key: 'res:population', kind: SANDBOX_INJECTION_KINDS.RESOURCE, resourceType: SANDBOX_RESOURCE_TYPES.POPULATION, icon: GroupsIcon, labelKey: 'sandbox.resource.population' },
]);

const PIXEL_ARMY_TOOLS = ROLE_SPEC_BY_CODE.map(({ code, zh, en }) => ({
    key: `unit:${code}`, kind: SANDBOX_INJECTION_KINDS.FORMATION, unitRole: code, icon: MilitaryTechIcon, labelZh: zh, labelEn: en,
}));
const CIVIC_ROAD_MAP_TOOL = Object.freeze({
    key: 'civic:road_factory', kind: SANDBOX_INJECTION_KINDS.WORLD_EDIT, action: CIVIC_ROAD_TOOL, target: 'site',
    icon: LocalShippingIcon, labelZh: '订购民用货车', labelEn: 'Order civilian truck',
});
const ADVANCED_FORMATION_TOOLS = [
    [VEHICLE_ENTITY_TYPES.DESTROYER, '驱逐舰', 'Destroyer'], [VEHICLE_ENTITY_TYPES.SUBMARINE, '潜艇', 'Submarine'],
    [VEHICLE_ENTITY_TYPES.ANTI_SUBMARINE_SHIP, '反潜舰', 'ASW ship'], [VEHICLE_ENTITY_TYPES.STRATEGIC_SHIP, '战略舰', 'Strategic ship'],
    [VEHICLE_ENTITY_TYPES.CARRIER, '航母', 'Carrier'], [VEHICLE_ENTITY_TYPES.HELICOPTER, '直升机', 'Helicopter'],
    [VEHICLE_ENTITY_TYPES.CARRIER_FIGHTER, '舰载战斗机', 'Carrier fighter'],
    [VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER, '导弹发射车', 'Missile launcher'],
].map(([entityType, labelZh, labelEn]) => ({
    key: `formation:${entityType}`, kind: SANDBOX_INJECTION_KINDS.FORMATION, entityType, labelZh, labelEn,
    icon: [VEHICLE_ENTITY_TYPES.HELICOPTER, VEHICLE_ENTITY_TYPES.CARRIER_FIGHTER].includes(entityType)
        ? FlightIcon : (entityType === VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER ? RocketLaunchIcon : DirectionsBoatIcon),
}));
const PIXEL_BUILDING_TOOLS = [WORLD_SITE_KINDS.CITY, ...Object.keys(BUILDABLE_SITE_COST_MAP)].map((buildingType) => ({
    key: `site:${buildingType}`, kind: SANDBOX_INJECTION_KINDS.BUILDING, buildingType, icon: DomainIcon,
    labelZh: SITE_KIND_LABELS[buildingType]?.zh ?? buildingType, labelEn: SITE_KIND_LABELS[buildingType]?.en ?? buildingType,
}));
const A = SANDBOX_WORLD_ACTIONS;
const WORLD_EDIT_TOOLS = [
    [A.RESTORE_UNIT, 'unit', '恢复单位', 'Restore unit', SecurityIcon],
    [A.REMOVE_UNIT, 'unit', '移除单位', 'Remove unit', CloseIcon],
    [A.MOVE_UNIT, 'unit_then_point', '移动单位', 'Move unit', TrackChangesIcon],
    [A.TRANSFER_UNIT, 'unit', '转属单位', 'Transfer unit', MilitaryTechIcon],
    [A.RESTORE_SITE, 'site', '修复设施', 'Repair site', BuildIcon],
    [A.REMOVE_SITE, 'site', '拆除设施', 'Remove site', CloseIcon],
    [A.TRANSFER_SITE, 'site', '转属设施', 'Transfer site', DomainIcon],
    [A.RELEASE_REGION, 'region', '恢复自然边界', 'Restore natural borders', PublicIcon],
].map(([action, target, labelZh, labelEn, icon]) => ({
    key: `edit:${action}`, kind: SANDBOX_INJECTION_KINDS.WORLD_EDIT, action, target, labelZh, labelEn, icon,
}));
const TERRAIN_TOOLS = [
    ['plains', '铺设平地', 'Paint plains'], ['forest', '种植树林', 'Paint forest'], ['mountain', '隆起山地', 'Raise mountains'],
    ['water', '铺设水域', 'Paint water'], ['restore', '恢复地形', 'Restore terrain'],
].map(([terrainKind, labelZh, labelEn]) => ({
    key: `terrain:${terrainKind}`, kind: SANDBOX_INJECTION_KINDS.WORLD_EDIT, action: A.PAINT_TERRAIN,
    terrainKind, target: 'point', labelZh, labelEn, icon: TerrainIcon,
}));

const ALL_TOOL_MAP = Object.fromEntries(
    [...ARMY_TOOLS, ...BUILDING_TOOLS, ...RESOURCE_TOOLS, ...PIXEL_ARMY_TOOLS, ...ADVANCED_FORMATION_TOOLS,
        ...PIXEL_BUILDING_TOOLS, ...WORLD_EDIT_TOOLS, ...TERRAIN_TOOLS, CIVIC_ROAD_MAP_TOOL].map((item) => [item.key, item]),
);

const OWNER_TOOL_KEY = 'world:territory_owner';

function SandboxToolbar({ expanded, onToggleExpanded } = {}) {
    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const sandboxTool = useSelector(selectSandboxTool);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const selectedTerritoryName = useSelector(
        (state) => (selectedTerritoryId ? (state.game.game?.territories?.[selectedTerritoryId]?.name || selectedTerritoryId) : null),
    );
    const factionsMap = useSelector((state) => state.game.game?.factions);
    const pixelSandbox = useSelector((state) => Boolean(state.game.game?.pixelSandboxEnabled));
    const hasZombies = useSelector((state) => (state.game.game?.battlefieldSummary?.zombieCount ?? 0) > 0);
    const activeCrisis = useSelector((state) => state.game.game?.activeCrisis ?? null);

    const factionList = useMemo(
        () => Object.values(factionsMap || {}).filter((f) => f && f.id),
        [factionsMap],
    );
    const crisisProfiles = useMemo(() => listCrisisProfiles(), []);

    const [activeTab, setActiveTab] = useState('army');
    const [count, setCount] = useState(1);
    const [placementMode, setPlacementMode] = useState('creative');
    const [touchSettingsKey,setTouchSettingsKey]=useState(null);
    const narrowMap=useMediaQuery('(max-width: 650px)',{noSsr:true});
    const [spreadMetres,setSpreadMetres]=useState(8);
    const [targetFactionId, setTargetFactionId] = useState(SANDBOX_TARGET_MODES.AUTO);
    const [continuous, setContinuous] = useState(false);
    const [eraChoice, setEraChoice] = useState('');
    const [radius, setRadius] = useState(3);
    const [resourceMode, setResourceMode] = useState('default');
    const [amount, setAmount] = useState('');
    const isEn = language === 'en';
    const mapQuote = useSyncExternalStore(subscribeCivicPreview,getCivicPreview,getEmptyCivicPreview);

    const resolveToolLabel = useCallback((tool) => {
        if (!tool) return '';
        if (tool.labelKey) return t(tool.labelKey);
        if (Number.isInteger(tool.unitRole) && tool.unitRole !== BATTLEFIELD_ROLES.ZOMBIE) {
            const owner = factionsMap?.[targetFactionId] ?? factionList.find((faction) => faction.isHuman);
            const eraIndex = eraChoice === '' ? getFactionEraIndex(owner) : Number(eraChoice);
            const spec = getEraRoleSpec(tool.unitRole, eraIndex);
            return isEn ? spec.en : spec.zh;
        }
        return language === 'en' ? (tool.labelEn || tool.labelZh) : tool.labelZh;
    }, [eraChoice, factionList, factionsMap, isEn, language, t, targetFactionId]);

    const resolveTargetFactionLabel = useCallback((fid) => {
        if (fid === SANDBOX_TARGET_MODES.NEUTRAL) return t('sandbox.neutralOwner');
        if (!fid || fid === SANDBOX_TARGET_MODES.AUTO) return t('sandbox.autoOwner');
        return factionsMap?.[fid]?.name || fid;
    }, [factionsMap, t]);

    const armedToolKey = sandboxTool?.toolKey
        ?? (sandboxTool?.kind === SANDBOX_INJECTION_KINDS.TERRITORY_OWNER ? OWNER_TOOL_KEY : null)
        ?? (sandboxTool?.entityType ? `army:${sandboxTool.entityType}` : null);
    const isExpanded = Boolean(armedToolKey || (expanded ?? !onToggleExpanded));
    const armedCivic=narrowMap && Boolean(armedToolKey) && sandboxTool?.placementMode==='challenge' &&
        (sandboxTool.action===CIVIC_ROAD_TOOL || Object.hasOwn(CIVIC_UNIT_PRICE,sandboxTool.unitRole)
            || CIVIC_SITE_TYPES.includes(sandboxTool.buildingType));

    const buildToolPayload = useCallback((toolKey, overrides = {}) => {
        const nextCount = overrides.count ?? count;
        const nextTargetFactionId = overrides.targetFactionId ?? targetFactionId;
        const nextContinuous = overrides.continuous ?? continuous;

        if (toolKey === OWNER_TOOL_KEY) {
            return {
                toolKey: OWNER_TOOL_KEY,
                kind: SANDBOX_INJECTION_KINDS.TERRITORY_OWNER,
                targetFactionId: nextTargetFactionId,
                count: 1,
                continuous: nextContinuous,
                label: t('sandbox.setOwnerTool'),
            };
        }
        const tool = ALL_TOOL_MAP[toolKey];
        if (!tool) return null;
        return {
            toolKey: tool.key,
            placementMode,
            ...(placementMode === 'challenge' ? { spreadMetres:overrides.spreadMetres??spreadMetres } : {}),
            kind: tool.kind,
            entityType: tool.entityType,
            buildingType: tool.buildingType,
            resourceType: tool.resourceType,
            unitRole: tool.unitRole,
            action: tool.action,
            target: tool.target,
            terrainKind: tool.terrainKind,
            eraIndex: (overrides.eraChoice ?? eraChoice) === '' ? undefined : Number(overrides.eraChoice ?? eraChoice),
            radius: overrides.radius ?? radius,
            resourceEditMode: overrides.resourceMode ?? resourceMode,
            amount: overrides.amount ?? amount,
            count: nextCount,
            targetFactionId: nextTargetFactionId,
            continuous: nextContinuous,
            label: resolveToolLabel(tool),
        };
    }, [amount, continuous, count, eraChoice, placementMode, radius, resourceMode, spreadMetres, resolveToolLabel, t, targetFactionId]);

    const refreshArmedOptions = (overrides) => {
        if (armedToolKey) {
            dispatch(sandboxToolChanged({ ...buildToolPayload(armedToolKey, overrides), unitUid: sandboxTool?.unitUid }));
        }
    };

    const handleArmTool = useCallback((event, nextToolKey) => {
        tacticalAudio.playClick();
        setTouchSettingsKey(null);
        if (!nextToolKey) {
            dispatch(sandboxToolChanged(null));
            return;
        }
        const countForTool = ALL_TOOL_MAP[nextToolKey]?.action === CIVIC_ROAD_TOOL ? Math.min(5,count) : count;
        if (countForTool !== count) setCount(countForTool);
        const nextPayload = buildToolPayload(nextToolKey, { count: countForTool });
        dispatch(sandboxToolChanged(nextPayload));
    }, [buildToolPayload, count, dispatch]);

    const handleCountChange = useCallback((_event, nextCount) => {
        if (!nextCount) return;
        tacticalAudio.playClick();
        const normalized = Math.max(1, Math.min(10, Math.floor(Number(nextCount) || 1)));
        setCount(normalized);
        if (armedToolKey) {
            dispatch(sandboxToolChanged(buildToolPayload(armedToolKey, { count: normalized })));
        }
    }, [armedToolKey, buildToolPayload, dispatch]);

    const handleTargetFactionChange = useCallback((event) => {
        const nextFid = event.target.value;
        setTargetFactionId(nextFid);
        if (armedToolKey) {
            dispatch(sandboxToolChanged(buildToolPayload(armedToolKey, { targetFactionId: nextFid })));
        }
    }, [armedToolKey, buildToolPayload, dispatch]);

    const handleToggleContinuous = useCallback(() => {
        tacticalAudio.playClick();
        setContinuous((prev) => {
            const next = !prev;
            if (armedToolKey) {
                dispatch(sandboxToolChanged(buildToolPayload(armedToolKey, { continuous: next })));
            }
            return next;
        });
    }, [armedToolKey, buildToolPayload, dispatch]);

    const handleInjectSelectedTerritory = useCallback(async () => {
        if (!selectedTerritoryId || !armedToolKey) {
            dispatch(showSnackbar({ message: t('sandbox.selectTerritoryFirst'), severity: 'info' }));
            return;
        }
        const payload = buildToolPayload(armedToolKey);
        if (!payload) return;
        const resultAction = await dispatch(applySandboxInjection({
            ...payload,
            territoryId: selectedTerritoryId,
        }));
        const feedback = resultAction?.payload?.lastSandboxFeedback;
        if (!feedback?.ok) {
            dispatch(showSnackbar({ message: feedback?.summary || feedback?.error || (typeof resultAction.payload === 'string' ? resultAction.payload : t('map3d.orderNotApproved')), severity: 'warning' }));
            return;
        }
        tacticalAudio.playOrder();
        dispatch(showSnackbar({ message: feedback.summary || payload.label, severity: 'success' }));
        if (!continuous) {
            dispatch(sandboxToolChanged(null));
        }
    }, [armedToolKey, buildToolPayload, continuous, dispatch, selectedTerritoryId, t]);

    const handleTriggerCrisis = useCallback(async (crisisType, removeZombies = false) => {
        tacticalAudio.playClick();
        const resultAction = await dispatch(applySandboxInjection({
            kind: SANDBOX_INJECTION_KINDS.CRISIS,
            crisisType,
            removeZombies,
        }));
        const feedback = resultAction?.payload?.lastSandboxFeedback;
        dispatch(showSnackbar({
            message: feedback?.summary || (crisisType === 'CLEAR' ? t('sandbox.clearCrisis') : crisisType),
            severity: feedback?.ok === false ? 'warning' : 'success',
        }));
    }, [dispatch, t]);

    const hint = useMemo(() => {
        if (!armedToolKey) return null;
        if (armedToolKey === OWNER_TOOL_KEY) {
            return t('sandbox.hintOwner', { faction: resolveTargetFactionLabel(targetFactionId) });
        }
        const tool = ALL_TOOL_MAP[armedToolKey];
        if (!tool) return null;
        if (tool.action === CIVIC_ROAD_TOOL) return placementMode === 'challenge'
            ? (isEn ? 'Pick your eligible vehicle factory. Trucks cost funds and materials and must be built.'
                    : '点选己方符合条件的车辆工厂。货车消耗国库和建造材料，须等待完工。')
            : (isEn ? 'Pick your eligible vehicle factory. Creative waives the fee, not materials or construction time.'
                    : '点选己方符合条件的车辆工厂。创造模式免国库费用，材料和工期照常。');
        if (sandboxTool?.unitUid && tool.target === 'unit_then_point') return isEn ? 'Click the destination.' : '已选中单位，点击目的地。';
        if (tool.target === 'unit' || tool.target === 'unit_then_point') return isEn ? `${resolveToolLabel(tool)} · Pick a unit on the map.` : `${resolveToolLabel(tool)} · 点击地图上的单位。`;
        if (tool.target === 'site') return isEn ? `${resolveToolLabel(tool)} · Pick a site on the map.` : `${resolveToolLabel(tool)} · 点击地图上的设施。`;
        if (tool.terrainKind) return isEn ? `${resolveToolLabel(tool)} · Click to apply the brush.` : `${resolveToolLabel(tool)} · 点击应用地形笔刷。`;
        return t('sandbox.hintGeneric', {
            label: resolveToolLabel(tool),
            count,
            faction: resolveTargetFactionLabel(targetFactionId),
        });
    }, [armedToolKey, count, isEn, placementMode, resolveTargetFactionLabel, resolveToolLabel, sandboxTool?.unitUid, t, targetFactionId]);

    if (!isExpanded) {
        return (
            <Paper
                className="game-sandbox-toolbar"
                data-active-tool=""
                data-testid="sandbox-toolbar"
                elevation={0}
                sx={{ px: 0.55, py: 0.35, width: 'fit-content' }}
            >
                <Button
                    size="small"
                    data-testid="sandbox-toolbar-expand-btn"
                    startIcon={<BuildIcon sx={{ fontSize: 15 }} />}
                    endIcon={<KbdHint keys="B" />}
                    onClick={() => {
                        tacticalAudio.playTab();
                        onToggleExpanded?.();
                    }}
                    sx={{
                        color: 'primary.light',
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        px: 0.9,
                        py: 0.35,
                        whiteSpace: 'nowrap',
                    }}
                >
                    {t('hud.deployBtn')}
                </Button>
            </Paper>
        );
    }

    const tabTools = activeTab === 'army'
        ? (pixelSandbox ? [CIVIC_ROAD_MAP_TOOL, ...PIXEL_ARMY_TOOLS, ...ADVANCED_FORMATION_TOOLS] : ARMY_TOOLS)
        : activeTab === 'building'
            ? (pixelSandbox ? PIXEL_BUILDING_TOOLS : BUILDING_TOOLS)
            : activeTab === 'resource'
                ? RESOURCE_TOOLS.filter(tool => !pixelSandbox || tool.resourceType !== SANDBOX_RESOURCE_TYPES.POPULATION)
                : (activeTab === 'edit' ? [...WORLD_EDIT_TOOLS, ...TERRAIN_TOOLS] : []);
    const isRoadSelection = sandboxTool?.action === CIVIC_ROAD_TOOL;
    const activeToolList = placementMode === 'challenge' ? tabTools.filter(tool =>
        Object.hasOwn(CIVIC_UNIT_PRICE,tool.unitRole) || CIVIC_SITE_TYPES.includes(tool.buildingType) || tool.action === CIVIC_ROAD_TOOL) : tabTools;
    const paidAmount = Object.hasOwn(CIVIC_UNIT_PRICE,sandboxTool?.unitRole) ? CIVIC_UNIT_PRICE[sandboxTool.unitRole] * count
        : (sandboxTool?.buildingType && CIVIC_SITE_TYPES.includes(sandboxTool.buildingType)
            ? BUILDABLE_SITE_COST_MAP[sandboxTool.buildingType] : null);
    const quote = placementMode==='challenge' && mapQuote?.toolKey===armedToolKey ? mapQuote : null;
    const quoteMessage = quote ? quote.valid
        ? [
            Number.isFinite(quote.count) && Number.isFinite(quote.requested)
                ? (isEn?'Clear spots: ':'有效落点：') + quote.count+'/'+quote.requested : (isEn?'Eligible placement':'此处可投放'),
            Number.isFinite(quote.cost) ? (isEn?'Charge: ':'扣费：') + quote.cost : null,
            Number.isFinite(quote.materialsRequired) && quote.materialsRequired > 0
                ? (isEn?'Construction materials: ':'施工材料：')+quote.materialsRequired : null,
        ].filter(Boolean).join(' · ')
        : (isEn?'Cannot place: ':'不可投放：')+(civicPreviewReason(quote.reason,isEn)??civicPreviewReason('admission',isEn))
        : null;
    if (armedCivic && touchSettingsKey!==armedToolKey) {
        const label=resolveToolLabel(ALL_TOOL_MAP[armedToolKey])||sandboxTool?.label;
        const drop=isEn?'Tap the map to place':'点地图选址';
        return (
            <Paper className="game-sandbox-toolbar" data-active-tool={armedToolKey} data-testid="sandbox-toolbar"
                elevation={0} sx={{ width:'fit-content', maxWidth:'min(360px, calc(100vw - 24px))', px:1, py:0.5,
                    border:'1px solid', borderColor:'primary.main' }}>
                <Box data-testid="sandbox-civic-compact" sx={{ display:'flex', alignItems:'center', flexWrap:'wrap', gap:.5 }}>
                    <Typography role="status" variant="caption" sx={{ fontWeight:700, pr:.4 }}>
                        {label} · {drop}
                        {Number.isFinite(paidAmount) ? ' · '+(isEn?'Max charge: ':'最高扣费：')+paidAmount : ''}
                    </Typography>
                    <Button type="button" size="small" variant="outlined" data-testid="sandbox-civic-adjust" aria-expanded={false}
                        onClick={()=>setTouchSettingsKey(armedToolKey)} sx={{ minHeight:44,whiteSpace:'nowrap' }}>
                        {isEn?'Adjust tool':'调整工具'}
                    </Button>
                    <Button type="button" size="small" data-testid="sandbox-cancel-tool" sx={{ minHeight:44,whiteSpace:'nowrap' }}
                        onClick={()=>{setTouchSettingsKey(null);dispatch(sandboxToolChanged(null));}}>
                        {isEn?'Cancel tool':'取消工具'}
                    </Button>
                </Box>
            </Paper>
        );
    }
    const canApplyToProvince = Boolean(armedToolKey && selectedTerritoryId && !['unit', 'unit_then_point', 'site', 'point'].includes(sandboxTool?.target));

    return (
        <Paper
            className="game-sandbox-toolbar"
            data-active-tool={armedToolKey || ''}
            data-testid="sandbox-toolbar"
            elevation={0}
            sx={{
                border: (theme) => `1px solid ${armedToolKey ? theme.palette.primary.main : theme.palette.divider}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 0.5,
                maxWidth: 'min(92vw, 860px)',
                minWidth: 0,
                px: 1.1,
                py: 0.65,
            }}
        >
            {armedCivic && (
                <Button type="button" size="small" variant="outlined" data-testid="sandbox-civic-map-mode"
                    aria-expanded={true} onClick={()=>setTouchSettingsKey(null)} sx={{ minHeight:44,width:'fit-content' }}>
                    {isEn?'Back to map placement':'返回地图选址'}
                </Button>
            )}
            {/* Header Controls: Category Tabs + Target Faction + Count + Multi-Click + Collapse */}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.65, justifyContent: 'space-between' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.65, flexWrap: 'wrap' }}>
                    <Typography
                        component="span"
                        sx={{
                            color: armedToolKey ? 'primary.light' : 'primary.main',
                            fontSize: 11,
                            fontWeight: 800,
                            letterSpacing: '0.04em',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {t('sandbox.godModeTitle')}
                    </Typography>
                    <ToggleButtonGroup
                        exclusive
                        size="small"
                        value={activeTab}
                        onChange={(_e, next) => {
                            if (!next) return;
                            tacticalAudio.playTab();
                            setActiveTab(next);
                            dispatch(sandboxToolChanged(null));
                        }}
                        aria-label={isEn?'Placement category':'投放类别'}
                        sx={{ minHeight:26, '@media(pointer:coarse)':{minHeight:44},
                            '& .MuiToggleButton-root':{'@media(pointer:coarse)':{minHeight:44}} }}
                    >
                        <ToggleButton value="army" sx={{ px: 1, fontSize: '0.7rem', fontWeight: 700 }}>{placementMode==='challenge'?(isEn?'Civic workers & trucks':'民用人员与货车'):t('sandbox.tab.army')}</ToggleButton>
                        <ToggleButton value="building" sx={{ px: 1, fontSize: '0.7rem', fontWeight: 700 }}>{placementMode==='challenge'?(isEn?'Civic facilities':'民用设施'):t('sandbox.tab.buildings')}</ToggleButton>
                        <ToggleButton value="resource" sx={{ px: 1, fontSize: '0.7rem', fontWeight: 700 }}>{t('sandbox.tab.resources')}</ToggleButton>
                        {pixelSandbox && <ToggleButton value="edit" sx={{ px: 1, fontSize: '0.7rem', fontWeight: 700 }}>{isEn ? 'Map editor' : '地图编辑'}</ToggleButton>}
                        <ToggleButton value="world" sx={{ px: 1, fontSize: '0.7rem', fontWeight: 700 }}>{t('sandbox.tab.world')}</ToggleButton>
                    </ToggleButtonGroup>
                    {pixelSandbox && <ToggleButtonGroup size="small" exclusive aria-label={isEn ? 'Placement rules' : '投放规则'}
                        value={placementMode} onChange={(_,next) => {
                            if (!next) return;
                            setPlacementMode(next);
                            if (next === 'challenge') { setActiveTab('army'); setTargetFactionId(SANDBOX_TARGET_MODES.AUTO); }
                            dispatch(sandboxToolChanged(null));
                        }} sx={{ height: 26 }}>
                        <ToggleButton value="creative">{isEn ? 'Creative' : '创造'}</ToggleButton>
                        <ToggleButton value="challenge">{isEn ? 'Paid civic' : '计费民生'}</ToggleButton>
                    </ToggleButtonGroup>}
                    {placementMode === 'challenge' && activeTab==='army' && <ToggleButtonGroup
                        size="small" exclusive value={spreadMetres} aria-label={isEn?'Scatter radius':'投放散布半径'}
                        onChange={(_,v)=>{if(v!=null){setSpreadMetres(v);refreshArmedOptions({spreadMetres:v});}}}>
                        {CIVIC_SPREADS_METRES.map(m=><ToggleButton key={m} value={m} sx={{minHeight:26}}>{m} m</ToggleButton>)}
                    </ToggleButtonGroup>}
                    {placementMode === 'challenge' && <Typography component="p" fontSize={11}
                        data-testid="civic-placement-quote" data-reason={quote?.reason??undefined} data-count={quote?.count??undefined}
                        data-charge={quote?.cost??undefined} data-valid={quote?.valid??undefined}
                        color={quote ? (quote.valid?'success.light':'warning.light') : 'text.secondary'}
                        sx={{m:0,overflowWrap:'break-word'}}>
                        {quoteMessage ?? (paidAmount == null
                            ? (isEn ? 'Own land only. Facilities and vehicles must be built.' : '仅限己方陆地。设施和货车仍需建造。')
                            : (isEn ? 'Maximum charge: ' : '最多扣除国库：') + paidAmount)}
                    </Typography>}
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, flexWrap: 'wrap' }}>
                    <Typography component="span" sx={{ color: 'text.secondary', fontSize: 10, fontWeight: 700 }}>
                        {t('sandbox.targetFaction')}
                    </Typography>
                    <FormControl size="small" sx={{ minWidth: 116 }}>
                        <Select
                            disabled={placementMode === 'challenge'}
                            value={targetFactionId}
                            onChange={handleTargetFactionChange}
                            inputProps={{ 'aria-label': t('sandbox.targetFaction') }}
                            sx={{ height: 26, fontSize: '0.72rem' }}
                        >
                            <MenuItem value={SANDBOX_TARGET_MODES.AUTO}>{t('sandbox.autoOwner')}</MenuItem>
                            <MenuItem value={SANDBOX_TARGET_MODES.NEUTRAL}>{t('sandbox.neutralOwner')}</MenuItem>
                            {factionList.map((faction) => (
                                <MenuItem key={faction.id} value={faction.id}>
                                    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6 }}>
                                        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: faction.color || '#38bdf8' }} />
                                        <span>{faction.name || faction.id}</span>
                                    </Box>
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>

                    {activeTab === 'army' || (activeTab === 'resource' && resourceMode === 'default') || (activeTab === 'building' && !pixelSandbox) ? (
                        <ToggleButtonGroup
                            exclusive
                            size="small"
                            value={count}
                            onChange={handleCountChange}
                            aria-label={t('sandbox.count')}
                            sx={{ height: 26 }}
                        >
                            {SANDBOX_COUNTS.filter(opt => !isRoadSelection || opt <= 5).map((opt) => (
                                <ToggleButton
                                    key={opt}
                                    value={opt}
                                    aria-label={`${t('sandbox.count')} ${opt}`}
                                    className="game-sandbox-count-button"
                                    sx={{ px: 0.75, fontSize: '0.7rem', fontWeight: 700 }}
                                >
                                    x{opt}
                                </ToggleButton>
                            ))}
                        </ToggleButtonGroup>
                    ) : null}

                    <Chip
                        size="small"
                        icon={<TrackChangesIcon sx={{ fontSize: 14 }} />}
                        label={t('sandbox.continuous')}
                        data-testid="sandbox-placement-continuous"
                        aria-pressed={continuous}
                        clickable
                        color={continuous ? 'primary' : 'default'}
                        variant={continuous ? 'filled' : 'outlined'}
                        onClick={handleToggleContinuous}
                        sx={{ height: 24, fontSize: '0.68rem', fontWeight: 700 }}
                    />

                    {onToggleExpanded && (
                        <Tooltip title={`${t('hud.hideDeployBtn')} [B]`}>
                            <IconButton
                                size="small"
                                data-testid="sandbox-toolbar-collapse-btn"
                                aria-label={t('hud.hideDeployBtn')}
                                onClick={() => {
                                    tacticalAudio.playClick();
                                    if (armedToolKey) {
                                        dispatch(sandboxToolChanged(null));
                                    }
                                    onToggleExpanded();
                                }}
                            >
                                <CloseIcon sx={{ fontSize: 15 }} />
                            </IconButton>
                        </Tooltip>
                    )}
                </Box>
            </Box>

            {pixelSandbox && activeTab === 'army' && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption">{isEn ? 'Unit template era' : '单位模板时代'}</Typography>
                    <Select size="small" value={eraChoice} inputProps={{ 'aria-label': isEn ? 'Unit template era' : '单位模板时代' }}
                        onChange={(event) => { setEraChoice(event.target.value); refreshArmedOptions({ eraChoice: event.target.value }); }}
                        sx={{ height: 27, fontSize: '0.72rem' }}>
                        <MenuItem value="">{isEn ? 'Faction era' : '跟随势力时代'}</MenuItem>
                        {ERA_ORDER.map((id, index) => <MenuItem key={id} value={index}>{getEraDefinition(index)[isEn ? 'en' : 'zh']}</MenuItem>)}
                    </Select>
                </Box>
            )}
            {activeTab === 'edit' && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption">{isEn ? 'Terrain brush radius' : '地形笔刷半径'}</Typography>
                    <ToggleButtonGroup size="small" exclusive value={radius} aria-label={isEn ? 'Terrain brush radius' : '地形笔刷半径'}
                        onChange={(_, value) => { if (value) { setRadius(value); refreshArmedOptions({ radius: value }); } }}>
                        {[1.5, 3, 6].map((value, index) => <ToggleButton key={value} value={value} sx={{ py: 0.25 }}>{(isEn ? ['Small', 'Medium', 'Large'] : ['小', '中', '大'])[index]}</ToggleButton>)}
                    </ToggleButtonGroup>
                </Box>
            )}
            {activeTab === 'resource' && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <ToggleButtonGroup size="small" exclusive value={resourceMode} aria-label={isEn ? 'Resource edit mode' : '资源调整方式'}
                        onChange={(_, value) => { if (value) { setResourceMode(value); refreshArmedOptions({ resourceMode: value }); } }}>
                        <ToggleButton value="default" sx={{ py: 0.25 }}>{isEn ? 'Standard grant' : '标准注入'}</ToggleButton>
                        <ToggleButton value="delta" sx={{ py: 0.25 }}>{isEn ? 'Add or subtract' : '增减'}</ToggleButton>
                        <ToggleButton value="set" sx={{ py: 0.25 }}>{isEn ? 'Set value' : '设为'}</ToggleButton>
                    </ToggleButtonGroup>
                    {resourceMode !== 'default' && <TextField label={isEn ? 'Amount' : '数值'} type="number" size="small" value={amount}
                        onChange={(event) => { setAmount(event.target.value); refreshArmedOptions({ amount: event.target.value }); }} sx={{ width: 115 }} />}
                </Box>
            )}

            {activeTab !== 'world' ? (
                <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={armedToolKey}
                    onChange={handleArmTool}
                    sx={{ flexWrap: 'wrap', gap: 0.4, maxHeight: 'min(34vh, 258px)', overflowY: 'auto', p: 0.25 }}
                >
                    {activeToolList.map((tool) => {
                        const ToolIcon = tool.icon;
                        const label = resolveToolLabel(tool);
                        return (
                            <ToggleButton
                                key={tool.key}
                                value={tool.key}
                                data-testid={`sandbox-tool-${tool.key}`}
                                aria-label={label}
                                className="game-sandbox-tool-button"
                                sx={{
                                    px: 0.85,
                                    py: 0.35,
                                    gap: 0.45,
                                    fontSize: '0.71rem',
                                    fontWeight: 600,
                                    borderRadius: '4px !important',
                                    border: '1px solid rgba(148, 163, 184, 0.24) !important',
                                }}
                            >
                                <ToolIcon sx={{ fontSize: 15 }} />
                                <span>{label}</span>
                            </ToggleButton>
                        );
                    })}
                </ToggleButtonGroup>
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.6 }}>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>
                        <ToggleButtonGroup
                            exclusive
                            size="small"
                            value={armedToolKey === OWNER_TOOL_KEY ? OWNER_TOOL_KEY : null}
                            onChange={handleArmTool}
                        >
                            <ToggleButton
                                value={OWNER_TOOL_KEY}
                                className="game-sandbox-tool-button"
                                sx={{ px: 1, py: 0.35, gap: 0.5, fontSize: '0.72rem', fontWeight: 700 }}
                            >
                                <PublicIcon sx={{ fontSize: 15 }} />
                                <span>{t('sandbox.setOwnerTool')}</span>
                            </ToggleButton>
                        </ToggleButtonGroup>
                        {activeCrisis && (
                            <Button
                                size="small"
                                variant="outlined"
                                color="success"
                                onClick={() => handleTriggerCrisis('CLEAR')}
                                sx={{ height: 28, fontSize: '0.71rem', fontWeight: 700 }}
                            >
                                {t('sandbox.clearCrisis')}
                            </Button>
                        )}
                        {pixelSandbox && hasZombies && <Button size="small" variant="outlined" color="success" onClick={() => handleTriggerCrisis('CLEAR', true)}>
                            {isEn ? 'Clear zombies and infection' : '清除僵尸与感染'}
                        </Button>}
                    </Box>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.45 }}>
                        <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, mr: 0.4 }}>
                            {t('sandbox.triggerCrisisLabel')}:
                        </Typography>
                        {crisisProfiles.map((profile) => {
                            const isCurrent = activeCrisis?.id === profile.id || activeCrisis?.type === profile.id;
                            const title = language === 'en' ? profile.enName : profile.name;
                            const effectsText = (language === 'en' ? profile.effectsEn : profile.effectsZh).join(' · ');
                            return (
                                <Tooltip key={profile.id} disableInteractive title={`${language === 'en' ? profile.enDescription : profile.description} (${effectsText})`}>
                                    <Chip
                                        size="small"
                                        icon={<WarningAmberIcon sx={{ fontSize: 13 }} />}
                                        label={title}
                                        clickable
                                        color={isCurrent ? (profile.severity === 'info' ? 'info' : 'error') : (profile.severity === 'info' ? 'info' : 'warning')}
                                        variant={isCurrent ? 'filled' : 'outlined'}
                                        onClick={() => handleTriggerCrisis(profile.id)}
                                        sx={{ height: 23, fontSize: '0.68rem', fontWeight: 700 }}
                                    />
                                </Tooltip>
                            );
                        })}
                    </Box>
                </Box>
            )}

            {/* Footer: Armed Tool Hint + Instant Inject on Currently Selected Territory */}
            {(hint || canApplyToProvince) && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 0.75, pt: 0.25, borderTop: '1px solid rgba(148, 163, 184, 0.16)' }}>
                    {hint ? (
                        <Typography role="status" data-testid="sandbox-toolbar-hint" sx={{ color: 'primary.light', fontSize: 11, fontWeight: 600 }}>
                            {hint}
                        </Typography>
                    ) : <span />}
                    {armedToolKey && (
                        <Button type="button" size="small" variant="outlined" data-testid="sandbox-cancel-tool"
                            onClick={() => { tacticalAudio.playClick(); dispatch(sandboxToolChanged(null)); }}
                            title={isEn ? 'Right-click the map without dragging, or press Esc' : '地图上单击右键或按 Esc（拖动不取消）'}
                            sx={{ minHeight: 32, px: 1, fontSize: '0.7rem' }}>
                            {isEn ? 'Cancel tool' : '取消工具'}
                        </Button>
                    )}
                    {canApplyToProvince && (
                        <Button
                            size="small"
                            variant="contained"
                            color="primary"
                            startIcon={<AddCircleIcon sx={{ fontSize: 14 }} />}
                            onClick={handleInjectSelectedTerritory}
                            sx={{ py: 0.2, px: 1, fontSize: '0.7rem', fontWeight: 700, minHeight: 24 }}
                        >
                            {t('sandbox.injectSelectedBtn')} ({selectedTerritoryName})
                        </Button>
                    )}
                </Box>
            )}
        </Paper>
    );
}

export default SandboxToolbar;
