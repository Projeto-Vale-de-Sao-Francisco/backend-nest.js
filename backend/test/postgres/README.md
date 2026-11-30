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

## Market analytics endpoints against real PostgreSQL

Configuration `vitest.config.market-postgres.ts` discovers only
`market-analytics.pg-test.ts`, using the unchanged fully migrated disposable URL
guard. It keeps the stable `threads`, `maxWorkers: 1`, `fileParallelism: false`
settings. The workflow runs it **after** the existing analytics/ownership suites,
so their exact eight-table assertions and fixtures remain unchanged.

```text
npx --no-install vitest run --config vitest.config.market-postgres.ts
```

The minimal Nest application uses the real `MercadoAnalyticsController`, service,
DTOs, JWT strategy/guards and real Prisma/pg persistence. Synthetic users exercise
all four classified profiles and COMUM, without property memberships. It does not
instantiate ComexStat/PTAX providers or use mock database results. A Prisma query
extension observes SQL and bound arguments before delegating to the original
query; it does not replace results or errors.

`fixtures/market-analytics.sql` transcribes the documented column structures and
types from the data-platform contract/dictionary already reviewed: date calendar
fields, text model/generation timestamps, bigint horizons/counts, double prices
and metrics, and text origins. It includes the real documented logistics columns
in the reference table so tests prove their exclusion from API responses/SELECTs.
All rows and prices are invented CI examples; no official files are read at runtime
or required in a clean checkout. The synthetic operational `Valor_Mercado` sentinel
is independent from analytical prices and must remain unchanged.

The 36 cases cover the four actual GET endpoints, global authorization, exact
culture/square/destination-alias filtering, inclusive date boundaries, 30d/90d/12m
period boundaries based on PostgreSQL's Brasília date, default period and explicit
date/period intersection; 7/14/30-day forecast/metadata horizons; forecast
data-base versus data-alvo; actual intervals and negative variations; null/zero
prices, null origin, simulated/anchored origin, null/zero model metrics, proportions,
large bigint counts and date/text serialization. Invalid filters must fail before
analytics SQL. A malicious square remains a real bound parameter and yields no
matches. Each table is temporarily renamed inside try/finally to test a real 503,
sanitized errors, restoration and no operational/artificial fallback.

The suite refuses pre-existing target market tables or reserved public IDs. It
creates and drops only its four owned tables, restores public sentinel/user rows
and compares all unrelated analytics rows before/after. If analytics did not
exist, it may create an empty schema and drop it only after its own tables are
removed, without CASCADE. A failure is not an instruction to clear other tables.
This suite validates a synthetic reconstruction of the documented publication,
not current Aiven grants, actual publications or a combined snapshot across routes.

## Migrations over a populated independent database

Configuration `vitest.config.populated-postgres.ts` discovers only
`populated-migrations.pg-test.ts`. A new **independent workflow job and PostgreSQL
18 service** use database `sivale_populated_validation`, never the database already
migrated by the other suites. There is deliberately no upfront migrate deploy in
this job. Existing suites and migration files are unchanged.

Required variables are separate and fail closed:

- `SIVALE_POPULATED_POSTGRES_TESTS=1`
- `SIVALE_POPULATED_TEST_DATABASE_URL`: user `sivale_ci`, host `127.0.0.1`, database
  `sivale_populated_validation`, explicit port and no URL options/fragment.
- `SIVALE_POPULATED_TEST_PORT`: exactly that service port.
- `DATABASE_URL`: absent or identical to the explicit populated test URL.
- Other suite/import/preliminary database URLs must be absent.

```text
npx --no-install vitest run --config vitest.config.populated-postgres.ts
```

The suite verifies real server/user/database identity and refuses any existing
public table. It creates a temporary workspace under `backend/.tmp/populated-ci-*`,
copies `schema.prisma`, the migration lock and **only the first three original
migration directories** byte for byte. Its generated Prisma config imports no
dotenv and names only the explicit populated URL. The installed Prisma CLI runs
`migrate deploy` without shell interpolation, seed or model generation. The schema
copy is the current schema file; migrate deploy applies only the SQL files present
in the temporary migration directory, not a schema diff. Assertions confirm
exactly three migration records, ADMIN/COMUM only, pressure/polygon columns and no
Talhao.codigo before inserting legacy data.

`fixtures/populated-legacy.sql` then inserts synthetic old-schema data across 19
tables: active/inactive COMUM and ADMIN users, company/property/team/permission
links, legacy crops and plots, planting/harvest, operational market/recommendations,
device/sensor/measurements, alert and audit. Values include nulls, zeros, flags,
milliseconds, JSON and a long exact decimal. It uses no new roles or plot-code
column. After the fixture commits, the final two ORIGINAL migration directories
are copied and the real CLI runs migrate deploy/status again.

The nine cases verify full data preservation via text JSON projections of **every
pre-existing public table and column**, captured immediately before and after the
two new migrations (excluding Prisma's own migration ledger). Keeping rows as text
avoids JavaScript decimal rounding. They additionally check exact COMUM records
and token/status/date values, IDs and graph links, null legacy codes, old column
metadata/FK/index preservation, the additive code column/enum/index, all five
completed original migration checksums, actual inserts using each new role,
unique-code rejection, multiple NULL codes and FK enforcement. Functional writes
of new roles/codes happen only after the post-migration preservation snapshot.

No original schema/migration file is edited. Checksums are rechecked against the
source files; cleanup removes only the verified temporary directory. Database
contents are left for disposal with that job's PostgreSQL container. This does not
test production volume/locking time, migration rollback/down scripts, repeated
business actions or current Aiven state. There are no production connections.

Collection, TypeScript/build, lint and actionlint are not passing results for
PostgreSQL behavior. Consult the workflow run for the exact published commit for
individual results of all five suites; skipped or failed stages are not approvals.
Local execution requires correctly isolated PostgreSQL 18 services.
