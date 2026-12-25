# Production MySQL TLS certificate pinning

## Security behavior

- Every remote database connection uses TLS 1.2 or newer and `rejectUnauthorized: true`.
- The CA bundle is validated by Node TLS; untrusted, expired, or incomplete certificate chains fail closed.
- `DB_SSL_VERIFY_MODE=hostname` uses mysql2's standard hostname verification.
- `DB_SSL_VERIFY_MODE=pin` verifies the leaf server certificate's SHA-256 digest over its DER bytes after CA-chain validation. It does not use the CA certificate's fingerprint as the server pin.
- The pin callback runs during TLS setup and is checked again by the patched mysql2 adapter before its successful-TLS callback. mysql2 sends its authentication response only after that callback succeeds.
- There is no plaintext fallback. Non-TLS is accepted only for the exact marked isolated loopback test database.

## Configuration

Use exactly one CA source:

### Local scripts and migration runner

```dotenv
DB_SSL=true
DB_SSL_CA=/absolute/or/env-relative/path/mysql-ca.pem
DB_SSL_CA_PEM=
DB_SSL_VERIFY_MODE=pin
DB_SSL_CERT_SHA256=<SHA-256 fingerprint of the server leaf certificate>
```

### Vercel runtime

Store the provider-issued PEM CA bundle in the Production environment variable `DB_SSL_CA_PEM`; keep `DB_SSL_CA` unset. Do not put database credentials or private keys in the CA variable. Set:

```text
DB_SSL=true
DB_SSL_CA_PEM=<provider-issued CA PEM bundle>
DB_SSL_VERIFY_MODE=pin
DB_SSL_CERT_SHA256=<SHA-256 fingerprint of the server leaf certificate>
```

The CA must come from the authorized hosting control panel/support channel. The server pin must be computed from the server leaf certificate obtained through that same trusted channel, for example with `openssl x509 -in server-cert.pem -noout -fingerprint -sha256`. Do not establish a pin solely by trusting an unverified network response.

`DB_SSL_CERT_SHA256` accepts one fingerprint or two comma-separated fingerprints during an intentional certificate rotation. It accepts hexadecimal with or without colon separators. The app rejects malformed pins, more than two pins, a pin without `pin` mode, and a CA file/PEM conflict.

## mysql2 adapter patch

This project pins mysql2 to 3.23.2 and applies `scripts/apply-mysql2-tls-patch.mjs` as `postinstall`. The patch adds a custom `checkServerIdentity` hook because the unpatched driver only exposes built-in hostname verification. It refuses to run against a different mysql2 version or unexpected source anchors. The patch also refuses custom verification unless `rejectUnauthorized` is true. Keep the patch tests and inspect the driver source before changing the pinned version.

## Rotation procedure

1. Obtain the replacement CA bundle and server leaf certificate through the provider's authorized channel. Confirm the CA and leaf validity windows and compute the new leaf SHA-256 fingerprint from the supplied certificate file.
2. If the CA is changing, configure a bundle containing both trusted CA certificates. Configure both old and new leaf fingerprints in `DB_SSL_CERT_SHA256`.
3. Apply and deploy the overlapping trust configuration while the server still presents the old certificate. Verify strict TLS and database identity.
4. Have the provider rotate the server certificate. Verify strict TLS and database identity again.
5. After successful verification, remove the old leaf fingerprint and old CA from the bundle, then deploy and verify once more.
6. If overlap cannot be configured, schedule a coordinated maintenance window. Never set `rejectUnauthorized=false`, remove CA validation, or allow plaintext as a recovery measure.

Until the cPanel server leaf certificate or its trusted-channel fingerprint is available, production pin mode must remain unconfigured and no production DB credential may be used for a connection attempt.
