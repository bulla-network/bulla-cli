## [0.0.21](https://github.com/bulla-network/bulla-cli/compare/v0.0.20...v0.0.21) (2026-12-07)


### Features

* authenticate with a signature made elsewhere (SIGNIN-24, DEV-3215) ([010ad5a](https://github.com/bulla-network/bulla-cli/commit/010ad5a47280e80934b8ee8c6a4125d66dea64bc))

## [0.0.20](https://github.com/bulla-network/bulla-cli/compare/v0.0.19...v0.0.20) (2026-11-30)


### Bug Fixes

* **deps:** @bulla/registry 2.0.0 ([dcd028b](https://github.com/bulla-network/bulla-cli/commit/dcd028b45d241c90e3dccf4be34d5e90a448131a))

## [0.0.19](https://github.com/bulla-network/bulla-cli/compare/v0.0.18...v0.0.19) (2026-11-25)


### Bug Fixes

* **deps:** @bulla/registry 1.2.0 ([6127043](https://github.com/bulla-network/bulla-cli/commit/6127043ace6a95cb181037ac252aaaaf4642ef77))

## [0.0.18](https://github.com/bulla-network/bulla-cli/compare/v0.0.17...v0.0.18) (2026-11-25)


### Bug Fixes

* **deps:** @bulla/registry 1.1.2 ([be6e292](https://github.com/bulla-network/bulla-cli/commit/be6e2927eb93c386dd91f3dad41193260033d8a1))

## [0.0.17](https://github.com/bulla-network/bulla-cli/compare/v0.0.16...v0.0.17) (2026-11-19)


### Features

* take contract addresses and factoring pools from @bulla/registry ([#29](https://github.com/bulla-network/bulla-cli/issues/29)) ([0da198c](https://github.com/bulla-network/bulla-cli/commit/0da198cacfba34669a4056a8169a5ce63949b94f))

## [0.0.16](https://github.com/bulla-network/bulla-cli/compare/v0.0.15...v0.0.16) (2026-11-17)


### Bug Fixes

* keep the bulla command when npm 11 publishes the package ([#27](https://github.com/bulla-network/bulla-cli/issues/27)) ([417fd2e](https://github.com/bulla-network/bulla-cli/commit/417fd2e124d3fb031dd10e5d19e77f31766247f0))

## [0.0.15](https://github.com/bulla-network/bulla-cli/compare/v0.0.14...v0.0.15) (2026-11-17)


### Bug Fixes

* publish to npm from Node 24 so trusted publishing works ([#26](https://github.com/bulla-network/bulla-cli/issues/26)) ([82759ff](https://github.com/bulla-network/bulla-cli/commit/82759ffe31f88876a9dfbad19c09aea74d8582a3)), closes [#21](https://github.com/bulla-network/bulla-cli/issues/21)

## [0.0.14](https://github.com/bulla-network/bulla-cli/compare/v0.0.13...v0.0.14) (2026-11-17)


### Features

* remove `bulla factoring approve-invoice` (DEV-2844) ([#21](https://github.com/bulla-network/bulla-cli/issues/21)) ([d0e57a9](https://github.com/bulla-network/bulla-cli/commit/d0e57a9ba691978049d7913d454b3a6db714e52d))

## [0.0.13](https://github.com/bulla-network/bulla-cli/compare/v0.0.12...v0.0.13) (2026-11-17)


### Bug Fixes

* wait for the receipt and fail on reverted transactions (DEV-2984) ([#22](https://github.com/bulla-network/bulla-cli/issues/22)) ([fa7a795](https://github.com/bulla-network/bulla-cli/commit/fa7a795633a8065691e9ba8b3a095649d8a2404a))

## [0.0.12](https://github.com/bulla-network/bulla-cli/compare/v0.0.11...v0.0.12) (2026-04-09)


### Bug Fixes

* remove redundant getLoan calls from getTotalAmountDue ([5d4c4e8](https://github.com/bulla-network/bulla-cli/commit/5d4c4e8ff3470bacf27afbf9f3a4adc9ee989c16))


### Features

* add getTotalAmountDue and multicall batching for view commands ([3cdea02](https://github.com/bulla-network/bulla-cli/commit/3cdea02358b90dc3b7113ecc89355c1e552cecbc))

## [0.0.11](https://github.com/bulla-network/bulla-cli/compare/v0.0.10...v0.0.11) (2026-03-19)


### Features

* add --safe-address option and isV2 query param for underwrite/tap-credit ([#12](https://github.com/bulla-network/bulla-cli/issues/12)) ([20ccde6](https://github.com/bulla-network/bulla-cli/commit/20ccde6e96fd1104bf7ba9459bf6051d03849348))

## [0.0.10](https://github.com/bulla-network/bulla-cli/compare/v0.0.9...v0.0.10) (2026-03-19)


### Bug Fixes

* correct auth getMessage endpoint to /message ([#11](https://github.com/bulla-network/bulla-cli/issues/11)) ([e150cc6](https://github.com/bulla-network/bulla-cli/commit/e150cc6a0967a3e3da7b786d7c5ba84f8524001a))

## [0.0.9](https://github.com/bulla-network/bulla-cli/compare/v0.0.8...v0.0.9) (2026-03-18)


### Features

* add backend CLI commands (authenticate, underwrite, tap-credit) ([#10](https://github.com/bulla-network/bulla-cli/issues/10)) ([3c6ab87](https://github.com/bulla-network/bulla-cli/commit/3c6ab87f337a227ea4abcec4abddc10304737569))

## [0.0.8](https://github.com/bulla-network/bulla-cli/compare/v0.0.7...v0.0.8) (2026-03-18)


### Features

* add factoring pool view commands (DEV-2461) ([#9](https://github.com/bulla-network/bulla-cli/issues/9)) ([71732f2](https://github.com/bulla-network/bulla-cli/commit/71732f2e445571cb1839b7421ca2bf889f50be4e))

## [0.0.7](https://github.com/bulla-network/bulla-cli/compare/v0.0.6...v0.0.7) (2026-03-16)


### Features

* add approve commands (create-claim, nft, erc20) ([#8](https://github.com/bulla-network/bulla-cli/issues/8)) ([874350a](https://github.com/bulla-network/bulla-cli/commit/874350a5fe6eead6854cb222ad6d7783c076eb0f))

## [0.0.6](https://github.com/bulla-network/bulla-cli/compare/v0.0.5...v0.0.6) (2026-03-07)


### Features

* add view function CLI commands and optional --chain auto-detection ([#7](https://github.com/bulla-network/bulla-cli/issues/7)) ([7390b41](https://github.com/bulla-network/bulla-cli/commit/7390b415e68181b0aef93e4c196eb5f45e5a0fd8))

## [0.0.5](https://github.com/bulla-network/bulla-cli/compare/v0.0.4...v0.0.5) (2026-03-04)


### Bug Fixes

* fetch registry from GitHub instead of local filesystem ([04c6b9e](https://github.com/bulla-network/bulla-cli/commit/04c6b9e16c6649bbdf7a640dc09c3c8eb55757e7))


### Features

* add BullaFactoringV2_1 commands to CLI ([3e392ec](https://github.com/bulla-network/bulla-cli/commit/3e392ec7a57e3fd65b5c2e7671cc33773f7ac59b))

## [0.0.4](https://github.com/bulla-network/bulla-cli/compare/v0.0.3...v0.0.4) (2026-03-02)


### Bug Fixes

* address PR review feedback for FrendLend commands ([5f5dede](https://github.com/bulla-network/bulla-cli/commit/5f5dedea194f282ba9b7bb84e94c2c34d75a2db0))


### Features

* add BullaFrendLend commands to CLI ([e34ef7a](https://github.com/bulla-network/bulla-cli/commit/e34ef7a9149555a9ba11ea32c504c06d6a8a1217))
* add coverage tools ([daa423b](https://github.com/bulla-network/bulla-cli/commit/daa423b03b4107b6a2d6b8105540ee78555e1727))

## [0.0.3](https://github.com/bulla-network/bulla-cli/compare/v0.0.2...v0.0.3) (2026-02-27)


### Bug Fixes

* make bullaInvoice optional in registry, restore RedBelly ([2722916](https://github.com/bulla-network/bulla-cli/commit/27229168ba5151bc90bb156eec560676e8d6325e))
* resolve all TypeScript strict errors, add tsc to build ([12db45b](https://github.com/bulla-network/bulla-cli/commit/12db45b4466a1d3e082bfbcde707ef88491890bf))


### Features

* add bulla invoice commands ([#2](https://github.com/bulla-network/bulla-cli/issues/2)) ([89685f8](https://github.com/bulla-network/bulla-cli/commit/89685f80fd74876129ab436447a91d514872e0f0))

## [0.0.2](https://github.com/bulla-network/bulla-cli/compare/v0.0.1...v0.0.2) (2026-02-26)


### Bug Fixes

* re-trigger release after npm cooldown workaround ([148cd6a](https://github.com/bulla-network/bulla-cli/commit/148cd6ac4cb4d9f28af200aea6148e05ba0b17cd))

## [0.0.1](https://github.com/bulla-network/bulla-cli/compare/v0.0.0...v0.0.1) (2026-02-26)


### Bug Fixes

* reset versioning to 0.0.x with patch-only release rules ([00cd8a1](https://github.com/bulla-network/bulla-cli/commit/00cd8a13293c33be1081f87d03530d298da8160f))
* use GH_PAT in release workflow to bypass branch protection ([89948b3](https://github.com/bulla-network/bulla-cli/commit/89948b300d2181b517c9b7a99a0b978eac627426))
* use Node 22 in CI and release workflows for semantic-release compatibility ([8def648](https://github.com/bulla-network/bulla-cli/commit/8def648de5fa130601b9b925c89606457d0d3f5e))


### Features

* initial Bulla CLI with instant payment support ([#1](https://github.com/bulla-network/bulla-cli/issues/1)) ([2fef89f](https://github.com/bulla-network/bulla-cli/commit/2fef89fc63c7a0823168a0a9248678da9d00afdb))
