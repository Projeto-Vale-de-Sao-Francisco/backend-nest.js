# Acesso visitante de demonstração

Implementação local, ainda não publicada. Nenhuma migration ou alteração de conta.
`VISITOR_ACCESS_ENABLED=false` (ou ausente) desativa emissão e utilização dos JWTs.
`true` somente após validação e autorização de publicação/configuração.

## Contrato exato para o frontend

`POST /auth/visitante` — público, HTTPS, sem Authorization, cookies, e-mail ou senha.
Corpo ausente ou `{}`; outros campos recebem 400. Escopo e identidade não são aceitos
como parâmetros.

Resposta 200, com `Cache-Control: no-store`:

```json
{
  "accessToken": "<JWT temporário>",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "user": {
    "id": 4,
    "nome": "Visitante SIVALE",
    "email": "teste.e7a.comum.20261012.r1@example.com",
    "tipo": "COMUM",
    "visitante": true
  },
  "somenteLeitura": true,
  "propriedadesPermitidas": [3, 4, 5]
}
```

JWT HS256, audiência `sivale:visitor`, duração fixa de 900 segundos, sub=4,
visitante=true. Emissão revalida a conta de teste por ID, e-mail, perfil COMUM e
status ATIVO, sem selecionar senha/hash. Cada autenticação confere a versão do token
e o status/perfil atual no banco. Inativação, reclassificação ou revogação invalidam
o acesso. Um login normal da conta 4 não recebe privilégios visitantes.

Enviar `Authorization: Bearer <accessToken>` nas consultas. `GET /auth/me` retorna
visitante=true, somenteLeitura=true, acessoGlobal=false, propriedades existentes
3,4,5 com papel calculado VISITANTE e permissões de consulta; sem vínculos persistidos.
O nome apresentado é Visitante SIVALE, preservando o nome cadastral da conta de teste.

Exemplo:

```js
const r = await fetch(`${API_URL}/auth/visitante`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}'
});
if (!r.ok) throw new Error(`Acesso visitante indisponível (${r.status})`);
const { accessToken, user, expiresIn } = await r.json();
// Guardar preferencialmente em memória; nunca registrar token ou resposta completa.
// Usar user.visitante e as permissões de /auth/me para a interface de consulta.
```

Usar accessToken/user/tipo, não token/usuario/perfil. Não ampliar acesso de outros
COMUM. Ocultar cadastro, edição, administração, equipe, alertas e IoT. 403 significa
falta de permissão; 401 exige descartar o token. Renovar repetindo a emissão sem
Authorization. Sair descartando o token localmente: POST /auth/logout é bloqueado
para não revogar as sessões de todos os visitantes. Não há refresh token ou senha
compartilhada no frontend.

## Lista explícita de consultas

Somente GET, com filtros e contratos existentes:

- /auth/me
- /propriedades e /propriedades/:id
- /lotes e /lotes/:id (incluindo códigos, áreas e polígonos para mapas)
- /devices e /devices/:id
- /dashboard/resumo, /dashboard/indicadores, /dashboard/historico
- /readings, /readings/latest, /readings/historico
- /predicoes/janelas, /predicoes/talhoes, /predicoes/risco,
  /predicoes/vigor/:talhaoCodigo, /predicoes/modelo, /predicoes/fatores
- /culturas e /culturas/:id, associadas aos plantios das propriedades autorizadas
- /mercado/analytics/serie, /mercado/referencias, /mercado/previsao, /mercado/modelo

Escopo operacional aplicado no banco antes de paginação/agregação; parâmetros não
ampliam as propriedades 3,4,5. Códigos analíticos resolvidos pelos talhões autorizados.
Metadados dos modelos e mercado analítico são publicações globais sem relação por
propriedade; não concedem acesso a outras propriedades. Origem simulada dos preços
continua identificada pelo contrato existente.

Outras rotas/métodos são negados ao JWT visitante, inclusive rotas futuras, GETs
mutantes do ThingSpeak, alertas, equipe, usuários, empresas, ComexStat operacional,
atualização de mercado e POST de inferência de uva. Dashboard pode apresentar
contagens de alertas dentro do escopo, sem permitir tratamento. CORS preservado.

## Erros e limitação

- 400: corpo com parâmetros/credenciais.
- 401: JWT inválido, expirado, revogado ou identidade incompatível.
- 403: rota/método/recurso não autorizado. Alguns serviços usam 404 para não revelar
  existência; filtros externos podem resultar em lista vazia.
- 429: limite de emissão, Retry-After: 60.
- 503: visitante desativado ou conta indisponível. Falhas Prisma mantêm tratamento
  normal, sem token artificial substituto.

Limite de 10 tentativas/minuto por peer TCP e 30/minuto por processo, estado limitado
em memória. Não confia em X-Forwarded-For. Com Caddy sem trust proxy, clientes
compartilham o limite do proxy. Reinício zera os contadores. Para múltiplas réplicas,
seria necessária limitação compartilhada; não foi criada infraestrutura adicional.

## Validação e publicação futura

Testes com JWT real e Prisma sintético, sem conexão ao Aiven ou serviços externos.
A implantação e habilitação dependem de autorização posterior. Nenhuma alteração
em schema, migrations, workflow ou credenciais. Revisar diff e testar com o frontend
definitivo antes de publicar. A redefinição de senhas é operação separada, via endpoint
ADMIN existente, com entrada oculta e verificação de IDs/perfis/vínculos.
