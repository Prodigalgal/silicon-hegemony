import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
    palette: {
        mode: 'dark',
        primary: {
            main: '#d4a94f',
            light: '#f0d38a',
            dark: '#a57c2d',
            contrastText: '#0b1627',
        },
        secondary: {
            main: '#52a8c8',
            light: '#8cc9e0',
            dark: '#2c7694',
            contrastText: '#071422',
        },
        success: {
            main: '#34b885',
            light: '#6bd9ac',
            contrastText: '#062015',
        },
        warning: {
            main: '#d9902b',
            light: '#f0be6b',
            contrastText: '#1a1002',
        },
        error: {
            main: '#d94848',
            light: '#f27979',
            contrastText: '#ffffff',
        },
        info: {
            main: '#52a8c8',
            light: '#8cc9e0',
        },
        background: {
            default: '#0b1627',
            paper: 'rgba(11, 22, 39, 0.94)',
        },
        text: {
            primary: '#f1ece1',
            secondary: '#a8bdd4',
        },
        divider: 'rgba(212, 169, 79, 0.28)',
    },
    typography: {
        fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif',
        h1: { fontFamily: '"Chakra Petch", "PingFang SC", sans-serif', fontWeight: 700, letterSpacing: '0.02em' },
        h2: { fontFamily: '"Chakra Petch", "PingFang SC", sans-serif', fontWeight: 700, letterSpacing: '0.02em' },
        h4: { fontFamily: '"Chakra Petch", "PingFang SC", sans-serif', fontWeight: 700, letterSpacing: '0.02em' },
        h5: { fontFamily: '"Chakra Petch", "PingFang SC", sans-serif', fontWeight: 700, letterSpacing: '0.02em' },
        h6: { fontFamily: '"Chakra Petch", "PingFang SC", sans-serif', fontWeight: 700, fontSize: '0.78rem', letterSpacing: '0.08em', textTransform: 'uppercase' },
        subtitle1: { fontWeight: 700 },
        subtitle2: { fontWeight: 600 },
        button: { fontWeight: 700, letterSpacing: '0.03em' },
        body2: { fontSize: '0.84rem', lineHeight: 1.45 },
        caption: { fontSize: '0.74rem', letterSpacing: '0.015em' },
    },
    shape: {
        borderRadius: 4,
    },
    components: {
        MuiCssBaseline: {
            styleOverrides: {
                body: {
                    backgroundColor: '#06090e',
                    color: '#edf1f7',
                    scrollbarColor: 'rgba(217, 168, 78, 0.32) rgba(6, 9, 14, 0.72)',
                    '&::-webkit-scrollbar': { width: '6px', height: '6px' },
                    '&::-webkit-scrollbar-track': { background: 'rgba(6, 9, 14, 0.72)' },
                    '&::-webkit-scrollbar-thumb': {
                        background: 'rgba(148, 163, 184, 0.30)',
                        borderRadius: '3px',
                    },
                    '&::-webkit-scrollbar-thumb:hover': { background: 'rgba(217, 168, 78, 0.7)' },
                },
            },
        },
        MuiPaper: {
            styleOverrides: {
                root: {
                    backgroundImage: 'linear-gradient(180deg, rgba(22, 46, 78, 0.42) 0%, rgba(10, 22, 40, 0.92) 100%)',
                    backgroundColor: 'rgba(11, 24, 43, 0.91)',
                    backdropFilter: 'blur(16px)',
                    border: '1px solid rgba(229, 184, 88, 0.34)',
                    boxShadow: '0 14px 38px rgba(3, 10, 22, 0.56), inset 0 1px 0 rgba(250, 224, 155, 0.14)',
                },
            },
        },
        MuiButton: {
            styleOverrides: {
                root: {
                    borderRadius: 4,
                    textTransform: 'none',
                    fontWeight: 700,
                    transition: 'background-color 140ms ease, border-color 140ms ease, transform 120ms ease, box-shadow 140ms ease',
                },
                containedPrimary: {
                    background: 'linear-gradient(135deg, #b8872f 0%, #e5b85c 100%)',
                    color: '#080b10',
                    boxShadow: '0 4px 14px rgba(217, 168, 78, 0.25)',
                    '&:hover': {
                        background: 'linear-gradient(135deg, #c99738 0%, #f2cf7e 100%)',
                        boxShadow: '0 6px 20px rgba(217, 168, 78, 0.36)',
                    },
                },
                outlined: {
                    borderColor: 'rgba(148, 163, 184, 0.28)',
                    '&:hover': {
                        borderColor: 'rgba(217, 168, 78, 0.65)',
                        backgroundColor: 'rgba(217, 168, 78, 0.08)',
                    },
                },
            },
        },
        MuiToggleButton: {
            styleOverrides: {
                root: {
                    borderRadius: 4,
                    textTransform: 'none',
                    borderColor: 'rgba(148, 163, 184, 0.2)',
                    color: '#9aa8bc',
                    '&.Mui-selected': {
                        backgroundColor: 'rgba(217, 168, 78, 0.18)',
                        color: '#f2cf7e',
                        borderColor: 'rgba(217, 168, 78, 0.55)',
                        '&:hover': {
                            backgroundColor: 'rgba(217, 168, 78, 0.26)',
                        },
                    },
                },
            },
        },
        MuiChip: {
            styleOverrides: {
                root: {
                    borderRadius: 3,
                    fontWeight: 600,
                },
            },
        },
        MuiOutlinedInput: {
            styleOverrides: {
                root: {
                    borderRadius: 4,
                    backgroundColor: 'rgba(5, 8, 13, 0.68)',
                    '& .MuiOutlinedInput-notchedOutline': {
                        borderColor: 'rgba(148, 163, 184, 0.22)',
                    },
                    '&:hover .MuiOutlinedInput-notchedOutline': {
                        borderColor: 'rgba(217, 168, 78, 0.55)',
                    },
                    '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
                        borderColor: '#d9a84e',
                        borderWidth: '1px',
                    },
                },
            },
        },
        MuiTab: {
            styleOverrides: {
                root: {
                    textTransform: 'none',
                    fontWeight: 700,
                    minWidth: 0,
                    fontSize: '0.76rem',
                    padding: '8px 10px',
                },
            },
        },
        MuiTooltip: {
            styleOverrides: {
                tooltip: {
                    backgroundColor: 'rgba(7, 10, 16, 0.96)',
                    border: '1px solid rgba(217, 168, 78, 0.35)',
                    borderRadius: 4,
                    fontSize: '0.74rem',
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
                },
            },
        },
    },
});
