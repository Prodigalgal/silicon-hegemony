import { normalizeResponseLanguage } from '../../policy/responseLanguage.js';

export function getLocalPlannerCopy(language) {
    if (normalizeResponseLanguage(language) === 'en') {
        return {
            plannerSummary: 'Local rules generated a mission command intent.',
            noIntent: 'Local rules found no executable mission intent.',
            assaultReason: (sourceName, targetName) => `Local rules detected border pressure from ${sourceName} toward ${targetName}.`,
            amphibiousReason: (sourceName, targetName) => `Local rules launched amphibious landing from coastal base ${sourceName} to ${targetName}.`,
            airSortieReason: (sourceName, targetName, mode) => `Local rules dispatched air sortie (${mode}) from ${sourceName} to ${targetName}.`,
            navalOpReason: (sourceName, targetName, mode) => `Local rules deployed naval fleet (${mode}) from ${sourceName} toward ${targetName}.`,
            buildReason: (territoryName, buildingType) => `Local rules prioritized ${buildingType} in ${territoryName}.`,
            reconReason: (sourceName, targetName) => `Local rules requested reconnaissance from ${sourceName} toward ${targetName}.`,
            redeployReason: (sourceName, targetName) => `Local rules redeployed rear reserves from ${sourceName} to frontline ${targetName}.`,
            musterReason: (territoryName) => `Local rules mustered idle forces around ${territoryName}.`,
            supplyReason: (sourceName, targetName, amount, resourceName) => `Local rules routed ${amount} ${resourceName} from ${sourceName} to ${targetName}.`,
            assaultObjective: 'Expand or secure the border through entity combat.',
            amphibiousObjective: 'Seize strategic overseas coastal bridgeheads via amphibious assault.',
            airSortieObjective: 'Contest air superiority and weaken enemy defenses from the air.',
            navalOpObjective: 'Establish sea control and blockade hostile coastal ports.',
            buildObjective: 'Strengthen the local economy and war industry.',
            researchReason: (technologyId) => `Local rules prioritized researching ${technologyId}.`,
            reconObjective: 'Improve local awareness before escalation.',
            redeployObjective: 'Advance rear reserves to the active frontline.',
            musterObjective: 'Keep idle forces organized for future missions.',
            supplyObjective: 'Move critical resources through supply convoys before combat readiness collapses.',
            waitObjective: 'Wait for an executable local mission.',
        };
    }

    return {
        plannerSummary: '本地规则已生成 Mission command intent。',
        noIntent: '本地规则未找到可执行 Mission intent。',
        assaultReason: (sourceName, targetName) => `本地规则发现 ${sourceName} -> ${targetName} 存在边境压力。`,
        amphibiousReason: (sourceName, targetName) => `本地规则调遣部队从军港 ${sourceName} 跨海两栖登陆 ${targetName}。`,
        airSortieReason: (sourceName, targetName, mode) => `本地规则命令机群从 ${sourceName} 起飞，对 ${targetName} 执行 ${mode} 空中行动。`,
        navalOpReason: (sourceName, targetName, mode) => `本地规则派遣舰队从 ${sourceName} 出港，对 ${targetName} 外海实施 ${mode}。`,
        buildReason: (territoryName, buildingType) => `本地规则优先在 ${territoryName} 建设 ${buildingType}。`,
        reconReason: (sourceName, targetName) => `本地规则要求从 ${sourceName} 侦察 ${targetName}。`,
        redeployReason: (sourceName, targetName) => `本地规则将后方预备队从 ${sourceName} 前调至一线 ${targetName}。`,
        musterReason: (territoryName) => `本地规则在 ${territoryName} 集结空闲部队。`,
        supplyReason: (sourceName, targetName, amount, resourceName) => `本地规则调度 ${sourceName} 向 ${targetName} 运输 ${amount} ${resourceName}。`,
        assaultObjective: '通过实体战斗扩张或稳固边境。',
        amphibiousObjective: '依托军港与舰队护航跨海抢滩夺取海外桥头堡。',
        airSortieObjective: '出动空军争夺战区制空权并削弱敌方防线与工业设施。',
        navalOpObjective: '夺取近海制海权、护航登陆并对敌方沿海实施封锁与岸炮轰击。',
        buildObjective: '补强本地经济与现代战争工业基础。',
        researchReason: (technologyId) => `本地规则选择研发科技 ${technologyId}。`,
        reconObjective: '升级局势感知后再升级冲突。',
        redeployObjective: '将纵深兵力调往交战前线，保持持续推进动量。',
        musterObjective: '整理空闲部队，准备后续 Mission。',
        supplyObjective: '用补给车队转运关键资源，维持前线、防空和机动作战能力。',
        waitObjective: '等待可执行的本地规则 Mission。',
    };
}
