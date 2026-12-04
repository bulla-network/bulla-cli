import { Options } from '@effect/cli';

export const accountOption = Options.text('account').pipe(
    Options.withAlias('a'),
    Options.withDescription('Account address (e.g. investor or owner address)'),
);

export const poolAddressOption = Options.text('pool-address').pipe(
    Options.withAlias('p'),
    Options.withDescription('Factoring pool contract address'),
);

export const assetsOption = Options.text('assets').pipe(Options.withDescription('Amount of assets in token wei (e.g. 1000000 for 1 USDC)'));

export const sharesOption = Options.text('shares').pipe(Options.withDescription('Amount of pool shares in wei'));

export const factoringReceiverOption = Options.text('receiver').pipe(Options.withDescription('Receiver address'));

export const shareOwnerOption = Options.text('owner').pipe(Options.withDescription('Share owner address'));

export const factoringInvoiceIdOption = Options.text('invoice-id').pipe(Options.withDescription('Invoice ID (uint256)'));

export const factorerUpfrontBpsOption = Options.integer('upfront-bps').pipe(
    Options.withDescription('Factorer upfront fee in basis points'),
);

export const targetYieldBpsOption = Options.integer('target-yield-bps').pipe(Options.withDescription('Target yield in basis points'));

export const spreadBpsOption = Options.integer('spread-bps').pipe(Options.withDescription('Spread in basis points'));

export const upfrontBpsOption = Options.integer('upfront-bps').pipe(Options.withDescription('Upfront fee in basis points'));

export const invoiceIndexOption = Options.text('index').pipe(Options.withDescription('Index into the active invoices array (uint256)'));

export const principalAmountOption = Options.text('principal-amount').pipe(Options.withDescription('Loan principal amount in token wei'));

export const poolTermLengthOption = Options.integer('term-length').pipe(Options.withDescription('Loan term length in seconds'));

export const periodsPerYearOption = Options.integer('periods-per-year').pipe(
    Options.withDescription('Number of interest periods per year'),
);

export const authTokenOption = Options.text('auth-token').pipe(
    Options.withDescription(
        "Session token from the authenticate command. A contract account's token counts only on the chain it signed in on",
    ),
);

export const claimIdsOption = Options.text('claim-ids').pipe(
    Options.withDescription('Comma-separated list of claim IDs to underwrite'),
);

export const requestsFileOption = Options.text('requests-file').pipe(
    Options.withDescription('Path to JSON file containing tap-credit requests array'),
);

export const safeAddressOption = Options.text('safe-address').pipe(
    Options.withDescription('Safe multisig address to act on behalf of (JWT signer must be a signer of the safe)'),
    Options.optional,
);

export const authPrivateKeyOption = Options.text('private-key').pipe(
    Options.withDescription(
        'Private key of the wallet to sign in (hex, 0x-prefixed). The CLI signs the sign-in message itself, naming no network. Omit it to sign in with --wallet and --chain, then --signature',
    ),
    Options.optional,
);

export const walletOption = Options.text('wallet').pipe(
    Options.withAlias('w'),
    Options.withDescription(
        'Wallet address to sign in without a private key (a contract account included): with --chain it prints the sign-in message; with --signature it signs in',
    ),
    Options.optional,
);

export const signatureOption = Options.text('signature').pipe(
    Options.withDescription(
        "The wallet's signature of the sign-in message, made elsewhere. Sent exactly as given, whatever its length",
    ),
    Options.optional,
);

export const signatureFileOption = Options.text('signature-file').pipe(
    Options.withDescription(
        'Path to a file holding the signature instead of --signature, for signatures too long for the command line. Surrounding whitespace is ignored',
    ),
    Options.optional,
);
