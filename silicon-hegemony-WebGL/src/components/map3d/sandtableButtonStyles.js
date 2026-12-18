export const PILL_BTN_BASE_STYLE = Object.freeze({
    background: 'rgba(148, 163, 184, 0.12)',
    border: '1px solid rgba(217, 168, 78, 0.28)',
    borderRadius: 4,
    color: '#edf1f7',
    cursor: 'pointer',
    fontFamily: 'var(--sh-font-mono)',
    fontSize: 11,
    fontWeight: 700,
    height: 24,
    lineHeight: '22px',
    minWidth: 26,
    padding: '0 8px',
    whiteSpace: 'nowrap',
});

export function pillBtnStyle() {
    return PILL_BTN_BASE_STYLE;
}
