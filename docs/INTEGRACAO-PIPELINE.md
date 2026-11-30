# Extração de leituras pelo pipeline Python/Databricks

Implementado localmente. URL informada do backend: `https://chico-talhao-backend.onrender.com`. A publicação desta alteração e a configuração do segredo no Render ainda não foram confirmadas. Nenhum acesso ao ambiente de produção foi realizado nesta tarefa.

## Credencial e escopo

O backend lê o segredo exclusivamente da variável de ambiente `PIPELINE_API_KEY`, sem valor padrão. Configurar um segredo forte no ambiente do backend e no armazenamento seguro do pipeline, fora do repositório. O `.env.example` contém apenas o campo vazio. Variável ausente, vazia ou composta somente por espaços desabilita esta modalidade; JWT continua funcionando.

Enviar a credencial exclusivamente no header `x-pipeline-key`, em uma chamada de servidor para servidor por HTTPS. Exemplo de estrutura HTTP; o marcador abaixo deve ser substituído pelo segredo configurado, nunca usado como chave literal:

```http
GET /readings?dataInicio=2026-11-01T00%3A00%3A00Z&dataFim=2026-11-02T00%3A00%3A00Z&limit=1000 HTTP/1.1
Host: chico-talhao-backend.onrender.com
x-pipeline-key: <segredo configurado em PIPELINE_API_KEY>
```

A identidade técnica possui escopo de extração das leituras de todas as propriedades, exclusivamente em `GET /readings`. Não representa uma conta ADMIN, não cria usuário e não altera perfis ou vínculos. Não foi fornecida uma lista restrita de propriedades para o pipeline; esta implementação não configura uma lista por chave. Trata-se de uma credencial compartilhada de extração, sem identidade individual por consumidor.

A comparação usa `timingSafeEqual` sobre hashes SHA-256 de tamanho fixo, incluindo quando as chaves possuem comprimentos diferentes. Não há normalização do segredo recebido nem registro de credenciais pelo guard. Não incluir a chave em URLs, logs do cliente ou variáveis públicas do frontend. A rotação exige substituir o segredo nos ambientes do backend e do pipeline; não há endpoint de gerenciamento de chaves.

## Convivência com JWT

Usuários continuam enviando `Authorization: Bearer <accessToken>`. O backend valida conta/token e obtém as permissões e propriedades pelo serviço central de autorização, como anteriormente. Usuários COMUM ou sem vínculo operacional não recebem acesso por este novo mecanismo.

Quando `Authorization` estiver presente, JWT tem precedência: a chave do pipeline não amplia o escopo do usuário nem recupera um JWT inválido, expirado ou revogado. O pipeline deve omitir `Authorization` quando utilizar sua credencial técnica.

A chave não autentica `POST /readings`, `GET /readings/latest`, `GET /readings/historico`, ThingSpeak ou qualquer outra rota. `POST /readings` mantém sua autenticação IoT existente. `DEVICE_API_KEY`, `x-api-key` e `x-device-token` não são credenciais de extração. Não existe alternativa por query string, inclusive `apiKey` ou `x-pipeline-key` na URL.

## Contrato preservado de GET /readings

A resposta continua sendo o array JSON existente de medições, com os campos persistidos, relações `sensor.dispositivo.talhao` e `alertas`. Nenhum campo foi adicionado ou removido por esta alteração. Sem registros, retorna `[]`; valores nulos permanecem nulos. Os identificadores continuam numéricos, sem correspondência automática com códigos de talhões ou fazendas do Databricks.

A ingestão aceita telemetria parcial, inclusive uma medição contendo somente `umidade_solo`. O pipeline deve preservar `temperatura`, `umidade` e demais canais ausentes como `null`, sem converter para zero, exigir o par climático em todas as linhas ou preencher com valores de outras medições. O formato, nomes dos campos, autenticação, filtros e ordenação de GET /readings permanecem os mesmos. A compatibilidade do consumidor Python real não foi validada nesta etapa.

| Filtro opcional | Regra existente |
| --- | --- |
| `sensorId`, `talhaoId` | Inteiros positivos |
| `codigoDispositivo` | Código do dispositivo |
| `dataInicio`, `dataFim` | Datas válidas; início não pode ser posterior ao fim; limites inclusivos |
| `limit` | Inteiro positivo; padrão 100, limitado a 1.000 |

As leituras são ordenadas por `data_hora` decrescente. A rota não possui paginação por cursor/offset nem filtro direto `propriedadeId`. Uma janela com mais registros que o limite pode ser truncada; não há garantia nova de extração completa ou incremental. O histórico paginado existente permanece exclusivo de JWT. O alinhamento de identificadores e a estratégia de extração completa ainda devem ser combinados com o responsável pelo pipeline.

## Erros e frontend

| Status | Situação |
| --- | --- |
| `400` | Filtros inválidos, incluindo intervalo de datas invertido |
| `401` | Sem JWT/chave válidos; chave incorreta; modalidade técnica desabilitada; JWT inválido quando enviado |
| `403` | Usuário JWT sem permissão operacional, mesmo acompanhando a chave técnica |

Consultas JWT continuam limitadas às propriedades autorizadas; filtros fora desse escopo retornam lista vazia. Uma chave válida não evita a validação dos filtros.

O frontend permanece usando JWT e não deve armazenar ou enviar `PIPELINE_API_KEY`. CORS permanece permitindo os headers `Authorization` e `Content-Type`; não foi habilitado `x-pipeline-key` para chamadas de navegador. O pipeline servidor a servidor não depende de CORS.

## Validação local

Testes unitários do guard e testes HTTP com Prisma simulado verificam chaves válidas, inválidas, ausentes, modalidade desabilitada, precedência do JWT, isolamento por propriedade, perfis sem permissão e rejeição da chave em outras rotas. Nenhum teste utiliza o Aiven. Esta validação não confirma o deploy nem o funcionamento do consumidor Python/Databricks publicado.
