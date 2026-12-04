import { Effect, Layer } from 'effect';
import { BackendClientService } from '../../application/ports/backend-client-port.js';
import type {
    GetMessageResponse,
    TapCreditRequest,
    TapCreditResponse,
    UnderwriteRequest,
    UnderwriteResponse,
    VerifyMessageResponse,
} from '../../domain/types/backend.js';
import { BackendHttpError } from '../../domain/errors.js';

const AUTH_BASE_URL = process.env.BULLA_AUTH_URL ?? 'https://apiauth.bulla.network';
const UNDERWRITER_BASE_URL = process.env.BULLA_UW_URL ?? 'https://apiuw.bulla.network';

/** The backend's reason for an error: its JSON body's `message` or `error`, or the body as text. */
const errorDetail = (body: string): string => {
    try {
        const parsed = JSON.parse(body) as unknown;
        if (typeof parsed === 'string') return parsed;
        if (parsed && typeof parsed === 'object') {
            const { message, error } = parsed as { message?: unknown; error?: unknown };
            if (typeof message === 'string') return message;
            if (typeof error === 'string') return error;
        }
    } catch {
        // Not JSON: the body is the reason.
    }
    return body.trim();
};

const fetchJson = <T>(url: string, init?: RequestInit): Effect.Effect<T, Error> =>
    Effect.tryPromise({
        try: async () => {
            const res = await fetch(url, init);
            if (!res.ok) {
                const body = await res.text().catch(() => '');
                const detail = errorDetail(body);
                throw new BackendHttpError({
                    status: res.status,
                    url,
                    detail,
                    message: `HTTP ${res.status} from ${url}: ${detail}`,
                });
            }
            return (await res.json()) as T;
        },
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    });

/** Query string naming the network of a private-data request, so a contract's session counts on it. */
const privateDataParams = (chainId: number, isSafe?: boolean): URLSearchParams => {
    const params = new URLSearchParams({ chain_id: String(chainId) });
    if (isSafe) params.set('account_type', 'gnosis');
    return params;
};

export const BackendClientLive = Layer.succeed(BackendClientService, {
    getMessage: (wallet: string, chainId?: number) =>
        fetchJson<GetMessageResponse>(
            chainId === undefined
                ? `${AUTH_BASE_URL}/message/${wallet}`
                : `${AUTH_BASE_URL}/message/${wallet}?${new URLSearchParams({ chain_id: String(chainId) })}`,
        ),

    verifyMessage: (wallet: string, signature: string) =>
        fetchJson<VerifyMessageResponse>(`${AUTH_BASE_URL}/verify/${wallet}`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: signature,
        }),

    underwrite: (authToken: string, wallet: string, chainId: number, poolAddress: string, body: UnderwriteRequest, isSafe?: boolean) => {
        const params = privateDataParams(chainId, isSafe);
        params.set('isV2', 'true');
        return fetchJson<UnderwriteResponse>(
            `${UNDERWRITER_BASE_URL}/underwrite/${wallet}/chain/${chainId}/pool/${poolAddress}?${params}`,
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${authToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
            },
        );
    },

    tapCredit: (authToken: string, wallet: string, chainId: number, poolAddress: string, body: TapCreditRequest, isSafe?: boolean) => {
        const params = privateDataParams(chainId, isSafe);
        return fetchJson<TapCreditResponse>(
            `${UNDERWRITER_BASE_URL}/tapCredit/batch/${wallet}/chain/${chainId}/pool/${poolAddress}?${params}`,
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${authToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
            },
        );
    },
});
