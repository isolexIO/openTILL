# openTILL unsigned BigInt buffer compatibility implementation

This independently implemented module replaces the four conversion exports used
by `@solana/buffer-layout-utils`. It does not include or load the vulnerable
`bigint-buffer` native extension, C/C++ source, `bindings`, or install scripts.
The replacement is packaged under its own explicit name rather than changing
the version of the vulnerable package.

Reason: [GHSA-3gc7-fjrx-p6mg](https://github.com/advisories/GHSA-3gc7-fjrx-p6mg)
reports a native buffer overflow in `bigint-buffer` through 1.1.5, with no patched
upstream version. The upstream API is documented at
<https://github.com/no2chem/bigint-buffer>.

## Compatibility and deliberate restrictions

- Exports `toBigIntLE`, `toBigIntBE`, `toBufferLE`, and `toBufferBE`.
- Valid unsigned values preserve byte order, leading zeroes, exact requested
  width, and Buffer return types. Reading never mutates the input.
- Empty input decodes to zero; zero encodes into zero bytes. Nonzero values do
  not fit zero width.
- Rejects negative values, overflowing values, non-BigInt values, non-Buffer
  inputs, invalid/fractional widths, and sizes above 4096 bytes. It does not
  reproduce the upstream fallback's silent truncation on overflow.
- Audited installed Solana consumers request 8, 16, 24 or 32 bytes and pass
  Buffers. Signing, hashing, keys, monetary-unit calculations and authorization
  are unchanged; this module only serializes/deserializes unsigned integers.

The adjacent immutable `opentill-bigint-buffer-safe-1.0.0.tgz` is generated using
`npm pack --ignore-scripts` and installed as the `bigint-buffer` dependency via
an explicit root override. npm's lockfile records its SHA-512 integrity. Keep
source, tarball and lockfile in the same review and release; never modify an
installed package in place. An npm audit result does not audit this local
implementation: the source/integrity monitor and compatibility tests cover it.

Regression tests are in `server/tests/security-dependency-compat.test.mjs` and
cover byte vectors, integer bounds, Buffer types, installed consumer layouts,
SPL transfer instructions, JSON-RPC behavior and UUID output-buffer bounds.
