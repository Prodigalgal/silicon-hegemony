import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
    palette: {
        mode: 'dark',
        primary: {
            main: '#38bdf8',
            light: '#7dd3fc',
            dark: '#0284c7',
            contrastText: '#040a14',
        },
        secondary: {
            main: '#f59e0b',
            light: '#fcd34d',
            dark: '#d97706',
            contrastText: '#040a14',
        },
        success: {
            main: '#10b981',
            light: '#34d399',
        },
        warning: {
            main: '#f59e0b',
            light: '#fbbf24',
        },
        error: {
            main: '#f43f5e',
            light: '#fb7185',
        },
        info: {
            main: '#38bdf8',
            light: '#7dd3fc',
        },
        background: {
            default: '#060a12',
            paper: 'rgba(11, 18, 30, 0.88)',
        },
        text: {
            primary: '#f1f5f9',
            secondary: '#94a3b8',
        },
        divider: 'rgba(148, 163, 184, 0.14)',
    },
    typography: {
        fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif',
        h1: { fontWeight: 800, letterSpacing: '-0.025em' },
        h2: { fontWeight: 800, letterSpacing: '-0.02em' },
        h4: { fontWeight: 700, letterSpacing: '-0.015em' },
        h5: { fontWeight: 700, letterSpacing: '-0.01em' },
        h6: { fontWeight: 700, fontSize: '0.78rem', letterSpacing: '0.07em', textTransform: 'uppercase' },
        subtitle1: { fontWeight: 700 },
        subtitle2: { fontWeight: 600 },
        button: { fontWeight: 600, letterSpacing: '0.02em' },
        body2: { fontSize: '0.84rem', lineHeight: 1.45 },
        caption: { fontSize: '0.74rem', letterSpacing: '0.01em' },
    },
    shape: {
        borderRadius: 8,
    },
    components: {
        MuiCssBaseline: {
            styleOverrides: {
                body: {
                    backgroundColor: '#060a12',
                    color: '#f1f5f9',
                    scrollbarColor: 'rgba(148, 163, 184, 0.28) rgba(6, 10, 18, 0.6)',
                    '&::-webkit-scrollbar': { width: '6px', height: '6px' },
                    '&::-webkit-scrollbar-track': { background: 'rgba(6, 10, 18, 0.6)' },
                    '&::-webkit-scrollbar-thumb': {
                        background: 'rgba(148, 163, 184, 0.28)',
                        borderRadius: '999px',
                    },
                    '&::-webkit-scrollbar-thumb:hover': { background: 'rgba(56, 189, 248, 0.65)' },
                },
            },
        },
        MuiPaper: {
            styleOverrides: {
                root: {
                    backgroundImage: 'none',
                    backgroundColor: 'rgba(11, 18, 30, 0.86)',
                    backdropFilter: 'blur(14px)',
                    border: '1px solid rgba(148, 163, 184, 0.16)',
                    boxShadow: '0 12px 32px rgba(2, 6, 16, 0.45)',
                },
            },
        },
        MuiButton: {
            styleOverrides: {
                root: {
                    borderRadius: 8,
                    textTransform: 'none',
                    fontWeight: 600,
                    transition: 'background-color 150ms ease, border-color 150ms ease, transform 120ms ease, box-shadow 150ms ease',
                },
                containedPrimary: {
                    background: 'linear-gradient(135deg, #0284c7 0%, #38bdf8 100%)',
                    color: '#040a14',
                    boxShadow: '0 4px 14px rgba(56, 189, 248, 0.28)',
                    '&:hover': {
                        background: 'linear-gradient(135deg, #0369a1 0%, #7dd3fc 100%)',
                        boxShadow: '0 6px 20px rgba(56, 189, 248, 0.36)',
                    },
                },
                outlined: {
                    borderColor: 'rgba(148, 163, 184, 0.24)',
                    '&:hover': {
                        borderColor: 'rgba(56, 189, 248, 0.55)',
                        backgroundColor: 'rgba(56, 189, 248, 0.08)',
                    },
                },
            },
        },
        MuiToggleButton: {
            styleOverrides: {
                root: {
                    borderRadius: 7,
                    textTransform: 'none',
                    borderColor: 'rgba(148, 163, 184, 0.18)',
                    color: '#94a3b8',
                    '&.Mui-selected': {
                        backgroundColor: 'rgba(56, 189, 248, 0.16)',
                        color: '#7dd3fc',
                        borderColor: 'rgba(56, 189, 248, 0.45)',
                        '&:hover': {
                            backgroundColor: 'rgba(56, 189, 248, 0.24)',
                        },
                    },
                },
            },
        },
        MuiChip: {
            styleOverrides: {
                root: {
                    borderRadius: 6,
                    fontWeight: 600,
                },
            },
        },
        MuiOutlinedInput: {
            styleOverrides: {
                root: {
                    borderRadius: 8,
                    backgroundColor: 'rgba(6, 10, 18, 0.56)',
                    '& .MuiOutlinedInput-notchedOutline': {
                        borderColor: 'rgba(148, 163, 184, 0.2)',
                    },
                    '&:hover .MuiOutlinedInput-notchedOutline': {
                        borderColor: 'rgba(56, 189, 248, 0.48)',
                    },
                    '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
                        borderColor: '#38bdf8',
                        borderWidth: '1px',
                    },
                },
            },
        },
        MuiTab: {
            styleOverrides: {
                root: {
                    textTransform: 'none',
                    fontWeight: 600,
                    minWidth: 0,
                    fontSize: '0.78rem',
                    padding: '8px 10px',
                },
            },
        },
        MuiTooltip: {
            styleOverrides: {
                tooltip: {
                    backgroundColor: 'rgba(8, 14, 24, 0.96)',
                    border: '1px solid rgba(56, 189, 248, 0.28)',
                    borderRadius: 6,
                    fontSize: '0.74rem',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                },
            },
        },
    },
});
