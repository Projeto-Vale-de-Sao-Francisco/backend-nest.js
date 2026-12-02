# Contrato de autenticação e autorização para o frontend SIVALE

Referência: implementação local da Fase 1 e módulos de empresas, propriedades e gestão de equipes da Fase 2, consultada em 27/11/2026.

**Escopo final após orientação acadêmica:** logística e rastreamento do plantio foram retirados da entrega. As permissões e rotas ativas descritas neste documento já refletem essa decisão. Não integrar essas funcionalidades. Ver seção 18 para preservação dos dados históricos e limites da desativação.

## 1. Ambientes e disponibilidade

| Item | Situação conhecida |
| --- | --- |
| Backend publicado | Hospedado no Render, conforme contexto do projeto |
| URL base atual do Render | `https://chico-talhao-backend.onrender.com`, informada pelo responsável; versão implantada e disponibilidade deste contrato ainda não confirmadas |
| Backend local | `http://localhost:3000` quando `PORT` não é definida |
| Frontend | Hospedado na Vercel; domínio efetivo não confirmado nesta etapa |
| Banco existente | PostgreSQL no Aiven; sem consultas ou alterações nesta etapa |

As rotas NestJS não possuem prefixo global `/api`. A URL base deve ser configurada no frontend por ambiente, sem acrescentar esse prefixo.

**Este documento descreve o código local, não comprova a versão implantada no Render.** Não houve deploy ou consulta HTTP ao ambiente publicado durante a documentação. A presença de um recurso no repositório não confirma sua disponibilidade em produção.

| Funcionalidade | Implementação local | Ambiente publicado |
| --- | --- | --- |
| `/auth/me` com propriedades, papéis e permissões | Implementado | Publicação não confirmada |
| Quatro perfis oficiais e COMUM legado | Enum e tipos locais atualizados | Aplicação da migration e versão do backend não confirmadas |
| Isolamento por propriedade nos módulos operacionais | Implementado e validado com Prisma simulado | Não validado no Render/Aiven |
| Proteção das rotas de dispositivos, leituras, alertas e ThingSpeak | Implementada e validada com Prisma simulado | Não presumir que já esteja publicada |
| Gestão de equipes e vínculos por propriedade | Implementada localmente; identificação exata por `usuario_id`, sem convites | Publicação não confirmada; ver seção 16 |
| Empresas: listar, consultar, cadastrar e editar | Implementado localmente na Fase 2, com Prisma real e testes isolados | Publicação não confirmada; não houve consulta HTTP ao Render |
| Propriedades: listar, consultar, cadastrar e editar | Implementado localmente na Fase 2, com Prisma real e testes isolados | Publicação não confirmada; não houve consulta HTTP ao Render |

A migration aditiva preparada é `backend/prisma/migrations/20261127120000_add_official_user_roles/migration.sql`. Preserva ADMIN e COMUM e acrescenta PROPRIETARIO, PRODUTOR e AGRONOMO. Não foi aplicada ao Aiven nesta sequência de trabalho; não há conversão automática de COMUM. A disponibilização do contrato novo depende de uma implantação coordenada com a compatibilidade do banco.

Os resultados já obtidos nas etapas anteriores incluem build aprovado, 158 testes existentes aprovados, 54 testes específicos de autorização e 115 testes HTTP de contratos/segurança, com Prisma simulado. São execuções anteriores, não uma validação de produção nem uma nova execução nesta etapa.

## 2. Login: `POST /auth/login`

Rota pública. Enviar `Content-Type: application/json`. O login aceita somente `email` e `senha`; não enviar perfil, propriedade, permissões ou `tipo`.

Exemplo de corpo:

```json
{
  "email": "ana@example.com",
  "senha": "SenhaExemplo123"
}
```

Resposta HTTP **200**:

```json
{
  "accessToken": "<JWT emitido pelo backend>",
  "user": {
    "id": 7,
    "nome": "Ana",
    "email": "ana@example.com",
    "tipo": "AGRONOMO"
  }
}
```

Os exemplos representam as estruturas retornadas pelo código, com valores ilustrativos. Não são dados de usuários de produção nem credenciais válidas.

- O backend normaliza o e-mail com trim e letras minúsculas.
- Senha deve ser texto não vazio no login. As regras de criação de senha são verificadas no cadastro.
- O backend consulta o usuário e determina `tipo`; não existe seleção de perfil no login.
- Conta inexistente, inativa ou senha incorreta recebe 401 com mensagem de credenciais inválidas.
- `user` contém somente `id`, `nome`, `email` e `tipo`. Propriedades e permissões são obtidas em `/auth/me`.
- Não há `refreshToken`, `expiresIn`, campo `role`, objeto `data` ou propriedades adicionais na resposta de login.
- Expiração do JWT: uma hora por padrão, configurável por `JWT_EXPIRES_IN` no backend.

## 3. Perfil autenticado: `GET /auth/me`

Exige `Authorization: Bearer <accessToken>`. Sem corpo. Responde HTTP **200** com um objeto direto, sem envelope `user` ou `data`.

Exemplo para AGRONOMO com vínculo ativo:

```json
{
  "id": 7,
  "nome": "Ana",
  "email": "ana@example.com",
  "tipo": "AGRONOMO",
  "acessoGlobal": false,
  "propriedades": [
    {
      "id": 10,
      "nome": "Propriedade 1",
      "papel": "AGRONOMO",
      "permissoes": [
        "lotes:consultar",
        "devices:consultar",
        "readings:consultar",
        "alerts:consultar",
        "dashboard:consultar",
        "predicoes:consultar",
        "alerts:visualizar",
        "alerts:resolver"
      ]
    }
  ],
  "permissoesGlobais": [
    "culturas:consultar",
    "mercado:consultar",
    "mercado:atualizar",
    "predicoes:consultar",
    "ia:qualidade-uva"
  ]
}
```

`tipo` é o perfil principal da conta. `papel` é o papel efetivo no vínculo daquela propriedade e pode diferir do perfil principal. Não existe campo separado chamado `perfilPrincipal` na resposta.

Exemplo para ADMIN sem vínculos explícitos:

```json
{
  "id": 1,
  "nome": "Administrador",
  "email": "admin@example.com",
  "tipo": "ADMIN",
  "acessoGlobal": true,
  "propriedades": [],
  "permissoesGlobais": [
    "lotes:consultar",
    "lotes:editar",
    "devices:consultar",
    "devices:editar",
    "readings:consultar",
    "alerts:consultar",
    "alerts:visualizar",
    "alerts:resolver",
    "dashboard:consultar",
    "predicoes:consultar",
    "ia:qualidade-uva",
    "users:administrar",
    "culturas:editar",
    "mercado:editar",
    "mercado:forcar",
    "thingspeak:administrar"
  ]
}
```

Para ADMIN, `propriedades` lista somente vínculos explícitos reconhecidos; não é um catálogo de todas as propriedades. O frontend deve considerar `acessoGlobal: true`. A lista `permissoesGlobais` acima é exatamente a emitida pelo código: não acrescentar chaves de consulta para ADMIN por suposição; usar o indicador de acesso global na interface.

## 4. Perfis e permissões implementadas

Os quatro perfis oficiais são ADMIN, PROPRIETARIO, PRODUTOR e AGRONOMO. O usuário não escolhe um deles para elevar seu acesso. Para usuários não ADMIN, a tabela abaixo se aplica ao **papel ativo por propriedade**.

| Operação implementada | ADMIN | PROPRIETARIO | PRODUTOR | AGRONOMO |
| --- | --- | --- | --- | --- |
| Consultar lotes, dispositivos, leituras, alertas e dashboard | Global | Propriedades autorizadas | Propriedades autorizadas | Propriedades autorizadas |
| Criar/editar lotes e informações de plantio aceitas por essas rotas | Global | Sim | Sim | Não |
| Cadastrar dispositivo e alterar seu status | Global | Sim | Não | Não |
| Marcar alerta como visualizado | Global | Sim | Sim | Sim |
| Resolver alerta | Global | Sim | Não | Sim |
| Consultar catálogo global de culturas e mercado | Sim | Sim | Sim | Sim |
| Criar/editar catálogo global de culturas | Sim | Não | Não | Não |
| Criar/editar valor de mercado | Sim | Não | Não | Não |
| Atualizar mercado sem forçar | Sim | Sim | Sim | Sim |
| Forçar atualização de mercado | Sim | Não | Não | Não |
| Administrar contas globais em `/users` | Sim | Não | Não | Não |
| Usar rotas ThingSpeak | Sim | Não | Não | Não |
| Consultar empresas | Global | Relacionadas às propriedades autorizadas | Relacionadas às propriedades autorizadas | Relacionadas às propriedades autorizadas |
| Cadastrar/editar empresas | Sim | Não | Não | Não |
| Consultar propriedades | Global | Vínculos autorizados | Vínculos autorizados | Vínculos autorizados |
| Cadastrar propriedades | Sim | Não | Não | Não |
| Editar propriedades | Global | Vínculo ativo de proprietário, sem enviar `empresa_id` | Não pelo papel PRODUTOR | Não pelo papel AGRONOMO |
| Consultar/gerenciar equipe | Global | Vínculo ativo de proprietário; somente papéis PRODUTOR/AGRONOMO | Não pelo papel PRODUTOR | Não pelo papel AGRONOMO |
| Atribuir/alterar vínculo de PROPRIETARIO | Sim, preservando último proprietário ativo | Não | Não | Não |

Chaves contextuais reconhecidas:

```text
lotes:consultar
lotes:editar
devices:consultar
devices:editar
readings:consultar
alerts:consultar
alerts:visualizar
alerts:resolver
dashboard:consultar
```

`alerts:visualizar` significa marcar como visto; a leitura da lista é `alerts:consultar`. `lotes:editar` autoriza POST, PATCH e DELETE lógico de talhão. `devices:editar` autoriza os POST/PATCH existentes; não significa operações futuras.

Não foram implementadas permissões adicionais personalizadas, convites, promoção global de usuários por proprietários, registro de acompanhamento técnico ou gestão completa de colheitas. A gestão de equipe está disponível localmente nas rotas da seção 16. O proprietário não tem acesso às rotas administrativas de usuários nem pode promover alguém para ADMIN por essas rotas.

Culturas e mercado são recursos globais: os três perfis classificados passam pelo guard de classificação mesmo sem vínculo com propriedade. Isso não concede acesso aos módulos operacionais por propriedade. COMUM é bloqueado também em culturas e mercado.

## 5. COMUM e cadastro público

COMUM é um valor legado temporário, não um quinto perfil oficial. Pode autenticar uma conta ativa, consultar `/auth/me` e fazer logout, mas não recebe acesso operacional, mesmo que haja vínculo de proprietário no banco.

Resposta de `/auth/me` para COMUM:

```json
{
  "id": 9,
  "nome": "Pessoa aguardando classificação",
  "email": "pessoa@example.com",
  "tipo": "COMUM",
  "acessoGlobal": false,
  "propriedades": [],
  "permissoesGlobais": []
}
```

Apresentar um estado de acesso pendente; não trocar COMUM por PRODUTOR ou outro perfil no frontend. O bloqueio esperado é 403, não significa que a senha esteja incorreta ou que a sessão deva ser encerrada.

`POST /users` permanece público e cria COMUM/ATIVO. Aceita `nome`, `cpf`, `email`, `telefone`, `senha`, `vinculo`. Não aceita `tipo`, `status`, permissões ou vínculos relacionais. Com o pipe global, campos extras são rejeitados com 400. O texto `vinculo` é cadastral e não concede acesso a uma propriedade. O cadastro não cria vínculos automaticamente.

## 6. Vínculos e isolamento por propriedade

- A autorização usa `Usuario_Propriedade`, o ID do usuário autenticado e status igual a `ativo`, sem diferenciar maiúsculas/minúsculas.
- Papéis reconhecidos no vínculo: `PROPRIETARIO`, `PRODUTOR`, `AGRONOMO`, com essas grafias. Papéis desconhecidos não concedem permissões.
- O perfil global, isoladamente, não autoriza acesso a uma propriedade. Exemplo: `tipo=PROPRIETARIO` com `papel=AGRONOMO` recebe capacidades de agrônomo naquele vínculo, não de proprietário.
- A mesma pessoa pode ter papéis diferentes em propriedades diferentes. O backend avalia cada vínculo para a operação solicitada.
- Ausência de vínculo ativo/autorizado resulta em 403 nos módulos operacionais. Nunca significa acesso global. ADMIN é a exceção explícita.
- Os vínculos de empresa e as tabelas de permissões individuais não ampliam as permissões predefinidas nesta implementação.
- Listagens, contagens, agregações e paginação são filtradas no backend. IDs e referências de escrita também são verificados pela cadeia persistida do recurso até a propriedade.
- Estar na mesma empresa não autoriza acessar outra propriedade.
- Selecionar uma propriedade na interface apenas filtra o contexto; não concede acesso. Não existe header especial de propriedade no contrato.
- Filtros de outra propriedade normalmente retornam 200 com lista vazia ou resumo sem dados. Consulta/alteração direta de recurso existente de terceiro retorna 403; recurso inexistente pode retornar 404.

Parâmetros de propriedade já existentes:

| Endpoint | Filtro |
| --- | --- |
| `GET /lotes` | `propriedade_id` |
| `GET /devices` | `propriedadeId`; também `talhaoId` ou alias `lote` |
| `GET /readings` | `sensorId`, `talhaoId`, `codigoDispositivo`; não possui filtro direto de propriedade |
| `GET /readings/latest` | `talhaoId`, `propriedadeId`; retorna todos os sensores no filtro autorizado |
| `GET /readings/historico` | `sensorId`, `talhaoId`, `propriedadeId`, `codigoDispositivo`, `dataInicio`, `dataFim`, `page`, `limit` |
| `GET /alerts` | `talhaoId`; não possui filtro direto de propriedade |
| `GET /dashboard/resumo` e `/dashboard/historico` | `propriedade_id`, `talhao_id`, `cultura_id`, `sensor_id` |
| `GET /propriedades` | `empresa_id`; combinado com o escopo de propriedades autorizado |

Não enviar `propriedade_id` indiscriminadamente para todas as rotas. Os endpoints acima aplicam o escopo autorizado mesmo sem filtros informados.

## 7. JWT e sessão

Enviar o token em cada requisição protegida:

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
```

Não enviar token na URL. A autenticação de usuário lê o Bearer do header; não usa cookie de sessão. O backend valida assinatura, expiração, existência/status da conta e `tokenVersion`, e usa o perfil atual do banco. Alterar o perfil no payload ou no estado do frontend não muda a autorização.

`POST /auth/logout` exige Bearer, não recebe corpo e responde **204 sem JSON**. Incrementa `tokenVersion`, revogando todos os tokens anteriores da conta. Troca de senha, alteração efetiva de perfil e inativação também revogam tokens. Não há endpoint de refresh token implementado. Vínculos são consultados ao autorizar operações; não confiar indefinidamente em permissões antigas da interface.

## 8. Rotas protegidas no código local

As rotas abaixo exigem JWT para usuários. Exclusivamente `GET /readings` também aceita a identidade técnica do pipeline pelo header `x-pipeline-key`, conforme [integração do pipeline](INTEGRACAO-PIPELINE.md). Essa chave não deve ser enviada pelo frontend. A tabela inclui as rotas que já exigiam autenticação e as que foram protegidas nesta fase.

| Módulo | Método e rota | Regra adicional |
| --- | --- | --- |
| Lotes | `GET /lotes`, `GET /lotes/:id` | `lotes:consultar` |
| Lotes | `POST /lotes`, `PATCH /lotes/:id` | `lotes:editar` |
| Lotes | `DELETE /lotes/:id` | `lotes:editar`; inativação lógica, sem exclusão de relações |
| Devices — antes públicas | `GET /devices`, `GET /devices/:id` | `devices:consultar` |
| Devices — antes públicas | `POST /devices`, `PATCH /devices/:id/status` | `devices:editar` |
| Readings — extração e consulta | `GET /readings` | JWT com `readings:consultar` ou chave técnica exclusiva do pipeline |
| Readings — últimas leituras | `GET /readings/latest` | Somente JWT com `readings:consultar` |
| Readings — histórico paginado | `GET /readings/historico` | `readings:consultar`; mesmos vínculos e JWT, sem autenticação nova para pipeline |
| Alerts — antes públicas | `GET /alerts`, `GET /alerts/active` | `alerts:consultar` |
| Alerts — antes pública | `PATCH /alerts/:id/view` | `alerts:visualizar` |
| Alerts — antes pública | `PATCH /alerts/:id/resolve` | `alerts:resolver` |
| Dashboard | `GET /dashboard/resumo`, `GET /dashboard/historico`, `GET /dashboard/indicadores` | `dashboard:consultar`; indicadores analíticos também respeitam códigos de propriedades autorizadas |
| Predições por talhão | `GET /predicoes/janelas`, `GET /predicoes/talhoes`, `GET /predicoes/vigor/:talhaoCodigo`, `GET /predicoes/risco` | `predicoes:consultar`; ADMIN global, demais perfis somente códigos de propriedades autorizadas |
| Modelo analítico global | `GET /predicoes/fatores`, `GET /predicoes/modelo` | JWT e perfil ADMIN, PROPRIETARIO, PRODUTOR ou AGRONOMO; não exige vínculo por tratar do modelo global |
| IA — qualidade da uva | `POST /ia/qualidade-uva` | JWT e capacidade global `ia:qualidade-uva`; os quatro perfis oficiais classificados |
| ThingSpeak — antes públicas | `GET /thingspeak/enviar`, `GET /thingspeak/dados`, `GET /thingspeak/dispositivos` | Somente ADMIN |
| ThingSpeak — já protegida | `GET /thingspeak/salvar` | Somente ADMIN |
| Auth | `GET /auth/me`, `POST /auth/logout` | Conta ativa; COMUM também pode usar |
| Usuários | `GET /users`, `GET /users/:id`, `POST /users/admin`, `PATCH /users/:id`, `PATCH /users/:id/status` | Somente ADMIN |
| Culturas | `GET /culturas`, `GET /culturas/:id` | Perfil classificado |
| Culturas | `POST /culturas`, `PATCH /culturas/:id` | Somente ADMIN |
| Mercado | `GET /mercado`, `GET /mercado/:id`, `GET /mercado/resumo`, `GET /mercado/serie`, `GET /mercado/cotacao`, `GET /mercado/fontes` | Perfil classificado; catálogo global |
| Mercado | `POST /mercado/atualizar` | Perfil classificado; `forcar=true` somente ADMIN |
| Mercado | `POST /mercado`, `PATCH /mercado/:id` | Somente ADMIN |
| Empresas | `GET /empresas`, `GET /empresas/:id` | Empresa relacionada a propriedade autorizada; ADMIN tem acesso global |
| Empresas | `POST /empresas`, `PATCH /empresas/:id` | Somente ADMIN |
| Propriedades | `GET /propriedades`, `GET /propriedades/:id` | ADMIN global; demais usuários somente propriedades com vínculo ativo reconhecido |
| Propriedades | `POST /propriedades` | Somente ADMIN |
| Propriedades | `PATCH /propriedades/:id` | ADMIN ou papel contextual PROPRIETARIO; `empresa_id` somente ADMIN |
| Equipe | `GET /propriedades/:id/equipe`, `POST /propriedades/:id/equipe` | ADMIN ou vínculo ativo de PROPRIETARIO; regras de atribuição na seção 16 |
| Equipe | `PATCH /propriedades/:id/equipe/:usuarioId`, `DELETE /propriedades/:id/equipe/:usuarioId` | Mesmo controle; DELETE inativa, não exclui o registro |

Exceções existentes: `POST /auth/login` e `POST /users` são públicos; `POST /readings` usa autenticação técnica IoT, descrita abaixo. Não há exigência de JWT humano para sensores.

## 9. Erros e estados da interface

As exceções HTTP padrão do NestJS usam `statusCode`, `message` e normalmente `error`. `message` pode ser string ou array. Não há código de negócio separado ou envelope universal adicional. Tratar primeiro o status HTTP, sem depender de texto exato.

| Status | Exemplos | Comportamento recomendado |
| --- | --- | --- |
| 400 | E-mail inválido, campo extra no login, body/query inválida, período invertido | Mostrar erros de validação; não encerrar a sessão |
| 401 | Credenciais incorretas; Bearer ausente, inválido, expirado ou revogado; conta inativa | No login, mostrar erro de credenciais. Em chamada protegida, limpar sessão local e solicitar autenticação novamente |
| 403 | COMUM; ausência de vínculo/permissão; recurso de outra propriedade; ThingSpeak para não ADMIN | Mostrar acesso negado ou classificação pendente; não promover o usuário nem repetir a operação com outro perfil |
| 404 | Recurso inexistente ou não encontrado por consulta restrita | Mostrar recurso indisponível; atualizar a lista/contexto quando apropriado |

Exemplos de estruturas produzidas pelas exceções existentes:

```json
{
  "statusCode": 400,
  "message": ["E-mail inválido"],
  "error": "Bad Request"
}
```

```json
{
  "statusCode": 401,
  "message": "E-mail ou senha inválidos",
  "error": "Unauthorized"
}
```

```json
{
  "statusCode": 403,
  "message": "Usuário aguardando classificação",
  "error": "Forbidden"
}
```

```json
{
  "statusCode": 404,
  "message": "Recurso não encontrado",
  "error": "Not Found"
}
```

O guard JWT também pode responder 401 com `message: "Unauthorized"`. Não confundir erro de rede/CORS com resposta HTTP 401. Há outros status possíveis nos módulos, como conflito ou indisponibilidade; a lista acima não limita todos os erros da API.

## 10. CORS entre Vercel e Render

A configuração está em `backend/src/main.ts`. No backend publicado, `CORS_ORIGINS` deve listar as origens HTTP/HTTPS exatas do frontend, separadas por vírgula, sem caminho, query, fragmento ou credenciais.

Exemplo **ilustrativo**, a substituir pelos domínios efetivos:

```text
CORS_ORIGINS=https://frontend-exemplo.vercel.app,https://dominio-exemplo.com
```

- Em `NODE_ENV=production`, localhost não é adicionado automaticamente.
- Fora de produção, são adicionados `http://localhost:3000`, `http://localhost:5173` e `http://localhost:5174`.
- Previews da Vercel não são liberados automaticamente. Sua origem precisa constar na configuração se for usada.
- Métodos permitidos: GET, POST, PATCH, PUT, DELETE e OPTIONS. Isso não cria endpoints para todos esses métodos.
- Headers permitidos: `Authorization`, `Content-Type`.
- `credentials` está definido como `false`; não depender de cookies ou `credentials: 'include'` para autenticar.
- Headers IoT `x-api-key` e `x-device-token` não estão liberados no CORS atual para chamadas cross-origin do navegador.

Confirmar o domínio real da Vercel, a variável no Render e o preflight antes de integrar o ambiente publicado. Nenhuma configuração de ambiente foi alterada nesta etapa.

## 11. Autenticação técnica e chave IoT compartilhada

`POST /readings` aceita a chave configurada em `DEVICE_API_KEY` pelo header `x-api-key` ou `x-device-token`. O código também aceita `apiKey` na query por compatibilidade, mas o frontend não deve expor essa credencial ou transportá-la na URL. JWT sozinho não substitui a chave técnica.

Exemplo de estrutura de leitura aceita, sem credencial real:

```json
{
  "sensorId": 1,
  "temperatura": 25,
  "umidade": 50
}
```

A chave é compartilhada e não está vinculada a um sensor/propriedade. Quem a possui pode registrar leituras em sensores de propriedades distintas, desde que passe pelas validações de sensor/dispositivo/talhão ativo e payload. Essa limitação foi confirmada por teste HTTP isolado. A proteção de consultas por JWT não resolve esse limite da ingestão técnica.

Não colocar a chave em variáveis públicas da Vercel, bundle JavaScript, armazenamento do navegador ou chamadas das telas. As telas devem consultar as leituras com JWT. As rotas ThingSpeak são exclusivas de ADMIN no código local, incluindo `GET /thingspeak/enviar` e `GET /thingspeak/salvar`, que têm efeitos de escrita apesar de usarem GET.

### Telemetria parcial em POST /readings

Cada um dos seis campos é opcional, mas o corpo deve conter ao menos um valor numérico finito: `temperatura`, `umidade`, `umidadeSolo`, `luminosidade`, `precipitacao` ou `pressao`. Valores omitidos ou `null` representam ausência e não satisfazem essa exigência. Zero é preservado quando válido. Strings numéricas, strings vazias, booleanos, arrays, objetos e valores não finitos são rejeitados com 400, sem coerção.

Faixas preservadas: temperatura de -50 a 65 °C; umidades do ar e solo de 0 a 100%; luminosidade, precipitação e pressão maiores ou iguais a zero, em lux, mm e hPa. Exemplo de sonda: `{ "codigoDispositivo": "SN-102", "umidadeSolo": 42.5 }`. Identificação por `sensorId` ou `codigoDispositivo`, autenticação IoT e exigência de sensor, dispositivo e talhão ativos permanecem.

A resposta de sucesso continua com `sucesso`, `mensagem`, `medicao` e `alertasGerados`. Campos sem valor são persistidos e retornados como `null`; `umidadeSolo` de entrada corresponde a `umidade_solo` na medição. Payloads anteriores com temperatura e umidade continuam válidos. Uma leitura exclusivamente de solo não gera alertas climáticos; não foram criados alertas de solo ou novos limites. ThingSpeak e simulador mantêm seus fluxos climáticos atuais.

## 12. Substituição dos mocks de autenticação no frontend

1. Configurar a URL base por ambiente. A URL informada do Render é `https://chico-talhao-backend.onrender.com`; não assumir que o contrato novo já esteja publicado.
2. Substituir a comparação local de usuários/senhas por `POST /auth/login` com somente `{email, senha}`. Não oferecer seleção de perfil como mecanismo de login.
3. Ler `accessToken` e `user` diretamente da resposta. O perfil básico é `user.tipo`, determinado pelo backend.
4. Enviar Bearer em todas as chamadas protegidas e buscar `/auth/me` antes de liberar as telas operacionais. Se esse endpoint responder com contrato antigo no ambiente publicado, informar incompatibilidade de versão; não fabricar permissões no cliente.
5. Alimentar o seletor de contexto com `propriedades` retornadas por `/auth/me` ou com `GET /propriedades`, que lista os registros autorizados e permite filtro por `empresa_id`. Para ADMIN, uma lista vazia em `/auth/me` não significa ausência de acesso; usar `GET /propriedades` para o catálogo global.
6. Habilitar ações com `acessoGlobal` ou com as permissões do vínculo selecionado. Não usar apenas `tipo === 'PROPRIETARIO'` para liberar escrita e não aplicar as permissões de uma propriedade em outra.
7. Tratar COMUM como aguardando classificação. Tratar conta classificada sem vínculos como sem acesso operacional, preservando as consultas globais que o backend permite.
8. Em restauração de sessão, validar o token com `/auth/me`; um token presente localmente não comprova sessão válida. Não armazenar senha e não registrar token em logs. A persistência do token é uma decisão do frontend; o backend não configura armazenamento no navegador.
9. No logout, chamar `POST /auth/logout`, aceitar 204 sem tentar ler JSON e limpar token, usuário, propriedade selecionada e caches locais. Limpar caches também ao trocar de conta ou contexto para não exibir dados da sessão anterior.
10. Centralizar tratamento de 400/401/403/404. Não usar respostas vazias ou falhas de rede como motivo para voltar silenciosamente aos mocks.
11. Remover usuários, perfis e permissões simulados dos fluxos reais. Estados vazios devem refletir o backend; não criar vínculos ou conceder permissões para preencher telas.

As verificações da interface ajudam a apresentar ações disponíveis; todas as autorizações continuam sendo decididas pelo backend. Não há endpoint para escolher perfil no login ou refresh token. A criação e manutenção de vínculos usam as rotas da seção 16, não o cadastro público.

## 13. Fontes locais do contrato

- `backend/src/auth/auth.controller.ts`, `auth.service.ts`, `auth.module.ts`, `dto/login.dto.ts` e `strategies/jwt.strategy.ts`.
- `backend/src/auth/authorization.service.ts`, `guards/property.guard.ts`, `guards/classified.guard.ts` e `guards/roles.guard.ts`.
- Controllers de lotes, devices, readings, alerts, dashboard, culturas, mercado, usuários e ThingSpeak.
- `backend/src/usuarios/dto/create-usuario.dto.ts` e `backend/src/usuarios/usuarios.service.ts`.
- `backend/src/readings/guards/api-key.guard.ts` e `backend/src/main.ts`.
- `backend/prisma/schema.prisma` e migration aditiva de perfis.

Este contrato deve prevalecer sobre trechos de guias antigos que ainda descrevam somente ADMIN/COMUM, acesso público a dados operacionais ou ThingSpeak público.

## 14. Fase 2 — Empresas

Implementado localmente em `backend/src/empresas/` e registrado no `AppModule`. Persistência real pelo Prisma usando o modelo `Empresa` existente. Não houve alteração do schema, criação ou execução de migration, execução de seed ou operação no Aiven para este módulo. Propriedades e equipes são descritas nas seções 15 e 16; não são operações dos endpoints de empresas.

Base de produção informada: `https://chico-talhao-backend.onrender.com`. **Os quatro endpoints abaixo ainda não tiveram sua publicação confirmada.** Os exemplos descrevem o código local, não respostas coletadas no Render.

### Autorização e formato comum

Todos exigem `Authorization: Bearer <accessToken>`. ADMIN pode listar, consultar, cadastrar e editar qualquer empresa, mesmo sem vínculo de propriedade.

Para os demais usuários, o serviço reutiliza `AuthorizationService.memberships` e os papéis reconhecidos em `AuthorizationService.permissions`. São consultáveis somente empresas que possuam ao menos uma propriedade com vínculo ativo e papel reconhecido para o usuário. O perfil global sozinho ou um registro em `Usuario_Empresa` não concede acesso. Papéis desconhecidos e vínculos inativos não autorizam consulta. Uma empresa aparece apenas uma vez, mesmo que existam vários vínculos autorizados.

Sem propriedades autorizadas, a listagem responde **200 com `[]`** e a consulta por ID responde **404**, inclusive para COMUM. É uma exceção ao comportamento 403 dos módulos operacionais da Fase 1: o módulo de empresas mantém consultas vazias sem conceder acesso. Escritas de qualquer não ADMIN retornam **403**.

Não foram acrescentadas chaves `empresas:*` ao payload de `/auth/me`; os campos e arrays desse endpoint permanecem como documentados anteriormente. Para a interface de empresas, usar `acessoGlobal` para as ações administrativas e consultar os GETs para obter a lista efetivamente disponível.

Respostas retornam somente estes campos escalares:

```json
{
  "id": 1,
  "razao_social": "Empresa exemplo",
  "nome_fantasia": "Vale Exemplo",
  "cpf_cnpj": "11222333000181",
  "telefone": "87999999999",
  "email": "contato@example.com",
  "tipo": "produtora",
  "status": "ativo"
}
```

Valores ilustrativos, sem dados de produção. `nome_fantasia`, `telefone` e `email` podem ser `null`. A API não inclui usuários, propriedades, vínculos ou timestamps na resposta. Não existe envelope `data` para um único registro.

### `GET /empresas`

- Acesso: usuário autenticado; ADMIN global, demais perfis com o escopo descrito acima.
- Sem corpo. Sem filtros ou paginação implementados; não depender de parâmetros extras para alterar o escopo.
- Ordenação: `razao_social` crescente, depois `id` crescente.
- Sucesso: **200**, array de empresas.

```json
[
  {
    "id": 1,
    "razao_social": "Empresa exemplo",
    "nome_fantasia": null,
    "cpf_cnpj": "11222333000181",
    "telefone": null,
    "email": null,
    "tipo": "produtora",
    "status": "ativo"
  }
]
```

Sem empresas ou sem acesso a registros:

```json
[]
```

### `GET /empresas/:id`

- Acesso: mesma regra da listagem.
- `id`: inteiro positivo até `2147483647`.
- Sem corpo.
- Sucesso: **200**, objeto da empresa no formato comum.
- Empresa inexistente ou fora do escopo: **404**, sem distinguir os dois casos.

```json
{
  "message": "Empresa não encontrada",
  "error": "Not Found",
  "statusCode": 404
}
```

### `POST /empresas`

- Acesso: somente ADMIN.
- Enviar JSON com os campos abaixo.
- Sucesso: **201**, objeto da empresa criada, incluindo o `id` gerado pelo banco.

```json
{
  "razao_social": "Empresa exemplo",
  "nome_fantasia": "Vale Exemplo",
  "cpf_cnpj": "11.222.333/0001-81",
  "telefone": "87999999999",
  "email": "CONTATO@EXAMPLE.COM",
  "tipo": "produtora",
  "status": "ativo"
}
```

| Campo | Obrigatório | Validação e normalização |
| --- | --- | --- |
| `razao_social` | Sim | Texto não vazio após trim |
| `cpf_cnpj` | Sim | String com 11 ou 14 dígitos; pontos, barras, hífens e espaços são removidos; único no banco |
| `tipo` | Sim | Texto não vazio após trim; campo livre conforme o schema, sem enum definido nesta etapa |
| `status` | Sim | Texto não vazio após trim; campo livre conforme o schema, sem enum definido nesta etapa |
| `nome_fantasia` | Não | Texto ou `null`; trim; vazio vira `null` |
| `telefone` | Não | Texto ou `null`; trim; vazio vira `null`; não há máscara/comprimento obrigatório implementado |
| `email` | Não | E-mail válido ou `null`; trim e minúsculas; vazio vira `null` |

O formato de CPF/CNPJ é validado, mas **não há validação dos dígitos verificadores** neste módulo. `cpf_cnpj` é retornado sem pontuação. `tipo` e `status` preservam as letras maiúsculas/minúsculas enviadas após trim; `produtora` e `ativo` são exemplos, não enums obrigatórios.

Não enviar `id`, `empresa_id`, `usuarios`, `propriedades` ou outros campos extras: são rejeitados com 400. Não há referência de chave estrangeira obrigatória no cadastro de `Empresa`; os relacionamentos inversos existentes no schema não são campos de escrita destes DTOs. Criar empresa não cria propriedade, usuário ou vínculo automaticamente.

### `PATCH /empresas/:id`

- Acesso: somente ADMIN.
- `id`: mesmo formato do GET por ID.
- Corpo parcial: pelo menos um dos campos aceitos no POST.
- Sucesso: **200**, objeto completo atualizado, no formato comum.
- Campos omitidos são preservados; campos obrigatórios do cadastro não aceitam `null` ou texto vazio.
- Campos opcionais aceitam `null` para limpeza.

Exemplo:

```json
{
  "nome_fantasia": "Nova marca",
  "telefone": null,
  "status": "inativo"
}
```

Não há DELETE ou alteração de relacionamentos neste módulo.

### Erros e validação do módulo

| Status | Situação |
| --- | --- |
| 400 | Campo obrigatório ausente/inválido, campo extra, ID inválido, PATCH vazio ou `null` em campo obrigatório |
| 401 | JWT ausente, inválido, expirado ou revogado |
| 403 | Cadastro ou edição por usuário não ADMIN |
| 404 | Consulta sem registro no escopo ou empresa inexistente na edição |
| 409 | CPF/CNPJ já cadastrado, tanto no POST quanto no PATCH |

Exemplo de conflito:

```json
{
  "message": "CPF/CNPJ já cadastrado",
  "error": "Conflict",
  "statusCode": 409
}
```

Os testes específicos deste módulo usam Prisma simulado e JWT/guards reais nas chamadas HTTP, sem acessar o Aiven. Cobrem perfis, vínculos ausentes/inativos, isolamento, ausência de registros, validação, persistência delegada ao Prisma e erros de unicidade. Essa validação local não confirma a publicação no Render.

## 15. Fase 2 — Propriedades

Implementado localmente em `backend/src/propriedades/` e registrado no `AppModule`, usando o modelo `Propriedade` existente. Não requer alteração de schema ou migration. A gestão de equipes e vínculos está em rotas próprias, descritas na seção 16. **Publicação ainda não confirmada** em `https://chico-talhao-backend.onrender.com`.

### Autorização e resposta comum

Todos os endpoints exigem `Authorization: Bearer <accessToken>`.

- ADMIN pode consultar, criar e editar todas as propriedades, independentemente de vínculo.
- Os demais usuários consultam somente propriedades com vínculo ativo e papel reconhecido. O serviço reutiliza `AuthorizationService.memberships` e `AuthorizationService.permissions`.
- Para editar, é necessário papel contextual `PROPRIETARIO` ativo naquela propriedade. O perfil global de proprietário não substitui esse vínculo. Papéis locais PRODUTOR e AGRONOMO são somente de leitura neste módulo.
- A autorização contextual segue a regra já existente: o papel da propriedade define as capacidades locais e pode diferir do perfil principal. COMUM nunca recebe acesso operacional, mesmo com vínculo no banco.
- Ausência de vínculo, vínculo inativo ou papel desconhecido: GET da lista retorna **200 com `[]`**; GET por ID retorna **404**. PATCH sem qualquer vínculo ativo de proprietário retorna **403**; proprietário tentando editar outra propriedade recebe **404**.
- A consulta e a escrita por ID não distinguem registro inexistente de registro fora do escopo. No PATCH, o vínculo ativo de proprietário também faz parte do predicado da escrita Prisma.
- O filtro por empresa não amplia o acesso. Conhecer uma empresa ou estar vinculado a outra propriedade da mesma empresa não autoriza acesso adicional.

Exemplo de resposta de uma propriedade:

```json
{
  "id": 10,
  "empresa_id": 1,
  "nome": "Fazenda exemplo",
  "municipio": "Petrolina",
  "estado": "PE",
  "latitude": -9.4,
  "longitude": -40.5,
  "area_total": 20,
  "status": "ativo",
  "empresa": {
    "id": 1,
    "razao_social": "Empresa exemplo",
    "nome_fantasia": null
  }
}
```

Valores ilustrativos. São retornados os campos escalares existentes e somente `id`, `razao_social`, `nome_fantasia` da empresa. Coordenadas ausentes são `null`; coordenadas zero são preservadas. Nenhum endereço, polígono, usuário, equipe, talhão ou quantidade de talhões é inventado ou incluído na resposta. `empresa` é uma relação obrigatória no schema; `nome_fantasia` pode ser `null`.

### `GET /propriedades`

- Query opcional: `empresa_id`, inteiro positivo até `2147483647`.
- Sem corpo e sem paginação implementada.
- Ordenação por `nome` crescente e depois `id` crescente.
- Sucesso: **200**, array de objetos no formato comum, sem envelope `data`.
- Propriedades sem talhões também aparecem: não há filtro por existência de talhões.
- Sem registros ou sem propriedades autorizadas: `[]`.
- Um `empresa_id` válido sem propriedades visíveis também produz `[]`, inclusive quando a empresa não existe; não é uma consulta de existência de empresa.

Exemplo:

```http
GET /propriedades?empresa_id=1
Authorization: Bearer <accessToken>
```

```json
[
  {
    "id": 10,
    "empresa_id": 1,
    "nome": "Fazenda exemplo",
    "municipio": "Petrolina",
    "estado": "PE",
    "latitude": null,
    "longitude": null,
    "area_total": 20,
    "status": "ativo",
    "empresa": {
      "id": 1,
      "razao_social": "Empresa exemplo",
      "nome_fantasia": null
    }
  }
]
```

### `GET /propriedades/:id`

- `id`: inteiro positivo até `2147483647`.
- Sem corpo.
- Sucesso: **200**, objeto no formato comum.
- Inexistente ou fora do escopo: **404**, `message: "Propriedade não encontrada"`.

### `POST /propriedades`

- Somente ADMIN.
- Empresa associada precisa existir; caso contrário, **404**, `message: "Empresa não encontrada"`.
- Sucesso: **201**, objeto completo criado, incluindo o ID gerado pelo banco e o resumo da empresa.
- Não cria vínculos, usuários, equipe ou talhões automaticamente. Uma propriedade recém-criada pode ser consultada pelo ADMIN; para conceder acesso aos demais usuários, ADMIN precisa cadastrar os vínculos pela seção 16.

Exemplo de corpo mínimo:

```json
{
  "empresa_id": 1,
  "nome": "Fazenda exemplo",
  "municipio": "Petrolina",
  "estado": "PE",
  "area_total": 20,
  "status": "ativo"
}
```

As coordenadas podem ser acrescentadas como `latitude` e `longitude` numéricas ou `null`.

| Campo | Obrigatório no POST | Validação |
| --- | --- | --- |
| `empresa_id` | Sim | Número inteiro positivo até `2147483647`; referência a empresa existente |
| `nome` | Sim | Texto não vazio após trim |
| `municipio` | Sim | Texto não vazio após trim |
| `estado` | Sim | Texto não vazio após trim; sem catálogo de UFs obrigatório implementado |
| `latitude` | Não | Número finito entre -90 e 90, inclusive, ou `null` |
| `longitude` | Não | Número finito entre -180 e 180, inclusive, ou `null` |
| `area_total` | Sim | Número finito estritamente positivo |
| `status` | Sim | Texto não vazio após trim; campo livre, sem enum definido pelo schema |

Campos numéricos do corpo exigem números JSON: não enviar strings como `"20"`, booleanos ou texto vazio. O filtro `empresa_id` na query é convertido para número e validado. Não há exigência de par de coordenadas: latitude e longitude são independentes e opcionais conforme o schema.

O schema não declara unidade de `area_total`; este módulo não converte nem atribui unidade. Novos cadastros de talhão ou alterações de sua área/propriedade comparam `area <= area_total` na mesma escala numérica (seção 17). Não é validada a soma das áreas dos talhões ou limites geográficos da propriedade. `ativo` é exemplo de status, não uma enumeração obrigatória.

### `PATCH /propriedades/:id`

- ADMIN ou papel contextual PROPRIETARIO com vínculo ativo na propriedade alvo.
- Corpo parcial: ao menos um campo aceito no POST.
- Sucesso: **200**, objeto completo atualizado.
- Campos omitidos permanecem inalterados. `latitude` e `longitude` podem ser limpas com `null`; campos obrigatórios do cadastro não aceitam `null`.
- **Somente ADMIN pode enviar `empresa_id`**. Proprietário recebe 403 mesmo se reenviar a mesma empresa atual. O frontend do proprietário deve omitir esse campo do PATCH, não reenviar o formulário completo sem seleção dos campos editados.
- Quando ADMIN envia `empresa_id`, a existência da nova empresa é validada antes da escrita.

Exemplo de edição por proprietário:

```json
{
  "nome": "Fazenda renomeada",
  "latitude": null,
  "longitude": -40.5,
  "area_total": 25
}
```

Exemplo de troca de empresa, exclusiva de ADMIN:

```json
{
  "empresa_id": 2
}
```

Não enviar `id`, `usuarios`, `talhoes`, `empresa` com nested writes ou outros campos extras: o pipe global rejeita com 400. Não existe DELETE de propriedade. Cadastro e alteração de equipe usam as rotas específicas da seção 16, não o PATCH da propriedade. A troca de empresa por ADMIN não executa reconciliação de relacionamentos históricos de outros módulos; essa é uma limitação a considerar antes de reorganizar dados existentes.

### Erros e limites desta entrega

| Status | Situação |
| --- | --- |
| 400 | ID/filtro inválido, campo extra, body inválido, coordenadas fora da faixa, área não positiva, PATCH vazio ou referência inválida de empresa detectada pela FK |
| 401 | JWT ausente, inválido, expirado ou revogado |
| 403 | POST por não ADMIN; PATCH sem vínculo ativo de proprietário; `empresa_id` enviado por não ADMIN |
| 404 | Propriedade inexistente/fora do escopo ou empresa associada inexistente no POST/PATCH |

Não foram adicionadas chaves `propriedades:*` ao contrato de `/auth/me`; o novo módulo reutiliza os vínculos e papéis centrais existentes, sem alterar os demais módulos. Os testes específicos validam o serviço e as rotas HTTP com Prisma simulado, inclusive acesso cruzado entre propriedades da mesma empresa. Não houve acesso ao Aiven, implantação ou confirmação do contrato no ambiente publicado.

## 16. Equipes e vínculos por propriedade

Implementado localmente em `backend/src/propriedades/equipe/`, registrado no `PropriedadesModule`. Usa `Usuario_Propriedade` e `Audit_Log` existentes, sem alteração de schema ou migration. **Publicação não confirmada** no Render. Não há envio de convites, busca global de pessoas ou criação de usuários nestas rotas.

### Autorização e dados retornados

Todos os endpoints exigem JWT. ADMIN administra equipes de qualquer propriedade. Para qualquer outro perfil classificado, é necessário vínculo ativo com **papel contextual PROPRIETARIO** naquela propriedade, verificado pelo serviço central `AuthorizationService.assertTeamManager`. Perfil global de proprietário sozinho não autoriza gestão. Papéis locais PRODUTOR e AGRONOMO e contas COMUM não gerenciam equipes.

| Ação | ADMIN | Proprietário autorizado |
| --- | --- | --- |
| Listar equipe da propriedade | Sim | Sim |
| Adicionar usuário existente como PRODUTOR ou AGRONOMO | Sim | Sim |
| Atribuir PROPRIETARIO | Sim | Não |
| Alterar/inativar/reativar vínculo cujo papel atual é PROPRIETARIO | Sim, com proteção do último proprietário | Não, inclusive o próprio vínculo |
| Gerenciar vínculo de uma conta global ADMIN | Sim | Não |
| Alterar perfil/status global de outra conta | Pelas rotas administrativas de usuários existentes | Não |

Não há papel local ADMIN ou COMUM. A mesma conta pode ter PRODUTOR em uma propriedade e AGRONOMO em outra. Nenhuma ação de equipe altera `Usuario.tipo`, senha, status global ou vínculos em outras propriedades. Não foram adicionadas chaves `equipe:*` aos arrays de `/auth/me`; a interface pode usar `acessoGlobal` ou `papel === 'PROPRIETARIO'` no vínculo selecionado para apresentar ações, sempre sujeitas à validação do backend.

Resposta comum de um vínculo:

```json
{
  "id": 1003,
  "usuario_id": 3,
  "propriedade_id": 10,
  "papel_vinculo": "PRODUTOR",
  "data_vinculo": "2026-01-01T00:00:00.000Z",
  "status": "ativo",
  "usuario": {
    "id": 3,
    "nome": "Pessoa exemplo"
  }
}
```

Valores ilustrativos, não dados de produção. Não são retornados CPF, senha, telefone, e-mail, tokenVersion, dados de outras propriedades ou auditorias. `id` é o ID do vínculo; **`:usuarioId` nas URLs é `usuario_id`, não o ID do vínculo**. `data_vinculo` é preservada em alterações e reativações.

### `GET /propriedades/:id/equipe`

- ADMIN ou proprietário autorizado da propriedade.
- Sem corpo, filtros ou paginação implementados.
- **200**, array de vínculos ativos **e inativos**, ordenado por `usuario_id`; a interface deve indicar os inativos e permitir reativação conforme autorização.
- Propriedade existente sem equipe: `[]`.
- ADMIN consultando propriedade inexistente: 404. Usuário sem autorização: 403 antes de consultar os membros.
- Não constitui listagem global de usuários; retorna somente membros daquela propriedade.

```json
[
  {
    "id": 1003,
    "usuario_id": 3,
    "propriedade_id": 10,
    "papel_vinculo": "PRODUTOR",
    "data_vinculo": "2026-01-01T00:00:00.000Z",
    "status": "ativo",
    "usuario": { "id": 3, "nome": "Pessoa exemplo" }
  }
]
```

### `POST /propriedades/:id/equipe`

Identificação exata por **`usuario_id`** de uma conta existente. Não há pesquisa por nome, CPF ou e-mail. O usuário pode informar seu próprio ID exibido em `/auth/me`, ou ADMIN pode obtê-lo pelas rotas administrativas já existentes. Não criar uma busca global para o proprietário.

Corpo:

```json
{
  "usuario_id": 3,
  "papel_vinculo": "PRODUTOR"
}
```

- Ambos os campos são obrigatórios. IDs precisam ser números inteiros positivos até `2147483647`.
- `papel_vinculo`: `PROPRIETARIO`, `PRODUTOR` ou `AGRONOMO`, exatamente nessas grafias; PROPRIETARIO somente por ADMIN.
- Usuário e propriedade precisam existir; a conta alvo precisa estar ATIVA e classificada (não COMUM).
- Backend define `status: "ativo"` e a data atual; não aceitar `status`, `data_vinculo`, `tipo`, permissões ou outros campos no POST.
- **201**, objeto do vínculo criado no formato comum.
- Se já existir vínculo, mesmo inativo, responde **409**. Usar PATCH para reativar ou alterar; não criar uma segunda linha.
- A constraint existente `@@unique([usuario_id, propriedade_id])` também protege contra duplicidade concorrente.

### `PATCH /propriedades/:id/equipe/:usuarioId`

Corpo parcial, com pelo menos um dos campos abaixo:

```json
{
  "papel_vinculo": "AGRONOMO",
  "status": "ativo"
}
```

- `papel_vinculo`: mesmos valores do POST e mesmas restrições por ator/papel atual.
- `status`: somente `ativo` ou `inativo`, em minúsculas. Não aceita `null`.
- Campos omitidos são preservados. Não enviar `usuario_id`, `propriedade_id`, `tipo` ou outros campos.
- Reativação usa o mesmo ID e a mesma `data_vinculo`. Conta COMUM ou globalmente INATIVA não pode receber vínculo ativo.
- **200**, objeto completo do vínculo atualizado.
- Alteração sem mudança efetiva retorna o vínculo atual, sem evento de auditoria adicional.
- Um proprietário não pode editar vínculo de outro proprietário, mesmo inativo, nem alterar seu próprio vínculo de proprietário. Essas operações são exclusivas de ADMIN.

Exemplo para reativar membro sem alterar seu papel:

```json
{
  "status": "ativo"
}
```

### `DELETE /propriedades/:id/equipe/:usuarioId`

- Sem corpo. Mesmo controle de gestão e proteção dos proprietários.
- Não executa exclusão física: atualiza `status` para `inativo` e preserva ID, papel e `data_vinculo`.
- **200 com o objeto do vínculo**, agora inativo; não é resposta 204.
- Se já estiver inativo e a operação for autorizada, retorna 200 com o estado atual sem duplicar a auditoria.
- Usuário existente sem vínculo naquela propriedade: 404. Não altera seus vínculos em outras propriedades.

Exemplo de resposta:

```json
{
  "id": 1003,
  "usuario_id": 3,
  "propriedade_id": 10,
  "papel_vinculo": "AGRONOMO",
  "data_vinculo": "2026-01-01T00:00:00.000Z",
  "status": "inativo",
  "usuario": { "id": 3, "nome": "Pessoa exemplo" }
}
```

### Classificação explícita de COMUM por ADMIN

O fluxo de equipe **nunca promove automaticamente** uma conta COMUM, nem por ação de ADMIN. Tentativas de criar/ativar vínculo para COMUM retornam 409 com `message: "ADMIN deve classificar o usuário COMUM antes de ativar seu vínculo"`.

Fluxo usando endpoints administrativos já existentes:

1. ADMIN identifica a conta por ID e define o perfil principal de acordo com uma decisão de negócio explícita.
2. ADMIN chama `PATCH /users/:id` com, por exemplo:

```json
{
  "tipo": "PRODUTOR"
}
```

3. Se a conta estiver INATIVA, ADMIN também usa `PATCH /users/:id/status` com `{ "status": "ATIVO" }` antes de conceder acesso.
4. ADMIN ou proprietário autorizado cadastra o vínculo local. Seu papel pode ser diferente do perfil principal, conforme responsabilidade naquela propriedade. Somente ADMIN pode atribuir o papel local PROPRIETARIO.
5. A alteração global de `tipo` incrementa `tokenVersion` pela implementação existente; o usuário deve fazer login novamente. A classificação global sozinha não cria vínculos nem libera propriedades.

O proprietário não pode chamar essas rotas administrativas nem alterar perfil global por campos extras no POST/PATCH de equipe. Não há conversão em massa ou regra automática de COMUM nesta entrega.

### Último proprietário, auditoria e tokens

- Inativar ou rebaixar um vínculo ativo de PROPRIETARIO exige outro vínculo ativo de PROPRIETARIO na mesma propriedade cuja conta esteja ATIVA e não seja COMUM. Caso contrário: **409**, inclusive para ADMIN.
- ADMIN pode atribuir o primeiro proprietário a uma propriedade recém-criada sem equipe. Não há vínculo automático ao cadastrar a propriedade.
- Mutações de equipe bloqueiam primeiro as linhas dos usuários ator e alvo, sem duplicação e em ordem crescente de ID; depois bloqueiam a propriedade com `SELECT ... FOR UPDATE` parametrizado. As rotas globais bloqueiam primeiro o usuário alvo e, quando a operação retiraria seu acesso efetivo, bloqueiam suas propriedades com vínculo ativo de proprietário em ordem crescente de ID. Os dois fluxos compartilham a verificação de substituto e usam transações `READ COMMITTED`, mantendo os bloqueios até o término. A equipe também revalida o ator dentro da transação. Essa coordenação protege alterações concorrentes de conta e vínculo, inclusive a criação de vínculos durante uma alteração global.
- Nas rotas globais exclusivas de ADMIN, `PATCH /users/:id` para `tipo: "COMUM"` e `PATCH /users/:id/status` para `status: "INATIVO"` retornam **409** se a conta ativa e classificada for a última proprietária efetiva de qualquer propriedade vinculada. A verificação e a edição ocorrem na mesma transação; a negativa impede toda a edição e o incremento de `tokenVersion`. Outro proprietário efetivo precisa ter vínculo PROPRIETARIO ativo, conta ATIVA e perfil diferente de COMUM. Trocas entre ADMIN, PROPRIETARIO, PRODUTOR e AGRONOMO preservam o papel contextual do vínculo e não são bloqueadas por essa regra.
- `Audit_Log` registra `VINCULO_CRIADO`, `VINCULO_ALTERADO`, `VINCULO_INATIVADO` e `VINCULO_REATIVADO`, com ator, ID do vínculo e snapshots mínimos antes/depois (IDs, papel, status e data). Não grava senha, CPF ou e-mail nesses snapshots. A criação usa JSON null no estado anterior.
- Escrita e auditoria ocorrem na mesma transação: falha de auditoria impede a persistência da alteração. Negativas e consultas não criam eventos de alteração.
- Não se incrementa `tokenVersion` por mudança local de vínculo. Os módulos consultam os vínculos atuais ao autorizar as próximas requisições: JWT anteriormente emitido continua identificando a conta, mas deixa de conceder a propriedade removida e passa a refletir o novo papel local.
- Após sucesso, o frontend deve recarregar `/auth/me`, equipe e caches da propriedade. Não confiar nas permissões anteriormente armazenadas.

### Erros e limitações

| Status | Situação |
| --- | --- |
| 400 | IDs, campos ou papéis inválidos; PATCH vazio; referência inválida detectada pela FK |
| 401 | JWT ausente, inválido, expirado ou revogado |
| 403 | Sem vínculo ativo de proprietário; acesso cruzado; tentativa de atribuição/alteração proibida |
| 404 | Propriedade, usuário ou vínculo inexistente, após autorização |
| 409 | Vínculo duplicado, conta COMUM/globalmente inativa recebendo acesso ativo ou tentativa de remover/rebaixar último proprietário ativo |

Limites explícitos desta entrega:

- Sem convites, busca global de pessoas, permissões personalizadas, exclusão física ou novas tabelas. GET da equipe inclui inativos, mas não reconstrói todas as versões; o histórico detalhado fica em `Audit_Log`, sem novo endpoint de auditoria.
- A proteção do último proprietário abrange alterações de vínculo e as rotas globais de perfil e status descritas acima. Não há exclusão global de usuário; DELETE de equipe inativa o vínculo, preservando registro e histórico. Nenhuma operação promove automaticamente um substituto.
- A classificação global reutiliza a rota de usuários existente. A auditoria transacional adicionada aqui cobre alterações de vínculos, não modifica retroativamente a auditoria das rotas globais de usuários.
- Nos testes, persistência, rollback e serialização são simulados; o SQL de lock é verificado, mas concorrência/rollback reais em PostgreSQL ainda precisam de validação isolada. Não houve teste no Aiven, migration, seed ou publicação.

## 17. Talhões (`/lotes`) e culturas — contratos preservados e inativação

Implementação local; publicação ainda não confirmada no Render. A API denomina talhões como `lotes`, usando o modelo Prisma `Talhao`. Foram preservados os formatos aninhados existentes. Não foi criada uma API de ciclos de plantio, colheitas ou funcionalidades IoT novas.

### Endpoints de lotes e autorização

| Endpoint | Resposta de sucesso | Autorização |
| --- | --- | --- |
| `GET /lotes` | 200, array; `[]` sem registros no filtro autorizado | ADMIN global; papéis locais reconhecidos nas propriedades vinculadas |
| `GET /lotes/:id` | 200, objeto do talhão | Mesmo escopo |
| `POST /lotes` | 201, objeto com plantio e previsão opcional persistidos | ADMIN ou papéis locais PROPRIETARIO/PRODUTOR |
| `PATCH /lotes/:id` | 200, objeto atualizado | Mesmo controle de escrita |
| `DELETE /lotes/:id` | 200, objeto com `status: "inativo"` | Mesmo controle de escrita, operação `lotes:editar` |

Todos exigem Bearer JWT. AGRONOMO consulta, mas não cadastra/edita/inativa pelo seu papel local. COMUM não recebe acesso operacional. Um perfil global de proprietário sem vínculo autorizado não concede acesso. As regras são do serviço central e do guard contextual existentes.

`GET /lotes` aceita o filtro opcional `propriedade_id`, combinado com o escopo autorizado; não há paginação ou filtro de status implementado. **A listagem inclui talhões ativos e inativos**, identificados pelo campo `status`, e não elimina registros sem dispositivos ou medições. Sem vínculo autorizado, o guard continua retornando 403; recurso de outra propriedade é bloqueado por ID antes de acessar o serviço. Recurso inexistente retorna 404.

### Cadastro e edição

Exemplo de POST:

```json
{
  "nome": "Talhão exemplo",
  "propriedade_id": 1,
  "cultura_id": 2,
  "area": 3,
  "data_plantio": "2026-01-01",
  "previsao_colheita": "2026-06-01",
  "situacao": "ativo",
  "poligono": [
    [-9.4, -40.5],
    [-9.41, -40.5],
    [-9.41, -40.51]
  ]
}
```

- Obrigatórios: `nome`, `propriedade_id`, `cultura_id`, `area`, `data_plantio`, `situacao`.
- `situacao`: `ativo` ou `inativo`; entrada normalizada para minúsculas. A saída usa **`status`**, não `situacao`.
- Propriedade e cultura precisam existir. A propriedade de destino também precisa estar autorizada. Essas referências são verificadas no cadastro e na edição do plantio existente.
- Área deve ser positiva e finita, compatível com a área total da propriedade conforme a política abaixo.
- Datas são ISO. Previsão, quando enviada, não pode anteceder o plantio. Não enviar `null` em datas ou campos obrigatórios.
- PATCH recebe os mesmos campos de forma parcial. O endpoint **não substitui cultura ou data de plantio de um ciclo existente** por valores diferentes. Usa o primeiro plantio ativo na ordem decrescente de ID ou o plantio mais recente se nenhum estiver ativo.
- Informar `previsao_colheita` no PATCH atualiza a colheita aberta selecionada pelo código ou cria uma previsão se não houver colheita aberta. Não significa registrar uma colheita realizada.
- PATCH de `situacao` mantém o comportamento anterior: altera também o status do plantio selecionado. DELETE lógico, por sua vez, altera somente o talhão.

### Resposta persistida e consumo no frontend

Exemplo de estrutura retornada (valores ilustrativos):

```json
{
  "id": 10,
  "propriedade_id": 1,
  "nome": "Talhão exemplo",
  "area": 3,
  "latitude": null,
  "longitude": null,
  "poligono": null,
  "status": "ativo",
  "propriedade": {
    "id": 1,
    "empresa_id": 1,
    "nome": "Fazenda exemplo",
    "municipio": "Petrolina",
    "estado": "PE",
    "latitude": null,
    "longitude": null,
    "area_total": 10,
    "status": "ativo"
  },
  "culturas": [
    {
      "id": 100,
      "talhao_id": 10,
      "cultura_id": 2,
      "data_plantio": "2026-01-01T00:00:00.000Z",
      "status": "ativo",
      "cultura": {
        "id": 2,
        "nome": "Uva",
        "variedade": "Teste",
        "temperatura_min": 18,
        "temperatura_max": 32,
        "umidade_min": 40,
        "umidade_max": 80,
        "ciclo_medio_dias": 120,
        "descricao": null
      },
      "colheitas": [
        {
          "id": 1001,
          "talhao_cultura_id": 100,
          "data_prevista": "2026-06-01T00:00:00.000Z",
          "data_realizada": null,
          "quantidade_prevista": null,
          "quantidade_colhida": null,
          "unidade_medida": null,
          "status": "PLANEJADA"
        }
      ]
    }
  ],
  "dispositivos": []
}
```

`id` é número. `culturas` representa vínculos `Talhao_Cultura`, não uma lista achatada de culturas. O frontend encontra culturas ativas pelo `status` do vínculo; elas ficam em ordem decrescente de ID. `data_plantio` está no vínculo, a previsão está em `colheitas[].data_prevista`. Não existem campos achatados `cultura_ativa` ou `previsao_colheita` na resposta.

Sem cultura ativa, não exibir um nome fictício. Sem previsão persistida, mostrar ausência de previsão — não calcular a partir do ciclo médio como se fosse um dado do banco. Vínculos/colheitas podem ser arrays vazios nos dados legados. Nenhum histórico é descartado para apresentar um único ciclo. O schema permite múltiplos plantios ativos; não há nova regra de exclusividade nesta entrega.

### Política de área e unidade

A inspeção do schema, seeds e guias não identificou unidade declarada para `Talhao.area` ou `Propriedade.area_total`. Seeds possuem, por exemplo, números 120.5/15 e 10/1.5, mas isso não comprova hectares ou metros quadrados. O frontend deve apresentar **“área (unidade a confirmar)”**, e não atribuir `ha` ou `m²` por suposição.

- Novos cadastros e alterações de `area` ou `propriedade_id` exigem `0 < area <= area_total`, comparando os valores na **mesma escala numérica**, sem conversão.
- Se `area_total` não for positiva e finita, é necessário revisar a propriedade antes de cadastrar/alterar área; o serviço responde 409.
- Não são convertidos ou corrigidos registros existentes. Um registro legado com área excedente continua consultável e pode ser renomeado ou inativado; editar sua área ou propriedade revalida a compatibilidade.
- Uma comparação numérica não comprova unidade física. A unidade real e a consistência dos registros precisam ser confirmadas com os responsáveis pelos dados antes de usar medidas calculadas por mapas.
- Não há validação da soma das áreas de todos os talhões, sobreposição, área geodésica do polígono ou bloqueio de edição concorrente da área total da propriedade. A compatibilidade implementada é individual, não uma reserva global de área.

### Polígonos e coordenadas

- Formato preservado: array de pares **`[latitude, longitude]`**, não GeoJSON e não `[longitude, latitude]`.
- Pelo menos três pontos distintos; cada ponto deve conter exatamente dois números finitos. Latitude: -90 a 90; longitude: -180 a 180.
- Não é necessário repetir o primeiro ponto ao final. Não há fechamento, reordenação ou conversão automática.
- Ausente no POST: não se inventa polígono nem coordenadas do talhão. Ausente no PATCH: geometria preservada.
- `poligono: null` pode limpar a geometria, persistindo SQL NULL. Não apaga ou recalcula latitude/longitude preexistentes.
- Não há cálculo automático de centroide, coordenadas substitutas, área ou verificação completa GIS (interseções, colinearidade, limites da propriedade).

### DELETE lógico e segurança das leituras

`DELETE /lotes/:id` não recebe corpo. Retorna o talhão completo com status inativo; repetir a operação autorizada mantém 200. **Não apaga nem altera dispositivos, sensores, medições, alertas, plantios ou colheitas.** Um plantio pode continuar com `status: "ativo"` no histórico de um talhão inativo; o status do talhão sempre deve ser considerado pela interface.

Política explícita de ingestão: **talhão inativo não aceita novas medições**, mesmo se o dispositivo e o sensor continuarem ativos e a chave IoT for válida. Aplica-se a `POST /readings` tanto por `sensorId` quanto por `codigoDispositivo`, e à importação existente `GET /thingspeak/salvar`.

A checagem compartilhada fica em `lotes/ingestao-talhao.ts`. As duas entradas existentes receberam somente essa proteção: o status persistido é lido com lock compartilhado na linha do talhão (`FOR SHARE`) na mesma transação da inserção. A inativação atualiza essa mesma linha, de modo que operações concorrentes sejam ordenadas pelo PostgreSQL. Uma medição que já foi gravada antes da inativação permanece como histórico; o lock não cancela gravações anteriores.

Novas leituras para talhão inativo recebem **400**, `message: "Talhão inativo. Novas leituras rejeitadas"`. O histórico continua consultável com as permissões existentes. Reativação deve ser explícita por PATCH com `{ "situacao": "ativo" }`; não reativa hardware automaticamente e os sensores/dispositivos ainda precisam passar pelas validações existentes.

Não foram criados endpoints IoT, nova autenticação técnica ou módulo de ingestão. A limitação da chave compartilhada continua existindo. Os testes de lotes exercitam os dois caminhos com Prisma e respostas externas simuladas; concorrência real de locks PostgreSQL não foi testada no Aiven.

### Culturas — contrato existente

Preservados `GET /culturas`, `GET /culturas/:id`, `POST /culturas` e `PATCH /culturas/:id`. Todos exigem JWT e perfil classificado; somente ADMIN escreve. A lista continua sendo um array ordenado por nome/ID, com `[]` quando vazio. Cada item tem `id`, `nome`, `variedade`, `temperatura_min`, `temperatura_max`, `umidade_min`, `umidade_max`, `ciclo_medio_dias`, `descricao`; os campos opcionais podem ser `null`.

`id`, `nome` e `variedade` já atendem aos seletores de cultura do frontend; enviar o ID numérico selecionado em `cultura_id` no lote. Não foi criado endpoint de selector ou um formato alternativo.

```json
[
  {
    "id": 2,
    "nome": "Uva",
    "variedade": "Teste",
    "temperatura_min": 18,
    "temperatura_max": 32,
    "umidade_min": 40,
    "umidade_max": 80,
    "ciclo_medio_dias": 120,
    "descricao": null
  }
]
```

Os valores acima são ilustrativos, não faixas universais para uva. A API retorna somente limites cadastrados. Temperatura segue o contrato das medições em °C; umidade é relativa do ar, em %, com validação de 0 a 100. Ciclo médio é em dias e positivo quando informado. Mínimos não podem exceder máximos, inclusive em edição parcial comparada aos valores persistidos.

Não há limites de pH ou de umidade do solo no modelo Cultura. Esses campos não são fabricados e são rejeitados como campos extras nos DTOs. A umidade do solo opcional de uma medição não cria automaticamente um limite agronômico por cultura. Ausência de limite deve aparecer como não cadastrado, nunca ser substituída por zero ou um valor mockado.

### Rastreamento do plantio e ciclos agrícolas fora do escopo final

O cadastro de lote preserva o vínculo `Talhao_Cultura`, necessário ao monitoramento e à geração de alertas; a edição existente não troca sua cultura/data original. Rastreamento do plantio, acompanhamento de estágios e gestão de ciclos agrícolas foram retirados do escopo final, não são funcionalidades pendentes desta entrega. Não criar telas ou chamadas para iniciar/encerrar ciclos, acompanhar estágios ou rastrear o plantio. Não usar troca de cultura no PATCH nem recriação do talhão como substituto para essas funcionalidades. Dados de plantio/colheita já retornados pelo contrato persistido continuam preservados; não constituem uma API de rastreamento.

### Proteção implementada nas alterações globais de usuários

As rotas globais de perfil e status agora compartilham a proteção do último proprietário com o gerenciamento de equipe, conforme a seção 16. Inativar uma conta ativa e classificada ou reclassificá-la para COMUM exige outro proprietário efetivo em cada propriedade afetada; caso contrário, a operação completa retorna 409 sem persistir a edição.

Os bloqueios transacionais seguem a ordem usuários antes de propriedades, com IDs crescentes em cada conjunto, SQL parametrizado e isolamento READ COMMITTED. A verificação considera todas as propriedades afetadas e mantém as permissões e os contratos existentes. Os testes usam persistência e bloqueios simulados; concorrência e rollback ainda não foram validados em PostgreSQL real. A auditoria transacional dos vínculos permanece, mas não foi estendida às alterações globais de usuários.

## 18. Funcionalidades retiradas do escopo final

Após orientação acadêmica, não fazem parte da entrega final:

- Logística: transporte, frete, rotas, rastreamento de cargas e entregas. O módulo foi removido do registro do `AppModule`; suas rotas não são montadas pela aplicação e respondem 404, inclusive para ADMIN. Suas permissões também foram removidas da autorização ativa e das respostas de `/auth/me`. Não há orientação de integração para esse módulo no contrato atual.
- Rastreamento do plantio: acompanhamento de estágios e gestão de ciclos agrícolas. Não há desenvolvimento de novos endpoints, telas ou fluxos para essas funcionalidades nesta entrega.

Foram preservados o schema Prisma, tabelas, registros, relacionamentos e migrations existentes. O código histórico do módulo desativado continua no repositório, sem registro no aplicativo; isso não significa que suas funcionalidades estejam disponíveis. As referências legadas necessárias para compilar esse código ficam no próprio módulo histórico, sem reintroduzir permissões no serviço de autorização ativo.

O vínculo entre talhões e culturas permanece ativo para monitoramento climático e geração de alertas. Os contratos existentes de lotes/culturas e os dados persistidos de plantio e colheita não foram removidos, convertidos ou apresentados como um novo fluxo de rastreamento. Documentos antigos de etapas/épicos e coleções históricas não representam o escopo final; este contrato prevalece para o frontend.

A desativação foi feita localmente. Não houve deploy nem confirmação da versão publicada no Render. Nenhuma tabela, migration ou registro foi excluído; não houve acesso ao Aiven, migration ou seed.

## 19. Dispositivos, últimas leituras, histórico paginado e alertas

Alterações implementadas localmente, sem confirmação de publicação no Render. Foram preservados identificadores e cadastros existentes. Não foi alterado o ThingSpeak, criado mapeamento de IDs da plataforma Python/Databricks ou implementada predição. A autenticação técnica posterior de `GET /readings` está descrita em [integração do pipeline](INTEGRACAO-PIPELINE.md); o alinhamento de identificadores continua pendente.

### Dispositivos: última comunicação

Preservados `GET /devices`, `GET /devices/:id`, `POST /devices` e `PATCH /devices/:id/status`, com os filtros, campos, permissões e códigos já existentes. As respostas de dispositivo passam a incluir o campo aditivo **`ultima_comunicacao`**.

- É a maior `data_hora` das medições persistidas entre todos os sensores daquele dispositivo, inclusive sensores atualmente inativos.
- Sem medições, ou sem sensores: `null`. Não usa data de instalação, relógio atual ou dado simulado como substituto.
- O campo representa a última data de medição registrada, não um heartbeat, instante de recebimento no servidor ou prova de conexão online. Datas de coleta fornecidas pelos dispositivos influenciam esse valor.
- O array `sensores` mantém o formato anterior, sem acrescentar o histórico interno usado no cálculo.
- Não são criados bateria, sinal, firmware, posição do dispositivo ou coordenadas fictícias. A localização persistida do talhão/propriedade continua disponível nas relações já existentes.

Trecho ilustrativo de resposta (demais campos existentes continuam presentes):

```json
{
  "id": 1,
  "codigo": "DEVICE-1",
  "modelo": "TEST",
  "status": "ativo",
  "ultima_comunicacao": "2026-11-01T12:00:00.000Z"
}
```

### `GET /readings/latest`

JWT e permissão contextual `readings:consultar`, preservando o formato de array. Novos filtros opcionais, em camelCase:

| Filtro | Regra |
| --- | --- |
| `talhaoId` | Inteiro positivo até `2147483647` |
| `propriedadeId` | Inteiro positivo até `2147483647` |

Quando enviados juntos, ambos precisam corresponder. O escopo autorizado sempre é aplicado junto aos filtros. ADMIN consulta globalmente; demais perfis consultam somente propriedades vinculadas com papel reconhecido. Sem vínculo autorizado, o guard mantém 403; filtros de outra propriedade não ampliam acesso e retornam `[]`.

Uma única chamada retorna todos os sensores do talhão e a última medição de cada um:

```http
GET /readings/latest?talhaoId=1&propriedadeId=10
Authorization: Bearer <accessToken>
```

Sensores são ordenados por ID. A última medição é selecionada por `data_hora` decrescente e, em caso de empate, por ID decrescente. Sensores sem medição continuam na lista com `ultimaLeitura: null`; ausência de sensores produz `[]`. Não são ocultados sensores/dispositivos inativos ou seu histórico.

Trecho ilustrativo de um item:

```json
{
  "sensorId": 1,
  "tipo": "temperatura_umidade",
  "unidadeMedida": "°C, %",
  "status": "ativo",
  "dispositivo": {
    "id": 1,
    "codigo": "DEVICE-1",
    "talhao_id": 1,
    "talhao": {
      "id": 1,
      "nome": "Lote exemplo",
      "propriedade_id": 10
    }
  },
  "ultimaLeitura": {
    "id": 100,
    "sensor_id": 1,
    "data_hora": "2026-11-01T12:00:00.000Z",
    "temperatura": 25,
    "umidade": 50,
    "umidade_solo": 0,
    "luminosidade": 0,
    "precipitacao": null,
    "pressao": 1013
  }
}
```

O objeto `dispositivo` mantém todos os campos e relações retornados anteriormente, incluindo a propriedade do talhão; o exemplo acima resume esse contexto. Não copiar `ultima_comunicacao` de `/devices` como se fosse o instante de cada sensor: usar `ultimaLeitura.data_hora` para cada leitura.

### Telemetria e timestamps

`GET /readings`, `GET /readings/latest` e o novo histórico retornam os campos escalares existentes de `Medicao`, sem preencher medições ausentes:

| Campo persistido | Unidade/semântica |
| --- | --- |
| `id`, `sensor_id` | Identificadores numéricos existentes |
| `data_hora` | Timestamp da medição, serializado como data ISO |
| `temperatura` | °C |
| `umidade` | Umidade relativa do ar em % |
| `umidade_solo` | % |
| `luminosidade` | lux |
| `precipitacao` | mm |
| `pressao` | hPa |

Valores opcionais persistidos como `null` permanecem `null`; zero é um valor válido, não ausência de leitura. Não há timestamps independentes por grandeza: os campos da mesma medição compartilham `data_hora`. Não há pH no modelo e não são fabricados valores ou limites.

### `GET /readings/historico` — novo contrato separado

Foi necessário separar a paginação para não quebrar o array consumido em **`GET /readings`**, que permanece com os filtros existentes, limite padrão 100 e máximo 1.000. O frontend pode usar o novo endpoint em telas paginadas; o pipeline externo não foi alterado automaticamente.

O histórico usa JWT e a operação contextual `readings:consultar`. Não aceita a chave técnica IoT como substituto de Bearer.

| Query | Regra |
| --- | --- |
| `sensorId`, `talhaoId`, `propriedadeId` | Opcionais, inteiros positivos até `2147483647` |
| `codigoDispositivo` | Opcional, texto não vazio; corresponde ao código existente, sem renomeação |
| `dataInicio`, `dataFim` | Opcionais, datas ISO; início não pode exceder fim |
| `page` | Inteiro positivo, padrão 1 |
| `limit` | Inteiro entre 1 e 1.000, padrão 100 |

O deslocamento `(page - 1) * limit` deve caber no limite suportado de `2147483647`; excesso responde 400. Todos os filtros se combinam com o escopo autorizado, incluindo a contagem total. Não há liberação global por omissão de filtro.

Exemplo:

```http
GET /readings/historico?talhaoId=1&propriedadeId=10&page=1&limit=100&dataInicio=2026-11-01T00:00:00Z&dataFim=2026-11-01T23:59:59Z
Authorization: Bearer <accessToken>
```

Resposta **200**:

```json
{
  "data": [
    {
      "id": 100,
      "sensor_id": 1,
      "data_hora": "2026-11-01T12:00:00.000Z",
      "temperatura": 25,
      "umidade": 50,
      "umidade_solo": 0,
      "luminosidade": 0,
      "precipitacao": null,
      "pressao": 1013,
      "sensor": {
        "id": 1,
        "dispositivo_id": 1,
        "dispositivo": {
          "id": 1,
          "codigo": "DEVICE-1",
          "talhao": { "id": 1, "nome": "Lote exemplo", "propriedade_id": 10 }
        }
      },
      "alertas": []
    }
  ],
  "meta": { "page": 1, "limit": 100, "total": 1, "totalPages": 1 }
}
```

As relações do exemplo estão resumidas; o histórico preserva o contexto `sensor.dispositivo.talhao` e `alertas` do formato atual de leituras. `data` é ordenado por `data_hora` decrescente, depois ID decrescente. Não há dados: `data: []`, `total: 0`, `totalPages: 0`. Página além do fim: `data: []`, mantendo o total autorizado.

Linhas e contagem são consultadas na mesma transação com snapshot `RepeatableRead`. A paginação é por offset, não cursor: inserções entre requisições de páginas diferentes ainda podem deslocar resultados. Para navegação de um período fechado, manter os mesmos filtros e um `dataFim` explícito. Nenhuma mudança de extração incremental do Databricks foi implementada.

Datas de início/fim são inclusivas como instantes. Uma data sem horário no fim representa meia-noite, não o dia inteiro. Para delimitar um dia, enviar horário/fuso explícitos. Não há conversão automática de timezone de exibição para o frontend.

### Alertas: listagem, visualização e resolução

Preservados os contratos de entrada e as regras de autorização:

| Endpoint | Resultado |
| --- | --- |
| `GET /alerts?status=ativo&visualizado=false&talhaoId=1` | 200, array autorizado; filtros opcionais existentes |
| `GET /alerts/active` | 200, array de alertas com status ativo |
| `PATCH /alerts/:id/view` | 200, `visualizado: true`; mantém status, criticidade e data |
| `PATCH /alerts/:id/resolve` | 200, `status: "resolvido"`, `visualizado: true`; mantém criticidade e data |

PATCHs não exigem corpo. Listagens sem dados retornam `[]`. O campo de criticidade **já existente é `nivel`**, e a data do alerta é **`data_hora`**; não foram acrescentados aliases `criticidade` ou `data`. As regras atuais geram níveis `CRITICO` ou `ALERTA` conforme a condição, usando somente limites cadastrados de temperatura e umidade do ar nas culturas ativas.

As listagens já incluíam a cadeia `medicao.sensor.dispositivo.talhao`. As respostas dos dois PATCHs agora também incluem essa mesma cadeia de forma aditiva, mantendo todos os campos anteriores do alerta.

Trecho ilustrativo após visualizar:

```json
{
  "id": 1,
  "medicao_id": 100,
  "tipo": "TEMPERATURA_ALTA",
  "nivel": "CRITICO",
  "titulo": "Temperatura acima do recomendado",
  "descricao": "Mensagem persistida do alerta",
  "data_hora": "2026-11-01T12:00:00.000Z",
  "visualizado": true,
  "status": "ativo",
  "medicao": {
    "id": 100,
    "sensor_id": 1,
    "sensor": {
      "id": 1,
      "dispositivo_id": 1,
      "dispositivo": {
        "id": 1,
        "codigo": "DEVICE-1",
        "talhao_id": 1,
        "talhao": { "id": 1, "nome": "Lote exemplo", "propriedade_id": 10 }
      }
    }
  }
}
```

Contexto resumido no exemplo; os campos da medição e relações existentes continuam presentes. O frontend pode identificar o sensor por `medicao.sensor.id`, dispositivo por `medicao.sensor.dispositivo.id/codigo` e talhão por `medicao.sensor.dispositivo.talhao.id/nome`.

Permissões: todos os papéis locais reconhecidos consultam e podem marcar como visto; resolução é permitida aos papéis locais PROPRIETARIO e AGRONOMO, além de ADMIN global. PRODUTOR não resolve automaticamente. COMUM é bloqueado. A autorização por propriedade permanece aplicada ao ID e às consultas Prisma; filtros não permitem acesso cruzado.

Não foram criados limites de pH ou umidade do solo, geração de alertas sintéticos, encerramento automático ao normalizar uma medição ou histórico adicional de resolução. A supressão existente de alertas ativos do mesmo tipo/sensor nos últimos 30 minutos permanece. Não foram adicionados campos de auditoria como `resolvido_em` ou `resolvido_por` ao schema.

### Erros e limites da validação

- 400: filtros, datas ou paginação inválidos; demais validações de ingestão preservadas.
- 401: ausência/invalidade do JWT nas consultas; POST técnico mantém suas credenciais e comportamento anteriores.
- 403/404: acesso negado por papel ou propriedade, ou recurso inexistente, conforme os guards/serviços já existentes.
- Não houve alteração de cadastros, códigos, schema Prisma/analytics, ThingSpeak, logística ou rastreamento do plantio. A autenticação técnica exclusiva de `GET /readings` está documentada em [integração do pipeline](INTEGRACAO-PIPELINE.md).
- Os testes usam Prisma simulado e JWT real nos contratos HTTP. Não houve acesso ao Aiven ou confirmação de publicação do contrato novo.

## 20. Identificador de integração dos talhões

Implementado localmente, sem confirmação de publicação no Render. O modelo `Talhao` passa a ter `codigo String? @unique`. A migration aditiva `20261128010000_add_talhao_codigo` foi preparada, **não aplicada**: adiciona coluna nullable e índice único, preservando registros existentes com `codigo: null`. Não há preenchimento automático nem importação de cadastros do Databricks. A aplicação desta migration deve preceder a publicação do backend que usa o novo Prisma Client; sem a coluna, as consultas de talhões podem falhar.

### Cadastro, edição e respostas

`POST /lotes` aceita `codigo` opcional, além dos campos já existentes. Exemplo de requisição, condicionado à existência e autorização das referências numéricas:

```json
{
  "nome": "Talhão 1",
  "codigo": " t-01 ",
  "propriedade_id": 1,
  "cultura_id": 2,
  "area": 2,
  "data_plantio": "2026-11-01",
  "situacao": "ativo"
}
```

O valor persistido neste exemplo é `T-01`. A normalização remove somente espaços externos e converte para maiúsculas. Código omitido no cadastro permanece nulo. Código vazio, somente espaços, null ou de tipo diferente de string é rejeitado com 400. Não há expressão regular impondo prefixos ou faixas: os códigos oficiais devem ser atribuídos após conferência do cadastro real.

`PATCH /lotes/:id` aceita a primeira atribuição quando o código ainda é nulo:

```json
{ "codigo": "BV-03" }
```

Omitir `codigo` no PATCH preserva o identificador. Reenviar o mesmo código após normalização é permitido. Trocar um código já atribuído retorna 409, inclusive para ADMIN; limpar com null ou texto vazio retorna 400. As regras anteriores de edição e de plantio permanecem, inclusive a exigência existente de plantio vinculado para editar.

Todos os endpoints que retornam um talhão (`GET /lotes`, `GET /lotes/:id`, POST, PATCH e DELETE lógico) passam a incluir o campo escalar `codigo`, sem remover campos ou relações anteriores. Excertos ilustrativos das respostas, não respostas completas:

```json
{ "id": 10, "codigo": "T-01", "nome": "Talhão 1" }
```

```json
{ "id": 20, "codigo": null, "nome": "Talhão sem código" }
```

### Filtro e autorização

`GET /lotes?codigo=%20t-01%20` faz busca exata por `T-01`, normalizada da mesma forma que as escritas. Pode ser combinado com o filtro existente: `GET /lotes?codigo=T-01&propriedade_id=1`. A resposta continua sendo um array; sem correspondência autorizada retorna `[]`. Filtros vazios ou repetidos como array são inválidos (400).

JWT e permissões contextuais anteriores permanecem obrigatórios: ADMIN global; usuários com vínculo ativo e papel operacional autorizado consultam dentro do próprio escopo. Escritas continuam exigindo `lotes:editar`; conhecer um código globalmente único não concede acesso a outra propriedade. O índice garante unicidade global, inclusive para talhões inativos e escritas concorrentes; duplicidade resulta em 409, também quando detectada pelo PostgreSQL e retornada pelo Prisma como P2002. O detalhe de qual propriedade possui o código não é revelado no erro.

### Política de estabilidade e alinhamento analítico

Uma vez atribuído, o código é estável e não é reutilizado automaticamente na inativação. A primeira atribuição em PATCH usa condição atômica sobre o código anterior, impedindo que duas atribuições concorrentes sobrescrevam silenciosamente uma à outra. Conflito concorrente retorna 409; consultar novamente antes de repetir.

Correções futuras de códigos exigem procedimento administrativo coordenado com o responsável analítico: validar a identidade física e propriedade do talhão, interromper a sincronização pertinente, preparar o remapeamento consistente das referências e históricos, auditar a alteração e reconciliar os consumidores antes de retomar. **Não há endpoint de renomeação ou remoção do código nesta etapa.** Não corrigir criando outro talhão ou reutilizando o código antigo sem essa análise.

Foram confirmadas as faixas globalmente únicas: Santa Helena `T-01` a `T-06`, Boa Vista `BV-01` a `BV-09` e Três Irmãos `TI-01` a `TI-03`. Isso não comprova quais IDs numéricos locais correspondem a cada talhão nem associa propriedades a `fazenda_id`. Nenhuma dessas correspondências foi criada. O código não substitui autorização por propriedade. O módulo de predições implementado posteriormente está descrito na seção 21; o schema analytics permanece sem alteração.

Validação local: Prisma Client regenerado sem conexão ao banco; testes de serviço e HTTP com Prisma simulado cobrem normalização, compatibilidade sem código, duplicidade, imutabilidade, concorrência e isolamento. O comportamento real do índice no Aiven ainda não foi testado, pois a migration não foi executada.

### Preparação posterior dos cadastros demonstrativos

O importador e os mapas de campos dos arquivos oficiais Python/Databricks estão descritos em [IMPORTACAO-DATA-PLATFORM.md](IMPORTACAO-DATA-PLATFORM.md). A importação não foi executada. A preparação não cria endpoints, vínculos de usuários ou correspondências automáticas de IDs. As áreas individuais e outros campos ausentes precisam ser confirmados no manifesto antes de qualquer aplicação futura.

## 21. Predições agrícolas — integração analítica local

Implementado localmente segundo o [contrato oficial da plataforma de dados](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/docs/CONTRATO_PREDICOES.md), consultado nesta etapa. URL informada: `https://chico-talhao-backend.onrender.com`. **A publicação deste módulo e a permissão de leitura no ambiente ainda não foram confirmadas.**

O documento de origem menciona Postgres do Render. O contexto confirmado nesta etapa é um único PostgreSQL no **Aiven**, compartilhado por NestJS e Databricks, com as tabelas em `analytics`. O módulo utiliza a conexão Prisma existente: não configura outro banco, não chama FastAPI/Databricks e não cria tabelas, views ou migrations.

### Autorização e filtro

Os seis endpoints exigem `Authorization: Bearer <accessToken>`. Chaves IoT e `x-pipeline-key` não autenticam predições. A capacidade `predicoes:consultar` foi registrada nos quatro perfis oficiais e aparece em `/auth/me`.

- ADMIN consulta globalmente, inclusive códigos analíticos ainda não cadastrados localmente.
- Janelas, talhões, vigor e risco exigem vínculo ativo e capacidade contextual para os demais perfis. A autorização central resolve as propriedades e o serviço consulta apenas seus `Talhao.codigo`. Não compara `fazenda_id` analítico com `Propriedade.id`.
- Fatores e metadados são globais para os quatro perfis classificados, inclusive sem vínculo. A capacidade também aparece em `permissoesGlobais` para representar essa leitura global; isso **não libera dados por talhão**.
- COMUM não acessa nenhum dos seis endpoints. Vínculos ausentes, inativos ou com papel inválido não concedem acesso operacional.

Todos aceitam `?talhoes=T-01,BV-03`, opcional. Códigos são aparados, convertidos em maiúsculas e deduplicados. Aceita até 200 códigos, no máximo 4.096 caracteres, com letras ASCII/números separados por hífen. Lista vazia, itens vazios, parâmetro repetido como array e parâmetros desconhecidos resultam em 400.

Em dados por talhão, o filtro é uma **interseção** com o escopo autorizado. Também restringe ADMIN. Em fatores/modelo, o parâmetro é validado, mas não altera o resultado global: essas tabelas não possuem grão por talhão.

### GET /predicoes/janelas

Array ordenado por `talhao_codigo`, lendo `analytics.predicoes_talhao`. Preserva aliases do contrato: `destino_exportacao → destino` e `confianca_colheita_pct → confianca`.

Exemplo de formato, sem comprovar valores publicados:

```json
[
  {
    "talhao_codigo": "T-01",
    "colheita_inicio": "2026-12-08",
    "colheita_fim": "2026-12-19",
    "exportacao_inicio": "2026-12-15",
    "exportacao_fim": "2026-12-29",
    "destino": "Filadélfia (EUA)",
    "motivo": null,
    "confianca": 73
  }
]
```

As janelas são previsões analíticas; não implementam transporte, entregas ou rastreamento operacional. O frontend deve remover a data fixa `2026-11-23` apontada pelo contrato no mapper `janela.toUI` e utilizar a data atual. Nenhum arquivo frontend foi alterado nesta tarefa.

### GET /predicoes/talhoes

Array ordenado por código, também de `analytics.predicoes_talhao`:

```json
[
  {
    "talhao_codigo": "T-01",
    "cultura": "Manga",
    "variedade": "Palmer",
    "produtividade_prevista": 20.5,
    "produtividade_p05": null,
    "produtividade_p95": 25,
    "variacao_safra_anterior_pct": 0,
    "colheita_inicio": "2026-12-08",
    "colheita_fim": null,
    "confianca_colheita_pct": 73,
    "gerado_em": "2026-11-27T09:00:00.123Z"
  }
]
```

Produtividade em t/ha; variação/confiança em %. `gerado_em` vem da publicação, sem substituição pela hora da consulta. Nenhum nulo é preenchido com média, limite de cultura ou mock.

### GET /predicoes/vigor/:talhaoCodigo

Objeto com séries em ordem crescente de data. `medido` lê `analytics.vigor_medido`; `previsto` lê `analytics.predicoes_vigor_curva`:

```json
{
  "medido": [
    { "data": "2026-11-20", "vigor": 0.59, "observado": true }
  ],
  "previsto": [
    { "data": "2026-12-01", "vigor_previsto": 0.61, "vigor_p05": 0.55, "vigor_p95": 0.66 }
  ]
}
```

Vigor é índice adimensional; p05–p95 é o intervalo de 90% publicado pelo modelo. `observado: false` permanece falso, identificando valor interpolado na série da plataforma. Sem dados, retorna `{"medido":[],"previsto":[]}`. Código de URL não autorizado/inexistente para o usuário retorna 404. Se o código autorizado for excluído por `?talhoes=`, retorna as duas listas vazias. Para ADMIN, código sem dados também retorna listas vazias.

### GET /predicoes/fatores

Array global de `analytics.modelo_fatores`, ordenado por `peso_pct` decrescente, com até cinco registros:

```json
[
  { "fator": "Temperatura", "peso_pct": 40.5 }
]
```

Não atribui esses fatores a um talhão específico. Sem fatores, retorna `[]`.

### GET /predicoes/modelo

Objeto global com os máximos de `n_safras_treino`, `n_sensores` e `treinado_em` de `analytics.modelo_metadados`, conforme a consulta do contrato:

```json
{
  "n_safras": 120,
  "n_sensores": 36,
  "treinado_em": "2026-11-27T09:00:00.123Z"
}
```

O contrato define SQL agregado, sem JSON de exemplo; este módulo estabelece objeto, não array. Sem dados, retorna `{"n_safras":null,"n_sensores":null,"treinado_em":null}`. Os máximos podem pertencer a modelos diferentes; não representam um modelo combinado ou garantia de qualidade individual.

### GET /predicoes/risco

O contrato de origem define consultas, mas não um JSON completo. Este módulo estabelece **`{"fazendas":[],"talhoes":[]}`**, agregando somente linhas permitidas de `analytics.risco_climatico_talhao`. Não lê `risco_climatico_fazenda`: o resumo/lista dessa tabela pode conter talhões de terceiros.

```json
{
  "fazendas": [
    {
      "fazenda_id": 1,
      "nivel": "Moderado",
      "talhoes_em_risco": "T-01",
      "resumo": null,
      "gerado_em": "2026-11-27T09:00:00.123Z"
    }
  ],
  "talhoes": [
    {
      "talhao_codigo": "T-01",
      "fazenda_id": 1,
      "cultura": "Manga",
      "temp_max_prevista": 35.1,
      "tmax_p90_historico": 34.2,
      "chuva_7d_mm": 12.5,
      "dias_calor": 2,
      "dias_frio": 0,
      "pontos": 4,
      "nivel": "Moderado",
      "motivo": null,
      "gerado_em": "2026-11-27T09:00:00.123Z"
    }
  ]
}
```

Temperatura em °C, chuva acumulada em mm e contagens em dias. `fazenda_id` é somente agrupamento analítico: **não usar esse número para navegar em `/propriedades/:id`**.

Cada grupo representa somente os talhões autorizados/filtrados. `nivel` é o maior nível reconhecido (`Alto > Moderado > Baixo`), ou null se nenhum estiver disponível. `talhoes_em_risco` concatena somente códigos com nível Moderado/Alto, podendo ser string vazia. `resumo` fica null, sem inventar explicação ou reutilizar texto global sensível. O timestamp agregado é o mais recente entre as linhas permitidas, preservando milissegundos; cada linha mantém seu timestamp.

`talhoes` inclui somente níveis não nulos e diferentes de Baixo. Linhas sem `fazenda_id` podem aparecer nessa lista, mas não formam grupo. O agregado é **parcial ao escopo/filtro**, inclusive para ADMIN com filtro. Ausência de linhas retorna as duas listas vazias, sem presumir risco Baixo.

### Serialização e erros

- Datas de calendário retornam `YYYY-MM-DD`; timestamps Date viram ISO UTC. Strings de timestamps recebidas do banco permanecem como publicadas. Não usa a hora atual para preencher atualização ausente.
- Decimal vira número JSON; BigInt seguro vira número e, fora do intervalo inteiro seguro do JavaScript, string decimal para evitar perda silenciosa. Nulos, zero e false são preservados.
- 400: filtros/código malformados ou parâmetro desconhecido. 401: JWT ausente, inválido, expirado ou revogado. 403: perfil não classificado ou ausência de vínculo operacional para dados por talhão. 404: vigor de código inexistente/não autorizado. Listagens filtradas fora do escopo retornam vazio.
- 503: consulta analytics indisponível, inclusive schema/tabela/coluna ausente, falta de permissão SQL ou falha de conexão. Mensagem pública: `Dados analíticos indisponíveis no momento`, sem SQL, detalhes do driver, credenciais ou dados inventados como fallback.
- SQL analítico exclusivamente parametrizado via `Prisma.$queryRaw`, com tabelas e colunas estáticas. Não há `$queryRawUnsafe`, DDL ou escrita em analytics.

### Dependências e limites de validação

A migration anterior de `Talhao.codigo` continua pendente e deve preceder uma publicação compatível. O importador **não foi executado**. Propriedades autorizadas sem códigos locais correspondentes retornam listas vazias, mesmo com linhas analíticas existentes; fatores/modelo continuam globais. Falha estrutural no cadastro local impede a resolução e não é corrigida automaticamente.

Não foi acessado o Aiven. A compatibilidade real das tabelas publicadas, grants do usuário SQL, troca diária das tabelas e deploy exigem validação futura autorizada. As duas séries de vigor usam consultas independentes, sem promessa de snapshot único durante publicação concorrente.

**Transparência acadêmica:** conforme o contrato, o histórico inclui leituras, safras e vigor simulados. A interface deve informar essa origem e distinguir previsão, intervalo estatístico e dados persistidos; não apresentar os resultados como validação agronômica em campo. O backend não treina/modifica modelos nem cria valores fixos de produção.

Testes de serviço, autorização e HTTP com Prisma simulado e JWT real cobrem os quatro perfis, COMUM, vínculos ausentes/inativos, revogação, acesso cruzado, filtros, risco parcial, tipos/nulos, dados ausentes e indisponibilidade de analytics. Nenhum teste executa importação, migrations ou seeds ou comprova dados publicados.

## 22. Dashboard operacional e indicadores analíticos

Implementação local, sem confirmação de publicação em `https://chico-talhao-backend.onrender.com`. Todos os endpoints de dashboard exigem JWT e `dashboard:consultar`. ADMIN tem escopo global; PROPRIETARIO, PRODUTOR e AGRONOMO precisam de vínculo ativo com permissão contextual. COMUM e usuários sem vínculo operacional recebem 403. Chaves técnicas de pipeline/IoT não substituem JWT.

### GET /dashboard/resumo — contrato ampliado

Preserva `filtros`, `atual`, `medias`, `sensores_ativos`, `total_leituras`, `ultima_comunicacao` e `mensagem`. Adiciona contagens de inventário, alertas e telemetria persistida. A estrutura anterior de `comparacao` climática permanece, sem criar limites de solo/pH ou recomendações.

Filtros opcionais: `propriedade_id`, `talhao_id`, `cultura_id`, `sensor_id`, `data_inicio`, `data_fim`. IDs são inteiros positivos PostgreSQL. Todos os filtros estruturais se combinam por interseção, inclusive com a autorização. A cultura é selecionada pela associação ativa com o talhão, sem reclassificar a cultura histórica da medição.

| Campo | Semântica |
| --- | --- |
| `total_propriedades` | Propriedades autorizadas no recorte estrutural. Sem filtro de talhão/cultura/sensor, inclui propriedades sem talhões e sem medições. |
| `total_talhoes`, `talhoes_ativos` | Talhões do recorte, e subconjunto com `status: "ativo"`. |
| `total_dispositivos`, `dispositivos_ativos` | Equipamentos cadastrados e subconjunto com `status: "ativo"`. **Ativo não significa online.** |
| `total_sensores` | Sensores cadastrados no recorte. |
| `sensores_ativos` | Preserva a regra anterior: sensor ativo cujo dispositivo também esteja ativo. Não exige leitura recente. |
| `total_leituras` | Medições persistidas dentro do período/recorte, incluindo histórico de equipamentos/talhões hoje inativos. |
| `medias.temperatura`, `medias.umidade`, `medias.umidade_solo` | Médias por medição, ignorando null individualmente por campo. Campo sem valores retorna null; zero participa da média. Não é média temporal ponderada. |
| `atual` | Última medição no período/recorte, desempate pelo maior ID. Pode conter canais nulos. Sem medição, null. |
| `ultima_comunicacao` | Timestamp dessa medição, sem fallback para instalação ou hora atual. Sem dados **no período selecionado**, null. |
| `alertas_ativos` | Alertas atualmente com `status: "ativo"`, no recorte e com `Alerta.data_hora` dentro do período. Visualização não equivale a resolução. |
| `alertas_por_criticidade` | Array `{criticidade, total}`, agrupado pelo `Alerta.nivel` persistido, em ordem do nível. Não impõe enum artificial nem preenche categorias inexistentes. A soma coincide com `alertas_ativos`. |

Os filtros de data afetam leituras, médias, comunicação e alertas. **Contagens cadastrais são do estado atual**, pois o schema não permite reconstruir o inventário histórico no período. Não dependem da existência de leituras. Filtro de sensor também restringe seu dispositivo, talhão e propriedade. Talhão inativo pode manter hardware cadastralmente ativo; a contagem não reativa nada nem indica comunicação online.

Datas ISO são aceitas. `data_fim=2026-11-02` inclui até `2026-11-02T23:59:59.999Z`; um timestamp explícito é utilizado exatamente. `data_inicio` não pode ser posterior ao fim inclusivo. Todos os indicadores do resumo são consultados numa transação de leitura com snapshot `RepeatableRead`.

Exemplo de formato com período sem medições, mas inventário existente; não representa consulta ao ambiente publicado:

```json
{
  "filtros": {
    "propriedade_id": 101,
    "talhao_id": null,
    "cultura_id": null,
    "sensor_id": null,
    "data_inicio": "2027-01-01",
    "data_fim": "2027-01-02"
  },
  "atual": null,
  "medias": { "temperatura": null, "umidade": null, "umidade_solo": null },
  "sensores_ativos": 2,
  "total_propriedades": 1,
  "total_talhoes": 2,
  "talhoes_ativos": 1,
  "total_dispositivos": 3,
  "dispositivos_ativos": 2,
  "total_sensores": 4,
  "alertas_ativos": 0,
  "alertas_por_criticidade": [],
  "total_leituras": 0,
  "ultima_comunicacao": null,
  "mensagem": "Nenhuma medição encontrada para os filtros informados"
}
```

Quando existe `atual`, mantém `medicao_id`, `sensor_id`, `temperatura`, `umidade`, `data_hora`, `talhao` e `comparacao`. Acrescenta `umidade_solo`, `luminosidade`, `precipitacao`, `pressao` e `sensor: {id, tipo, unidade_medida}`. `talhao` recebe também seu `codigo` opcional, preservando ID, nome, propriedade e dispositivo.

A medição mais recente pode conter somente parte da telemetria, inclusive apenas solo. `atual` e `ultimaLeitura` não completam canais com leituras antigas de outro registro; temperatura/umidade podem ser `null` mesmo havendo valores anteriores. Cards mostram ausência e gráficos mantêm lacunas. A comparação usa somente canais climáticos com valor e ao menos um limite cadastrado. Sem nenhum canal comparável, retorna `comparacao.disponivel: false` e `status: "indisponivel"`; os canais ausentes mantêm `sem_leitura`, sem indicar condições adequadas. Se apenas um canal puder ser comparado, o resultado se refere somente a ele, não a toda a telemetria do equipamento.

### GET /dashboard/historico — gráficos com dados reais

Mesmos filtros do resumo, mais `page` (padrão 1) e `limit` (padrão 100, máximo 500). Preserva `{data, meta, mensagem}` e ordenação crescente por `data_hora`, depois ID. Número de página e offset precisam caber no intervalo suportado; paginação inválida resulta em 400.

Cada item continua contendo `id`, `sensor_id`, `data_hora`, `temperatura`, `umidade`, `talhao` e `comparacao`; acrescenta todos os canais adicionais existentes e os metadados do sensor. Exemplo abreviado **de um item**, não resposta completa:

```json
{
  "id": 1,
  "sensor_id": 1,
  "data_hora": "2026-11-01T12:00:00.000Z",
  "temperatura": 25,
  "umidade": 50,
  "umidade_solo": 0,
  "luminosidade": null,
  "precipitacao": 0,
  "pressao": 1013,
  "sensor": { "id": 1, "tipo": "temperatura_umidade", "unidade_medida": "°C, %" }
}
```

`meta` mantém `{page, limit, total, totalPages}`. Dados e contagem são lidos no mesmo snapshot por requisição. Sem registros, `data: []`, `total: 0`, `totalPages: 0` e mensagem de ausência. Não gera pontos por hora/dia, não interpola e não transforma ausência/null em zero. Para os gráficos, usar `data_hora` e os canais `temperatura`, `umidade`, `umidade_solo`, mantendo lacunas quando não há valores.

Unidades da API de ingestão preservadas: temperatura °C; umidades do ar/solo %; luminosidade lux; precipitação mm; pressão hPa. `sensor.unidade_medida` é devolvida como cadastrada, inclusive se for uma string composta. Não converte registros legados ou deduz novos canais a partir dessa string.

### GET /dashboard/indicadores — snapshot analítico

Implementado porque o [dicionário oficial](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/docs/DICIONARIO_DE_DADOS.md), cuja cópia original está em `backend/import-data/data-platform/DICIONARIO_DE_DADOS.md`, documenta os campos e tipos de `gold.indicadores_talhao`. O contrato de predições confirma a publicação como `analytics.indicadores_talhao` e o grão por talhão.

Filtros: `propriedade_id`, `talhao_id`, `cultura_id` e `talhoes=T-01,BV-03`. O filtro de códigos reutiliza validação/normalização de predições (até 200 códigos). Os IDs locais são resolvidos por Prisma e os códigos intersectados com o escopo autorizado antes do SQL parametrizado. ADMIN sem filtros de IDs locais pode consultar todos os registros analíticos, inclusive ainda não importados; com filtros locais, precisa haver correspondência no cadastro.

Não aceita `data_inicio`, `data_fim`, `sensor_id`, `page` ou `limit`: trata-se do **snapshot atual calculado pela plataforma**, sem série histórica ou grão por sensor. Não interpreta os últimos sete dias como o período solicitado no resumo operacional.

Resposta: array ordenado por `talhao_codigo`, sem novos campos calculados pelo NestJS:

```json
[
  {
    "talhao_codigo": "T-01",
    "fazenda_id": 1,
    "nome": "Talhão Norte",
    "cultura": "Manga",
    "variedade": "Palmer",
    "previsao_colheita_cadastro": "2026-12-08",
    "indice_condicoes_adequadas_7d": 80.5,
    "horas_temp_fora_faixa_7d": 10,
    "horas_umid_fora_faixa_7d": 0,
    "temp_media_7d": 25.5,
    "umidade_solo_7d": null,
    "data_plantio": "2026-07-12",
    "evolucao_condicoes_pp": -2.5,
    "tendencia": "piorando",
    "dias_desde_plantio": 138,
    "dias_ate_colheita_cadastro": 11,
    "atualizado_em": "2026-11-27T09:00:00.123Z"
  }
]
```

Tipos documentados: códigos/nomes/cultura/variedade/tendência são texto; `fazenda_id` e contagens de dias são inteiros; horas fora de faixa são bigint; indicadores, médias e evolução são double; plantio/previsão são date; atualização é timestamp. Unidades: condições adequadas em %, horas fora da faixa em horas, temperatura °C, solo %, evolução em pontos percentuais e demais contagens em dias. Valores podem ser nulos; não cria limites, scores de ROI, pH ou recomendações de irrigação.

`fazenda_id` é informação analítica de origem, **não** `Propriedade.id`. Autorização usa exclusivamente `Talhao.codigo` vinculado a propriedades permitidas, como em predições. Sem correspondência/dados retorna `[]`; usuário sem vínculo recebe 403. Schema/tabela/coluna indisponível, falha de conexão ou falta de permissão SQL retorna 503 com `Dados analíticos indisponíveis no momento`, sem fallback ou detalhes de conexão.

A serialização reutiliza predições: Decimal numérico; BigInt seguro numérico e fora do intervalo seguro como string decimal; datas de calendário como `YYYY-MM-DD`; timestamps disponíveis preservados em ISO UTC quando retornados como Date. Não substitui `atualizado_em` pela hora da consulta. A migration de código e a importação continuam pendentes. A origem parcialmente simulada do histórico analítico precisa continuar visível ao usuário.

### CSV no frontend — reutilizar GET /readings/historico

O endpoint existente é suficiente para exportação paginada de **medições**, sem nova rota. Mantém JWT e escopo por propriedade; a chave do pipeline é exclusiva de `GET /readings`, e não autentica o histórico paginado.

Exemplo:

```http
GET /readings/historico?propriedadeId=101&dataInicio=2026-11-01T00:00:00.000Z&dataFim=2026-11-02T23:59:59.999Z&page=1&limit=1000
Authorization: Bearer <accessToken>
```

Os filtros deste endpoint são **camelCase** (`sensorId`, `talhaoId`, `propriedadeId`, `codigoDispositivo`, `dataInicio`, `dataFim`), diferentes dos filtros do dashboard. Seu `dataFim` é timestamp exato inclusivo: informar fim do dia explicitamente quando necessário, pois uma data sem hora corresponde à meia-noite, sem expansão automática para o fim do dia.

O frontend deve manter os mesmos filtros e `limit` em todas as páginas, avançando `page` até `meta.totalPages` (ou ausência de itens). `limit` padrão 100, máximo 1.000; ordem decrescente por timestamp e ID. A resposta preservada é `{data, meta: {page, limit, total, totalPages}}`.

Colunas possíveis a partir de cada medição:

| CSV | Origem na resposta |
| --- | --- |
| ID da medição, sensor e timestamp | `id`, `sensor_id`, `data_hora` |
| Telemetria e unidades | `temperatura` (°C), `umidade` (%), `umidade_solo` (%), `luminosidade` (lux), `precipitacao` (mm), `pressao` (hPa) |
| Tipo/unidade cadastrada | `sensor.tipo`, `sensor.unidade_medida` |
| Dispositivo | `sensor.dispositivo.id`, `.codigo` |
| Talhão | `sensor.dispositivo.talhao.id`, `.codigo`, `.nome` |
| Propriedade | `sensor.dispositivo.talhao.propriedade_id`; o nome não está nessa relação e não deve ser inventado |

Gerar uma linha por medição; preservar timestamp e zero, representar null como campo vazio e escapar separadores, aspas e quebras de linha. Não criar medições para preencher intervalos vazios. Nenhum endpoint CSV foi criado.

Cada página possui snapshot consistente entre linhas/contagem, mas **não há snapshot único de toda a exportação**. Paginação por offset pode deslocar linhas com inserções tardias ou alterações entre páginas. Fixar um `dataFim`, deduplicar pelo ID e evitar declarar a exportação como snapshot atômico. Garantia de extração completa sob escrita concorrente exigiria uma solução específica futura; não foi implementada nesta etapa.

### Validação e limites desta etapa

Testes de serviço/HTTP com Prisma simulado verificam as contagens, propriedades vazias, status cadastral, filtros por sensor/cultura/propriedade, período inclusivo, médias que ignoram null, zero, acesso cruzado, vínculos, telemetria, paginação e indicadores analíticos. A suíte E2E existente foi adaptada aos novos agregados do dashboard. Não houve consulta ao Aiven ou validação do deploy/tabelas publicadas. Os demais módulos de negócio, o schema e os modelos FastAPI não foram alterados.

## 23. Mercado — referências persistidas e série histórica

Implementado localmente. URL informada: `https://chico-talhao-backend.onrender.com`; publicação e dados existentes no ambiente não foram confirmados. Nenhum acesso ao Aiven, Comex Stat ou PTAX foi realizado nos testes. Os exemplos abaixo ilustram estruturas com fixtures, **não são preços reais obtidos da fonte nesta tarefa**.

### Endpoints e permissões preservados

| Método e rota | Comportamento |
| --- | --- |
| `GET /mercado` | Listagem paginada persistida, filtros ampliados de forma aditiva |
| `GET /mercado/:id` | Detalhe de um registro |
| `GET /mercado/resumo` | Estatísticas dos registros persistidos, agrupadas por cultura, moeda e unidade |
| `GET /mercado/serie` | Novo histórico por grupo comparável, sem consultar fonte externa |
| `GET /mercado/cotacao?cultura_id=1` | Contrato existente: últimas referências por país, estado das fontes e conversão com PTAX disponível |
| `GET /mercado/fontes` | Diagnóstico das fontes configuradas/ativas e última atualização/erro em memória |
| `POST /mercado/atualizar` | Integração existente, cache e persistência transacional |
| `POST /mercado`, `PATCH /mercado/:id` | Cadastro/edição existentes, somente ADMIN |

Todas exigem JWT. ADMIN, PROPRIETARIO, PRODUTOR e AGRONOMO consultam o catálogo **global**, sem exigir vínculo a propriedade para preços públicos. Os quatro podem solicitar atualização normal. `forcar: true` continua exclusivo de ADMIN, validado antes da chamada à fonte. COMUM recebe 403; sem JWT válido, 401. Nenhuma chave IoT/pipeline autentica essas rotas.

### Listagem: filtros, paginação e campos

Preserva `{data, meta}` e os filtros anteriores: `cultura_id`, `mercado_destino`, `data_inicio`, `data_fim`, `page` (padrão 1) e `limit` (padrão 20, máximo 100). Ordenação decrescente por `data_referencia`, depois ID. Agora linhas e total são consultados numa transação de leitura `RepeatableRead`, com filtros idênticos. IDs/páginas e offset precisam caber no intervalo suportado; limites inválidos retornam 400.

Filtros adicionais aceitos na listagem **e no resumo**:

| Filtro | Comparação |
| --- | --- |
| `pais_destino` | Trecho sem distinguir maiúsculas/minúsculas |
| `variedade` | Trecho de `Cultura.variedade`, sem distinguir maiúsculas/minúsculas; variedades nulas não são inventadas |
| `moeda` | Três letras normalizadas em maiúsculas; comparação exata com o cadastro |
| `unidade_medida` | Texto aparado, comparação exata; não converte kg, ton ou outras unidades |

O filtro anterior `mercado_destino` continua parcial e sem distinguir caixa. Todos se combinam por interseção. `data_fim` sem hora inclui o fim do dia UTC; timestamp explícito é utilizado exatamente. O início no mesmo dia, após meia-noite, é válido se anterior ao fim inclusivo.

```http
GET /mercado?cultura_id=1&variedade=Palmer&pais_destino=Argentina&moeda=USD&unidade_medida=kg&page=1&limit=20
Authorization: Bearer <accessToken>
```

```json
{
  "data": [
    {
      "id": 2,
      "cultura_id": 1,
      "mercado_destino": "Argentina",
      "pais_destino": "Argentina",
      "preco": "2.5",
      "moeda": "USD",
      "unidade_medida": "kg",
      "data_referencia": "2026-10-01T00:00:00.000Z",
      "demanda_estimada": null,
      "cultura": { "id": 1, "nome": "Manga", "variedade": "Palmer" },
      "atualizacao_fontes": {
        "atualizado_em": null,
        "desatualizado": true,
        "fonte_erro": null
      }
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

Campos anteriores permanecem, com preço Decimal serializado como **string**, sem arredondamento para exibição. `cultura.variedade` e `atualizacao_fontes` são adições aos registros serializados, inclusive em detalhe, cadastro, edição e dados da cotação. A cultura da cotação/atualização também passa a disponibilizar variedade quando presente. Lista vazia permanece `{"data":[],"meta":{"page":1,"limit":20,"total":0,"totalPages":0}}` com os parâmetros solicitados refletidos na paginação.

O resumo mantém `quantidade_registros`, `quantidade_destinos`, `periodo_disponivel` e `grupos`. Preserva preços mínimo/médio/máximo como strings e adiciona `atualizacao_fontes` por grupo, além da variedade da cultura. A média existente é **aritmética por registro**, não média ponderada FOB/peso; pode abranger vários destinos do recorte. Não mistura culturas, moedas ou unidades.

### GET /mercado/serie

Consulta exclusivamente `Valor_Mercado` via Prisma, sem analytics, chamada HTTP, atualização automática, conversão monetária ou custos logísticos. Não cria médias semanais/diárias, previsões ou pontos para meses vazios.

| Parâmetro opcional | Regra |
| --- | --- |
| `cultura_id` | ID local da cultura |
| `cultura` | Nome exato da cultura, sem distinguir caixa; combina com o ID se ambos forem enviados |
| `variedade` | Mesmo filtro parcial por variedade da listagem |
| `destino` | Igualdade sem distinguir caixa com `mercado_destino` **ou** `pais_destino` |
| `pais_destino` | Filtro parcial adicional por país |
| `moeda`, `unidade_medida` | Mesmas regras da listagem |
| `periodo` | `30d`, `90d` (padrão) ou `12m` |

Os períodos correspondem a janelas móveis exatas de 30, 90 ou 365 dias até a hora UTC da consulta. `periodo_consultado` expõe os limites realmente utilizados, inclusivos. `12m` representa 365 dias, não agrupamento por mês. Não aceita `page`, `limit`, `data_inicio`, `data_fim` ou frete nessa nova rota; a listagem existente atende recortes com datas personalizadas e paginação.

Exemplo de chamada:

```http
GET /mercado/serie?cultura=Manga&destino=Argentina&periodo=12m&moeda=USD&unidade_medida=kg
Authorization: Bearer <accessToken>
```

```json
{
  "filtros": {
    "cultura_id": null,
    "cultura": "Manga",
    "variedade": null,
    "destino": "Argentina",
    "pais_destino": null,
    "moeda": "USD",
    "unidade_medida": "kg",
    "periodo": "12m"
  },
  "periodo_consultado": {
    "inicio": "2025-11-28T12:00:00.000Z",
    "fim": "2026-11-28T12:00:00.000Z"
  },
  "grupos": [
    {
      "cultura": { "id": 1, "nome": "Manga", "variedade": "Palmer" },
      "mercado_destino": "Argentina",
      "pais_destino": "Argentina",
      "moeda": "USD",
      "unidade_medida": "kg",
      "origem": "registros_persistidos",
      "cotacao_instantanea": false,
      "atualizado_em": null,
      "desatualizado": true,
      "fonte_erro": null,
      "ultima_referencia": "2026-10-01T00:00:00.000Z",
      "variacao_percentual": "25",
      "pontos": [
        { "id": 1, "data_referencia": "2026-09-01T00:00:00.000Z", "preco": "2", "variacao_percentual": null },
        { "id": 2, "data_referencia": "2026-10-01T00:00:00.000Z", "preco": "2.5", "variacao_percentual": "25" }
      ]
    }
  ]
}
```

Cada grupo separa **ID de cultura, mercado, país, moeda e unidade**. A variedade vem da respectiva cultura. Mesmo com `destino` omitido, países diferentes não são misturados. Não normaliza/converte moedas ou unidades já persistidas para juntar grupos. Os pontos são registros existentes em ordem crescente de data e ID; não são agregações de preços. Sem registros, retorna os filtros/limites e `grupos: []`.

**Variação mensal comparável:** só calcula `(preço atual − preço anterior) / preço anterior × 100` quando as duas referências são meses de calendário consecutivos, ambas ancoradas no primeiro dia à meia-noite UTC e há exatamente um registro em cada um desses meses no grupo/recorte. Preço de referência precisa ser positivo; zero, ausência, lacunas, duplicidade no mês e datas não mensais resultam em null. Não escolhe arbitrariamente um preço entre duplicados e não calcula uma variação sobre meses ausentes.

`variacao_percentual` é string decimal, como os preços; zero calculado é `"0"`, distinto de null. A variação do grupo repete a do último ponto, portanto compara as **duas últimas referências mensais válidas dentro do período**, não o primeiro e o último ponto de toda a janela. Se o último par não for comparável, o grupo retorna null, mesmo que um par anterior tenha variação. Nenhuma variação usa PTAX atual para converter séries históricas.

### Origem, atualização e câmbio

A integração Comex Stat existente continua consultando exportações por NCM, mês e país. O preço gravado por ela é **valor FOB total em USD dividido pelo peso líquido em kg** do mesmo grupo, portanto referência média histórica de exportação em **USD/kg**, não cotação instantânea ou preço de varejo. Os filtros atuais de estados/NCM e o período configurado da fonte permanecem. A data mensal gravada é o primeiro dia UTC do mês de referência.

O campo legado `demanda_estimada` é mantido. Na integração Comex Stat ele recebe o **volume exportado em kg**, e não demanda futura prevista. Registros manuais podem ter outro significado ou null; o frontend não deve apresentar esse campo como previsão de demanda.

`Valor_Mercado` não possui coluna de origem nem timestamps de importação por registro. Assim, não é possível comprovar pela tabela se cada linha veio de Comex Stat ou cadastro manual. `origem: "registros_persistidos"` na série descreve apenas a fonte de leitura do endpoint. Não atribui Comex Stat a dados manuais ou inventa procedência.

`atualizacao_fontes` usa o estado já existente por cultura: `atualizado_em`, `desatualizado`, `fonte_erro`. Na série, os mesmos campos ficam no grupo; a cotação mantém suas flags anteriores. Esse estado representa a **atualização das fontes na instância atual**, não o instante em que cada registro foi importado. Sem atualização conhecida, com TTL expirado, fonte inativa/ausente ou erro, `desatualizado` é verdadeiro. Ao reiniciar o processo, o estado/cache em memória é perdido, mas os registros persistidos permanecem. Uma referência histórica antiga pode ser legítima mesmo com cache recente; exibir sempre também `data_referencia`/`ultima_referencia`.

Comex Stat e PTAX preservam o TTL configurado por `MERCADO_CACHE_TTL_MIN` (padrão 60 minutos), reutilização de chamadas pendentes e tratamento existente de falhas. Falha da fonte com dados persistidos continua retornando o fallback **real armazenado**, sinalizado como desatualizado; sem dados e sem sucesso de atualização, mantém 502. Não há mock como fallback de produção.

PTAX continua disponibilizada em `cambio`, com sua própria data:

```json
{
  "usd_brl": 5,
  "data": "2026-11-27 13:00:00",
  "fonte": "BCB PTAX"
}
```

Essa estrutura é exemplo de teste. A integração busca o boletim de fechamento disponível no intervalo existente de sete datas e preserva `dataHoraCotacao` como texto, sem inventar um fuso ou substituí-la pela data do preço. `cambio: null` continua possível. `preco_usd`/`preco_brl` de `/mercado/cotacao` preservam o comportamento anterior: conversão apenas de preços USD com a PTAX disponível; ausência de PTAX ou outra moeda não gera BRL fictício. Essa conversão é uma referência com câmbio disponível **atual**, não reconstrução histórica da taxa de cada mês.

`/mercado/cotacao` mantém a seleção existente do último registro por país; pode não representar todas as combinações de mercado/moeda/unidade daquele país. Usar listagem e série filtradas quando essas distinções forem necessárias. O nome da rota não transforma o preço histórico em oferta instantânea.

### Limitações e validação

Os endpoints operacionais desta seção não calculam previsão futura de preço nem utilizam as tabelas de mercado analytics. A leitura das previsões publicadas pelo Databricks está descrita na seção 25 e não depende de FastAPI. Nenhum frete, custo logístico, ROI ou demanda futura participa dos cálculos operacionais.

O schema não foi alterado. Não há linhagem persistida suficiente para comprovar mesma metodologia entre um preço manual e um importado, nem taxas históricas PTAX associadas a cada registro. A regra mensal identifica comparabilidade estrutural por chave/data, sem certificar a procedência ou a qualidade econômica de registros editados manualmente. Preços manuais atuais exigem valor positivo; referência zero legada, se existente, é preservada e impede divisão por zero.

A listagem usa snapshot por página, sem garantir snapshot único entre páginas; a série lê os pontos em uma consulta. O período limitado a até 365 dias não substitui uma política específica de grandes exportações. Variedade vem do cadastro atual da cultura; não há cópia histórica da variedade dentro de cada preço.

Testes específicos de serviço, fontes/cache e HTTP usam Prisma e chamadas externas simulados. Cobrem quatro perfis, COMUM/anônimo, ADMIN em escritas/forçar, filtros, paginação, séries vazias, meses ausentes/duplicados, referência zero, moedas/unidades/destinos separados, precisão decimal, flags de atualização e data da PTAX. Build e somente as suítes de mercado foram executados, sem Aiven, Comex Stat ou PTAX reais, migrations, seeds, commits ou pushes.

## 24. IA — qualidade da uva via FastAPI

Implementado localmente a partir de `backend/ml-service/main.py`, classes/funções `GrapeQualityInput`, `predict_grape_quality` e `classificar_qualidade`. A URL informada do NestJS continua `https://chico-talhao-backend.onrender.com`; publicação deste endpoint e endereço/configuração reais da FastAPI **não foram confirmados**. Nenhum serviço publicado foi consultado nesta tarefa.

### POST /ia/qualidade-uva

Exige JWT e capacidade **global** `ia:qualidade-uva`, concedida a ADMIN, PROPRIETARIO, PRODUTOR e AGRONOMO. A autorização central valida a capacidade; ela aparece em `permissoesGlobais` de `/auth/me`. COMUM recebe 403, sem JWT válido recebe 401. Não exige vínculo de propriedade, pois recebe uma amostra do formulário e não consulta registros de propriedades, talhões ou sensores. Não permite chaves IoT/pipeline no lugar do JWT.

Encaminha somente as features abaixo a `POST /predict/grape-quality`. Não recebe IDs de recursos, busca dados automaticamente, transforma ausência em zero ou persiste o resultado.

| Campo JSON | Obrigatório | Tipo e validação |
| --- | --- | --- |
| `variety` | Sim | String, sem enum ou tamanho mínimo declarado no Pydantic |
| `acidity_ph` | Sim | Número entre 0 e 14, inclusive |
| `sugar_content_brix` | Sim | Número entre 0 e 100, inclusive; °Brix |
| `berry_size_mm` | Sim | Número estritamente positivo; mm |
| `cluster_weight_g` | Não | Número estritamente positivo ou null; g |
| `sun_exposure_hours` | Não | Número de 0 a 24 ou null; horas |
| `soil_moisture_percent` | Não | Número de 0 a 100 ou null; % |
| `rainfall_mm` | Não | Número maior ou igual a 0 ou null; mm |

O NestJS exige números JSON finitos: strings numéricas, booleanos, NaN e Infinity não são aceitos como números. É uma validação explícita na borda NestJS, sem reproduzir as coerções permissivas de tipos que o Pydantic pode realizar. Campos adicionais recebem 400 conforme o ValidationPipe do backend. Obrigatórios não aceitam null. Opcionais podem ser omitidos ou null; não há preenchimento pelo NestJS. A ausência chega ao Python e seus defaults Pydantic permanecem sob controle do serviço existente.

`variety` é obrigatória como string, mas `main.py` não declara lista de variedades nem proíbe string vazia. O NestJS preserva isso, sem renomear ou aparar a variedade. A aceitação pelo DTO não garante que toda variedade ou combinação de opcionais seja suportada pelo modelo treinado; essa verificação real não foi executada.

Requisição completa de exemplo (amostra ilustrativa, não leitura automática de sensor):

```http
POST /ia/qualidade-uva
Authorization: Bearer <accessToken>
Content-Type: application/json
```

```json
{
  "variety": "Thompson",
  "acidity_ph": 3.5,
  "sugar_content_brix": 18,
  "berry_size_mm": 16,
  "cluster_weight_g": null,
  "sun_exposure_hours": 8,
  "soil_moisture_percent": 45,
  "rainfall_mm": 0
}
```

Resposta **HTTP 200**, sem envelope adicional:

```json
{
  "quality_score": 3.21,
  "quality_category": "High"
}
```

Esse resultado é exemplo de contrato/fixture, não previsão real gerada nesta tarefa. O NestJS exige score numérico finito e categoria `Low`, `Medium`, `High` ou `Premium`, e retorna apenas os dois campos. Não impõe faixa de score não declarada no Python, não arredonda novamente e não traduz/recalcula a categoria.

Os limites existentes são aplicados no Python à **pontuação bruta**, antes do arredondamento de saída: até 1.5 → Low; até 2.5 → Medium; até 3.5 → High; acima de 3.5 → Premium. Por isso `quality_score: 1.5` junto de `quality_category: "Medium"` pode ser válido se a pontuação bruta tiver sido ligeiramente superior a 1.5. O frontend deve utilizar a categoria recebida, sem recriar a classificação sobre o score já arredondado.

### Configuração e comunicação

No ambiente do **NestJS**, configurar:

```dotenv
GRAPE_QUALITY_API_URL=""
GRAPE_QUALITY_API_KEY=""
GRAPE_QUALITY_API_TIMEOUT_MS=10000
```

O campo vazio é apenas marcador do `.env.example` e **não fornece URL padrão**. Substituí-lo pela base real informada pelo responsável da FastAPI, sem o sufixo `/predict/grape-quality`. Bases com prefixo de caminho são aceitas; o NestJS acrescenta esse sufixo após o prefixo. Não incluir credenciais, query string ou fragmento na URL. Aceita HTTP/HTTPS configurados; em comunicação pública usar HTTPS, e reservar HTTP para redes internas/ambiente local conforme a infraestrutura real.

URL ausente, vazia ou inválida, ou chave de serviço ausente/vazia, deixa esta operação indisponível (503), sem impedir o restante da API de iniciar. Timeout padrão de 10.000 ms, configurável como inteiro entre 1 e 120.000 ms. Configuração inválida também resulta em 503. O limite cobre a comunicação e a leitura do JSON. O backend cancela a requisição ao atingir o tempo, mas isso não garante cancelamento de processamento já iniciado no Python. No Render gratuito, configurar explicitamente `GRAPE_QUALITY_API_TIMEOUT_MS=120000`: o serviço pode dormir após 15 minutos e levar cerca de um minuto para iniciar ([documentação Render](https://render.com/docs/free)). Isso não garante resposta dentro do limite. O cold start do próprio NestJS ocorre antes desse timer; o timeout do consumidor deve considerar ambos, sem mudança do frontend nesta etapa.

Não segue redirecionamentos, não faz retries, não envia cookies/JWT do usuário, não grava entradas/resultados e não registra URL, payload ou erro bruto em logs deste módulo. Não usa cache ou previsão artificial para esconder falhas.

### Erros públicos

| HTTP NestJS | Condição |
| --- | --- |
| `400` | Campos ausentes, tipos/limites inválidos ou campos extras, antes de chamar Python |
| `401` | JWT ausente, inválido, expirado, conta inativa ou token revogado |
| `403` | Perfil não classificado/capacidade não autorizada |
| `422` | Serviço Python respondeu 400/422 de validação; mensagem `Dados rejeitados pelo serviço de qualidade da uva` |
| `502` | JSON/resposta inválida, score/categoria incompatíveis, redirect ou outro status inesperado; mensagem `Resposta inválida do serviço de qualidade da uva` |
| `503` | Configuração ausente/inválida, falha de rede ou Python respondeu 401/403/429/5xx; não atribui erro de autenticação do serviço ao usuário NestJS |
| `504` | Tempo excedido, inclusive na leitura do corpo; mensagem `Tempo limite do serviço de qualidade da uva excedido` |

Erros não incluem traceback, entrada rejeitada ou corpo bruto do Python. Não retornam `quality_score`/`quality_category` inventados. Autenticação e validação do usuário ocorrem antes da chamada externa.

### Autenticação entre serviços e limites

NestJS e FastAPI usam o mesmo segredo de servidor `GRAPE_QUALITY_API_KEY`, configurado separadamente nos dois serviços. O NestJS acrescenta `x-ml-api-key` exclusivamente na requisição para `/predict/grape-quality` da base configurada, sem reutilizar headers recebidos do frontend e sem seguir redirects. O segredo não integra URL, corpo, resposta, `/auth/me`, logs ou configuração do frontend. Usar valor aleatório longo em ASCII, sem espaços; não há chave padrão.

A FastAPI compara os bytes da chave por `secrets.compare_digest`, sem comparação simples de igualdade. Header ausente, inválido ou duplicado retorna HTTP 401 com mensagem genérica, sem executar o modelo. Chave de ambiente ausente, vazia ou composta somente por espaços bloqueia a inferência com HTTP 503. Esses 401/503 do Python são traduzidos para 503 no NestJS; não são falha de JWT do usuário. Uma chave válida de serviço não substitui o JWT nem as permissões do frontend. Chamada direta à FastAPI depende do segredo, cuja confidencialidade deve ser preservada; não há autenticação individual de usuário no Python.

`GET /healthz` da FastAPI não exige chave no header e retorna somente `{"status":"ok"}` quando a aplicação/modelo estão carregados e a chave está configurada; retorna 503 genérico se faltar a configuração. Não faz inferência, não revela versões, parâmetros, caminhos ou segredos, e pode ser usado como Health Check Path no Render. A raiz `/` existente foi preservada. A configuração de publicação e o comando Uvicorn estão em `backend/ml-service/README.md`; nenhum deploy foi realizado.

CORS continua sendo o do NestJS para as origens do frontend. Comunicação de servidor para servidor com FastAPI não depende de CORS; CORS também não substitui autenticação do serviço.

Modelo, arquivo joblib, dependências Python, entradas, saídas e limites de classificação foram preservados. A validação local Python executa o modelo real; os testes NestJS simulam essa fronteira. Não há persistência/auditoria de previsões ou validação agronômica real nesta etapa. Preços de mercado são consultados no PostgreSQL analytics, conforme a seção 25; não existe FastAPI para esse modelo.

Testes de DTO, serviço, autorização e HTTP usam respostas FastAPI e Prisma simulados, com JWT real nos testes HTTP. Cobrem os quatro perfis, COMUM/anônimo, tokens inválidos/revogados, campos opcionais/null, limites, configuração ausente, timeout de conexão/corpo, erros de validação, indisponibilidade, respostas incompatíveis e isolamento da chave de serviço. `validate_runtime.py` cobre autenticação e health check em loopback com o modelo real, preservando os testes de inferência e 17 entradas inválidas. Não acessam Aiven, FastAPI publicada ou qualquer serviço externo; não executam migrations ou seeds.

## 25. Mercado — preços analíticos e modelo preditivo

Implementação local de quatro consultas de leitura em `analytics` pela conexão Prisma existente. Fontes de contrato: PDF fornecido **Campo Vivo · Modelos preditivos: funcionamento e integração**, de 30/11/2026 (especialmente modelo 2, tabelas publicadas e limitações), [CONTRATO_PREDICOES.md](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/docs/CONTRATO_PREDICOES.md) e [DICIONARIO_DE_DADOS.md](https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform/blob/main/docs/DICIONARIO_DE_DADOS.md), consultados em 30/11/2026. A menção antiga a Postgres do Render no contrato de origem não redefine o destino: o contexto confirmado é PostgreSQL **Aiven**. Não houve consulta ao banco nesta implementação.

O modelo de mercado roda em lote no Databricks, que publica os resultados no schema `analytics`. Não existe FastAPI para esse modelo. O backend apenas consulta os resultados; não treina, recalcula previsões, transforma métricas ou chama Databricks, ComexStat ou PTAX nestas rotas.

### Rotas, autorização e separação de fontes

| Rota GET | Tabela de origem | Ordenação |
| --- | --- | --- |
| `/mercado/analytics/serie` | `analytics.mercado_serie` | cultura, praça, data |
| `/mercado/referencias` | `analytics.mercado_referencias` | cultura, praça, data |
| `/mercado/previsao` | `analytics.mercado_previsao` | cultura, praça, horizonte, data-alvo |
| `/mercado/modelo` | `analytics.mercado_modelo_metadados` | horizonte, modelo |

Todas exigem `Authorization: Bearer <JWT>` válido e perfil classificado `ADMIN`, `PROPRIETARIO`, `PRODUTOR` ou `AGRONOMO`. São consultas globais de mercado: não exigem vínculo com empresa/propriedade nem inferem isolamento por talhão. `COMUM` recebe 403. JWT ausente, inválido, expirado, revogado ou conta inativa recebe 401. A chave de pipeline não substitui JWT nestas rotas.

`GET /mercado/serie` continua sendo a série operacional persistida da seção 23, com o mesmo contrato, ComexStat, PTAX e cache existentes. Embora a documentação de origem sugira reutilizar esse caminho para analytics, a integração usa **`/mercado/analytics/serie`** para preservar os consumidores atuais. Não reúne, soma, converte ou grava preços analíticos nos registros operacionais `Valor_Mercado`. Não muda `GET /mercado/:id` nem os demais endpoints existentes.

### Filtros

Todos são opcionais; campos desconhecidos, valores vazios, listas/repetições e tipos inválidos são rejeitados com 400 antes do SQL.

| Parâmetro | Rotas | Semântica |
| --- | --- | --- |
| `cultura` | série, referências, previsão | Nome exato: `Manga`, `Uva`, `Goiaba`, `Melão`; sem conversão de IDs operacionais |
| `praca` | série, referências, previsão | Texto exato após remover espaços externos, até 200 caracteres; praça desconhecida retorna lista vazia |
| `destino` | série, referências, previsão | Alias de `praca`, compatível com o contrato de origem; se ambos forem enviados, devem coincidir |
| `data_inicio`, `data_fim` | série, referências, previsão | Datas válidas `YYYY-MM-DD`, limites inclusivos; início não pode ser posterior ao fim |
| `periodo` | somente série | `30d`, `90d`, `12m` = 30, 90, 365 dias; não são meses de calendário |
| `horizonte_dias` | previsão, modelo | Inteiro 7, 14 ou 30; omitido retorna os horizontes publicados suportados |

Praças documentadas: `Petrolina (PE)`, `CEAGESP (SP)`, `Roterdã (Países Baixos)`, `Filadélfia (EUA)` e `Londres (Reino Unido)`. Cultura e praça são textos analíticos, não chaves de cadastro do Prisma. Não filtra variedade.

Na série, o período usa `data > hoje_em_Brasília - N dias`. Sem período ou datas explícitas, aplica `90d`. Se houver pelo menos uma data explícita e nenhum período, usa somente as datas informadas. Período explícito junto de datas forma uma **interseção** de condições. O cálculo usa o calendário `America/Sao_Paulo` no PostgreSQL, independentemente do timezone da sessão.

Nas referências, as datas filtram `data` da referência publicada; não reconstroem snapshots históricos. Na previsão, filtram **`data_alvo`**, e não `data_base` ou a data de geração. A tabela de metadados não tem cultura, praça ou data de referência: aceita somente horizonte. `periodo` não é aceito nas outras três rotas.

### Formato e unidades comuns

Cada resposta 200 contém `origem`, `unidades` e `dados` (array). `origem` é metadado da integração, não uma coluna adicional presumida no banco. `dados` mantém os nomes das colunas selecionadas, sem campos logísticos. Não retorna agrupamentos ou cards da série operacional.

| Campos | Unidade/serialização |
| --- | --- |
| `preco_brl_kg`, `preco_atual`, `preco_previsto`, `preco_p05`, `preco_p95`, `minima_90d`, `maxima_90d`, `preco_previsto_30d` | Número, R$/kg (`BRL/kg`), inclusive praças internacionais; sem conversão cambial na API |
| `variacao_30d_pct`, `variacao_90d_pct`, `variacao_prevista_pct`, `mape`, `mape_ingenuo`, `mape_sazonal` | Número em porcentagem; `6.3` significa 6,3% |
| `mae_brl`, `mae_brl_ingenuo` | Erro absoluto médio em R$/kg |
| `acerto_direcao`, `cobertura_90` | Proporções de 0 a 1; `0.9` significa 90% |
| `horizonte_dias` | Dias, 7/14/30 |
| `n_treino`, `n_teste` | Contagens; BigInt seguro vira número, acima da precisão inteira JavaScript vira string decimal |
| `data`, `data_base`, `data_alvo` | Datas de calendário `YYYY-MM-DD`, sem conversão para horário local no frontend |
| `gerado_em`, `treinado_em` | Texto publicado preservado; se o driver retornar Date, serializado em ISO UTC; não presumir timezone local para texto sem offset |
| `modelo`, `modelo_run_id`, `mlflow_run_id` | Identificadores publicados; não são links ou métricas calculadas pela API |

`preco_previsto` é a mediana prevista; `preco_p05`–`preco_p95` representa o intervalo nominal de 90%. Exibir a faixa junto da previsão quando disponível. Não interpretar cobertura nominal como garantia sobre preços reais. As métricas são as publicadas pela validação temporal, descrita no dicionário como últimos 180 dias, e não avaliação calculada em tempo real.

Nulos, zeros e valores negativos de variação são preservados. A API não substitui ausência por zero, não recalcula variação com preço-base zero e não preenche limites de intervalo faltantes. Decimal é serializado como número, seguindo o padrão analítico agronômico; não promete precisão monetária decimal arbitrária. Não agrega semanalmente, interpola lacunas, arredonda valores ou calcula mínimo/máximo e variação adicionais sobre a série.

### Exemplos JSON

Os números e identificadores abaixo são **fixtures ilustrativas de contrato**, não consultas ao Aiven nem métricas atuais do modelo. O campo `aviso` é igual nas quatro rotas.

`GET /mercado/analytics/serie?cultura=Manga&praca=Petrolina%20(PE)&data_inicio=2026-11-01&data_fim=2026-11-30`

```json
{
  "origem": {
    "sistema": "Databricks",
    "tabela": "analytics.mercado_serie",
    "precos_simulados": true,
    "aviso": "Valores ilustrativos. Preços simulados, inclusive quando ancorados na forma mensal ComexStat/PTAX; não representam cotações diárias reais por praça."
  },
  "unidades": { "precos": "BRL/kg", "variacoes": "%", "proporcoes": "0–1" },
  "dados": [
    { "cultura": "Manga", "praca": "Petrolina (PE)", "data": "2026-11-30", "preco_brl_kg": 3.95, "origem_preco": "simulado" }
  ]
}
```

`GET /mercado/referencias?cultura=Manga&destino=Petrolina%20(PE)`

```json
{
  "origem": {
    "sistema": "Databricks",
    "tabela": "analytics.mercado_referencias",
    "precos_simulados": true,
    "aviso": "Valores ilustrativos. Preços simulados, inclusive quando ancorados na forma mensal ComexStat/PTAX; não representam cotações diárias reais por praça."
  },
  "unidades": { "precos": "BRL/kg", "variacoes": "%", "proporcoes": "0–1" },
  "dados": [
    {
      "cultura": "Manga", "praca": "Petrolina (PE)", "data": "2026-11-30",
      "preco_atual": 3.95, "variacao_30d_pct": 0, "variacao_90d_pct": null,
      "minima_90d": 3.2, "maxima_90d": 4.1, "preco_previsto_30d": 3.75,
      "origem_preco": "simulado"
    }
  ]
}
```

`GET /mercado/previsao?cultura=Manga&praca=Roterd%C3%A3%20(Pa%C3%ADses%20Baixos)&horizonte_dias=7`

```json
{
  "origem": {
    "sistema": "Databricks",
    "tabela": "analytics.mercado_previsao",
    "precos_simulados": true,
    "aviso": "Valores ilustrativos. Preços simulados, inclusive quando ancorados na forma mensal ComexStat/PTAX; não representam cotações diárias reais por praça."
  },
  "unidades": { "precos": "BRL/kg", "variacoes": "%", "proporcoes": "0–1" },
  "dados": [
    {
      "cultura": "Manga", "praca": "Roterdã (Países Baixos)", "horizonte_dias": 7,
      "data_base": "2026-11-30", "data_alvo": "2026-12-07",
      "preco_atual": 8, "preco_previsto": 7.2, "preco_p05": 6.8, "preco_p95": 7.9,
      "variacao_prevista_pct": -10, "modelo_run_id": "fixture-mercado",
      "gerado_em": "2026-11-30T08:47:00Z"
    }
  ]
}
```

`GET /mercado/modelo?horizonte_dias=30`

```json
{
  "origem": {
    "sistema": "Databricks",
    "tabela": "analytics.mercado_modelo_metadados",
    "precos_simulados": true,
    "aviso": "Valores ilustrativos. Preços simulados, inclusive quando ancorados na forma mensal ComexStat/PTAX; não representam cotações diárias reais por praça."
  },
  "unidades": { "precos": "BRL/kg", "variacoes": "%", "proporcoes": "0–1" },
  "dados": [
    {
      "modelo": "fixture-mercado", "horizonte_dias": 30,
      "mape": 6.3, "mape_ingenuo": 7.8, "mape_sazonal": 9.4,
      "mae_brl": 0.4, "mae_brl_ingenuo": null,
      "acerto_direcao": 0.7, "cobertura_90": 0.9,
      "n_treino": 1000, "n_teste": 100, "mlflow_run_id": "fixture-run",
      "treinado_em": "2026-11-30T08:37:00Z"
    }
  ]
}
```

### Origem simulada, disponibilidade e limites

Na série e nas referências, `origem_preco` é lido diretamente: `simulado` ou `simulado_ancorado_comexstat`. A segunda opção significa ancoragem na forma mensal de exportações reais, não preço diário observado por praça. Se a coluna estiver nula, seu valor permanece nulo. Previsões e metadados não possuem essa coluna: a API não a inventa nem deduz ancoragem por cultura/praça; usa o aviso explícito comum `origem.precos_simulados: true` para identificar a natureza dos dados. O frontend deve manter visível **“valores ilustrativos”**.

O PDF informa reprocessamento diário e publicação periódica dos resultados. A API mostra `data`, `data_base`, `data_alvo`, `gerado_em` e `treinado_em` quando existentes para permitir avaliar a referência temporal, mas não garante atualização pelo relógio nem confere a execução do pipeline. A série publicada contém aproximadamente 365 dias; datas fora da retenção não recuperam histórico adicional. Referências, previsões e metadados refletem a publicação disponível, sem armazenamento de versões nesta API.

Todas as consultas usam `$queryRaw` com valores parametrizados e colunas/tabelas fixas. Não há `SELECT *`. Frete, preço líquido, líquido previsto e flags de melhor líquido não são selecionados ou expostos, mesmo existindo na tabela de referências. Não cria recomendação de destino nem usa logística.

| Resposta | Condição |
| --- | --- |
| 200 com `dados: []` | Consulta executada com sucesso, sem linhas correspondentes; mantém metadados de origem/unidades |
| 400 | Filtros inválidos, desconhecidos ou conflitantes |
| 401/403 | Falha de autenticação/classificação conforme descrito acima |
| 503 | Tabela/schema/coluna ausente, publicação incompatível, falta de grants ou falha de conexão; mensagem `Dados analíticos de mercado indisponíveis no momento` |

Um 503 não retorna preços, métricas ou fallback ComexStat artificiais; não expõe SQL, credenciais ou detalhes do driver. Cada endpoint faz uma consulta independente: não há promessa de snapshot único entre as quatro respostas durante troca de publicação. Não há cache novo nem alteração do cache operacional. Não há paginação/truncamento automático: retorna as linhas correspondentes disponíveis nas tabelas publicadas.

Testes específicos usam Prisma simulado e JWT real nos contratos HTTP, sem chamadas externas. Incluem parametrização, horizontes, períodos, autorização global, precedência das rotas estáticas sobre `GET /mercado/:id`, serialização de nulos/zeros/datas/BigInt/Decimal e indisponibilidade sem fallback. Validação executada: `npm run build` aprovado; `npx --no-install vitest run src/mercado src/predicoes` com **267 testes aprovados em sete arquivos**, incluindo 57 testes novos e as regressões de mercado operacional, ComexStat, PTAX e cache. Lint dos arquivos deste recorte aprovado. Testes simulados não confirmam grants, tipos físicos, publicação atual ou deploy. Não houve acesso ao Aiven nem alteração de schema/migrations, importador, ferramenta de cadastros ou workflow.

### Acesso visitante de demonstração (preparação local)

Contrato completo, lista de consultas, escopo, limitação e erros em
[ACESSO-VISITANTE.md](ACESSO-VISITANTE.md). `POST /auth/visitante` retorna
`accessToken`, `user`, `expiresIn: 900`, `somenteLeitura: true` e
`propriedadesPermitidas: [3,4,5]`, sem credenciais de entrada. Desativado por padrão
com `VISITOR_ACCESS_ENABLED=false`; ainda não publicado. A interface deve usar
`user.visitante` e as permissões de `/auth/me`, sem ampliar o acesso de outros COMUM.
