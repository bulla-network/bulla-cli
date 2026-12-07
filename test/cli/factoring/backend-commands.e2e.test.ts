import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverMessageAddress } from 'viem';
import { runCli, runCliAsync } from '../../e2e/helpers/cli-runner.js';

// ============================================================================
// Test constants
// ============================================================================

const TEST_PRIVATE_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // Hardhat #0
const TEST_ACCOUNT = privateKeyToAccount(TEST_PRIVATE_KEY);
const TEST_WALLET = TEST_ACCOUNT.address;
const TEST_POOL = '0xa5e94f122d421c9579a5cb1e687f55e109ba270b';
const TEST_CHAIN = '11155111';

// Build a JWT with the test wallet so extractWalletFromJwt works
const JWT_PAYLOAD = Buffer.from(JSON.stringify({ wallet: TEST_WALLET, exp: 9999999999 })).toString('base64');
const FAKE_JWT = `eyJhbGciOiJIUzI1NiJ9.${JWT_PAYLOAD}.fake-signature`;

/** Bulla's sign-in message for a wallet, as the auth backend issues it. */
const signInMessage = (wallet: string, nonce: string, chainId: number) =>
    [
        'Bulla Banker wants you to sign in with your Ethereum account:',
        wallet,
        '',
        'URI: https://banker.bulla.network/#/onboard',
        'Version: 2',
        `Nonce: ${nonce}`,
        `Chain ID: ${chainId}`,
        `Issued At: ${new Date().toISOString()}`,
    ].join('\n');

// ============================================================================
// Mock HTTP server
// ============================================================================

const TEST_SAFE = '0x1234567890abcdef1234567890abcdef12345678';

let mockServer: Server;
let mockPort: number;
let tmpDir: string;
let lastRequestedUrl: string;
/** Every request the mock backend received, in order, with its body. */
const requestLog: { method: string; url: string; body: string }[] = [];

/** Networks the mock backend supports for sign-in (a subset of Bulla's, enough for the tests). */
const MOCK_SUPPORTED_CHAINS = [1, 8453, 11155111];

interface PendingMessage {
    readonly message: string;
    /** The network the message names: the one asked for, or 1 when none was. */
    readonly chainId: number;
}

interface Session {
    readonly wallet: string; // lowercase
    /** The network a contract's session counts on, or null for a session from recovery (every network). */
    readonly chainId: number | null;
}

/**
 * A contract account (EIP-1271) as the mock chain knows it: deployed on one network, where its
 * isValidSignature answers for the EIP-191 hash of a message.
 */
interface MockContractAccount {
    readonly chainId: number;
    readonly isValidSignature: (message: string, signature: string) => Promise<boolean>;
}

/**
 * Mock backend state. Like the real one, it issues one sign-in message per wallet, accepts a
 * signature of it once, and accepts only session tokens it issued, for the wallet they belong to
 * and, for a contract's session, on its network only.
 */
const issuedMessages = new Map<string, PendingMessage>(); // wallet (lowercase) -> pending sign-in message
const sessions = new Map<string, Session>(); // session token -> session
const contractAccounts = new Map<string, MockContractAccount>(); // wallet (lowercase) -> contract
let refuseVerify = false;
let nodeDown = false;

const issueSession = (wallet: string, chainId: number | null): string => {
    const payload = Buffer.from(JSON.stringify({ wallet, exp: 9999999999, sid: randomUUID() })).toString('base64');
    const token = `eyJhbGciOiJIUzI1NiJ9.${payload}.mock-signature`;
    sessions.set(token, { wallet: wallet.toLowerCase(), chainId });
    return token;
};

/** Session of the request's bearer token, or undefined if the backend didn't issue it. */
const requestSession = (req: IncomingMessage): Session | undefined => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    return token ? sessions.get(token) : undefined;
};

/**
 * True when the request carries a session the backend accepts for the wallet in its path, on the
 * network the request names (`chain_id`), for a contract's session.
 */
const isAuthorized = (req: IncomingMessage, pathWallet: string, isSafe: boolean, query: URLSearchParams): boolean => {
    const session = requestSession(req);
    if (!session) return false;
    if (session.chainId !== null && query.get('chain_id') !== String(session.chainId)) return false;
    // Safe requests are made with an owner's session; the mock doesn't model Safe owners.
    return isSafe || session.wallet === pathWallet.toLowerCase();
};

const unauthorized = (res: ServerResponse) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
};

/** An error answer as the .NET backend writes it: the reason as a JSON string. */
const refuse = (res: ServerResponse, status: number, reason: string) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reason));
};

/** R7: hex, with or without 0x, of 1 to 65,536 bytes. */
const isWellFormedSignature = (signature: string): boolean => {
    const hex = signature.startsWith('0x') ? signature.slice(2) : signature;
    return /^[0-9a-fA-F]*$/.test(hex) && hex.length > 0 && hex.length % 2 === 0 && hex.length <= 2 * 65_536;
};

/** Read the full request body as a string. */
const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
        let data = '';
        req.on('data', (chunk: Buffer) => (data += chunk.toString()));
        req.on('end', () => resolve(data));
    });

/** Route handler for the mock backend. */
const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '';
    const method = req.method ?? 'GET';
    lastRequestedUrl = url;
    const pathname = url.split('?')[0];
    const query = new URLSearchParams(url.split('?')[1] ?? '');
    const body = await readBody(req);
    requestLog.push({ method, url, body });

    const isSafe = query.get('account_type') === 'gnosis';

    // GET /message/{wallet}?chain_id={chainId}
    const messageMatch = method === 'GET' ? pathname.match(/^\/message\/(0x[0-9a-fA-F]{40})$/) : null;
    if (messageMatch) {
        const wallet = messageMatch[1];
        const named = query.get('chain_id');
        const chainId = named === null ? 1 : Number(named);
        if (named !== null && (!/^\d+$/.test(named) || !MOCK_SUPPORTED_CHAINS.includes(chainId))) {
            refuse(res, 400, 'Unsupported network');
            return;
        }
        const message = signInMessage(wallet, randomUUID().replace(/-/g, ''), chainId);
        issuedMessages.set(wallet.toLowerCase(), { message, chainId });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message }));
        return;
    }

    // POST /verify/{wallet}
    const verifyMatch = method === 'POST' ? pathname.match(/^\/verify\/(0x[0-9a-fA-F]{40})$/) : null;
    if (verifyMatch) {
        const signature = body;
        const pathWallet = verifyMatch[1];
        const wallet = pathWallet.toLowerCase();

        const pending = issuedMessages.get(wallet);
        if (!pending || refuseVerify) {
            issuedMessages.delete(wallet);
            unauthorized(res);
            return;
        }
        if (!isWellFormedSignature(signature)) {
            refuse(res, 400, 'Invalid signature');
            return;
        }

        // R9: recovery first; the wallet's contract only when recovery doesn't give the wallet.
        let session: Session | undefined;
        try {
            const recovered = await recoverMessageAddress({ message: pending.message, signature: signature as `0x${string}` });
            if (recovered.toLowerCase() === wallet) session = { wallet, chainId: null };
        } catch {
            // Not a recoverable signature (e.g. not 65 bytes): ask the contract.
        }
        if (!session) {
            if (nodeDown) {
                refuse(res, 503, 'Signature could not be checked');
                return;
            }
            const contract = contractAccounts.get(wallet);
            if (contract && contract.chainId === pending.chainId && (await contract.isValidSignature(pending.message, signature))) {
                session = { wallet, chainId: pending.chainId };
            }
        }
        if (!session) {
            refuse(res, 400, 'Did not recover expected address');
            return;
        }

        // The message is used up only by a successful sign-in.
        issuedMessages.delete(wallet);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: issueSession(pathWallet, session.chainId), chainId: session.chainId }));
        return;
    }

    // POST /underwrite/{wallet}/chain/{chainId}/pool/{poolAddress}
    const underwriteMatch =
        method === 'POST' ? pathname.match(/^\/underwrite\/(0x[0-9a-fA-F]+)\/chain\/\d+\/pool\/0x[0-9a-fA-F]+$/) : null;
    if (underwriteMatch) {
        if (!isAuthorized(req, underwriteMatch[1], isSafe, query)) {
            unauthorized(res);
            return;
        }
        const { claimIds } = JSON.parse(body) as { claimIds: string[] };
        const results = claimIds.map((claimId) => ({
            claimId,
            status: 'Ok',
            txHash: '0x' + 'ab'.repeat(32),
            errors: [],
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ results }));
        return;
    }

    // POST /tapCredit/batch/{wallet}/chain/{chainId}/pool/{poolAddress}
    const tapCreditMatch =
        method === 'POST'
            ? pathname.match(/^\/tapCredit\/batch\/(0x[0-9a-fA-F]+)\/chain\/\d+\/pool\/0x[0-9a-fA-F]+$/)
            : null;
    if (tapCreditMatch) {
        if (!isAuthorized(req, tapCreditMatch[1], isSafe, query)) {
            unauthorized(res);
            return;
        }
        const { requests } = JSON.parse(body) as { requests: unknown[] };
        const results = requests.map((_, index) => ({
            index,
            status: 'Ok',
            txHash: '0x' + 'cd'.repeat(32),
            errors: [],
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ results }));
        return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Unknown route: ${method} ${url}` }));
};

/** Env vars that point the CLI at the mock server. */
const mockEnv = () => ({
    BULLA_AUTH_URL: `http://127.0.0.1:${mockPort}`,
    BULLA_UW_URL: `http://127.0.0.1:${mockPort}`,
});

// ============================================================================
// Setup / teardown
// ============================================================================

beforeAll(async () => {
    // FAKE_JWT stands for a session the backend issued to TEST_WALLET earlier.
    sessions.set(FAKE_JWT, { wallet: TEST_WALLET.toLowerCase(), chainId: null });

    tmpDir = join(tmpdir(), `bulla-cli-test-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });

    mockServer = createServer((req, res) => {
        handleRequest(req, res).catch(() => {
            res.writeHead(500);
            res.end();
        });
    });

    await new Promise<void>((resolve) => {
        mockServer.listen(0, '127.0.0.1', () => {
            const addr = mockServer.address();
            mockPort = typeof addr === 'object' && addr ? addr.port : 0;
            resolve();
        });
    });
});

afterAll(async () => {
    rmSync(tmpDir, { recursive: true, force: true });
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
});

// ============================================================================
// authenticate command
// ============================================================================

describe('factoring authenticate', () => {
    it('fails when --private-key is missing', () => {
        const result = runCli(['factoring', 'authenticate']);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('authenticates successfully with a valid private key', async () => {
        const result = await runCliAsync(
            ['factoring', 'authenticate', '--private-key', TEST_PRIVATE_KEY],
            mockEnv(),
        );
        expect(result.exitCode).toBe(0);
        // The output should be a JWT (three dot-separated base64 segments)
        expect(result.stdout).toMatch(/^[A-Za-z0-9_+/=-]+\.[A-Za-z0-9_+/=-]+\.[A-Za-z0-9_+/=-]+$/);

        // Decode the JWT payload and verify the wallet
        const payload = JSON.parse(Buffer.from(result.stdout.split('.')[1], 'base64').toString());
        expect(payload.wallet.toLowerCase()).toBe(TEST_WALLET.toLowerCase());
    });
});

// ============================================================================
// SIGNIN-12 Signing in from the CLI (bulla-specs signin.md)
// ============================================================================

describe('SIGNIN-12 Signing in from the CLI', () => {
    const authenticate = (privateKey: string) =>
        runCliAsync(['factoring', 'authenticate', '--private-key', privateKey], mockEnv());

    const underwrite = (token: string) =>
        runCliAsync(
            [
                'factoring', 'underwrite',
                '--auth-token', token,
                '--pool-address', TEST_POOL,
                '--chain', TEST_CHAIN,
                '--claim-ids', '7',
                '--format', 'json',
            ],
            mockEnv(),
        );

    const tapCredit = (token: string) => {
        const requestsFile = join(tmpDir, `requests-signin-${randomUUID()}.json`);
        writeFileSync(requestsFile, JSON.stringify([{ description: 'SIGNIN-12', dueBy: 1700000000, amount: '1000' }]));
        return runCliAsync(
            [
                'factoring', 'tap-credit',
                '--auth-token', token,
                '--pool-address', TEST_POOL,
                '--chain', TEST_CHAIN,
                '--requests-file', requestsFile,
                '--format', 'json',
            ],
            mockEnv(),
        );
    };

    // "Given any private key": a fixed well-known key plus freshly generated ones.
    const privateKeys = [TEST_PRIVATE_KEY, generatePrivateKey(), generatePrivateKey()];

    it.each(privateKeys)(
        'signs the message Bulla issued for the wallet of %s, prints its session token, and the other factoring commands accept it',
        async (privateKey) => {
            const wallet = privateKeyToAccount(privateKey as `0x${string}`).address;

            const auth = await authenticate(privateKey);
            expect(auth.stderr).toBe('');
            expect(auth.exitCode).toBe(0);

            // The CLI prints exactly the session token the backend issued for this wallet, and nothing else.
            const token = auth.stdout;
            expect(sessions.get(token)).toEqual({ wallet: wallet.toLowerCase(), chainId: null });
            // Its message was consumed by a successful verify, so it can't be used again.
            expect(issuedMessages.has(wallet.toLowerCase())).toBe(false);
            // It asked for the message naming no network.
            const messageRequest = requestLog.filter(r => r.method === 'GET' && r.url.startsWith(`/message/${wallet}`)).at(-1);
            expect(messageRequest?.url).toBe(`/message/${wallet}`);

            const uw = await underwrite(token);
            expect(uw.exitCode).toBe(0);
            expect(lastRequestedUrl).toContain(`/underwrite/${wallet}/`);
            expect(uw.stdout).toContain('"status": "Ok"');

            const tc = await tapCredit(token);
            expect(tc.exitCode).toBe(0);
            expect(lastRequestedUrl).toContain(`/tapCredit/batch/${wallet}/`);
            expect(tc.stdout).toContain('"status": "Ok"');
        },
    );

    it('a token the backend did not issue is refused by the other factoring commands', async () => {
        // Same shape and wallet as a real token, but never issued by the backend.
        const forged = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ wallet: TEST_WALLET, exp: 9999999999 })).toString('base64')}.forged`;

        const uw = await underwrite(forged);
        expect(uw.exitCode).toBeGreaterThanOrEqual(1);
        expect(uw.stdout).not.toContain('"status": "Ok"');

        const tc = await tapCredit(forged);
        expect(tc.exitCode).toBeGreaterThanOrEqual(1);
        expect(tc.stdout).not.toContain('"status": "Ok"');
    });

    it('prints no token when the backend refuses the signature', async () => {
        refuseVerify = true;
        const sessionsBefore = sessions.size;
        try {
            const auth = await authenticate(generatePrivateKey());
            expect(auth.exitCode).toBeGreaterThanOrEqual(1);
            expect(sessions.size).toBe(sessionsBefore);
            // stdout carries the error report, but no token-shaped line.
            expect(auth.stdout).toContain('HTTP 401');
            expect(auth.stdout.split('\n')).not.toContainEqual(expect.stringMatching(/^eyJ[\w+/=-]*\.[\w+/=-]+\.[\w+/=-]+$/));
        } finally {
            refuseVerify = false;
        }
    });
});

// ============================================================================
// SIGNIN-24 Signing in from the CLI with a signature made elsewhere (bulla-specs signin.md)
// ============================================================================

describe('SIGNIN-24 Signing in from the CLI with a signature made elsewhere', () => {
    /** Run the CLI and return stdout and stderr together, for checking what it told the user. */
    const output = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

    const askMessage = (wallet: string, chain: number | string) =>
        runCliAsync(['factoring', 'authenticate', '--wallet', wallet, '--chain', String(chain)], mockEnv());

    const signIn = (wallet: string, signature: string, chain?: number) =>
        runCliAsync(
            [
                'factoring', 'authenticate',
                '--wallet', wallet,
                ...(chain === undefined ? [] : ['--chain', String(chain)]),
                '--signature', signature,
            ],
            mockEnv(),
        );

    const underwriteOn = (token: string, chain: number) =>
        runCliAsync(
            [
                'factoring', 'underwrite',
                '--auth-token', token,
                '--pool-address', TEST_POOL,
                '--chain', String(chain),
                '--claim-ids', '24',
                '--format', 'json',
            ],
            mockEnv(),
        );

    const tapCreditOn = (token: string, chain: number) => {
        const requestsFile = join(tmpDir, `requests-signin24-${randomUUID()}.json`);
        writeFileSync(requestsFile, JSON.stringify([{ description: 'SIGNIN-24', dueBy: 1700000000, amount: '1000' }]));
        return runCliAsync(
            [
                'factoring', 'tap-credit',
                '--auth-token', token,
                '--pool-address', TEST_POOL,
                '--chain', String(chain),
                '--requests-file', requestsFile,
                '--format', 'json',
            ],
            mockEnv(),
        );
    };

    /** The body of the last /verify request for a wallet: what the CLI sent as its signature. */
    const lastVerifyBody = (wallet: string) =>
        requestLog.filter(r => r.method === 'POST' && r.url === `/verify/${wallet}`).at(-1)?.body;

    /**
     * Deploy a mock contract account on a network. It stands for any contract wallet (a smart wallet,
     * a post-quantum wallet, a Safe): its isValidSignature accepts an owner's signature of the message
     * followed by any further bytes, so the test can make signatures of any length.
     */
    const deployContractAccount = (chainId: number) => {
        const owner = privateKeyToAccount(generatePrivateKey());
        const wallet = privateKeyToAccount(generatePrivateKey()).address; // an address no key signs for here
        contractAccounts.set(wallet.toLowerCase(), {
            chainId,
            isValidSignature: async (message, signature) => {
                const hex = (signature.startsWith('0x') ? signature.slice(2) : signature).toLowerCase();
                try {
                    const recovered = await recoverMessageAddress({ message, signature: `0x${hex.slice(0, 130)}` });
                    return recovered === owner.address;
                } catch {
                    return false;
                }
            },
        });
        /** Sign elsewhere: the owner's signature, padded with `extraBytes` more bytes. */
        const sign = async (message: string, extraBytes: number) =>
            (await owner.signMessage({ message })) + 'ab'.repeat(extraBytes);
        return { wallet, sign };
    };

    // "Any network Bulla supports" and "any length": a few networks and lengths, up to the 65,536-byte cap.
    const cases = [
        { chainId: 8453, extraBytes: 0 },
        { chainId: 11155111, extraBytes: 2_000 },
        { chainId: 1, extraBytes: 30_000 },
    ];

    it.each(cases)(
        'a contract account on chain $chainId prints the message, signs in with a signature $extraBytes bytes longer than 65, and the other factoring commands accept its token on that network only',
        async ({ chainId, extraBytes }) => {
            const { wallet, sign } = deployContractAccount(chainId);

            // Step 1: the CLI prints exactly Bulla's sign-in message for that wallet on that network.
            const ask = await askMessage(wallet, chainId);
            expect(ask.stderr).toBe('');
            expect(ask.exitCode).toBe(0);
            expect(lastRequestedUrl).toBe(`/message/${wallet}?chain_id=${chainId}`);
            const pending = issuedMessages.get(wallet.toLowerCase());
            expect(ask.stdout).toBe(pending?.message);
            expect(ask.stdout).toContain(`Chain ID: ${chainId}`);

            // Step 2: sign elsewhere, then sign in with the wallet, the network and the signature.
            const signature = await sign(ask.stdout, extraBytes);
            const auth = await signIn(wallet, signature, chainId);
            expect(auth.exitCode).toBe(0);
            // The signature went out exactly as given, whatever its length.
            expect(lastVerifyBody(wallet)).toBe(signature);
            // stdout is exactly the session token, for that wallet on that network.
            const token = auth.stdout;
            expect(sessions.get(token)).toEqual({ wallet: wallet.toLowerCase(), chainId });
            expect(auth.stderr).toContain(`counts only on chain ${chainId}`);

            // The other factoring commands accept it on that network, naming it on the request.
            const uw = await underwriteOn(token, chainId);
            expect(uw.exitCode).toBe(0);
            expect(lastRequestedUrl).toContain(`/underwrite/${wallet}/chain/${chainId}/`);
            expect(new URLSearchParams(lastRequestedUrl.split('?')[1]).get('chain_id')).toBe(String(chainId));
            expect(uw.stdout).toContain('"status": "Ok"');

            const tc = await tapCreditOn(token, chainId);
            expect(tc.exitCode).toBe(0);
            expect(new URLSearchParams(lastRequestedUrl.split('?')[1]).get('chain_id')).toBe(String(chainId));
            expect(tc.stdout).toContain('"status": "Ok"');

            // ...and only on that network.
            const elsewhere = chainId === 8453 ? 11155111 : 8453;
            const other = await underwriteOn(token, elsewhere);
            expect(other.exitCode).toBeGreaterThanOrEqual(1);
            expect(other.stdout).not.toContain('"status": "Ok"');
        },
    );

    it('sends a signature at the 65,536-byte cap from --signature-file, exactly as written', async () => {
        const chainId = 8453;
        const { wallet, sign } = deployContractAccount(chainId);
        const ask = await askMessage(wallet, chainId);
        expect(ask.exitCode).toBe(0);

        const signature = await sign(ask.stdout, 65_536 - 65);
        const signatureFile = join(tmpDir, `signature-${randomUUID()}.txt`);
        writeFileSync(signatureFile, `${signature}\n`);

        const auth = await runCliAsync(
            ['factoring', 'authenticate', '--wallet', wallet, '--chain', String(chainId), '--signature-file', signatureFile],
            mockEnv(),
        );
        expect(auth.exitCode).toBe(0);
        expect(lastVerifyBody(wallet)).toBe(signature);
        expect(sessions.get(auth.stdout)).toEqual({ wallet: wallet.toLowerCase(), chainId });
    });

    it('sends the signature as given, without changing its case or adding 0x', async () => {
        const chainId = 11155111;
        const { wallet, sign } = deployContractAccount(chainId);
        const ask = await askMessage(wallet, chainId);

        const signature = (await sign(ask.stdout, 100)).slice(2).toUpperCase();
        const auth = await signIn(wallet, signature);
        expect(auth.exitCode).toBe(0);
        expect(lastVerifyBody(wallet)).toBe(signature);
        expect(sessions.get(auth.stdout)).toEqual({ wallet: wallet.toLowerCase(), chainId });
    });

    it('a wallet whose signature recovers to it signs in the same way, with a token good on every network', async () => {
        const account = privateKeyToAccount(generatePrivateKey());
        const ask = await askMessage(account.address, 8453);
        expect(ask.exitCode).toBe(0);
        expect(ask.stdout).toContain('Chain ID: 8453');

        const auth = await signIn(account.address, await account.signMessage({ message: ask.stdout }), 8453);
        expect(auth.exitCode).toBe(0);
        expect(auth.stderr).toBe('');
        expect(sessions.get(auth.stdout)).toEqual({ wallet: account.address.toLowerCase(), chainId: null });

        expect((await underwriteOn(auth.stdout, 8453)).exitCode).toBe(0);
        expect((await underwriteOn(auth.stdout, 11155111)).exitCode).toBe(0);
    });

    it('with a private key it signs in as in SIGNIN-12, naming no network', async () => {
        const auth = await runCliAsync(['factoring', 'authenticate', '--private-key', generatePrivateKey()], mockEnv());
        expect(auth.exitCode).toBe(0);
        const session = sessions.get(auth.stdout);
        expect(session?.chainId).toBeNull();
        const messageRequest = requestLog.filter(r => r.method === 'GET' && r.url.startsWith('/message/')).at(-1);
        expect(messageRequest?.url).not.toContain('chain_id');

        // A private key with a network is refused, not silently signed in on no network.
        const withChain = await runCliAsync(
            ['factoring', 'authenticate', '--private-key', generatePrivateKey(), '--chain', '8453'],
            mockEnv(),
        );
        expect(withChain.exitCode).toBeGreaterThanOrEqual(1);
        expect(output(withChain)).toContain('naming no network');
    });

    it('needs a network to print the message, and prints the backend refusing an unsupported one', async () => {
        const wallet = privateKeyToAccount(generatePrivateKey()).address;

        const noChain = await runCliAsync(['factoring', 'authenticate', '--wallet', wallet], mockEnv());
        expect(noChain.exitCode).toBeGreaterThanOrEqual(1);
        expect(output(noChain)).toContain('--chain is required');

        // 137 is a network the CLI knows but this backend refuses.
        const unsupported = await askMessage(wallet, 137);
        expect(unsupported.exitCode).toBeGreaterThanOrEqual(1);
        expect(output(unsupported)).toContain('Could not get the sign-in message (HTTP 400): Unsupported network');
        expect(issuedMessages.has(wallet.toLowerCase())).toBe(false);
    });

    it('prints the backend refusing a malformed or wrong signature, and the message stays usable', async () => {
        const chainId = 8453;
        const { wallet, sign } = deployContractAccount(chainId);
        const ask = await askMessage(wallet, chainId);

        const malformed = await signIn(wallet, '0xabc', chainId);
        expect(malformed.exitCode).toBeGreaterThanOrEqual(1);
        expect(output(malformed)).toContain('Sign-in refused (HTTP 400): Invalid signature');
        expect(lastVerifyBody(wallet)).toBe('0xabc');

        const notTheContracts = await signIn(wallet, '0x' + '11'.repeat(200), chainId);
        expect(notTheContracts.exitCode).toBeGreaterThanOrEqual(1);
        expect(output(notTheContracts)).toContain('Sign-in refused (HTTP 400): Did not recover expected address');

        // Nothing printed a token, and the message still signs the wallet in.
        const good = await signIn(wallet, await sign(ask.stdout, 10), chainId);
        expect(good.exitCode).toBe(0);
        expect(sessions.get(good.stdout)?.chainId).toBe(chainId);
    });

    it('prints that the signature could not be checked when the node fails, and the same signature works on retry', async () => {
        const chainId = 11155111;
        const { wallet, sign } = deployContractAccount(chainId);
        const ask = await askMessage(wallet, chainId);
        const signature = await sign(ask.stdout, 500);

        nodeDown = true;
        const sessionsBefore = sessions.size;
        try {
            const failed = await signIn(wallet, signature, chainId);
            expect(failed.exitCode).toBeGreaterThanOrEqual(1);
            expect(output(failed)).toContain('(HTTP 503): Signature could not be checked');
            expect(output(failed)).toContain('still usable');
            expect(sessions.size).toBe(sessionsBefore);
        } finally {
            nodeDown = false;
        }

        const retried = await signIn(wallet, signature, chainId);
        expect(retried.exitCode).toBe(0);
        expect(sessions.get(retried.stdout)).toEqual({ wallet: wallet.toLowerCase(), chainId });
    });
});

// ============================================================================
// underwrite command
// ============================================================================

describe('factoring underwrite', () => {
    it('fails when --auth-token is missing', () => {
        const result = runCli([
            'factoring', 'underwrite', '--pool-address', TEST_POOL, '--chain', TEST_CHAIN, '--claim-ids', '1,2,3',
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails when --pool-address is missing', () => {
        const result = runCli([
            'factoring', 'underwrite', '--auth-token', FAKE_JWT, '--chain', TEST_CHAIN, '--claim-ids', '1,2,3',
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails when --claim-ids is missing', () => {
        const result = runCli([
            'factoring', 'underwrite', '--auth-token', FAKE_JWT, '--pool-address', TEST_POOL, '--chain', TEST_CHAIN,
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails with invalid JWT (no payload)', () => {
        const result = runCli([
            'factoring', 'underwrite', '--auth-token', 'not-a-jwt', '--pool-address', TEST_POOL,
            '--chain', TEST_CHAIN, '--claim-ids', '1',
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails with JWT missing wallet field', () => {
        const badPayload = Buffer.from(JSON.stringify({ exp: 999 })).toString('base64');
        const badJwt = `header.${badPayload}.sig`;
        const result = runCli([
            'factoring', 'underwrite', '--auth-token', badJwt, '--pool-address', TEST_POOL,
            '--chain', TEST_CHAIN, '--claim-ids', '1',
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('underwrites claims successfully', async () => {
        const result = await runCliAsync(
            [
                'factoring', 'underwrite',
                '--auth-token', FAKE_JWT,
                '--pool-address', TEST_POOL,
                '--chain', TEST_CHAIN,
                '--claim-ids', '100,200,300',
                '--format', 'json',
            ],
            mockEnv(),
        );
        expect(result.exitCode).toBe(0);

        const output = result.stdout;
        expect(output).toContain('"claimId": "100"');
        expect(output).toContain('"claimId": "200"');
        expect(output).toContain('"claimId": "300"');
        expect(output).toContain('"status": "Ok"');
        expect(output).toContain('"txHash"');
    });

    it('uses safe address in URL and adds account_type=gnosis when --safe-address is provided', async () => {
        const result = await runCliAsync(
            [
                'factoring', 'underwrite',
                '--auth-token', FAKE_JWT,
                '--pool-address', TEST_POOL,
                '--chain', TEST_CHAIN,
                '--claim-ids', '1',
                '--safe-address', TEST_SAFE,
                '--format', 'json',
            ],
            mockEnv(),
        );
        expect(result.exitCode).toBe(0);
        expect(lastRequestedUrl).toContain(`/underwrite/${TEST_SAFE}/`);
        expect(lastRequestedUrl).not.toContain(TEST_WALLET);
        expect(lastRequestedUrl).toContain('account_type=gnosis');
    });
});

// ============================================================================
// tap-credit command
// ============================================================================

describe('factoring tap-credit', () => {
    it('fails when --auth-token is missing', () => {
        const requestsFile = join(tmpDir, 'requests-noauth.json');
        writeFileSync(requestsFile, JSON.stringify([{ description: 'test', dueBy: 1700000000, amount: '1000000' }]));
        const result = runCli([
            'factoring', 'tap-credit', '--pool-address', TEST_POOL, '--chain', TEST_CHAIN,
            '--requests-file', requestsFile,
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails when --requests-file is missing', () => {
        const result = runCli([
            'factoring', 'tap-credit', '--auth-token', FAKE_JWT, '--pool-address', TEST_POOL, '--chain', TEST_CHAIN,
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails when requests file does not exist', () => {
        const result = runCli([
            'factoring', 'tap-credit', '--auth-token', FAKE_JWT, '--pool-address', TEST_POOL,
            '--chain', TEST_CHAIN, '--requests-file', '/tmp/nonexistent-file-12345.json',
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('fails when requests file contains invalid JSON', () => {
        const badFile = join(tmpDir, 'bad-requests.json');
        writeFileSync(badFile, 'not valid json {{{');
        const result = runCli([
            'factoring', 'tap-credit', '--auth-token', FAKE_JWT, '--pool-address', TEST_POOL,
            '--chain', TEST_CHAIN, '--requests-file', badFile,
        ]);
        expect(result.exitCode).toBeGreaterThanOrEqual(1);
    });

    it('processes tap-credit requests successfully', async () => {
        const requestsFile = join(tmpDir, 'requests-ok.json');
        writeFileSync(
            requestsFile,
            JSON.stringify([
                { description: 'Invoice A', dueBy: 1700000000, amount: '1000000' },
                { description: 'Invoice B', dueBy: 1700100000, amount: '2000000' },
            ]),
        );

        const result = await runCliAsync(
            [
                'factoring', 'tap-credit',
                '--auth-token', FAKE_JWT,
                '--pool-address', TEST_POOL,
                '--chain', TEST_CHAIN,
                '--requests-file', requestsFile,
                '--format', 'json',
            ],
            mockEnv(),
        );
        expect(result.exitCode).toBe(0);

        const output = result.stdout;
        expect(output).toContain('"index": 0');
        expect(output).toContain('"index": 1');
        expect(output).toContain('"status": "Ok"');
        expect(output).toContain('"txHash"');
    });

    it('uses safe address in URL and adds account_type=gnosis when --safe-address is provided', async () => {
        const requestsFile = join(tmpDir, 'requests-safe.json');
        writeFileSync(
            requestsFile,
            JSON.stringify([{ description: 'Safe Invoice', dueBy: 1700000000, amount: '500000' }]),
        );

        const result = await runCliAsync(
            [
                'factoring', 'tap-credit',
                '--auth-token', FAKE_JWT,
                '--pool-address', TEST_POOL,
                '--chain', TEST_CHAIN,
                '--requests-file', requestsFile,
                '--safe-address', TEST_SAFE,
                '--format', 'json',
            ],
            mockEnv(),
        );
        expect(result.exitCode).toBe(0);
        expect(lastRequestedUrl).toContain(`/tapCredit/batch/${TEST_SAFE}/`);
        expect(lastRequestedUrl).not.toContain(TEST_WALLET);
        expect(lastRequestedUrl).toContain('account_type=gnosis');
    });
});
