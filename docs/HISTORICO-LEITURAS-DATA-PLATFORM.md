# Histórico de leituras demonstrativas — importação idempotente

Ferramenta específica para importar o CSV oficial diretamente em `Medicao` com Prisma/PostgreSQL. Reutiliza `loadSources`/`validateSources` do importador de cadastros, o manifesto principal, os códigos oficiais, o cliente Prisma e a convenção física `Dispositivo.codigo → Sensor.id`. Não chama `POST /readings`, `ReadingsService`, `AlertsService`, ThingSpeak ou APIs de mercado. Não altera schema, migrations ou regras de ingestão ao vivo.

## Fonte recebida e procedência

O arquivo foi observado inicialmente em `backend/import-data/historico_leituras_30d.csv` e copiado byte a byte para `backend/import-data/local/historico_leituras_30d.csv`, sem remover o original. Ambos estão ignorados pelo Git. Não adicionar o CSV, configurações preenchidas ou relatórios ao versionamento.

Características reconferidas pelo parser real:

| Item | Resultado |
| --- | ---: |
| Tamanho | 1.625.597 bytes |
| Registros | 25.227 |
| Sensores / talhões | 36 / 18 |
| Leituras de estações / sondas | 13.050 / 12.177 |
| Registros totalmente nulos | 654 |
| Duplicidades por código/instante UTC | 0 |
| Timestamps inválidos ou além da precisão suportada | 0 |
| Menor timestamp | 2026-11-01T00:00:04.000Z |
| Maior timestamp | 2026-12-01T08:04:38.000Z |

O SHA-256 inicialmente informado continha **63 caracteres**. O usuário confirmou independentemente o digest completo sobre o CSV original, esclarecendo o erro de transcrição:

```text
Informado: 7241cda72e2fa1e1e351f930e30e3b42cd4896dd1d371e1d3c43dfbfa34facb
Calculado: 7241cda72e2fa1e1e351f930e930e3b42cd4896dd1d371e1d3c43dfbfa34facb
```

A configuração local registra o digest completo confirmado e `procedenciaConfirmada: true`. Não houve correção silenciosa. A confirmação de procedência não autoriza aplicação: `autorizarEscrita` permanece `false`.

## Eventos sem telemetria

As seis colunas de medição são nullable no schema PostgreSQL. Entretanto, a API de leituras exige ao menos um valor numérico. O histórico não deve contornar essa decisão sem aceite específico.

`politicaNulos` admite:

- `pendente`: padrão seguro; impede aplicação.
- `separar`: proposta recomendada para manter a semântica da API; importar até **24.573 medições** e manter as **654 ocorrências sem medição** no CSV íntegro e no relatório, com linha, sensor e timestamp. Não significa descarte nem transformação em zero.
- `preservar`: exceção histórica explícita; importar até **25.227 linhas**, incluindo 654 eventos com todas as medições nulas. Isso pode alterar contagens/exibições de dashboards e deve ser aprovado conscientemente. Não muda a API ao vivo.

O usuário aprovou **`separar`**: importar somente as 24.573 medições e preservar as 654 ocorrências nulas no CSV e no relatório. A configuração local foi atualizada, mantendo a escrita desativada. Não há imputação, geração de valores ou histórico adicional. A coluna `pressao` não existe nesse CSV e será nula em novas linhas; uma pressão já existente no mesmo sensor/instante provoca conflito, em vez de ser apagada.

## Correspondência e precisão

Antes de inserir, a ferramenta cruza cada código/talhão/tipo do CSV com as fontes oficiais e o manifesto. No destino, exige código exato de dispositivo, exatamente um sensor lógico, talhão oficial correspondente, propriedade e empresa iguais ao mapa real, modelo/tipo/unidade compatíveis e cadastros ativos. Ausências são relatadas no dry-run, sem IDs fictícios; ambiguidades ou divergências interrompem o plano. Códigos diferentes não podem resolver para o mesmo sensor.

O manifesto deve ser preenchido com os IDs retornados pela aplicação autorizada dos cadastros/importação principal. Não usar os IDs externos de fazenda como IDs de propriedade. Nenhum usuário ou vínculo de equipe é criado pelo importador histórico.

Timestamps precisam estar em UTC explícito (`Z`) e ter até milissegundos, compatíveis com `TIMESTAMP(3)`. Datas impossíveis, offsets implícitos, precisão superior, números não finitos, inteiros inseguros, underflow para zero, limites físicos inválidos, cabeçalhos inesperados e linhas malformadas são bloqueados. Campos vazios viram `null`; `NaN`, espaços e palavras como `null` não são convertidos silenciosamente. Zeros permanecem zeros. Não há arredondamento adicional imposto pela ferramenta.

As colunas numéricas existentes são `double precision`/Prisma Float: a precisão é IEEE-754, não decimal arbitrária. O CSV preservado conserva a representação decimal original. Não é prometida fidelidade textual de zeros finais como `0.0`; numericamente, os valores permanecem zero. A sessão PostgreSQL usa timezone UTC.

## Idempotência, concorrência e atomicidade

A chave lógica é **Sensor.id efetivamente resolvido + timestamp UTC**, sem usar IDs inventados ou posição de linha. O índice atual sobre esses campos não é único.

- Registro idêntico existente: reutilizar, sem atualização.
- Mesma chave com valores diferentes: bloquear antes de qualquer inserção.
- Mais de uma linha existente para a mesma chave do CSV: bloquear, sem escolher o menor ID.
- Execuções concorrentes da ferramenta: na aplicação, locks de leitura protegem os cadastros e `LOCK TABLE Medicao IN SHARE ROW EXCLUSIVE MODE` serializa os escritores. Com `READ COMMITTED`, a consulta após espera observa o commit anterior. Não depende somente de advisory locks cooperativos.
- O lock também bloqueia temporariamente inserções da API e alterações dos cadastros envolvidos. Usar janela aprovada de manutenção; não interromper o serviço nesta preparação. Timeout de espera de lock: 5 segundos, sem retry automático.
- A proteção não cria uma restrição global permanente: outros caminhos de escrita podem inserir duplicatas depois do commit. Manter ingestão retroativa externa fora desse intervalo durante a operação. Caso seja necessária unicidade global em todos os produtores, uma migration precisará de proposta e auditoria próprias; não foi criada aqui.
- Lotes de 500 por padrão, configuráveis de 1 a 1000; **todos na mesma transação**, com timeout de 180 segundos. Não há commit intermediário, `skipDuplicates`, upsert, update ou exclusão. Falha tardia reverte todas as linhas dessa execução; sequências PostgreSQL podem apresentar lacunas após rollback.
- Triggers habilitadas ou regras de usuário em `Medicao` bloqueiam a aplicação até revisão, pois poderiam produzir efeitos retroativos. A ferramenta não chama a camada que gera alertas.

O limite de arquivo é 32 MiB e 100.000 linhas; a leitura de medições existentes é limitada a 200.000 linhas no intervalo/sensores. Ao exceder limites, falhar e revisar a estratégia; não importar apenas uma parte silenciosamente.

## Armazenamento

No dry-run Aiven, o banco ocupava **11.491.007 bytes** e `Medicao` **40.960 bytes**, com uma linha. Esses números não informam espaço livre do disco/cota do plano, nem incluem necessariamente o consumo de outros bancos/WAL do serviço. Não existe inferência automática de cota livre a partir de `pg_database_size`.

Antes da aplicação, a responsável deve conferir no painel Aiven o espaço livre atual e registrar `espacoLivreConfirmadoBytes`. A ferramenta exige esse valor e compara com um **orçamento heurístico conservador**, não uma estimativa exata: 4 KiB por linha nova + 64 MiB de reserva para páginas, índices e WAL. No pior caso do arquivo inteiro são **170.438.656 bytes (~163 MiB)**; separando nulos, **167.759.872 bytes (~160 MiB)**. O plano real reduz o orçamento quando reutiliza medições; sem novas linhas, o orçamento é zero. Conferir também limites/monitoramento do serviço imediatamente antes da aplicação; o cálculo não é garantia de consumo máximo.

## Configuração e comandos futuros

Modelo versionável: `backend/import-data/history.template.json`, deliberadamente incompleto. Configuração local preparada: `backend/import-data/local/history.revisado.json`, com escrita desativada, hash confirmado, política `separar`, lote 500 e espaço livre ainda não informado. O CSV e os relatórios ficam fora do Git.

A CLI não lê `.env` e não usa `DATABASE_URL` como fallback. Fornecer pelo mecanismo seguro aprovado:

- `HISTORY_DATABASE_URL`: conexão do destino explicitamente autorizado, somente no ambiente do processo.
- `HISTORY_SSL_ROOT_CERT`: caminho da CA existente. O cliente exige TLS com verificação de CA e hostname; opções SSL da URI não substituem esse objeto de verificação.

Na pasta `backend`, depois de conferir a configuração e escolher um nome **novo** para o relatório:

```powershell
npm run import:history-data-platform -- --csv import-data/local/historico_leituras_30d.csv --config import-data/local/history.revisado.json --manifest import-data/local/manifest.revisado.json --report import-data/local/history-dryrun-novo.json --dry-run
```

Dry-run é padrão e usa conexão/transação somente de leitura. Um relatório existente é rejeitado antes de conectar. O relatório completo inclui todas as linhas nulas e sua disposição; stdout contém só o resumo, sem credenciais, token ou erro bruto do driver.

Somente depois de concluir cadastros preliminares e importação dos talhões/sensores, preencher mapas reais, confirmar hash, política e espaço, revisar novo dry-run e receber autorização própria:

```powershell
# Configuração deve ter autorizarEscrita=true e demais decisões confirmadas.
$env:HISTORY_DATA_PLATFORM_CONFIRM = 'AUTORIZO_HISTORICO_DATA_PLATFORM'
npm run import:history-data-platform -- --csv import-data/local/historico_leituras_30d.csv --config import-data/local/history.revisado.json --manifest import-data/local/manifest.revisado.json --report import-data/local/history-apply-novo.json --apply
```

Esses comandos são documentação, não autorização de aplicação nesta etapa. O relatório é salvo depois da transação: falha de disco/saída após commit não implica rollback. Repetir dry-run com novo nome de relatório para recuperar o estado; nunca redefinir dados para compensar uma falha de relatório.

## Validação e limitações atuais

Relatórios de dry-run, aplicação e conferência do destino ficam exclusivamente em `import-data/local/`, ignorado pelo Git. O estado operacional deve ser consultado nesses relatórios protegidos; exemplos de preparação não devem ser interpretados como evidência de uma execução atual. Não versionar mapas reais, configurações preenchidas ou relatórios de produção.

Os testes unitários usam a fixture sintética já existente do catálogo e persistência simulada transacional, sem fontes oficiais ou CSV reais como dependência dessa suíte.

A suíte nova `test/postgres/history-import.pg-test.ts`, selecionada exclusivamente por `vitest.config.history-postgres.ts`, reutiliza `validationDatabaseUrl`, `CatalogDatabase`, `contendOnCatalog`, `sequenceState` e `syntheticCatalog`. Os nove casos passaram em **PostgreSQL 18.7 real descartável**, sem simular persistência:

1. Dry-run sem alteração de linhas, alertas ou sequências.
2. Preservação de UTC, milissegundos, nulos, zeros e valores fracionários.
3. Segunda execução sem inserções novas e sem alteração dos IDs.
4. Bloqueio de valores divergentes sem atualização ou inserção parcial.
5. Bloqueio de duplicidades preexistentes, sem excluir nem escolher uma linha.
6. Primeiro lote realmente inserido dentro da transação; erro SQL PostgreSQL `22012` no segundo lote, com rollback integral comprovado por outra conexão.
7. Duas execuções independentes observadas em espera real de lock; ambas terminam com sucesso, mas somente uma insere.
8. Concorrência com valores conflitantes: um commit e uma rejeição, sem duplicação.
9. Volume de **25.227 linhas sintéticas** (13.050 de estações, 12.177 de sondas), com **24.573 inseridas e 654 separadas**; repetição sem inserções e sem alertas retroativos.

Um alerta preexistente e os cadastros sintéticos são comparados após cada caso. A falha do caso de rollback é injetada por um wrapper de teste que executa SQL com divisão por zero na mesma transação Prisma real; nenhum retorno de persistência é simulado. Não foram alteradas as regras do importador para facilitar os testes.

O executor local usa os binários oficiais Windows x64 18.7 já verificados por SHA-256, sem Docker/WSL e sem instalar serviço do Windows. A instância escuta somente `127.0.0.1` em porta efêmera, com credenciais exclusivamente sintéticas e sem carregar `.env`. A configuração Prisma temporária aplica as cinco migrations originais somente no banco vazio descartável; os arquivos de migration são conferidos antes/depois. O guard exige opt-in, usuário `sivale_ci`, banco `sivale_validation`, host e porta explícitos, além de checagem de identidade PostgreSQL 18 antes dos fixtures.

A instância foi encerrada e os dados/segredo temporários removidos. A execução aprovada terminou em **01/12/2026 20:50:21 UTC**, com 9 aprovados, 0 falhos e 0 ignorados. Relatórios locais ficam em `backend/.tmp/history-pg-*/vitest-results.json` e `execution-summary.json`, ignorados pelo Git. Duas tentativas preliminares do executor Windows, antes de iniciar a suíte, exigiram correção de captura de saída e codificação UTF-8; suas instâncias também foram encerradas e removidas.

Execução futura da suíte, somente com PostgreSQL 18 descartável já provisionado e as variáveis protegidas exigidas pelo guard:

```powershell
npx --no-install vitest run --config vitest.config.history-postgres.ts
```

Esse resultado comprova os cenários sintéticos da ferramenta; não substitui a conferência de espaço livre, latência e correspondências reais no destino. A configuração deve permanecer com `autorizarEscrita: false` fora da execução explicitamente autorizada, inclusive após uma aplicação concluída.
