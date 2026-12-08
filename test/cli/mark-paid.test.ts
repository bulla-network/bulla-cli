// INVMARKPAID-01 to INVMARKPAID-04 (bulla-specs mark-invoice-paid.md): `bulla invoice mark-paid` and
// `bulla frendlend mark-paid`, run in-process. The signer is a fake and the network is blocked, so
// these tests also show that build and execute read nothing on chain (R3).
import { registry } from '@bulla/registry';
import { Command } from '@effect/cli';
import { NodeContext } from '@effect/platform-node';
import { Effect, Exit, Layer } from 'effect';
import { encodeFunctionData, parseAbi } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frendlendCommand } from '../../src/cli/commands/frendlend.js';
import { invoiceCommand } from '../../src/cli/commands/invoice.js';
import { SUPPORTED_CHAIN_IDS } from '../../src/domain/types/eth.js';
import { BuildModeLayers } from '../../src/infrastructure/layers.js';

/** What the fake signer was asked to do, and how the fake chain answers. */
const signer = vi.hoisted(() => ({
    created: [] as { privateKey: string; rpcUrl: string | undefined }[],
    sent: [] as { chainId: number; tx: { to: string; value: string; data: string } }[],
    receiptStatus: 'success' as 'success' | 'reverted',
}));

const TX_HASH = '0x5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a';
const BLOCK_NUMBER = 4242n;
const PRIVATE_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

vi.mock('../../src/infrastructure/layers.js', async importOriginal => {
    const original = await importOriginal<typeof import('../../src/infrastructure/layers.js')>();
    const { Effect, Layer } = await import('effect');
    const { SignerService } = await import('../../src/application/ports/signer-port.js');
    return {
        ...original,
        makeSignerLayer: (privateKey: string, rpcUrl?: string) => {
            signer.created.push({ privateKey, rpcUrl });
            return Layer.succeed(SignerService, {
                getAddress: () => Effect.die('mark-paid must not ask for the signer address'),
                signAndSend: (chainId, tx) =>
                    Effect.sync(() => {
                        signer.sent.push({ chainId, tx: { to: tx.to, value: tx.value, data: tx.data } });
                        return TX_HASH;
                    }),
                waitForReceipt: () => Effect.succeed({ status: signer.receiptStatus, blockNumber: BLOCK_NUMBER }),
            });
        },
    };
});

const bulla = Command.make('bulla', {}).pipe(Command.withSubcommands([invoiceCommand, frendlendCommand]));
const runBulla = Command.run(bulla, { name: 'bulla', version: '0.0.0-test' });

interface Run {
    readonly ok: boolean;
    readonly stdout: string;
    readonly error: string;
}

let logged: string[] = [];

/** Run `bulla <args>` in-process, as the CLI entry point does, and capture what it prints. */
const run = async (...args: string[]): Promise<Run> => {
    logged = [];
    const exit = await Effect.runPromiseExit(
        runBulla(['node', 'bulla', ...args]).pipe(Effect.provide(Layer.merge(BuildModeLayers, NodeContext.layer))),
    );
    const error = Exit.isFailure(exit)
        ? exit.cause._tag === 'Fail'
            ? String((exit.cause.error as { message?: string }).message ?? exit.cause.error)
            : String(exit.cause)
        : '';
    return { ok: Exit.isSuccess(exit), stdout: logged.join('\n'), error };
};

beforeEach(() => {
    signer.created.length = 0;
    signer.sent.length = 0;
    signer.receiptStatus = 'success';
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => void logged.push(parts.join(' ')));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
        throw new Error(`mark-paid must not use the network (fetch ${String(input)})`);
    });
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ============================================================================
// Expected transactions, from @bulla/registry and the function signatures alone
// ============================================================================

const markPaidAbi = parseAbi(['function markInvoiceAsPaid(uint256 claimId)', 'function markLoanAsPaid(uint256 claimId)']);

const KINDS = [
    { command: 'invoice', registryKey: 'bullaInvoice', functionName: 'markInvoiceAsPaid', contractName: 'BullaInvoice' },
    { command: 'frendlend', registryKey: 'frendLendV2', functionName: 'markLoanAsPaid', contractName: 'BullaFrendLendV2' },
] as const;

type Kind = (typeof KINDS)[number];

const v2Address = (chainId: number, kind: Kind): string | undefined =>
    registry.networks[String(chainId)]?.contracts['bulla-contracts-v2']?.[kind.registryKey];

/** Supported chains where @bulla/registry lists BullaInvoice and BullaFrendLend. */
const DEPLOYED_CHAINS = SUPPORTED_CHAIN_IDS.filter(id => KINDS.every(kind => v2Address(id, kind)));

/** Supported chains with no V2 contracts in @bulla/registry (Redbelly today). */
const UNDEPLOYED_CHAINS = SUPPORTED_CHAIN_IDS.filter(id => !DEPLOYED_CHAINS.includes(id));

const CLAIM_IDS = [0, 1, 7, 1234, 9_007_199_254_740_991];

const expectedTx = (chainId: number, kind: Kind, claimId: number) => ({
    to: v2Address(chainId, kind)!,
    value: '0',
    data: encodeFunctionData({ abi: markPaidAbi, functionName: kind.functionName, args: [BigInt(claimId)] }),
    operation: 0,
});

it('covers every supported chain, deployed or not', () => {
    expect(DEPLOYED_CHAINS).toContain(11155111);
    expect([...DEPLOYED_CHAINS, ...UNDEPLOYED_CHAINS].sort()).toEqual([...SUPPORTED_CHAIN_IDS].sort());
});

// ============================================================================
// INVMARKPAID-01 and INVMARKPAID-02: building the transaction
// ============================================================================

describe.each(KINDS)('INVMARKPAID-01/02 bulla $command mark-paid build', kind => {
    describe.each(DEPLOYED_CHAINS)('on chain %i', chainId => {
        it.each(CLAIM_IDS)('prints the %s transaction as JSON, with no key and no RPC', async claimId => {
            const result = await run(kind.command, 'mark-paid', 'build', '--chain', String(chainId), '--claim-id', String(claimId), '--format', 'json');

            expect(result).toMatchObject({ ok: true, error: '' });
            const tx = JSON.parse(result.stdout);
            expect({ ...tx, to: tx.to.toLowerCase() }).toEqual({ ...expectedTx(chainId, kind, claimId), to: v2Address(chainId, kind)!.toLowerCase() });
            expect(signer.created).toEqual([]);
            expect(fetch).not.toHaveBeenCalled();
        });

        it('prints the same transaction in human format, the default', async () => {
            const claimId = 42;
            const result = await run(kind.command, 'mark-paid', 'build', '--chain', String(chainId), '--claim-id', String(claimId));

            expect(result.ok).toBe(true);
            const expected = expectedTx(chainId, kind, claimId);
            expect(result.stdout).toContain(`(${chainId})`);
            expect(result.stdout.toLowerCase()).toContain(`to:        ${expected.to.toLowerCase()}`);
            expect(result.stdout).toContain('Value:     0 wei');
            expect(result.stdout.split('\n').at(-1)).toBe(expected.data);
            expect(signer.created).toEqual([]);
            expect(fetch).not.toHaveBeenCalled();
        });
    });
});

// ============================================================================
// INVMARKPAID-03: sending it
// ============================================================================

describe.each(KINDS)('INVMARKPAID-03 bulla $command mark-paid execute', kind => {
    const build = async (chainId: number, claimId: number) =>
        JSON.parse((await run(kind.command, 'mark-paid', 'build', '--chain', String(chainId), '--claim-id', String(claimId), '--format', 'json')).stdout);

    describe.each(DEPLOYED_CHAINS)('on chain %i', chainId => {
        it.each([
            ['without --rpc-url', [] as string[], undefined],
            ['with --rpc-url', ['--rpc-url', 'http://rpc.invalid'], 'http://rpc.invalid'],
        ])('sends what build prints, %s, and prints the hash, chain and block', async (_label, rpcArgs, rpcUrl) => {
            const claimId = 77;
            const built = await build(chainId, claimId);

            const result = await run(
                kind.command, 'mark-paid', 'execute',
                '--chain', String(chainId), '--claim-id', String(claimId),
                '--private-key', PRIVATE_KEY, ...rpcArgs, '--format', 'json',
            );

            expect(result).toMatchObject({ ok: true, error: '' });
            expect(signer.created).toEqual([{ privateKey: PRIVATE_KEY, rpcUrl }]);
            expect(signer.sent).toEqual([{ chainId, tx: { to: built.to, value: built.value, data: built.data } }]);
            expect(JSON.parse(result.stdout)).toEqual({ txHash: TX_HASH, chainId, blockNumber: Number(BLOCK_NUMBER) });
            expect(fetch).not.toHaveBeenCalled();
        });
    });

    it('prints the hash, chain and block in human format, the default', async () => {
        const result = await run(kind.command, 'mark-paid', 'execute', '--chain', '11155111', '--claim-id', '5', '--private-key', PRIVATE_KEY);

        expect(result.ok).toBe(true);
        expect(result.stdout).toContain(TX_HASH);
        expect(result.stdout).toContain('(11155111)');
        expect(result.stdout).toContain(`Block:  ${BLOCK_NUMBER}`);
    });

    it.each(['json', 'human'])('fails naming the transaction hash when it reverts, printing no result (%s)', async format => {
        signer.receiptStatus = 'reverted';

        const result = await run(
            kind.command, 'mark-paid', 'execute',
            '--chain', '11155111', '--claim-id', '5', '--private-key', PRIVATE_KEY, '--format', format,
        );

        expect(result.ok).toBe(false);
        expect(result.error).toContain(TX_HASH);
        expect(result.error).toContain('reverted');
        expect(result.stdout).toBe('');
        expect(signer.sent).toHaveLength(1);
    });
});

// ============================================================================
// INVMARKPAID-04: no chain, or an unsupported one
// ============================================================================

describe.each(KINDS)('INVMARKPAID-04 bulla $command mark-paid with no usable chain', kind => {
    const modes = [
        ['build', [] as string[]],
        ['execute', ['--private-key', PRIVATE_KEY]],
        ['execute', ['--private-key', PRIVATE_KEY, '--rpc-url', 'http://rpc.invalid']],
    ] as const;

    describe.each(modes)('%s %j', (mode, extra) => {
        it.each([0, 2, 5, 999, 11155112, -1])('fails on --chain %i saying it is unsupported, printing and sending nothing', async chainId => {
            const result = await run(kind.command, 'mark-paid', mode, '--chain', String(chainId), '--claim-id', '1', ...extra);

            expect(result.ok).toBe(false);
            expect(result.error).toBe(`Unsupported chain ID: ${chainId}`);
            expect(result.stdout).toBe('');
            expect(signer.sent).toEqual([]);
            expect(fetch).not.toHaveBeenCalled();
        });

        it('fails with no --chain, printing and sending nothing', async () => {
            const result = await run(kind.command, 'mark-paid', mode, '--claim-id', '1', ...extra);

            expect(result.ok).toBe(false);
            expect(result.error).toMatch(/chain id is required/i);
            expect(result.stdout).toBe('');
            expect(signer.sent).toEqual([]);
            expect(fetch).not.toHaveBeenCalled();
        });

        it.each(UNDEPLOYED_CHAINS)('fails on chain %i, where @bulla/registry has no contract, printing and sending nothing', async chainId => {
            const result = await run(kind.command, 'mark-paid', mode, '--chain', String(chainId), '--claim-id', '1', ...extra);

            expect(result.ok).toBe(false);
            expect(result.error).toBe(`No ${kind.contractName} contract found for chain ${chainId}`);
            expect(result.stdout).toBe('');
            expect(signer.sent).toEqual([]);
        });
    });
});
