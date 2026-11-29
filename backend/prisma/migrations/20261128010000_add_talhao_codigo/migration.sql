-- Nullable integration identifier: existing rows remain NULL.
ALTER TABLE "Talhao" ADD COLUMN "codigo" TEXT;

-- PostgreSQL permits multiple NULL values in a unique index.
CREATE UNIQUE INDEX "Talhao_codigo_key" ON "Talhao"("codigo");
