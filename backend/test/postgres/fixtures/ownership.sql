-- Reserved CI-only IDs, disjoint from analytics fixtures. No real personal data.
INSERT INTO public."Empresa" (id, razao_social, cpf_cnpj, tipo, status)
VALUES (910001, 'Synthetic ownership CI', 'ci-ownership-not-a-document', 'demonstrativa', 'ativo');
-- statement-breakpoint
INSERT INTO public."Propriedade" (id, empresa_id, nome, municipio, estado, area_total, status)
VALUES (910101, 910001, 'Ownership CI A', 'Local CI', 'PE', 10, 'ativo'),
       (910102, 910001, 'Ownership CI B', 'Local CI', 'PE', 10, 'ativo');
-- statement-breakpoint
INSERT INTO public."Usuario" (
  id, nome, cpf, email, telefone, senha, tipo, vinculo, status,
  token_version, created_at, updated_at
) VALUES
 (910011, 'CI admin A', 'ci-owner-admin-a', 'admin-a@ownership.invalid', 'not-a-phone', 'synthetic-unused-hash', 'ADMIN', 'CI', 'ATIVO', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
 (910012, 'CI admin B', 'ci-owner-admin-b', 'admin-b@ownership.invalid', 'not-a-phone', 'synthetic-unused-hash', 'ADMIN', 'CI', 'ATIVO', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
 (910013, 'CI owner A', 'ci-owner-a', 'owner-a@ownership.invalid', 'not-a-phone', 'synthetic-unused-hash', 'PROPRIETARIO', 'CI', 'ATIVO', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
 (910014, 'CI owner B', 'ci-owner-b', 'owner-b@ownership.invalid', 'not-a-phone', 'synthetic-unused-hash', 'PROPRIETARIO', 'CI', 'ATIVO', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
-- statement-breakpoint
INSERT INTO public."Usuario_Propriedade" (id, usuario_id, propriedade_id, papel_vinculo, data_vinculo, status)
VALUES (910201, 910013, 910101, 'PROPRIETARIO', '2026-01-01T00:00:00Z', 'ativo'),
       (910202, 910014, 910101, 'PROPRIETARIO', '2026-01-01T00:00:00Z', 'ativo');
