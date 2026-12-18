export const config = {
    api: {
        bodyParser: {
            sizeLimit: '4mb',
        },
        responseLimit: false,
    },
};

export {
    default,
    SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    buildHeaders,
    resolveProxyAuthToken,
    resolveServerApiKey,
} from '@silicon-hegemony/core/services/openAIProxyHandler.js';
