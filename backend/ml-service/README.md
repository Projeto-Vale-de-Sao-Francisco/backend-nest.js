# Compatibilidade e validação local da qualidade da uva

O pipeline `models/qualidade_uva_pipeline.joblib` foi serializado com scikit-learn **1.6.1**. O ambiente anterior com 1.9.1 falhava na importação de `main.py`, ao procurar `_RemainderColsList`. O arquivo do modelo, `main.py`, classificação e contrato HTTP foram preservados.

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

Usa somente a biblioteca padrão para HTTP; não adiciona httpx/pytest às dependências de produção. Verifica resposta raiz, OpenAPI, os quatro campos obrigatórios, todos os opcionais, equivalência entre opcionais omitidos e nulos, formato de `quality_score`/`quality_category` e 17 entradas inválidas com HTTP 422. As respostas válidas são comparadas à inferência direta do pipeline carregado, sem mocks ou previsões fixas.

O exemplo básico é o do notebook: Syrah, pH 3.4, açúcar 20.5 °Brix e tamanho 18.5 mm. O exemplo completo acrescenta peso 150 g, 8 horas de sol, umidade 40% e chuva 10 mm. São entradas de teste, não amostras agronômicas validadas.

## Resultados efetivamente observados

Instalação concluída a partir das 29 dependências fixadas. `pip check` retornou `No broken requirements found`. O carregamento real ocorreu sem `InconsistentVersionWarning` ou erro de desserialização. Uvicorn iniciou com lifespan habilitado; `/` e `/openapi.json` responderam HTTP 200. Os cinco testes passaram, incluindo 17 casos inválidos dentro do teste parametrizado por subcasos. O servidor foi encerrado ao final.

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

Hashes SHA-256 preservados:

```text
main.py: D2E7597872716D80A85F325BD6678D42B7ADFF10B257F4ADAD1D7EA2FFBE3F4B
qualidade_uva_pipeline.joblib: 2CE1B52DDB436511C6C53B394FD116520CBD9BEEBAF41A96F76EDE82F0824834
```

Essa validação verifica compatibilidade técnica e contrato local. Não mede novamente qualidade preditiva, não retreina o pipeline, não valida dados reais de campo e não configura implantação ou autenticação entre serviços.
