# Cadastros preliminares da plataforma de dados

Ferramenta independente do importador principal. Prepara somente três propriedades e as culturas/variedades necessárias. Não cria empresas, usuários, vínculos de acesso, talhões, sensores, colheitas ou dados analytics. Não altera parâmetros do modelo preditivo, schema ou migrations.

## Inventário de referência e preservação

Inventário anterior informado pelo responsável; deve ser revalidado no destino em cada execução:

| ID | Nome / variedade | Tratamento |
| --- | --- | --- |
| 1 | Uva Vitória / Sem semente | Intacto; não equivale a Uva / Vitória |
| 2 | Manga / Tommy Atkins | Reutilizar preservando todos os campos |
| 3 | Uva fresca / variedade nula | Intacto; não equivale a qualquer variedade de Uva |
| 4 | Goiaba / Paluma | Reutilizar preservando todos os campos |
| 5 | Melão / Amarelo | Reutilizar preservando todos os campos |

Ausentes no inventário: Manga/Palmer, Manga/Keitt, Manga/Kent, Uva/Vitória, Uva/Thompson, Uva/Crimson, Uva/Arra 15, Melão/Gália e Melão/Pele de Sapo. Se já existirem no destino, são reutilizados somente com identidade exata e parâmetros/descrição iguais à origem. Duplicidades, inclusive por caixa, espaços externos e acentos, bloqueiam a operação. Não há atualização ou escolha pelo menor ID.

Diferenças esperadas, sempre calculadas novamente a partir do destino:

| Cadastro | Campo | Legado informado | Origem atual |
| --- | --- | --- | --- |
| Manga/Tommy Atkins (2) | umidade_max | 80% | 70% |
| Goiaba/Paluma (4) | temperatura_min | 18 °C | 23 °C |
| Goiaba/Paluma (4) | temperatura_max | 32 °C | 30 °C |
| Goiaba/Paluma (4) | umidade_min | 40% | 60% |
| Goiaba/Paluma (4) | ciclo_medio_dias | 120 | 180 |
| Melão/Amarelo (5) | ciclo_medio_dias | 75 | 70 |

Os limites e ciclos desses três registros permanecem inalterados, inclusive quando nulos ou diferentes do inventário informado. O relatório explicita cada divergência e sua preservação. Isso também preserva o efeito dos cadastros sobre talhões legados. O resultado não promete uniformidade agronômica entre variedades antigas e novas.

Novas culturas copiam temperatura, umidade do ar, ciclo informativo e descrição de `culturas.json`. Na revisão `b49be6fb931d1497b5eff35987ab7edb68635037`, Keitt e Arra 15 também constam nesse arquivo; o responsável confirmou o uso dos parâmetros gerais da respectiva cultura. Não são inventados limites por variedade, pH, umidade do solo ou coeficientes preditivos. Não recalcula datas de plantio/colheita nem substitui ciclos nominais do modelo.

## Procedência e configuração

Lê os arquivos locais oficiais em `backend/import-data/data-platform/`. Confere o repositório, commit `b49be6fb931d1497b5eff35987ab7edb68635037`, os cinco SHA-256 fixados no código e os registros correspondentes de `REFERENCIAS.json`, sem downloads durante a execução. Uma revisão futura exige revisão explícita dos hashes e testes. As cinco cópias upstream e o índice local `REFERENCIAS.json` permanecem separados; o índice registra também a revisão anterior. O responsável confirmou que fazendas, produtores, talhões, polígonos, sensores e culturas são fictícios de demonstração e autorizou uso publicado e versionamento. Essa autorização não equivale a autorização para escrita, commit, push ou deploy nesta etapa.

Copiar `backend/import-data/preliminary.template.json` para uma configuração revisada. O modelo contém empresas e razões sociais nulas e não pode ser executado sem decisões. Por fazenda, preencher `empresaId`, `razaoSocialEsperada` e confirmar `unidadeArea: "ha"`. A empresa responsável deve ser escolhida explicitamente na configuração local revisada; não existe seleção padrão nem mapa de IDs de produção neste documento. É possível escolher empresas distintas, desde que existentes, ativas e com razão social exata. Não copiar ou gerar CPF/CNPJ. Os nomes de produtores na origem não estabelecem identidade empresarial.

Na configuração local revisada, `aceitarVariedadesSomenteNosTalhoes: true` registra o aceite já recebido para Keitt e Arra 15. O nome do campo foi preservado por compatibilidade, embora as variedades agora também constem em `culturas.json`. Manter `autorizarEscrita: false`. A autorização de escrita futura exige alteração consciente desse campo e confirmação independente no ambiente. O dry-run avalia a empresa configurada sem autorizar escrita; a decisão aprovada e os IDs efetivos permanecem somente nos arquivos locais ignorados.

Propriedades: Fazenda Santa Helena (Petrolina/PE, 1240 ha), Fazenda Boa Vista (Juazeiro/BA, 3180 ha) e Sítio Três Irmãos (Mossoró/RN, 186 ha). Coordenadas são copiadas da origem, status cadastral `ativo`. Uma propriedade de nome equivalente existente só é reutilizada com correspondência exata de todos os campos propostos e empresa; qualquer divergência ou multiplicidade bloqueia. Nunca transfere propriedades entre empresas. IDs externos de fazenda não são IDs de propriedade.

## Comandos futuros

Executar a partir de `backend`, usando dependências já instaladas. A CLI não carrega `.env`, não usa `DATABASE_URL` como fallback e não imprime credenciais. Definir `PRELIMINARY_DATABASE_URL` por mecanismo seguro para o destino explicitamente autorizado. Até o dry-run acessa o destino; nenhum comando abaixo foi executado contra o Aiven nesta preparação.

Dry-run padrão e equivalente explícito:

```powershell
npx --no-install tsx src/tools/data-platform/preliminary-cli.ts --config import-data/local/preliminary.revisado.json
npx --no-install tsx src/tools/data-platform/preliminary-cli.ts --config import-data/local/preliminary.revisado.json --dry-run
```

Somente após autorização do responsável, revisão do relatório e `autorizarEscrita: true` na configuração:

```powershell
$env:PRELIMINARY_DATA_PLATFORM_CONFIRM = 'AUTORIZO_CADASTROS_PRELIMINARES'
npx --no-install tsx src/tools/data-platform/preliminary-cli.ts --config import-data/local/preliminary.revisado.json --apply
```

Não há script npm novo nem execução automática no bootstrap. Não usar seeds nem `start:prod` para esta tarefa.

## Transação, relatório e limites

Dry-run usa transação `Serializable` e `SET TRANSACTION READ ONLY`, sem inserts, updates, deletes, sequências ou IDs fictícios. Aplicação exige `--apply`, autorização no arquivo e confirmação no ambiente antes de criar o cliente. Revalida empresas, cinco IDs legados, todas as correspondências e o plano inteiro antes do primeiro insert.

Na aplicação, `LOCK TABLE "Cultura", "Propriedade" IN SHARE ROW EXCLUSIVE MODE` serializa escritores nessas tabelas, inclusive ferramentas que não cooperam com advisory locks. Linhas das empresas escolhidas recebem `FOR SHARE`, preservando identidade/status até o commit. Bloqueios são amplos e exigem permissões adequadas; podem aguardar e bloquear escritas operacionais. Transação limitada a 60 segundos; sem retry automático. Falhas de inserção, FK ou serialização revertem todas as inserções. Sequências PostgreSQL podem deixar lacunas após rollback.

O relatório JSON é emitido somente depois da transação concluída: modo, procedência, quantidades, ações, divergências e mapas `fazendas`/`culturas`. No dry-run, IDs novos são nulos. Em apply, são os IDs retornados pelo banco; a repetição compatível não insere registros. As contagens `ACriar` descrevem o plano daquela execução. `parametrosDeOrigem` informa a referência proposta, não os valores efetivos de legados preservados.

Copiar dos resultados apenas `fazendaId`, `propriedadeId`, `empresaId`, `unidadeArea` e `nome`, `variedade`, `culturaId` para as seções correspondentes do manifesto principal, removendo metadados do relatório. A ferramenta não modifica o manifesto. Falha ao emitir/salvar o relatório após commit não desfaz a aplicação: repetir dry-run para recuperar os mapas, sem presumir rollback.

Esta etapa não resolve os demais pré-requisitos da importação principal. O importador e sua documentação anterior permanecem inalterados; os arquivos oficiais atuais já contêm `area_ha` nos talhões e `culturas.json`, diferentemente de algumas descrições antigas. Isso não autoriza executar a importação nem altera seu contrato.

## Testes locais

```powershell
npx --no-install vitest run src/tools/data-platform/preliminary.spec.ts
npx --no-install tsc --noEmit --incremental false
```

Estes testes unitários usam estado em memória e transação simulada por cópia/commit; não instanciam conexão. Cobrem procedência adulterada, configuração, autorização, CLI, nove ausências/três reutilizações, divergências, mapas, conflitos, idempotência e rollback tardio. Não consultam Aiven. A suíte separada `test/postgres/catalog-import.pg-test.ts` cobre persistência real, concorrência e rollback no PostgreSQL descartável; sua aprovação anterior não representa execução de importação em produção.
