# Historical migration compatibility (Phase 5)

## Migrations 014 and 015

The committed historical files are unchanged. Their SHA-256 values are:

- `014_add_article_featured_flag.sql`: `caae19d885488c95d3f579d8cef32612bf9c210e1e2110925a38e941b000ebe5`
- `015_add_article_source_verification.sql`: `3bd0da11e6615d8ce7e2e1f6a9823d4da74b870a6defb5114ed63b090ba98919`

Fresh installs fail when the original ALTER statements add columns already declared by migration 001. The app’s baseline schema contains `articles.is_featured`, `articles.source_verification_status`, and `articles.source_last_verified_at`. The historical migrations also add their indexes, which must be checked independently.

The migration runner now recognizes only these exact original file hashes. For a ledger entry that is not already applied, it reads `information_schema`, validates the precise column types/nullability/defaults and index column order, adds only missing expected objects, verifies the final shape, and then records the original file checksum. A mismatched existing object fails closed. It does not rewrite SQL files, update a mismatched applied ledger row, or infer success from a filename alone.

A ledger row with `applying`/`failed` state or a checksum different from the committed original remains an inconsistency and is not automatically repaired. Inspect that database and its schema/ledger history before any authorized recovery. Future schema changes belong in a new forward migration, not in 014/015. The next available migration number is **032**.

## Verification status

- Unit tests cover exact schema shape, incomplete legacy/partial shapes, incompatible definitions, the rule that modified historical checksums remain a hard mismatch, and filename-only legacy ledger reporting.
- The isolated `bankinews_test` ledger currently contains checksums from the former modified versions of 014/015. Those entries have not been rewritten. The status command is expected to stop on this mismatch until a separately reviewed, schema-attested local recovery is designed.
- Fresh installation, synthetic legacy upgrade, actual partially-applied recovery, and production application remain unverified against independent disposable databases. No production schema or migration ledger was changed.

## Filename-only legacy ledger compatibility

Some existing databases have the earlier `schema_migrations` shape (`id`, `file_name`, `applied_at`) and therefore cannot provide historical checksums or `applying`/`failed` state. The runner must not manufacture checksums for those rows or alter them.

For this exact legacy shape, status/dry-run validates that recorded filenames are known, unique, timestamped, and a contiguous prefix. New migration records use a separate `schema_migrations_v2` table with the current checksum/state schema. The old table remains unchanged. The runner verifies checksum/order for every v2 row and refuses duplicate, gapped, failed, or unknown entries. Before a legacy-ledger migration runs, it also requires a migration-specific schema preflight; migration 031 is allowed only when all seven service-account target tables are absent. Any pre-existing target table is treated as possible partial application and stops execution for review.

This preserves the fact that legacy checksum history is unavailable; it does not prove old SQL bytes. The separately checksummed forward ledger only records migrations executed after the legacy prefix. Production use still requires a recoverable backup and confirmation that scheduled operations are paused. No production migration is authorized by this compatibility mechanism alone.

Actual fresh installation, synthetic database upgrade, interrupted 031 recovery, and production application remain unverified.
