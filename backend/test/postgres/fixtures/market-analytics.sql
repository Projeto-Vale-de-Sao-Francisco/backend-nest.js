-- Synthetic data only; schema/types transcribed from the documented Gold tables
-- mirrored to analytics. Runtime never loads data-platform files or calls APIs.
CREATE TABLE analytics.mercado_serie (
  cultura text, praca text, data date, preco_brl_kg double precision, origem_preco text
);
-- statement-breakpoint
CREATE TABLE analytics.mercado_referencias (
  cultura text, praca text, data date, preco_atual double precision,
  variacao_30d_pct double precision, variacao_90d_pct double precision,
  minima_90d double precision, maxima_90d double precision,
  frete_brl_kg double precision, liquido_brl_kg double precision,
  preco_previsto_30d double precision, liquido_previsto_30d double precision,
  melhor_liquido boolean, melhor_liquido_previsto_30d boolean, origem_preco text
);
-- statement-breakpoint
CREATE TABLE analytics.mercado_previsao (
  cultura text, praca text, horizonte_dias bigint, data_base date, data_alvo date,
  preco_atual double precision, preco_previsto double precision,
  preco_p05 double precision, preco_p95 double precision, variacao_prevista_pct double precision,
  modelo_run_id text, gerado_em text
);
-- statement-breakpoint
CREATE TABLE analytics.mercado_modelo_metadados (
  modelo text, horizonte_dias bigint, mape double precision, mape_ingenuo double precision,
  mape_sazonal double precision, mae_brl double precision, mae_brl_ingenuo double precision,
  acerto_direcao double precision, cobertura_90 double precision,
  n_treino bigint, n_teste bigint, mlflow_run_id text, treinado_em text
);
-- statement-breakpoint
INSERT INTO analytics.mercado_serie VALUES
 ('Manga','CI praça A','2040-01-01',0,'simulado'),
 ('Manga','CI praça A','2040-01-02',NULL,'simulado_ancorado_comexstat'),
 ('Manga','CI praça A','2040-01-03',2.5,NULL),
 ('Manga','CI praça B','2040-01-02',8,'simulado'),
 ('Uva','CI praça A','2040-01-02',9,'simulado');
-- statement-breakpoint
INSERT INTO analytics.mercado_serie
SELECT 'Manga','CI período', (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date - n,
       n::double precision, 'simulado'
FROM unnest(ARRAY[0,29,30,89,90,364,365]) AS d(n);
-- statement-breakpoint
INSERT INTO analytics.mercado_referencias VALUES
 ('Manga','CI praça A','2040-01-02',0,0,NULL,0,4,99,-99,0,-99,true,true,'simulado_ancorado_comexstat'),
 ('Manga','CI praça B','2040-01-03',5,-10,20,1,8,99,-94,6,-93,false,false,'simulado'),
 ('Uva','CI praça A','2040-01-02',NULL,NULL,0,NULL,NULL,99,NULL,NULL,NULL,NULL,NULL,NULL);
-- statement-breakpoint
INSERT INTO analytics.mercado_previsao
SELECT 'Manga','CI praça A', h, DATE '2040-01-01', DATE '2040-01-01'+h,
       0, h::double precision, 0, NULL, 0, 'ci-forecast-run', '2040-01-01T08:00:00.123Z'
FROM unnest(ARRAY[7,14,30]) AS horizons(h);
-- statement-breakpoint
INSERT INTO analytics.mercado_previsao VALUES
 ('Uva','CI praça A',7,'2040-01-01','2040-01-08',10,9,8,11,-10,NULL,NULL),
 ('Manga','CI praça B',14,'2040-01-01','2040-01-15',4,5,4,6,25,NULL,NULL);
-- statement-breakpoint
INSERT INTO analytics.mercado_modelo_metadados
SELECT 'ci-market-model',h,0,NULL,9.5,0,NULL,0,0.9,9007199254740993::bigint,0,
       'ci-model-run', '2040-01-01T07:00:00.123Z'
FROM unnest(ARRAY[7,14,30]) AS horizons(h);
