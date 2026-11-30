# PostgreSQL integration tests

Dedicated configuration: `vitest.config.postgres.ts`. It discovers only
`test/postgres/**/*.pg-spec.ts`; the existing unit and E2E configurations do not
discover these files. PrismaService, the PostgreSQL adapter and the prediction
and dashboard services are real. No production credentials or dotenv are used.

The PostgreSQL validation workflow runs migrations first, then this suite against
its disposable PostgreSQL 18 service. Running locally requires an equivalent
**fresh, migrated** disposable database and explicit environment variables:

- `SIVALE_POSTGRES_TESTS=1`
- `SIVALE_TEST_DATABASE_URL`: connection to user `sivale_ci`, database
  `sivale_validation`, host `127.0.0.1` and the disposable service's port.
- `SIVALE_TEST_PORT`: that same explicitly selected port.
- `DATABASE_URL`: absent or exactly equal to `SIVALE_TEST_DATABASE_URL`.

```text
npx --no-install vitest run --config vitest.config.postgres.ts
```

The config fails before collecting tests if any connection requirement is missing
or incompatible. Before fixture writes, the suite verifies server version, user,
database, applied migrations, empty relevant public catalogs and absent analytics
schema. It never deletes an existing database/schema or clears existing records.
Re-running requires a new disposable database; it fails rather than overwriting
fixtures from an earlier run. Connections close after the suite; GitHub Actions
discards the service when the job ends.

`fixtures/analytics.sql` contains synthetic public catalogs and all columns of the
eight analytics tables from the prior Aiven inventory. In particular, prediction
generation/model training timestamps remain **text**, calendar fields are **date**,
risk/indicator timestamps are **timestamptz**, and counts retain their **bigint**
or **integer** types. No official data-platform files or import CLI are needed.
The numeric/Decimal serialization test uses an explicit SQL numeric cast without
changing the inventoried table types.

Covered: all six prediction service methods, dashboard indicators, ownership
scope and filter intersections, persisted plot codes versus names/external farm
IDs, global versus contextual scope, nulls, zero/false, ordering, calendar dates,
UTC timestamps and large integer serialization. The scoped risk fixture shares a
farm grouping key across two properties and includes an incompatible farm-level
summary to detect accidental disclosure.

## Ownership concurrency and rollback

`ownership.pg-spec.ts` uses the same guarded connection and is automatically
discovered by the existing PostgreSQL workflow. It invokes the real user and team
services through four independent Prisma/pg pools, each limited to one connection:
operations A/B, a transaction holding the property row, and a state observer.
Distinct backend PIDs are checked. Tests wait for both operations to appear in
`pg_stat_activity` with real blockers from `pg_blocking_pids`, then release the row.
The two launch orders are covered; no result depends on which operation wins.
Unexpected deadlocks/timeouts fail rather than counting as valid conflicts.

Covered: concurrent team removals, global account inactivations, COMUM
reclassification versus local role changes, global versus team mutations, and
an account owning several properties. Assertions cover the last effective owner,
soft removal, status/profile/tokenVersion, stable membership IDs/dates, and exact
team audit actions/snapshots. Existing global-account behavior creates no new
audit events, and that limitation is explicitly preserved.

Controlled rollback failures use Prisma query extensions only to throw **after**
the original database query has completed, inside the services' own transaction.
No query result or lock is mocked. Tests cover inserted team audits and membership
writes, global status changes, global reclassification and tokenVersion. A separate
connection checks the full state after rejection and retention of a pre-existing
audit event. Sequence values are not expected to roll back.

`fixtures/ownership.sql` uses reserved company/user/property/link IDs starting at
910001, disjoint from analytics data. The suite refuses pre-existing reserved IDs,
removes only its own records in FK order between tests and on completion, and
verifies analytics row counts/fingerprints remain unchanged. It neither creates
nor clears analytics tables. Files run serially, so either suite order is safe;
if a worker is killed before cleanup, discard the disposable service and rerun.

HTTP/JWT guards and real Aiven grants/publication remain outside these suites.
No external service is invoked. Local static checks do not establish that the
new contention/rollback scenarios pass on PostgreSQL; that requires a later,
explicitly authorized workflow run or an isolated local PostgreSQL 18 service.
