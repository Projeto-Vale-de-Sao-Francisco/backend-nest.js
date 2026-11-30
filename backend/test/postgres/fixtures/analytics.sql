-- Synthetic fixtures only. Types match the eight analytics tables inventoried
-- in Aiven; dates/text timestamps intentionally retain their different types.
-- Each statement is executed separately using the explicit separator below.
CREATE SCHEMA analytics;
-- statement-breakpoint
CREATE TABLE analytics.predicoes_talhao (
  talhao_codigo text, safra_id text, cultura text, variedade text,
  data_referencia date, produtividade_prevista double precision,
  produtividade_p05 double precision, produtividade_p95 double precision,
  produtividade_safra_anterior double precision, variacao_safra_anterior_pct double precision,
  colheita_inicio date, colheita_fim date, confianca_colheita_pct double precision,
  exportacao_inicio date, exportacao_fim date, destino_exportacao text,
  motivo text, vigor_atual double precision, fazenda_id bigint,
  modelo_run_id text, gerado_em text
);
-- statement-breakpoint
CREATE TABLE analytics.predicoes_vigor_curva (
  talhao_codigo text, data date, vigor_previsto double precision,
  vigor_p05 double precision, vigor_p95 double precision
);
-- statement-breakpoint
CREATE TABLE analytics.vigor_medido (
  talhao_codigo text, data date, vigor double precision, observado boolean
);
-- statement-breakpoint
CREATE TABLE analytics.modelo_fatores (fator text, peso_pct double precision);
-- statement-breakpoint
CREATE TABLE analytics.modelo_metadados (
  modelo text, descricao text, estrategia text, mae double precision,
  r2 double precision, cobertura_intervalo_90_bruta double precision,
  mae_baseline double precision, cobertura_intervalo_90 double precision,
  n_safras_treino bigint, n_sensores bigint, mlflow_run_id text, treinado_em text
);
-- statement-breakpoint
CREATE TABLE analytics.risco_climatico_fazenda (
  fazenda_id integer, talhoes_em_risco text, nivel text, resumo text,
  gerado_em timestamp with time zone
);
-- statement-breakpoint
CREATE TABLE analytics.risco_climatico_talhao (
  talhao_codigo text, fazenda_id integer, nome text, cultura text,
  temperatura_max double precision, colheita_inicio date,
  dias_calor bigint, dias_frio bigint, tmax_p90_historico double precision,
  temp_max_prevista double precision, chuva_7d_mm double precision,
  dias_chuva_forte bigint, colheita_proxima boolean, pontos bigint,
  nivel text, motivo text, gerado_em timestamp with time zone
);
-- statement-breakpoint
CREATE TABLE analytics.indicadores_talhao (
  talhao_codigo text, fazenda_id integer, nome text, cultura text, variedade text,
  previsao_colheita_cadastro date, indice_condicoes_adequadas_7d double precision,
  horas_temp_fora_faixa_7d bigint, horas_umid_fora_faixa_7d bigint,
  temp_media_7d double precision, umidade_solo_7d double precision,
  data_plantio date, evolucao_condicoes_pp double precision, tendencia text,
  dias_desde_plantio integer, dias_ate_colheita_cadastro integer,
  atualizado_em timestamp with time zone
);
-- statement-breakpoint
INSERT INTO public."Empresa" (id, razao_social, cpf_cnpj, tipo, status)
VALUES (901, 'Synthetic CI company', 'synthetic-ci-not-a-document', 'demonstrativa', 'ativo');
-- statement-breakpoint
INSERT INTO public."Propriedade" (id, empresa_id, nome, municipio, estado, area_total, status)
VALUES (101, 901, 'Synthetic property A', 'Local CI', 'PE', 100, 'ativo'),
       (202, 901, 'Synthetic property B', 'Local CI', 'PE', 100, 'ativo');
-- statement-breakpoint
INSERT INTO public."Cultura" (id, nome, variedade)
VALUES (301, 'Synthetic crop A', 'A'), (302, 'Synthetic crop B', 'B');
-- statement-breakpoint
INSERT INTO public."Talhao" (id, propriedade_id, codigo, nome, area, status)
VALUES (1001, 101, 'CI-A', 'Synthetic plot A', 1, 'ativo'),
       (1002, 101, 'CI-B', 'Synthetic plot B', 1, 'ativo'),
       (2001, 202, 'CI-C', 'Synthetic plot C', 1, 'ativo'),
       (1003, 101, NULL, 'CI-LEGACY', 1, 'ativo');
-- statement-breakpoint
INSERT INTO public."Talhao_Cultura" (talhao_id, cultura_id, data_plantio, status)
VALUES (1001, 301, '2026-07-12T00:00:00Z', 'ativo'),
       (1002, 302, '2026-07-12T00:00:00Z', 'ativo'),
       (2001, 301, '2026-07-12T00:00:00Z', 'ativo'),
       (1003, 301, '2026-07-12T00:00:00Z', 'ativo');
-- statement-breakpoint
INSERT INTO analytics.predicoes_talhao (
  talhao_codigo, cultura, variedade, produtividade_prevista, produtividade_p05,
  produtividade_p95, variacao_safra_anterior_pct, colheita_inicio, colheita_fim,
  confianca_colheita_pct, exportacao_inicio, destino_exportacao, motivo, gerado_em
) VALUES
 ('CI-A', 'Synthetic crop A', 'A', 20.5, NULL, 25, 0, '2026-12-01', '2026-12-10', 80.25, '2026-12-02', 'CI destination', NULL, '2026-11-27T09:00:00.123Z'),
 ('CI-B', 'Synthetic crop B', 'B', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
 ('CI-C', 'Synthetic crop A', 'A', 40, 35, 45, 10, '2026-12-05', '2026-12-15', 90, NULL, 'Other property', 'Restricted', '2026-11-27T10:00:00Z'),
 ('CI-LEGACY', 'Synthetic crop A', 'A', 99, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'Must not match plot name', NULL, NULL),
 ('CI-REMOTE', 'Synthetic crop A', 'A', 88, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'No local plot', NULL, NULL);
-- statement-breakpoint
INSERT INTO analytics.vigor_medido (talhao_codigo, data, vigor, observado)
VALUES ('CI-A', '2026-11-20', 0, false), ('CI-A', '2026-11-19', 0.59, true),
       ('CI-C', '2026-11-20', 0.95, true);
-- statement-breakpoint
INSERT INTO analytics.predicoes_vigor_curva (talhao_codigo, data, vigor_previsto, vigor_p05, vigor_p95)
VALUES ('CI-A', '2026-12-02', NULL, 0, 0.66), ('CI-A', '2026-12-01', 0.6, 0.5, 0.7),
       ('CI-C', '2026-12-01', 0.95, 0.9, 1);
-- statement-breakpoint
INSERT INTO analytics.modelo_fatores (fator, peso_pct)
VALUES ('F1', 40.5), ('F2', 20), ('F3', 15), ('F4', 10), ('F5', 8), ('F6', 6.5);
-- statement-breakpoint
INSERT INTO analytics.modelo_metadados (modelo, n_safras_treino, n_sensores, treinado_em)
VALUES ('synthetic-a', 100, 36, '2026-11-26T09:00:00Z'),
       ('synthetic-b', 120, 9007199254740993, '2026-11-27T09:00:00.123Z');
-- statement-breakpoint
-- Deliberately inconsistent global summary: scoped risk must be built from plots.
INSERT INTO analytics.risco_climatico_fazenda (fazenda_id, talhoes_em_risco, nivel, resumo, gerado_em)
VALUES (7, 'CI-C', 'Alto', 'Restricted global summary', '2026-11-27T10:00:00Z');
-- statement-breakpoint
INSERT INTO analytics.risco_climatico_talhao (
  talhao_codigo, fazenda_id, cultura, temp_max_prevista, tmax_p90_historico,
  chuva_7d_mm, dias_calor, dias_frio, pontos, nivel, motivo, gerado_em
) VALUES
 ('CI-A', 7, 'Synthetic crop A', 35.5, 34, 0, 2, 0, 3, 'Moderado', NULL, '2026-11-27T06:00:00.123-03:00'),
 ('CI-B', 7, 'Synthetic crop B', NULL, NULL, NULL, NULL, NULL, NULL, 'Baixo', NULL, '2026-11-27T09:00:00.999Z'),
 ('CI-C', 7, 'Synthetic crop A', 42, 34, 10, 7, 0, 10, 'Alto', 'Restricted', '2026-11-27T10:00:00Z'),
 ('CI-REMOTE', NULL, 'Synthetic crop A', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
-- statement-breakpoint
INSERT INTO analytics.indicadores_talhao (
  talhao_codigo, fazenda_id, nome, cultura, variedade, previsao_colheita_cadastro,
  indice_condicoes_adequadas_7d, horas_temp_fora_faixa_7d, horas_umid_fora_faixa_7d,
  temp_media_7d, umidade_solo_7d, data_plantio, evolucao_condicoes_pp, tendencia,
  dias_desde_plantio, dias_ate_colheita_cadastro, atualizado_em
) VALUES
 ('CI-A', 7, 'Synthetic plot A', 'Synthetic crop A', 'A', '2026-12-10', 80.5, 9007199254740993, 0, 25.5, 0, '2026-07-12', -2.5, 'piorando', 138, 13, '2026-11-27T06:00:00.123-03:00'),
 ('CI-B', 7, 'Synthetic plot B', 'Synthetic crop B', 'B', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
 ('CI-C', 7, 'Synthetic plot C', 'Synthetic crop A', 'A', '2026-12-15', 40, 10, 5, 30, 60, '2026-07-12', 1, 'melhorando', 138, 18, '2026-11-27T10:00:00Z'),
 ('CI-LEGACY', 7, 'CI-LEGACY', 'Synthetic crop A', 'A', NULL, 99, 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
 ('CI-REMOTE', 8, 'No local plot', 'Synthetic crop A', 'A', NULL, 88, 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
