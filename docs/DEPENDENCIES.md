# Dependency inventory and notice review

Use `npm run deps:inventory` after a pinned install. It cross-checks all direct installed package versions and license labels against the local lock, then summarizes every lock record (including optional and operating-system-specific entries). A lock record isn't necessarily an installed package on this machine; an SPDX label isn't a full notice or a redistribution decision.

| Direct pin | Used for | Shipped license evidence |
| --- | --- | --- |
| @modelcontextprotocol/node 2.1.3 | Streamable HTTP adapter and local host validation | Apache-2.0 label; read shipped LICENSE's transition notice |
| @modelcontextprotocol/server 2.6.0 | MCP registration, schemas and RPC service | Apache-2.0 label; same transition caveat |
| zod 4.6.7 | Runtime argument, result and state schemas | MIT; LICENSE |
| jose 6.3.1 | Runtime JWT signing and verification for fictional account grants | MIT; LICENSE.md |
| @modelcontextprotocol/inspector 2.21.0 | Development-only protocol tests | SEE LICENSE IN LICENSE; transition terms, not a blanket MIT license |
| @types/node 24.19.5 | Development-time Node declarations | MIT; LICENSE |
| tsx 4.23.16 | Source-mode fixture subprocess tests | MIT; LICENSE |
| typescript 7.1.2 | Compiler and typechecking | Apache-2.0; LICENSE and NOTICE.txt |

The MCP packages' shipped notices explain that relicensed contributions are Apache-2.0, earlier contributions without relicensing consent retain MIT terms, and documentation has separate terms. Upstream documentation is not bundled by the local manifest fixture. TypeScript has a separate third-party notice. Transitive/platform packages include additional labels such as MPL-2.0; do not copy binaries or source from the install into any future distribution without reviewing the actual files, modification status and notices. Do not add a first-party MIT LICENSE just because dependencies include MIT code. The adapter remains private and UNLICENSED pending owner decision and provenance review.

**Locked vs latest.** A pin is used for reproducibility, not a maintenance guarantee. Check [npm clean-install behavior](https://docs.npmjs.com/cli/v11/commands/npm-ci/), [npm audit behavior](https://docs.npmjs.com/cli/v11/commands/npm-audit/), [MCP Inspector advisories](https://github.com/modelcontextprotocol/inspector/security/advisories), and each upstream's actual shipped LICENSE/NOTICE when changing versions. Do not run automatic fixes or ignore an unsupported engine. A security registry can miss vulnerabilities, and a registry failure is NOT a clean audit. For a future release, review current advisories against all public package-name/version pairs; do not upload a private project, logs, configuration or source.

**Distribution decision.** The guarded local manifest-only ZIP is separate from a source or npm distribution. A future package including dependencies, copied examples, generated provider code, images or documentation needs its own inventory and notice set from the actual bytes. External reference repositories were not installed as runtime libraries. There is no verified public license, accepted directory submission or authorization to publish.
