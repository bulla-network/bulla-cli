// INVMARKPAID-05 and INVMARKPAID-06 (bulla-specs mark-invoice-paid.md): `bulla invoice mark-paid execute`
// and `bulla frendlend mark-paid execute` against a Sepolia fork, for the creditor and for everyone
// it refuses.
import { createPublicClient, http, keccak256, parseAbi, toFunctionSelector, toHex, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bullaFrendLendV2Abi } from '../../src/infrastructure/abi/bulla-frendlend-v2.js';
import { bullaInvoiceAbi } from '../../src/infrastructure/abi/bulla-invoice.js';
import { runCli, runCliExecute } from './helpers/cli-runner.js';
import { approveCreateClaim, WETH_ADDRESS, wrapEthAndApprove } from './helpers/erc20-setup.js';
import { getNewTokenIdFromReceipt, getOfferIdFromReceipt } from './helpers/receipt-parser.js';
import { type AnvilInstance, startAnvil } from './setup/anvil.js';
import { ANVIL_ACCOUNTS, CONTRACTS, SEPOLIA_CHAIN_ID } from './setup/constants.js';

const forkUrl = process.env.SEPOLIA_RPC_URL;

/** Sepolia BullaClaimV2, which emits ClaimMarkedAsPaid. */
const BULLA_CLAIM_V2 = '0x0d9EF9d436fF341E500360a6B5E5750aB85BCCB6';
const CLAIM_MARKED_AS_PAID_TOPIC = keccak256(toHex('ClaimMarkedAsPaid(uint256)'));

const Status = { Pending: 0, Repaying: 1, Paid: 2, Rejected: 3, Rescinded: 4, Impaired: 5 } as const;
type StatusName = keyof typeof Status;

const ONE_WETH = 1_000_000_000_000_000_000n;
const DAY = 86_400;

const wethAbi = parseAbi(['function balanceOf(address) view returns (uint256)']);

type Kind = 'invoice' | 'frendlend';

interface Key {
    readonly address: string;
    readonly privateKey: Hex;
}

const creditor: Key = ANVIL_ACCOUNTS.account0 as Key;
const debtor: Key = ANVIL_ACCOUNTS.account1 as Key;

const newKey = (): Key => {
    const privateKey = generatePrivateKey();
    return { address: privateKeyToAccount(privateKey).address, privateKey };
};

describe.skipIf(!forkUrl)('bulla mark-paid (e2e)', () => {
    let anvil: AnvilInstance;
    let client: ReturnType<typeof createPublicClient>;
    /** Holds no claim: neither creditor nor debtor of anything. */
    const stranger = newKey();

    const rpc = async (method: string, params: unknown[]) => {
        const response = await fetch(anvil.rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1 }),
        });
        const body = (await response.json()) as { error?: { message: string } };
        if (body.error) throw new Error(`${method} failed: ${body.error.message}`);
    };

    const fund = (key: Key) => rpc('anvil_setBalance', [key.address, toHex(100n * ONE_WETH)]);

    const now = async () => Number((await client.getBlock()).timestamp);

    const warp = async (seconds: number) => {
        await rpc('evm_increaseTime', [seconds]);
        await rpc('evm_mine', []);
    };

    const chainArgs = () => ['--chain', String(SEPOLIA_CHAIN_ID), '--rpc-url', anvil.rpcUrl];

    // ------------------------------------------------------------------------
    // Setting up claims through the CLI
    // ------------------------------------------------------------------------

    const createInvoice = async (opts: { dueBy?: number; gracePeriod?: number } = {}): Promise<bigint> => {
        const result = runCliExecute([
            'invoice', 'create', 'execute', ...chainArgs(),
            '--debtor', debtor.address,
            '--creditor', creditor.address,
            '--amount', String(ONE_WETH),
            '--token', WETH_ADDRESS,
            '--description', 'INVMARKPAID e2e invoice',
            ...(opts.dueBy !== undefined ? ['--due-by', String(opts.dueBy)] : []),
            ...(opts.gracePeriod !== undefined ? ['--impairment-grace-period', String(opts.gracePeriod)] : []),
            '--private-key', creditor.privateKey,
        ]);
        return getNewTokenIdFromReceipt(anvil.rpcUrl, result.txHash as Hex);
    };

    const createLoan = async (opts: { termLength?: number; gracePeriod?: number } = {}): Promise<bigint> => {
        const offer = runCliExecute([
            'frendlend', 'offer-loan', 'execute', ...chainArgs(),
            '--creditor', creditor.address,
            '--debtor', debtor.address,
            '--amount', String(ONE_WETH),
            '--token', WETH_ADDRESS,
            '--term-length', String(opts.termLength ?? 30 * DAY),
            '--interest-rate-bps', '0',
            '--periods-per-year', '0',
            ...(opts.gracePeriod !== undefined ? ['--impairment-grace-period', String(opts.gracePeriod)] : []),
            '--description', 'INVMARKPAID e2e loan',
            '--private-key', creditor.privateKey,
        ]);
        const offerId = await getOfferIdFromReceipt(anvil.rpcUrl, offer.txHash as Hex);
        const accept = runCliExecute([
            'frendlend', 'accept-loan', 'execute', ...chainArgs(),
            '--offer-id', String(offerId),
            '--private-key', debtor.privateKey,
        ]);
        return getNewTokenIdFromReceipt(anvil.rpcUrl, accept.txHash as Hex);
    };

    /** A claim with the given status, and some of it paid unless it's Pending. */
    const createClaim = async (kind: Kind, status: 'Pending' | 'Repaying' | 'Impaired' | 'Paid'): Promise<bigint> => {
        const impaired = status === 'Impaired';
        const claimId =
            kind === 'invoice'
                ? await createInvoice(impaired ? { dueBy: (await now()) + DAY, gracePeriod: DAY } : {})
                : await createLoan(impaired ? { termLength: DAY, gracePeriod: DAY } : {});

        if (status === 'Repaying' || status === 'Impaired') pay(kind, claimId, ONE_WETH / 4n);
        if (status === 'Paid') pay(kind, claimId, ONE_WETH);
        if (impaired) {
            await warp(3 * DAY);
            runCliExecute([
                kind, kind === 'invoice' ? 'impair' : 'impair-loan', 'execute', ...chainArgs(),
                '--claim-id', String(claimId),
                '--private-key', creditor.privateKey,
            ]);
        }

        expect((await readClaim(kind, claimId)).status).toBe(Status[status]);
        return claimId;
    };

    const pay = (kind: Kind, claimId: bigint, amount: bigint) =>
        runCliExecute([
            kind, kind === 'invoice' ? 'pay' : 'pay-loan', 'execute', ...chainArgs(),
            '--claim-id', String(claimId),
            '--payment-amount', String(amount),
            '--private-key', debtor.privateKey,
        ]);

    const cancelInvoice = (claimId: bigint, by: Key) =>
        runCliExecute([
            'invoice', 'cancel', 'execute', ...chainArgs(),
            '--claim-id', String(claimId),
            '--note', 'INVMARKPAID e2e',
            '--private-key', by.privateKey,
        ]);

    const transferClaim = (kind: Kind, claimId: bigint, to: Key) =>
        runCliExecute([
            kind, 'transfer-nft', 'execute', ...chainArgs(),
            '--from', creditor.address,
            '--to', to.address,
            '--claim-id', String(claimId),
            '--private-key', creditor.privateKey,
        ]);

    // ------------------------------------------------------------------------
    // Reading the chain
    // ------------------------------------------------------------------------

    const readClaim = async (kind: Kind, claimId: bigint) => {
        const claim =
            kind === 'invoice'
                ? await client.readContract({ address: CONTRACTS.bullaInvoice, abi: bullaInvoiceAbi, functionName: 'getInvoice', args: [claimId] })
                : await client.readContract({ address: CONTRACTS.frendLendV2, abi: bullaFrendLendV2Abi, functionName: 'getLoan', args: [claimId] });
        return { status: claim.status, paidAmount: claim.paidAmount };
    };

    const wethBalances = async () => {
        const balanceOf = (address: string) =>
            client.readContract({ address: WETH_ADDRESS, abi: wethAbi, functionName: 'balanceOf', args: [address as Hex] });
        return { creditor: await balanceOf(creditor.address), debtor: await balanceOf(debtor.address) };
    };

    const markPaid = (kind: Kind, claimId: bigint, key: Key) =>
        runCli([
            kind, 'mark-paid', 'execute', ...chainArgs(),
            '--claim-id', String(claimId),
            '--private-key', key.privateKey,
            '--format', 'json',
        ]);

    beforeAll(async () => {
        anvil = await startAnvil(forkUrl!);
        client = createPublicClient({ transport: http(anvil.rpcUrl) });

        for (const controller of [CONTRACTS.bullaInvoice, CONTRACTS.frendLendV2]) {
            await approveCreateClaim(anvil.rpcUrl, creditor.privateKey, controller);
            await approveCreateClaim(anvil.rpcUrl, debtor.privateKey, controller);
        }
        // The creditor lends WETH through FrendLend; the debtor pays invoices and loans back in WETH.
        await wrapEthAndApprove(anvil.rpcUrl, creditor.privateKey, CONTRACTS.frendLendV2, 50n * ONE_WETH);
        await wrapEthAndApprove(anvil.rpcUrl, debtor.privateKey, CONTRACTS.bullaInvoice, 20n * ONE_WETH);
        await wrapEthAndApprove(anvil.rpcUrl, debtor.privateKey, CONTRACTS.frendLendV2, 20n * ONE_WETH);
        await fund(stranger);
    });

    afterAll(() => {
        anvil?.stop();
    });

    // ========================================================================
    // INVMARKPAID-05 The creditor marks an open invoice or loan paid
    // ========================================================================

    describe('INVMARKPAID-05 The creditor marks an open invoice or loan paid', () => {
        /** Mark the claim paid with `key`, and check R2: Paid, nothing else changed, the event emitted. */
        const expectMarkedPaid = async (kind: Kind, claimId: bigint, key: Key) => {
            const before = await readClaim(kind, claimId);
            const balancesBefore = await wethBalances();

            const result = markPaid(kind, claimId, key);

            expect(result.exitCode, result.stderr).toBe(0);
            const output = JSON.parse(result.stdout) as { txHash: Hex; chainId: number; blockNumber: number };
            expect(output.chainId).toBe(SEPOLIA_CHAIN_ID);

            const receipt = await client.getTransactionReceipt({ hash: output.txHash });
            expect(receipt.status).toBe('success');
            expect(Number(receipt.blockNumber)).toBe(output.blockNumber);
            const marked = receipt.logs.filter(
                log => log.address.toLowerCase() === BULLA_CLAIM_V2.toLowerCase() && log.topics[0] === CLAIM_MARKED_AS_PAID_TOPIC,
            );
            expect(marked.map(log => BigInt(log.topics[1]!))).toEqual([claimId]);

            expect(await readClaim(kind, claimId)).toEqual({ status: Status.Paid, paidAmount: before.paidAmount });
            expect(await wethBalances()).toEqual(balancesBefore);
        };

        describe.each(['invoice', 'frendlend'] as const)('%s', kind => {
            it.each(['Pending', 'Repaying', 'Impaired'] as const)('marks a %s claim paid', async status => {
                const claimId = await createClaim(kind, status);
                if (status !== 'Pending') expect((await readClaim(kind, claimId)).paidAmount).toBe(ONE_WETH / 4n);

                await expectMarkedPaid(kind, claimId, creditor);
            });

            it('lets the current creditor mark it paid after the NFT was transferred to them', async () => {
                const claimId = await createClaim(kind, 'Repaying');
                const newCreditor = newKey();
                await fund(newCreditor);
                transferClaim(kind, claimId, newCreditor);

                await expectMarkedPaid(kind, claimId, newCreditor);
            });
        });
    });

    // ========================================================================
    // INVMARKPAID-06 Anyone else, or a closed claim, is refused
    // ========================================================================

    describe('INVMARKPAID-06 Anyone else, or a closed claim, is refused', () => {
        /**
         * Run mark-paid with `key` and check it fails with the contract's error, prints no result and
         * leaves the claim as it was. The node refuses the call when estimating gas, so nothing is
         * sent: the key's nonce doesn't move and there is no transaction hash to name.
         */
        const expectRefused = async (kind: Kind, claimId: bigint, key: Key, reason: 'NotCreditor' | 'ClaimNotPending') => {
            const before = await readClaim(kind, claimId);
            const nonceBefore = await client.getTransactionCount({ address: key.address as Hex });

            const result = markPaid(kind, claimId, key);

            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toMatch(/"txHash"/);
            expect(`${result.stdout}\n${result.stderr}`).toContain(`custom error ${toFunctionSelector(`function ${reason}()`)}`);
            expect(await client.getTransactionCount({ address: key.address as Hex })).toBe(nonceBefore);
            expect(await readClaim(kind, claimId)).toEqual(before);
        };

        describe.each(['invoice', 'frendlend'] as const)('%s', kind => {
            it.each([
                ['the debtor', () => debtor],
                ['a stranger', () => stranger],
            ])('refuses %s on an open claim', async (_label, key) => {
                const claimId = await createClaim(kind, 'Repaying');
                await expectRefused(kind, claimId, key(), 'NotCreditor');
            });

            it('refuses the former creditor after the NFT was transferred', async () => {
                const claimId = await createClaim(kind, 'Pending');
                const newCreditor = newKey();
                await fund(newCreditor);
                transferClaim(kind, claimId, newCreditor);

                await expectRefused(kind, claimId, creditor, 'NotCreditor');
            });

            it('refuses the creditor once the claim is paid', async () => {
                const claimId = await createClaim(kind, 'Paid');
                await expectRefused(kind, claimId, creditor, 'ClaimNotPending');
            });

            it('refuses the creditor once the claim is marked paid', async () => {
                const claimId = await createClaim(kind, 'Pending');
                expect(markPaid(kind, claimId, creditor).exitCode).toBe(0);
                await expectRefused(kind, claimId, creditor, 'ClaimNotPending');
            });
        });

        it.each([
            ['Rejected', debtor],
            ['Rescinded', creditor],
        ] as [StatusName, Key][])('refuses the creditor on a %s invoice', async (status, cancelledBy) => {
            const claimId = await createInvoice();
            cancelInvoice(claimId, cancelledBy);
            expect((await readClaim('invoice', claimId)).status).toBe(Status[status]);

            await expectRefused('invoice', claimId, creditor, 'ClaimNotPending');
        });
    });
});
