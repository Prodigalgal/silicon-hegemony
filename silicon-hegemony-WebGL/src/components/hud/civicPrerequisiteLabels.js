import { getEraStrategicPlanById } from '@silicon-hegemony/core/game/eraCatalog.js';
import { INDUSTRY_SITE_PROFILES } from '@silicon-hegemony/core/game/industryCatalog.js';

const states = {
    missing: ['未建设', 'not built'], constructing: ['未完工', 'under construction'],
    damaged: ['严重受损', 'too damaged to operate'], disabled: ['已停用', 'disabled'],
    ruined: ['已损毁', 'ruined'], inactive: ['未运营', 'not operating'],
};

export function civicPrerequisiteLabel(row, english) {
    const locale = english ? 'en' : 'zh';
    if (row.type === 'research_any') {
        const names = (row.ids ?? []).map(id => {
            const name = getEraStrategicPlanById(id)?.[locale]
                ?? (id === 'civic_materials_standards' ? (english ? 'Civic Materials Standards' : '民用建材标准') : id);
            return row.independentIds?.includes(id) ? name + (english ? ' (independent licence)' : '（独立许可）') : name;
        });
        return names.length ? (english ? 'Research: ' : '科研：') + names.join(english ? ' or ' : ' 或 ')
            : (english ? 'Requires earlier research' : '需要更早的科研');
    }
    const name = INDUSTRY_SITE_PROFILES[row.id]?.[locale] ?? row.id;
    return name + (english ? ' (' : '（') + (states[row.status] ?? states.inactive)[english ? 1 : 0] + (english ? ')' : '）');
}

