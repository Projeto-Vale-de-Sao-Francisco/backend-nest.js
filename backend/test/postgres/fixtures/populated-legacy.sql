-- Only synthetic legacy rows. Executed AFTER exactly the first three original
-- migrations, BEFORE the roles and Talhao.codigo migrations. No new roles/code.
INSERT INTO public."Usuario" (id,nome,cpf,email,telefone,senha,tipo,vinculo,status,token_version,created_at,updated_at) VALUES
 (880001,'CI legacy common active','CI-NOT-CPF-1','legacy-common@ci.invalid','CI','CI-not-a-login-hash','COMUM','CI','ATIVO',7,'2039-01-01 01:02:03.123','2039-01-02 04:05:06.789'),
 (880002,'CI legacy common inactive','CI-NOT-CPF-2','legacy-inactive@ci.invalid','CI','CI-not-a-login-hash','COMUM','CI','INATIVO',0,'2039-01-01','2039-01-02'),
 (880003,'CI legacy admin','CI-NOT-CPF-3','legacy-admin@ci.invalid','CI','CI-not-a-login-hash','ADMIN','CI','ATIVO',2,'2039-01-01','2039-01-02');
-- statement-breakpoint
INSERT INTO public."Empresa" (id,razao_social,cpf_cnpj,tipo,status,email)
VALUES (880101,'CI legacy company','CI-NOT-A-CNPJ','CI synthetic','ativo',NULL);
-- statement-breakpoint
INSERT INTO public."Propriedade" (id,empresa_id,nome,municipio,estado,area_total,status,latitude,longitude)
VALUES (880151,880101,'CI legacy property','CI municipality','PE',12.5,'ativo',0,NULL);
-- statement-breakpoint
INSERT INTO public."Usuario_Empresa" (id,usuario_id,empresa_id,papel_empresa,data_vinculo,status)
VALUES (880161,880001,880101,'CI legacy role','2039-02-03','ativo');
-- statement-breakpoint
INSERT INTO public."Usuario_Propriedade" (id,usuario_id,propriedade_id,papel_vinculo,data_vinculo,status)
VALUES (880171,880001,880151,'CI legacy role','2039-02-03','ativo');
-- statement-breakpoint
INSERT INTO public."Permissao" (id,chave,descricao) VALUES (880181,'ci:legacy',NULL);
-- statement-breakpoint
INSERT INTO public."Usuario_Permissao" (usuario_id,permissao_id,concedido_por,concedido_em)
VALUES (880001,880181,880003,'2039-02-03 01:02:03.123');
-- statement-breakpoint
INSERT INTO public."Cultura" (id,nome,variedade,temperatura_min,temperatura_max,umidade_min,umidade_max,ciclo_medio_dias,descricao)
VALUES (880191,'CI legacy crop',NULL,0,25,NULL,70,90,'CI preserve exact parameters');
-- statement-breakpoint
INSERT INTO public."Talhao" (id,propriedade_id,nome,area,status,latitude,longitude,poligono) VALUES
 (880201,880151,'CI legacy plot A',1.25,'ativo',0,0,'[[0,0],[0,1],[1,1],[0,0]]'::jsonb),
 (880202,880151,'CI legacy plot B',2.5,'inativo',NULL,NULL,NULL);
-- statement-breakpoint
INSERT INTO public."Talhao_Cultura" (id,talhao_id,cultura_id,data_plantio,status)
VALUES (880211,880201,880191,'2039-01-10 00:00:00.123','ativo');
-- statement-breakpoint
INSERT INTO public."Colheita" (id,talhao_cultura_id,data_prevista,data_realizada,quantidade_prevista,unidade_medida,status)
VALUES (880221,880211,'2039-05-10',NULL,0,NULL,'PLANEJADA');
-- statement-breakpoint
INSERT INTO public."Valor_Mercado" (id,cultura_id,data_referencia,mercado_destino,pais_destino,preco,moeda,unidade_medida,demanda_estimada)
VALUES (880231,880191,'2039-01-01','CI market','CI synthetic',12.345678901234567890123456789012,'BRL','kg',NULL);
-- statement-breakpoint
INSERT INTO public."Recomendacao_Exportacao" (id,talhao_cultura_id,valor_mercado_id,data_geracao,destino_recomendado,score)
VALUES (880241,880211,880231,'2039-01-01','CI market',0);
-- statement-breakpoint
INSERT INTO public."Recomendacao_Colheita" (id,talhao_cultura_id,data_geracao,score,justificativa)
VALUES (880251,880211,'2039-01-01',NULL,'CI legacy recommendation');
-- statement-breakpoint
INSERT INTO public."Dispositivo" (id,talhao_id,codigo,modelo,status,data_instalacao)
VALUES (880261,880201,'CI-LEGACY-DEVICE','CI hardware','ativo',NULL);
-- statement-breakpoint
INSERT INTO public."Sensor" (id,dispositivo_id,tipo,unidade_medida,status)
VALUES (880271,880261,'CI telemetry','CI unit','ativo');
-- statement-breakpoint
INSERT INTO public."Medicao" (id,sensor_id,data_hora,temperatura,umidade,umidade_solo,luminosidade,precipitacao,pressao) VALUES
 (880281,880271,'2039-01-01 01:02:03.123',0,NULL,0,NULL,0,0),
 (880282,880271,'2039-01-02',NULL,50,NULL,0,NULL,NULL);
-- statement-breakpoint
INSERT INTO public."Alerta" (id,medicao_id,tipo,nivel,titulo,descricao,data_hora,visualizado,status)
VALUES (880291,880281,'CI type','CI level','CI legacy alert',NULL,'2039-01-01',false,'CI status');
-- statement-breakpoint
INSERT INTO public."Audit_Log" (id,usuario_id,acao,recurso,recurso_id,dados_antes,dados_depois,criado_em)
VALUES (880301,880001,'CI legacy action','CI resource','880201','{"zero":0,"missing":null}'::jsonb,'{"flag":false}'::jsonb,'2039-01-01 01:02:03.123');
