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

## Preliminary catalogs and principal importer (synthetic data only)

New dedicated configuration: `vitest.config.catalog-postgres.ts`, using the same
fail-closed `validationDatabaseUrl` checks and PostgreSQL 18/user/database identity
verification. Command:

```text
npx --no-install vitest run --config vitest.config.catalog-postgres.ts
```

`catalog-import.pg-test.ts` has a distinct suffix, so the existing unit, E2E and
`*.pg-spec.ts` suites keep their discovery and fixtures unchanged. The workflow
runs this new command **before** the existing PostgreSQL suites, on the freshly
migrated disposable service. The suite refuses any existing relevant public rows
or analytics schema, checks the five completed migrations, then writes only
synthetic fixtures. Afterward it deletes its own company descendants and fixture
cultures and asserts empty catalogs, preserving the fresh-state prerequisites of
the existing analytics suite. No tables or schemas are created/dropped by the new
suite. Sequence values advance monotonically and are never reset; rollback may
leave gaps, as expected in PostgreSQL.

`fixtures/catalog-import.ts` builds three fake farms, 12 culture/variety pairs,
18 plots and 36 physical-device/sensor pairs. Companies use reserved IDs 990001
and 990002 and clearly invalid, synthetic document labels. No person or company
details, geometry, areas, dates or agronomic parameters come from official data.
The five legacy crop identities/IDs are imposed by the real preliminary tool;
their parameter values and existing plot relationship are synthetic. Nine new
pairs have explicit CI names. Generated property IDs deliberately differ from
external farm IDs. The maps are projected to the principal manifest's fields;
no filled production manifest is saved.

The tests call the **unchanged** `preparePreliminary` and `importCatalog` functions
with real Prisma clients/adapter/transactions and real PostgreSQL persistence.
They do not call import CLIs, load `.env`, read the six official data-platform
files, invoke the official provenance loader, create fake query results or use
in-memory persistence. CLI argument/confirmation handling and the pinned-file
hash loader are outside this suite; runtime authorization for preliminary apply
is supplied explicitly as function arguments. The implementation
`src/tools/data-platform/preliminary.ts` accompanies this suite so a clean checkout
can execute it after Prisma generation. The preliminary CLI, its file-dependent
unit tests and configuration template are not required by this configuration.
The six official files are not needed in CI and must not be added for this purpose.

Thirty cases cover creation/reuse, the three legacy cultures and two protected
identities, the full original legacy graph/limits, per-field divergence reports,
configurable company IDs/names/status, unresolved dry-run IDs, manifest maps,
import graph/FKs, exact input codes, UTC planting/harvest dates, polygon ordering,
null metadata, full-state/sequence equality for dry-run/idempotence and rejected
conflicts. Ambiguity/conflict cases include inventory mismatch, missing company,
company/property mismatch, duplicate property/culture, a legacy plot homonym,
wrong culture ID, source-parent mismatch, plot ownership, wrong device parent
and multiple logical sensors on one device.

Four rollback cases inject an exception through Prisma query extensions **after
the original INSERT has completed**: after the second property/culture write in
preparation, and after the second plot/device write in import. The tools' own
transactions must roll back all earlier parent/nested rows; an independent
observer compares the entire persisted graph to the pre-failure snapshot.
No error is accepted merely because no rows were written.

Six race cases cover both launch orders for preliminary creation, principal plot
creation and device/sensor creation over existing plots. Four independent,
single-connection pools have distinct backend PIDs: operations A/B, lock gate
and observer. `pg_stat_activity` and `pg_blocking_pids` must show both operations
waiting on real locks before releasing the gate; fixed sleeps do not establish
contention. At least one operation must commit. Only Prisma serialization/write
conflict or unique-violation errors are accepted for a losing operation; explicit
deadlock reports, timeouts and unrelated failures fail the test. P2034 sometimes
uses generic write-conflict/deadlock wording, so classification cannot extract
more detail than the driver supplies. Final row counts, codes and relationships
must be unique, and a manual subsequent execution must create nothing. Neither
tool gains retry behavior through the test harness.

Static TypeScript checks, lint, collection and workflow syntax validation do not
prove these cases pass in PostgreSQL. Consult the workflow run for the exact
published commit to establish which suites actually executed and passed. This
workflow performs no production migration/import, Aiven access, deployment or
official-data publication.
