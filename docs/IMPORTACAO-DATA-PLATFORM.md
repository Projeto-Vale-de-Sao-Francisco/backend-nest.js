# Preparação dos cadastros demonstrativos Python/Databricks

Esta tarefa prepara a importação; **nenhuma importação ou migration foi executada em banco real**. Não há confirmação de publicação no Render. Os cadastros são demonstrativos para a entrega acadêmica; nomes, localizações e datas não comprovam operação agrícola real.

## Originais e conferência

Foram obtidas cópias integrais destes arquivos públicos da branch `main`, armazenadas em `backend/import-data/data-platform/`:

- [fazendas.json](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/seeds/fazendas.json)
- [talhoes.json](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/seeds/talhoes.json)
- [sensores.json](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/seeds/sensores.json)
- [DICIONARIO_DE_DADOS.md](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/docs/DICIONARIO_DE_DADOS.md)

Apesar da extensão `.json`, os três cadastros estão em **JSON Lines**, com um objeto por linha. O importador aceita esse formato e também arrays JSON. A execução futura usa somente os arquivos locais, sem baixar dados nem acessar Databricks.

| Origem | Fazenda | Município/UF | Área total (ha) | Talhões | Sensores |
| --- | --- | --- | --- | --- | --- |
| `fazenda_id=1` | Fazenda Santa Helena | Petrolina/PE | 1.240 | 6: T-01 a T-06 | 12: SN-101 a SN-112 |
| `fazenda_id=2` | Fazenda Boa Vista | Juazeiro/BA | 3.180 | 9: BV-01 a BV-09 | 18: SN-201 a SN-218 |
| `fazenda_id=3` | Sítio Três Irmãos | Mossoró/RN | 186 | 3: TI-01 a TI-03 | 6: SN-301 a SN-306 |

Total: **3 fazendas, 18 talhões, 36 sensores**, sem IDs/códigos duplicados nos originais. Cada talhão possui dois sensores físicos: uma `estacao_climatica` e uma `sonda_solo` (18 de cada tipo). Todas as referências sensor → talhão → fazenda são consistentes. Há quatro culturas e 12 pares distintos de cultura/variedade:

- Manga: Palmer, Tommy Atkins, Keitt, Kent.
- Uva: Vitória, Thompson, Crimson, Arra 15.
- Goiaba: Paluma.
- Melão: Amarelo, Gália, Pele de Sapo.

Plantios atuais: 15/06/2026 a 20/10/2026. Previsões cadastrais: 02/12/2026 a 20/01/2027. São datas de calendário preservadas como meia-noite UTC, sem usar a data atual ou recalcular pelo ciclo médio.

SHA-256 das cópias obtidas (não são hashes de commit; `main` pode mudar):

```text
fazendas.json             3E046733DB6B2F7D75EB6527ABEB2CEEB75DE40F7C4EFF92342F26DF4B619289
talhoes.json              721842C0B5A5428EDAF76BDC3B9C91FCE1726D24479397C06C3674131125998B
sensores.json             156F46EBEF1EE35EF0FE0AB38BCDAB176E7D2452B2DA187FC6F0A23C908E6574
DICIONARIO_DE_DADOS.md    C14C40B7AA37A9CB187C6FFB9B83B1F6CE27A2A64B742DF444DDB4EAC21F55B0
```

O dicionário completo foi preservado como fonte, inclusive suas seções fora do escopo. O importador não utiliza logística, safras históricas, predições ou tabelas analytics.

## Mapeamento e limites do schema existente

| Origem | Prisma / decisão |
| --- | --- |
| Fazenda `id` | Chave externa no manifesto, **não** `Propriedade.id`. Correspondência explícita `fazendaId → propriedadeId + empresaId`. Uma propriedade não pode mapear duas fazendas. |
| Fazenda `nome`, `municipio`, `uf` | Conferência exata com `Propriedade.nome`, `municipio`, `estado`. |
| Fazenda `area_total_ha` | Conferência com `Propriedade.area_total`, somente após declaração `unidadeArea: "ha"`. O schema não declara unidade. Não converte registros existentes. |
| Fazenda `latitude`, `longitude` | Conferência exata com os campos homônimos da propriedade; graus decimais. Não cria centroides. |
| Fazenda `status: "Ativa"` | Política explícita: propriedade preexistente precisa ter `status: "ativo"`. Não a altera para resolver divergências. |
| Fazenda `produtor` | Rótulo de origem, preservado no arquivo. Não equivale a `Empresa`, `Usuario` ou vínculo de proprietário. |
| `Empresa` | Deve existir, indicada por ID no manifesto e conferida com a propriedade. CPF/CNPJ, tipo e razão social não estão disponíveis para criação segura. Não cria empresas ou usuários. |
| Talhão `codigo` | `Talhao.codigo` oficial, globalmente único e já normalizado. Não gera códigos, renomeia ou atribui automaticamente código a talhão legado. |
| Talhão `fazenda_id` | Resolve a propriedade pelo manifesto. IDs locais são obtidos pelo banco. |
| Talhão `nome` | `Talhao.nome`. Homônimo na mesma propriedade, mesmo sem código, interrompe a importação para revisão. |
| Talhão `area` | **Ausente na origem**; `Talhao.area` é obrigatório. Exige `areaHa` positiva e revisada para cada código. Não calcula área pelo polígono nem reparte a área da fazenda. Valida que cada área não exceda a propriedade; não valida soma nem sobreposição geométrica. |
| Talhão `poligono` | GeoJSON Polygon `[longitude, latitude]` convertido em pares `[latitude, longitude]`, mantendo o anel fechado. Valida limites, ao menos três vértices distintos e um único anel; rejeita buracos. Não valida auto-interseções. |
| Talhão `latitude`, `longitude` | Não constam no cadastro do talhão; permanecem nulos em novas linhas. Não usa coordenadas da fazenda ou do sensor como substitutas. |
| Talhão `cultura` + `variedade` | `Cultura` preexistente, indicada por `culturaId`. Nome e variedade precisam corresponder exatamente e sem duplicidades. Não associa só por nome, nem escolhe a primeira variedade. |
| `Cultura` limites/ciclo | Não fornecidos nos três cadastros. Não cria culturas, não sobrescreve limites nem inventa temperatura, umidade, pH ou umidade do solo. |
| `data_plantio_atual` | `Talhao_Cultura.data_plantio` UTC; novo vínculo de cadastro com `status: "ativo"`. |
| `previsao_colheita_atual` | `Colheita.data_prevista`, `status: "PLANEJADA"`. Apenas preservação da previsão cadastral no relacionamento existente; nenhuma API ou nova gestão de ciclos/colheitas. |
| `estagio` | Preservado no original; não é convertido em `Talhao.status` ou rastreamento operacional. |
| `ph_referencia` | Preservado no original; não há campo correspondente em Talhao e não representa limite de alerta ou medição. |
| Sensor físico `codigo` | **`Dispositivo.codigo`**, decisão explícita reconhecida pelo manifesto `sensorIdentity`. Estação/sonda física corresponde a um dispositivo e a um sensor lógico filho. Não usa o número embutido em SN-101 como ID local. |
| Sensor `talhao_codigo`, `fazenda_id` | Valida ambos na origem e vincula `Dispositivo.talhao_id` ao ID do talhão resolvido/criado. |
| Sensor `tipo` | Classificação física de origem. `Sensor.tipo` lógico exige `tipoSensor` revisado no manifesto; não deduz equivalência automática entre estação composta e um canal de medição. |
| `Dispositivo.modelo`, `Sensor.unidade_medida` | Obrigatórios no Prisma e ausentes nos originais. Exige `modelo` e `unidadeMedida` revisados para cada código. O firmware ou tipo físico não é usado como modelo. |
| `offline_atual` | Disponibilidade momentânea, sem coluna equivalente. Não transforma offline em inativação cadastral. `statusDispositivo` e `statusSensor` são decisões explícitas do manifesto. |
| Sensor `latitude`, `longitude`, `bateria`, `sinal_dbm`, `firmware` | Sem campos correspondentes em Dispositivo/Sensor; ficam nos originais. Unidades de origem: graus decimais, %, dBm e string de versão. Não cria medições a partir de metadados de cadastro. |
| `Dispositivo.data_instalacao` | Não fornecida; nova linha permanece nula. Não usa data de importação. |

Não é necessária nova alteração do schema para este recorte. `Sensor` não possui código próprio: o relatório retorna explicitamente **código oficial → dispositivoId → sensorId → talhaoCodigo**, seguindo a convenção física já possível no backend. Essa convenção precisa ser aceita pelo consumidor. Não modifica GET /readings para expor outro identificador. Se houver necessidade de múltiplos sensores lógicos por código físico ou código persistido diretamente em Sensor, será necessária uma proposta específica antes de alterar o schema; o importador atual bloqueia dispositivos existentes com zero ou vários sensores.

## Manifesto e pré-requisitos

O arquivo `backend/import-data/manifest.template.json` contém todas as 3 fazendas, 12 culturas/variedades, 18 talhões e 36 sensores, com **null nos dados ainda desconhecidos**. É um modelo intencionalmente inexequível até revisão, não um cadastro preenchido ou um seed.

Copiar para arquivo local revisado, fora de versionamento público quando contiver referências internas. Preencher:

1. `fazendas`: `propriedadeId`, `empresaId`, `unidadeArea: "ha"` após conferir as propriedades e suas unidades reais.
2. `culturas`: `culturaId` do par exato de nome/variedade. Cadastros ausentes precisam ser tratados pelos responsáveis antes da importação, com dados válidos e limites conhecidos.
3. `talhoes`: `areaHa` confirmada para todos os códigos oficiais.
4. `sensores`: modelo real/documentado, tipo lógico, unidade(s) e status cadastral de dispositivo e sensor. Não copiar os valores das fixtures de testes.
5. Confirmar `demonstrativo: true` e `sensorIdentity: "codigo-oficial-em-Dispositivo.codigo"` como decisões conscientes.

Propriedades, empresas e culturas precisam **já existir**. O importador reutiliza essas entidades após validação; não tenta criá-las com valores faltantes. Se faltar qualquer pré-requisito, interrompe sem inserir nada. A migration anterior de `Talhao.codigo` precisa estar aplicada ao banco de destino e o Prisma Client compatível gerado antes de executar; esta tarefa não aplica migrations.

## Execução futura (não executada nesta tarefa)

Na pasta `backend`, definir `IMPORT_DATABASE_URL` para um destino explicitamente revisado. O programa **não carrega `.env` nem usa `DATABASE_URL` como fallback**, e não imprime a URL ou erros brutos de conexão. Não colocar a conexão ou senha em argumentos ou no manifesto.

Dry-run (padrão; consulta o banco selecionado, sem inserts/updates/deletes):

```powershell
npm run import:data-platform -- --manifest caminho/manifest.revisado.json --dry-run
```

Omitir `--dry-run` mantém o mesmo comportamento sem escrita. `--data-dir caminho/dos/originais` permite selecionar outro diretório com os três cadastros. Revisar sua procedência e diferenças; não atualiza as cópias automaticamente.

Somente após autorização própria para a execução futura e revisão integral do relatório, a modalidade de escrita é:

```powershell
$env:IMPORT_DATA_PLATFORM_CONFIRM = 'CADASTROS_DEMONSTRATIVOS_REVISADOS'
npm run import:data-platform -- --manifest caminho/manifest.revisado.json --apply
```

Esses comandos são instruções futuras, não autorização de uso do Aiven nesta tarefa. Não executar `npm run start:prod` como parte da preparação: esse script existente aplica migrations.

O relatório JSON informa modo, quantidades de criações, mapas de fazendas/propriedades e códigos/IDs de talhões, dispositivos e sensores. IDs que ainda seriam criados aparecem como null no dry-run, sem IDs fictícios. Guardar relatório e manifesto revisado no controle de integração apropriado para manter a correspondência externa; não existe tabela nova de mapeamento de fazendas.

## Idempotência, transação e conflitos

O CLI escreve falhas como JSON no stderr, preservando mensagem e códigos Prisma/PostgreSQL disponíveis, inclusive causas do adapter, sem serializar stacks, parâmetros SQL ou objetos de conexão. URLs e segredos de conexão conhecidos são ocultados. Quem chama `importCatalog` diretamente deve usar `catalogImportDiagnostic(error, [connectionString])` no relatório protegido, fornecendo explicitamente a URL quando ela foi lida de arquivo em vez do ambiente. Não imprimir a exceção bruta.

O diagnóstico mantém a identidade da exceção original e informa etapa (`validation`, `transaction-start`, `snapshot`, `plan`, `write-talhao-plantio-colheita`, `write-dispositivo-sensor` ou `commit`), código oficial em processamento, tempo total, tempo na etapa e timeout transacional. Falhas anteriores à chamada do importador não possuem contexto transacional. Uma falha no encerramento da conexão é reportada separadamente e não substitui a falha principal.

O dry-run não percorre os inserts aninhados. A aquisição de conexão/transação, o timeout de execução, `statement_timeout` e `lock_timeout` são limites distintos. O importador mantém o timeout de execução de 60 segundos; não aumenta limites nem faz retry automaticamente. Uma conexão previamente sondada pode ser removida pelo timeout de ociosidade do pool antes da aplicação; uma reprodução local bem-sucedida não prova a latência nem os locks da execução remota que falhou.

Antes de repetir uma aplicação que falhou, conferir por leitura o estado do banco e capturar o erro completo sanitizado. Uma falha durante commit exige verificação do resultado no banco; o relatório não deve presumir rollback somente porque recebeu uma exceção.

- Primeiro valida arquivos e manifesto; depois lê o estado e planeja **todas** as ações antes de inserir.
- Uma transação `Serializable`, com timeout de 60 segundos, envolve consulta/plano e todos os inserts. Cria apenas novos talhões com plantio/previsão aninhados e novos dispositivos com sensor aninhado. Não executa update, delete, upsert ou DDL.
- Reexecução com o mesmo manifesto e estado compatível encontra os registros e não cria duplicados. Não reconcilia alterações operacionais posteriores: divergências em status, polígono, área, plantio, previsão ou sensores interrompem a execução, preservando o banco.
- Código existente em outra propriedade, homônimo sem código, múltiplas culturas candidatas, múltiplos sensores em dispositivo ou referência divergente são conflitos. Não há escolha automática por ID mínimo, nome aproximado, prefixo ou posição no arquivo.
- Índices únicos do banco protegem concorrência dos códigos. Falha de insert, FK, unicidade ou serialização propaga erro e reverte a transação inteira; não ignora a falha nem tenta atualizar registros. Não há retry automático: revisar e repetir dry-run antes de nova aplicação.
- O dry-run usa o mesmo plano, mas não chama métodos de escrita. Não prova permissões de INSERT nem garante que o banco ficará igual até uma aplicação posterior; o plano é refeito na transação de aplicação.
- Não cria usuários, vínculos, dispositivos ThingSpeak, leituras, alertas ou predições. Nenhum dado analytics é consultado ou alterado.

## Validação e confirmações pendentes

Os testes específicos carregam as cópias oficiais e simulam o Prisma. As áreas, IDs e metadados da fixture são exclusivamente valores de teste. Cobrem quantidades e referências, dry-run sem escrita, aplicação idempotente, duplicidades, conflitos tardios, rollback simulado, isolamento dos IDs externos, campos ausentes, preservação das datas e conversão dos polígonos. Não validam uma conexão real, locks ou rollback real PostgreSQL.

Ainda é necessário confirmar: os IDs locais e a unidade física das propriedades; empresas correspondentes e seus documentos quando ainda não cadastradas; áreas individuais dos 18 talhões; os 12 cadastros de cultura/variedade; modelo, tipo lógico, unidades e status dos 36 equipamentos; a convenção código físico/dispositivo para o consumidor; e se há legados que exigem reconciliação manual. Nenhuma equivalência com `fazenda_id` foi inventada.
