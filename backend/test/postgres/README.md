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

This stage does not test HTTP/JWT guards, real Aiven grants/publication, concurrency
or rollback. No external service is invoked by these tests.
