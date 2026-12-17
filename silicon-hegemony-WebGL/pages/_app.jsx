import Head from 'next/head';
import '../styles/globals.css';
import { Provider } from 'react-redux';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { store } from '@silicon-hegemony/core/store/store.js';
import { theme } from '../src/theme';
import appPackage from '../package.json';

const BASE_PATH = '/silicon-hegemony';

export default function SiliconHegemonyApp({ Component, pageProps }) {
    return (
        <Provider store={store}>
            <ThemeProvider theme={theme}>
                <Head>
                    <title>Silicon Hegemony // Strategic Command Theater</title>
                    <link rel="icon" href={`${BASE_PATH}/favicon.svg`} type="image/svg+xml" />
                    <link rel="preconnect" href="https://fonts.googleapis.com" />
                    <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
                    <link
                        rel="stylesheet"
                        href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap"
                    />
                    <meta name="theme-color" content="#06090e" />
                    <meta name="silicon-hegemony-version" content={appPackage.version} />
                </Head>
                <CssBaseline />
                <Component {...pageProps} />
            </ThemeProvider>
        </Provider>
    );
}
