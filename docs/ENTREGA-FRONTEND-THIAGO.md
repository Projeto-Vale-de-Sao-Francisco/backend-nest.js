# Entrega do backend SIVALE para Thiago

## APIs e configuração do frontend

- AWS: https://54-145-88-217.sslip.io
- Render: https://chico-talhao-backend.onrender.com
- FastAPI é uma integração interna do backend; o frontend não deve chamá-la diretamente.

Configurar antes do build do frontend:

```dotenv
VITE_API_URL=https://54-145-88-217.sslip.io
VITE_USE_MOCK=false
```

Para selecionar Render, trocar apenas VITE_API_URL pela URL acima e reconstruir a
aplicação. As URLs não possuem sufixo /api. Não alternar ambientes durante uma sessão:
os JWTs devem ser obtidos no mesmo backend em que serão utilizados.
Nenhuma senha, chave técnica, DATABASE_URL ou GRAPE_QUALITY_API_KEY pertence ao Vite.
Origens previstas no CORS:
https://black-rock-025e44310.8.azurestaticapps.net e
https://sivale-frontend-react.vercel.app. Outra origem exige autorização/configuração.

## Autenticação

POST /auth/login, Content-Type: application/json:

```json
{"email":"<e-mail da conta>","senha":"<senha fornecida por canal privado>"}
```

200 retorna `accessToken` e `user` com `id`, `nome`, `email`, `tipo`.
Usar Authorization: Bearer <accessToken> nas consultas e GET /auth/me para obter
propriedades e permissões. Não procurar token/usuario/perfil, nomes incompatíveis
com o contrato atual. Distinguir 401 (credencial/sessão inválida), 403 (permissão),
429 (limitação) e timeout/rede. Não transformar toda falha em sessão expirada.

Contas preservadas; senhas entregues separadamente, sem registro neste documento:

| ID | E-mail | Perfil | Propriedades |
|---|---|---|---|
| 1 | admin@example.com | ADMIN | Global |
| 8 | proprietario.demo@example.com | PROPRIETARIO | 3,4,5 |
| 9 | produtor.demo@example.com | PRODUTOR | 3 |
| 12 | agronomo.demo@example.com | AGRONOMO | 3,4 |

Perfis e vínculos devem orientar a interface, sem ampliar o acesso a partir de rótulos
visuais. O backend aplica autorização; esconder botões não substitui essa proteção.

## Visitante sem senha

POST /auth/visitante, sem Authorization, corpo ausente ou {}. Resposta 200:
accessToken, tokenType=Bearer, expiresIn=900, user.visitante=true,
user.tipo=COMUM, somenteLeitura=true, propriedadesPermitidas=[3,4,5].
O backend preserva a conta de teste ID 4; não modifica os demais COMUM.
Contrato completo: [ACESSO-VISITANTE.md](ACESSO-VISITANTE.md).

Guardar token preferencialmente em memória; nunca registrar a resposta completa.
Ao sair do visitante, descartar o token localmente, sem POST /auth/logout.
Renovar por nova chamada pública, sem Authorization. Antes de trocar para um login
normal, remover o token visitante do cliente HTTP. Ocultar ações de alteração,
administração, equipe, alertas e IoT. Não enviar senha compartilhada no frontend.

## Dados e integrações

- Propriedades: 3 Santa Helena; 4 Boa Vista; 5 Três Irmãos.
- 18 talhões demonstrativos, com códigos, áreas em hectares e polígonos.
- 36 sensores; histórico real de demonstração preservado, sem gerar novas amostras.
- Dashboard: /dashboard/resumo, /dashboard/indicadores, /dashboard/historico.
- Mapas: /propriedades e /lotes; monitoramento: /devices e /readings/latest.
- Histórico paginado: /readings/historico.
- Predições: /predicoes/talhoes, /janelas, /risco, /vigor/:talhaoCodigo,
  /modelo e /fatores, com prefixo /predicoes em todas as rotas.
- Mercado analítico: /mercado/analytics/serie, /referencias, /previsao e /modelo,
  com prefixo /mercado; preços simulados explicitamente identificados. Datas de
  calendário em YYYY-MM-DD; preservar zeros e nulos.
- Qualidade da uva: POST /ia/qualidade-uva, perfis classificados; formulário de
  inferência não é permitido ao visitante. Cold start pode demandar até 120 segundos.
  Resposta quality_score numérico e quality_category textual.
- IoT: sensor SN-101/ID 3, talhão T-01/ID 6, propriedade 3; canal 3595999.
  Visitante não recebe acesso às rotas ThingSpeak. Não enviar dados automaticamente
  ao abrir telas; /thingspeak/enviar e /thingspeak/salvar têm efeitos de escrita.

## Publicação e conferência do frontend

1. Aplicar os contratos acima, construir com VITE_USE_MOCK=false e a API escolhida.
2. Configurar timeout adequado por operação. Evitar polling sobreposto: aguardar uma
   chamada finalizar antes da próxima e interromper consultas ao sair da sessão.
3. Publicar na origem Azure ou Vercel já prevista.
4. Testar entrada visitante, três propriedades, mapas, indicadores, monitoramento,
   predições, culturas e mercado. Confirmar ausência de ações de edição.
5. Testar os quatro perfis com suas credenciais privadas e respeitar os vínculos.
6. Validar 401 sem token e 403 para operações proibidas, sem executar escritas válidas.
7. Não incluir senhas, tokens ou chaves em logs, prints, Vite ou GitHub.

Certificados HTTPS e conexão PostgreSQL TLS são tratados pelo backend.
Nenhuma integração direta do navegador com Aiven, Data Platform ou FastAPI é necessária.
