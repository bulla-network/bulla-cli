import { Command } from '@effect/cli';
import { readFileSync } from 'node:fs';
import { Console, Effect, Either, Option } from 'effect';
import { privateKeyToAccount } from 'viem/accounts';
import { BackendClientService } from '../../application/ports/backend-client-port.js';
import { BackendHttpError } from '../../domain/errors.js';
import type { TapCreditRequestItem } from '../../domain/types/backend.js';
import type { Hex } from '../../domain/types/eth.js';
import { validateAddress } from '../../domain/validation/eth.js';
import { BackendClientLive } from '../../infrastructure/http/backend-client.js';
import type { OutputFormat } from '../formatters/index.js';
import { formatViewResult } from '../formatters/view.js';
import { chainOption, formatOption } from '../options/common.js';
import { getChainId } from '../options/common.js';
import {
    authPrivateKeyOption,
    authTokenOption,
    claimIdsOption,
    poolAddressOption,
    requestsFileOption,
    safeAddressOption,
    signatureFileOption,
    signatureOption,
    walletOption,
} from '../options/factoring-options.js';

// ============================================================================
// HELPERS
// ============================================================================

/** Extract wallet address from a JWT token by decoding the base64 payload. */
const extractWalletFromJwt = (token: string): string => {
    const parts = token.split('.');
    const payload = parts[1];
    if (!payload) {
        throw new Error('Invalid JWT: missing payload segment');
    }
    const decoded = JSON.parse(Buffer.from(payload, 'base64').toString()) as { wallet?: string };
    if (!decoded.wallet) {
        throw new Error('Invalid JWT: missing wallet field in payload');
    }
    return decoded.wallet;
};

// ============================================================================
// AUTHENTICATE
// ============================================================================

/** Turn a backend error during sign-in into a message that says what happened and what to do. */
const explainSignInError =
    (step: 'message' | 'verify') =>
    (err: Error): Error => {
        if (!(err instanceof BackendHttpError)) return err;
        const reason = `(HTTP ${err.status}): ${err.detail || 'no reason given'}`;
        if (step === 'message') {
            return new Error(`Could not get the sign-in message ${reason}`);
        }
        if (err.status === 503) {
            return new Error(
                `Sign-in not completed ${reason}. The network's node didn't answer; the sign-in message is still usable, so run the same command again to retry.`,
            );
        }
        return new Error(`Sign-in refused ${reason}`);
    };

const usageError = (message: string) => Effect.fail(new Error(message));

/** Sign in with a private key: the CLI signs the message itself, naming no network (SIGNIN-12). */
const authenticateWithPrivateKey = (privateKey: string) =>
    Effect.gen(function* () {
        const account = privateKeyToAccount(privateKey as Hex);
        const wallet = account.address;
        const client = yield* BackendClientService;

        const { message } = yield* client.getMessage(wallet).pipe(Effect.mapError(explainSignInError('message')));

        const signature = yield* Effect.tryPromise({
            try: () => account.signMessage({ message }),
            catch: (err) => new Error(`Failed to sign message: ${err instanceof Error ? err.message : String(err)}`),
        });

        const { message: token } = yield* client
            .verifyMessage(wallet, signature)
            .pipe(Effect.mapError(explainSignInError('verify')));
        yield* Console.log(token);
    });

/** Print the sign-in message for a wallet on a network, for whatever signs for the wallet (SIGNIN-24). */
const printSignInMessage = (wallet: string, chainId: number) =>
    Effect.gen(function* () {
        const client = yield* BackendClientService;
        const { message } = yield* client
            .getMessage(wallet, chainId)
            .pipe(Effect.mapError(explainSignInError('message')));
        yield* Console.log(message);
    });

/** Sign in with a signature made elsewhere, sent exactly as given, and print the session token (SIGNIN-24). */
const signInWithSignature = (wallet: string, signature: string) =>
    Effect.gen(function* () {
        const client = yield* BackendClientService;
        const { message: token, chainId } = yield* client
            .verifyMessage(wallet, signature)
            .pipe(Effect.mapError(explainSignInError('verify')));
        yield* Console.log(token);
        if (typeof chainId === 'number') {
            // stdout carries only the token; this note is for the person running it.
            yield* Console.error(
                `The wallet's contract signed in: this session counts only on chain ${chainId}. Pass --chain ${chainId} to the other factoring commands.`,
            );
        }
    });

const authenticateCommand = Command.make(
    'authenticate',
    {
        privateKey: authPrivateKeyOption,
        wallet: walletOption,
        chain: chainOption,
        signature: signatureOption,
        signatureFile: signatureFileOption,
    },
    ({ privateKey, wallet, chain, signature, signatureFile }) =>
        Effect.gen(function* () {
            if (Option.isSome(privateKey)) {
                if (Option.isSome(wallet) || Option.isSome(chain) || Option.isSome(signature) || Option.isSome(signatureFile)) {
                    return yield* usageError(
                        '--private-key signs in on its own, naming no network: drop --wallet, --chain, --signature and --signature-file',
                    );
                }
                return yield* authenticateWithPrivateKey(privateKey.value);
            }

            if (Option.isNone(wallet)) {
                return yield* usageError(
                    'Pass --private-key, or --wallet with --chain to print the sign-in message, then --wallet with --signature to sign in',
                );
            }
            const walletAddress = wallet.value;
            if (Either.isLeft(validateAddress(walletAddress))) {
                return yield* usageError(`Invalid wallet address: ${walletAddress}`);
            }
            if (Option.isSome(signature) && Option.isSome(signatureFile)) {
                return yield* usageError('Pass either --signature or --signature-file, not both');
            }
            // A network named on the signature step must still be one Bulla supports; the message already names it.
            if (Option.isSome(chain)) {
                yield* getChainId(chain, undefined);
            }

            if (Option.isSome(signatureFile)) {
                const fromFile = yield* Effect.try({
                    try: () => readFileSync(signatureFile.value, 'utf-8').trim(),
                    catch: (err) =>
                        new Error(`Failed to read signature file: ${err instanceof Error ? err.message : String(err)}`),
                });
                return yield* signInWithSignature(walletAddress, fromFile);
            }
            if (Option.isSome(signature)) {
                return yield* signInWithSignature(walletAddress, signature.value);
            }

            if (Option.isNone(chain)) {
                return yield* usageError(
                    '--chain is required to print the sign-in message: a contract account signs in on that network only',
                );
            }
            return yield* printSignInMessage(walletAddress, chain.value);
        }).pipe(Effect.provide(BackendClientLive)),
).pipe(
    Command.withDescription(
        'Sign in to the Bulla backend and print a session token. With --private-key the CLI signs. ' +
            'Without one, run it with --wallet and --chain to print the sign-in message, sign that message elsewhere ' +
            '(a contract account included, EIP-1271), then run it with --wallet and --signature (or --signature-file) to print the token. ' +
            "A contract account's token counts only on that chain: pass the same --chain to the other factoring commands.",
    ),
);

// ============================================================================
// UNDERWRITE
// ============================================================================

const underwriteCommand = Command.make(
    'underwrite',
    {
        authToken: authTokenOption,
        poolAddress: poolAddressOption,
        chain: chainOption,
        claimIds: claimIdsOption,
        format: formatOption,
        safeAddress: safeAddressOption,
    },
    ({ authToken, poolAddress, chain, claimIds, format, safeAddress }) =>
        Effect.gen(function* () {
            const jwtWallet = extractWalletFromJwt(authToken);
            const isSafe = Option.isSome(safeAddress);
            const wallet = Option.getOrElse(safeAddress, () => jwtWallet);
            const chainId = yield* getChainId(chain, undefined);

            const client = yield* BackendClientService;
            const claimIdList = claimIds.split(',').map(id => id.trim());

            const response = yield* client.underwrite(authToken, wallet, chainId, poolAddress, {
                claimIds: claimIdList,
            }, isSafe);

            for (const result of response.results) {
                yield* Console.log(
                    formatViewResult(
                        {
                            claimId: result.claimId,
                            status: result.status,
                            txHash: result.txHash,
                            errors: result.errors.length > 0 ? result.errors.join(', ') : 'none',
                        },
                        format as OutputFormat,
                    ),
                );
            }
        }).pipe(Effect.provide(BackendClientLive)),
).pipe(Command.withDescription('Underwrite claims via the Bulla backend'));

// ============================================================================
// TAP-CREDIT
// ============================================================================

const tapCreditCommand = Command.make(
    'tap-credit',
    {
        authToken: authTokenOption,
        poolAddress: poolAddressOption,
        chain: chainOption,
        requestsFile: requestsFileOption,
        format: formatOption,
        safeAddress: safeAddressOption,
    },
    ({ authToken, poolAddress, chain, requestsFile, format, safeAddress }) =>
        Effect.gen(function* () {
            const jwtWallet = extractWalletFromJwt(authToken);
            const isSafe = Option.isSome(safeAddress);
            const wallet = Option.getOrElse(safeAddress, () => jwtWallet);
            const chainId = yield* getChainId(chain, undefined);

            // Read and parse the requests file
            const fileContent = yield* Effect.try({
                try: () => readFileSync(requestsFile, 'utf-8'),
                catch: (err) => new Error(`Failed to read requests file: ${err instanceof Error ? err.message : String(err)}`),
            });

            const requests = yield* Effect.try({
                try: () => JSON.parse(fileContent) as readonly TapCreditRequestItem[],
                catch: (err) => new Error(`Failed to parse requests file: ${err instanceof Error ? err.message : String(err)}`),
            });

            const client = yield* BackendClientService;

            const response = yield* client.tapCredit(authToken, wallet, chainId, poolAddress, { requests }, isSafe);

            for (const result of response.results) {
                yield* Console.log(
                    formatViewResult(
                        {
                            index: result.index,
                            status: result.status,
                            txHash: result.txHash,
                            errors: result.errors.length > 0 ? result.errors.join(', ') : 'none',
                        },
                        format as OutputFormat,
                    ),
                );
            }
        }).pipe(Effect.provide(BackendClientLive)),
).pipe(Command.withDescription('Batch tap-credit requests via the Bulla backend'));

// ============================================================================
// EXPORT
// ============================================================================

export const backendCommands = [authenticateCommand, underwriteCommand, tapCreditCommand] as const;
