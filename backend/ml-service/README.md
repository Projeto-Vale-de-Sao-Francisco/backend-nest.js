# Compatibilidade e validação local da qualidade da uva

O pipeline `models/qualidade_uva_pipeline.joblib` foi serializado com scikit-learn **1.6.1**. O ambiente anterior com 1.9.1 falhava na importação de `main.py`, ao procurar `_RemainderColsList`. O arquivo do modelo, classificação, entradas e saídas HTTP foram preservados. A autenticação de serviço e `/healthz` descritos abaixo foram adicionados posteriormente a `main.py`, sem alterar a inferência.

`requirements.txt` foi convertido de UTF-16 LE com BOM para UTF-8 sem BOM, normalizando as quebras de linha. A única alteração de versão é `scikit-learn==1.6.1`. As demais 28 versões foram mantidas; não há atualização ou redução especulativa de bibliotecas.

## Referências locais consultadas

Foram lidos, sem executar treinamento, os notebooks locais `SIVALE_Qualidade_Uva_01_Exploracao_e_Split.ipynb` e `SIVALE_Qualidade_Uva_02_Treinamento_e_Avaliacao.ipynb`, disponíveis em Downloads durante a validação. Não são dependências necessárias para servir a API.

O segundo notebook documenta o pipeline completo: `ColumnTransformer`, imputação por mediana, escalonamento, codificação de variedade e Ridge. Sua função de exportação registra `sklearn.__version__` nos metadados, mas os notebooks disponíveis não contêm lock completo ou versão Python de treinamento. A versão 1.6.1 foi confirmada no próprio artefato. A cópia do modelo em Downloads é idêntica à do projeto.

## Ambiente isolado

Foi criado `.venv-validation-sklearn161`, separado de `.venv`, que permanece intacto. O novo ambiente é ignorado pelo Git por regra local deste diretório. Ele não deve ser copiado entre máquinas; recrie-o usando o gerenciador de pacotes.

A partir da raiz do projeto, no PowerShell:

```powershell
python -m venv backend/ml-service/.venv-validation-sklearn161
backend/ml-service/.venv-validation-sklearn161/Scripts/python.exe -m pip install -r backend/ml-service/requirements.txt
backend/ml-service/.venv-validation-sklearn161/Scripts/python.exe -m pip check
backend/ml-service/.venv-validation-sklearn161/Scripts/python.exe -B backend/ml-service/validate_runtime.py
```

O ambiente de validação usa **Python 3.13.3 / Windows x64**. Foi disponibilizado wheel CPython 3.13 para scikit-learn 1.6.1, cujo requisito declarado é Python >=3.9. O conjunto completo preservado contém NumPy/SciPy que exigem Python >=3.12; não presumir que o mínimo do scikit-learn sozinho seja suficiente para instalar todo o arquivo. Outras versões Python e sistemas operacionais não foram validados nesta etapa.

## O que a validação faz

`validate_runtime.py` confere os hashes de `main.py` e do modelo, exige scikit-learn 1.6.1 e carrega a aplicação real, tratando aviso de incompatibilidade de versão do scikit-learn como erro. Inicia Uvicorn exclusivamente em `127.0.0.1`, em porta efêmera, com lifespan habilitado, e encerra o servidor ao terminar. Não publica serviços, acessa banco ou chama APIs externas.

Usa somente a biblioteca padrão para HTTP; não adiciona httpx/pytest às dependências de produção. Verifica resposta raiz, OpenAPI, os quatro campos obrigatórios, todos os opcionais, equivalência entre opcionais omitidos e nulos, formato de `quality_score`/`quality_category` e 17 entradas inválidas com HTTP 422. As respostas válidas são comparadas à inferência direta do pipeline carregado, sem mocks ou previsões fixas. A revisão de autenticação acrescenta `/healthz`, rejeição de chave ausente/inválida/duplicada antes do modelo, falha fechada sem configuração e uso de `compare_digest`. Uma chave efêmera fica somente no processo de teste, sem impressão ou arquivo; o ambiente anterior é restaurado ao final.

O exemplo básico é o do notebook: Syrah, pH 3.4, açúcar 20.5 °Brix e tamanho 18.5 mm. O exemplo completo acrescenta peso 150 g, 8 horas de sol, umidade 40% e chuva 10 mm. São entradas de teste, não amostras agronômicas validadas.

## Resultados efetivamente observados

Instalação concluída a partir das 29 dependências fixadas. `pip check` retornou `No broken requirements found`. O carregamento real ocorreu sem `InconsistentVersionWarning` ou erro de desserialização. Uvicorn iniciou com lifespan habilitado; `/` e `/openapi.json` responderam HTTP 200. Os cinco testes originais passaram e, após a revisão de autenticação, os dez testes passaram, incluindo os 17 casos inválidos dentro do teste parametrizado por subcasos. O servidor foi encerrado ao final.

| Entrada | HTTP | Resposta real |
| --- | --- | --- |
| Somente obrigatórios do exemplo | 200 | `{"quality_score": 2.58, "quality_category": "High"}` |
| Exemplo com todos os opcionais preenchidos | 200 | `{"quality_score": 2.45, "quality_category": "Medium"}` |
| Opcionais explicitamente nulos | 200 | `{"quality_score": 2.58, "quality_category": "High"}` |
| 17 entradas com ausências obrigatórias, tipos inválidos ou valores fora dos limites | 422 | `detail` com erros de validação, sem previsão |

Versões principais utilizadas, sem alterar as demais versões do arquivo:

| Componente | Versão |
| --- | --- |
| Python | 3.13.3 / Windows x64 |
| scikit-learn | 1.6.1 |
| NumPy | 2.5.4 |
| SciPy | 1.18.1 |
| pandas | 3.1.1 |
| joblib | 1.6.0 |
| FastAPI | 0.162.4 |
| Pydantic / pydantic_core | 2.14.3 / 2.50.4 |
| Starlette | 1.10.0 |
| Uvicorn | 0.54.0 |

Não foi necessário alterar essas bibliotecas para carregar e executar este artefato com Python 3.13.3. Compatibilidade declarada pelo resolvedor e os casos executados não substituem validação em outras plataformas ou uma avaliação completa do modelo.

Hash SHA-256 atual da API autenticada e hash preservado do modelo (o validador foi atualizado conscientemente para a nova revisão de `main.py`):

```text
main.py: EC38788F8AED4F2E33846BBE190680ADFDEEFDA88C0926C57638ADF7D69D76E0
qualidade_uva_pipeline.joblib: 2CE1B52DDB436511C6C53B394FD116520CBD9BEEBAF41A96F76EDE82F0824834
```

Essa validação verifica compatibilidade técnica, contrato local e autenticação. Não mede novamente qualidade preditiva, não retreina o pipeline, não valida dados reais de campo e não publica os serviços.

## Autenticação NestJS → FastAPI

Definir `GRAPE_QUALITY_API_KEY` como segredo no ambiente dos dois servidores, com o mesmo valor aleatório longo em ASCII e sem espaços. Não há chave padrão; `.env.example` contém somente um marcador vazio. A FastAPI lê o ambiente do processo, não carrega `.env` automaticamente. Nunca colocar esse segredo no frontend, URL, formulário, resposta ou logs.

`POST /predict/grape-quality` exige exatamente um header `x-ml-api-key`, comparado por `secrets.compare_digest` sobre bytes. Header ausente, errado, vazio ou duplicado retorna `401 {"detail":"Não autorizado"}` antes de `modelo.predict`. Configuração ausente, vazia ou só com espaços retorna `503 {"detail":"Serviço indisponível"}`. Os campos do corpo e o formato `quality_score`/`quality_category` permanecem iguais. Erros de validação dos campos com chave válida continuam HTTP 422.

O NestJS envia exclusivamente a própria chave configurada nesse header, com headers JSON e as features permitidas. Não encaminha JWT, cookies ou chave recebida do navegador, não segue redirecionamentos e não registra erros brutos da chamada. Ausência da chave no NestJS bloqueia somente essa operação com 503. Rejeição da chave pelo Python também aparece como 503 ao consumidor NestJS. JWT e capacidade global `ia:qualidade-uva` continuam obrigatórios na rota NestJS.

`GET /healthz` é público e não exige header: retorna somente `{"status":"ok"}` quando o modelo já foi carregado e a chave está configurada, ou 503 genérico sem configuração. Não executa inferência nem revela segredos, caminhos ou versões. A rota `/` foi preservada. Health check não comprova que as chaves dos dois serviços correspondem; essa correspondência precisa ser configurada pelo operador.

## Configuração futura no Render gratuito — sem deploy nesta etapa

FastAPI, Web Service Python com Root Directory `backend/ml-service`:

- Fixar `PYTHON_VERSION=3.13.3`, versão validada localmente em Windows; a instalação e o consumo de memória no Linux/Render ainda precisam ser validados.
- Build Command: `pip install -r requirements.txt`.
- Start Command: `uvicorn main:app --host 0.0.0.0 --port $PORT`.
- Health Check Path: `/healthz`.
- Secret Environment Variable: `GRAPE_QUALITY_API_KEY`, definida antes de publicar para o health check ficar pronto.
- Preservar `models/qualidade_uva_pipeline.joblib` e `scikit-learn==1.6.1`. Não instalar versões diferentes nem treinar no startup.

NestJS, nas variáveis de ambiente do servidor:

```dotenv
GRAPE_QUALITY_API_URL=""
GRAPE_QUALITY_API_KEY=""
GRAPE_QUALITY_API_TIMEOUT_MS=120000
```

Preencher a URL com a base HTTPS efetiva da FastAPI, sem `/predict/grape-quality`, sem chave na query e sem credenciais embutidas. Configurar o mesmo segredo nos dois serviços pelo painel seguro; os marcadores vazios acima não são credenciais utilizáveis. Não modificar JWT, CORS ou chaves de outros módulos. Não usar HTTP na comunicação pública. Ambos são Web Services públicos autenticados no aplicativo; essa configuração não pressupõe uma rede privada no plano gratuito.

O [plano gratuito do Render](https://render.com/docs/free) pode suspender o serviço após 15 minutos ociosos e levar cerca de um minuto para reativá-lo. O timeout existente do NestJS continua com padrão de 10.000 ms e intervalo permitido de 1 a 120.000 ms; configurar explicitamente 120.000 ms nesse ambiente, sem alterar o padrão em código. Ele cobre chamada e leitura do JSON, mas não o cold start do próprio NestJS nem garante que toda inicialização terminará a tempo. O consumidor pode precisar repetir uma tentativa após 503/504; não há retry automático ou previsão artificial. `/healthz` serve para monitoramento de prontidão e não elimina cold start.

Referências oficiais: [Health Checks](https://render.com/docs/health-checks) e [Python Version](https://render.com/docs/python-version). Nenhuma variável real do Render foi criada ou consultada, nenhum serviço foi publicado e nenhuma chave real foi gerada ou alterada nesta tarefa.
