import React from 'react';
import { getTechnologyProfile } from '@silicon-hegemony/core/game/technologyCatalog.js';
import styles from './CivicEventStatus.module.css';

const RESOURCE_NAMES = {
    food: ['粮食','food'],
    medicine: ['药品','medicine'],
    power: ['电力','power'],
};

function noticeText(notice, en, t) {
    if (notice.kind==='civicResearch') {
        const nameKey=getTechnologyProfile(notice.technologyId)?.nameKey;
        const name=nameKey ? t(nameKey) : '';
        return en ? 'Civilian research complete'+(name ? ': '+name : '') : '民用研究完成'+(name ? '：'+name : '');
    }
    if (notice.kind==='civicTrade') return en ? 'Civilian trade bonus updated' : '民用贸易红利已更新';
    if (notice.kind==='civicShortage') {
        const [zh, english]=RESOURCE_NAMES[notice.resourceType] ?? ['物资','supplies'];
        const name=notice.cityName ? notice.cityName+' · ' : '';
        return name+(en ? 'Severe shortage: '+english : zh+'严重短缺');
    }
    return '';
}

export function CivicEventStatus({ notice, language, t }) {
    return (
        <div className={styles.status} role="status" aria-atomic="true" data-testid="civic-event-status"
            data-civic-kind={notice?.kind} data-civic-technology={notice?.technologyId}>
            {notice && <span className={styles.message}>{noticeText(notice,language==='en',t)}</span>}
        </div>
    );
}
