# Historical migration compatibility (Phase 5)

## Migrations 014 and 015

The committed historical files are unchanged. Their SHA-256 values are:

- `014_add_article_featured_flag.sql`: `caae19d885488c95d3f579d8cef32612bf9c210e1e2110925a38e941b000ebe5`
- `015_add_article_source_verification.sql`: `3bd0da11e6615d8ce7e2e1f6a9823d4da74b870a6defb5114ed63b090ba98919`

Fresh installs fail when the original ALTER statements add columns already declared by migration 001. The app’s baseline schema contains `articles.is_featured`, `articles.source_verification_status`, and `articles.source_last_verified_at`. The historical migrations also add their indexes, which must be checked independently.

The migration runner now recognizes only these exact original file hashes. For a ledger entry that is not already applied, it reads `information_schema`, validates the precise column types/nullability/defaults and index column order, adds only missing expected objects, verifies the final shape, and then records the original file checksum. A mismatched existing object fails closed. It does not rewrite SQL files, update a mismatched applied ledger row, or infer success from a filename alone.

A ledger row with `applying`/`failed` state or a checksum different from the committed original remains an inconsistency and is not automatically repaired. Inspect that database and its schema/ledger history before any authorized recovery. Future schema changes belong in a new forward migration, not in 014/015. The next available migration number is **032**.

## Verification status

- Unit tests cover exact schema shape, incomplete legacy/partial shapes, incompatible definitions, and the rule that modified historical checksums remain a hard mismatch.
- The isolated `bankinews_test` ledger currently contains checksums from the former modified versions of 014/015. Those entries have not been rewritten. The status command is expected to stop on this mismatch until a separately reviewed, schema-attested local recovery is designed.
- Fresh installation, synthetic legacy upgrade, actual partially-applied recovery, and full ledger compatibility remain unverified against independent disposable databases. No production schema or production ledger was inspected or changed.
