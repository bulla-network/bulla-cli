import { Context, Effect } from 'effect';
import type {
    GetMessageResponse,
    TapCreditRequest,
    TapCreditResponse,
    UnderwriteRequest,
    UnderwriteResponse,
    VerifyMessageResponse,
} from '../../domain/types/backend.js';

/**
 * Port for interacting with the Bulla backend API.
 * Covers authentication, underwriting, and tap-credit flows.
 */
export interface BackendClientService {
    /**
     * GET /message/{wallet}?chain_id={chainId} — fetch the sign-in message. With a chain ID the message
     * names that network (a contract account's signature is checked there); without one it names none.
     */
    readonly getMessage: (wallet: string, chainId?: number) => Effect.Effect<GetMessageResponse, Error>;

    /** POST /verify/{wallet} — submit the signature, exactly as given, and receive a session token. */
    readonly verifyMessage: (wallet: string, signature: string) => Effect.Effect<VerifyMessageResponse, Error>;

    /** POST /underwrite/{wallet}/chain/{chainId}/pool/{poolAddress}?chain_id={chainId} — underwrite claims. */
    readonly underwrite: (
        authToken: string,
        wallet: string,
        chainId: number,
        poolAddress: string,
        body: UnderwriteRequest,
        isSafe?: boolean,
    ) => Effect.Effect<UnderwriteResponse, Error>;

    /** POST /tapCredit/batch/{wallet}/chain/{chainId}/pool/{poolAddress}?chain_id={chainId} — batch tap-credit. */
    readonly tapCredit: (
        authToken: string,
        wallet: string,
        chainId: number,
        poolAddress: string,
        body: TapCreditRequest,
        isSafe?: boolean,
    ) => Effect.Effect<TapCreditResponse, Error>;
}

export const BackendClientService = Context.GenericTag<BackendClientService>('@services/BackendClientService');
