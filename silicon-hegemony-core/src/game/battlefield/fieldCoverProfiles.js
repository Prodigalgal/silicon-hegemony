// 模型本地坐标与沙盘掩体实体共用的平面尺寸。
export const FIELD_COVER_PROFILES = Object.freeze({
    timber_barricade: Object.freeze({ width: 1.20, depth: 0.34, protection: 0.26 }),
    sandbag_wall: Object.freeze({ width: 1.38, depth: 0.38, protection: 0.31, canPeekOver: true }),
    city_wall: Object.freeze({ width: 1.76, depth: 0.48, protection: 0.40 }),
    sandbag_emplacement: Object.freeze({ width: 1.46, depth: 0.44, protection: 0.34, canPeekOver: true }),
    concrete_bunker: Object.freeze({ width: 1.72, depth: 0.76, protection: 0.42 }),
});

export const FIELD_COVER_FIRE_PHASES = Object.freeze({
    COVERED: 'covered',
    PEEKING: 'peeking',
    EXPOSED: 'exposed',
    SUPPRESSED: 'suppressed',
});
