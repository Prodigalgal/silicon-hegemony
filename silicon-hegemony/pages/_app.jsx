import Head from 'next/head';
import '../styles/globals.css';
import { Provider } from 'react-redux';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { store } from '@silicon-hegemony/core/store/store.js';
import { theme } from '../src/theme';

const BASE_PATH = '/silicon-hegemony';

export default function SiliconHegemonyApp({ Component, pageProps }) {
    return (
        <Provider store={store}>
            <ThemeProvider theme={theme}>
                <Head>
                    <link rel="icon" href={`${BASE_PATH}/favicon.svg`} type="image/svg+xml" />
                    <meta name="theme-color" content="#05070c" />
                </Head>
                <CssBaseline />
                <Component {...pageProps} />
            </ThemeProvider>
        </Provider>
    );
}
