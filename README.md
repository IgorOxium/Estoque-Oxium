# OXIUM Estoque

Aplicativo em português do Brasil para a Central OXIUM e os PDVs parceiros, com Next.js 16, TypeScript e Supabase Auth + PostgreSQL.

## Estado da entrega

O código inclui login, perfis e vínculos, catálogo e lotes, inventário, transferências, vendas/ocorrências e painéis. A migration `202612110005_security_consistency.sql` corrige permissões das funções, isolamento da abertura, associação SKU/lote, idempotência, revisão do saldo e compensações.

**As alterações desta entrega são locais. Nenhuma migration, seed ou configuração foi enviada ao Supabase remoto.** Os arquivos 001–004 foram preservados; a correção é aplicada pela migration 005. A migration `202612110006_api_table_grants.sql` declara os privilégios necessários para a Data API, sem depender dos defaults do projeto. O aplicativo atualizado depende das seis migrations no ambiente em que for executado.

A homologação com Supabase Auth, Data API, convites por e-mail e navegador ainda precisa ser realizada antes do piloto real. Os testes automatizados locais não substituem essa homologação.

## Dependências e execução

Requisitos: Node.js 24 LTS, npm e, para a stack completa do Supabase local, Docker compatível em execução. Os testes de PostgreSQL embarcado não exigem Docker e devem rodar com um usuário comum do sistema.

```powershell
npm ci
Copy-Item .env.example .env.local
```

Não sobrescreva um `.env.local` já preenchido. Configure nele:

- `NEXT_PUBLIC_SUPABASE_URL`: URL da stack local ou do projeto de homologação.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: chave pública desse mesmo ambiente; aceita a publishable key (`sb_publishable_...`).
- `SUPABASE_SERVICE_ROLE_KEY`: chave privilegiada do mesmo ambiente, apenas no servidor; o nome da variável também aceita a Secret key moderna (`sb_secret_...`), equivalente à `service_role` legada para operações administrativas.
- `NEXT_PUBLIC_APP_URL`: `http://localhost:3000` no desenvolvimento.

Não coloque chaves no README, Git ou variáveis `NEXT_PUBLIC_` adicionais. O `.env.local` está ignorado no Git.

### Certificados no Windows

Se o npm apresentar erro de cadeia de certificados e a autoridade certificadora já for confiável no Windows, use nesta sessão do PowerShell:

```powershell
$env:NODE_OPTIONS = (($env:NODE_OPTIONS + " --use-system-ca").Trim())
```

Essa opção é suportada pelo Node instalado, preserva outras opções existentes e mantém a validação TLS. Não é uma configuração do banco nem resolve, por si só, a autenticação da CLI.

## Supabase local

Os exemplos fixam a CLI em **3.4.0** para manter os comandos reproduzíveis. Nesta versão, comandos de banco sem `--remote` usam a stack local; `project_id` no `config.toml` não comprova vínculo com um projeto hospedado.

```powershell
npx supabase@3.4.0 start
npx supabase@3.4.0 status
```

Use as credenciais mostradas pelo `status` para preencher o `.env.local`. Na primeira inicialização de uma stack nova, as migrations e o seed local são aplicados. O cadastro público está desabilitado no `config.toml` local.

Para reconstruir **apenas uma stack local descartável**, apagando seus dados e reaplicando migrations/seed:

```powershell
npx supabase@3.4.0 db reset
```

Não acrescente `--remote` ao reset de desenvolvimento.

Depois de criar o administrador e seus vínculos:

```powershell
npm run dev
```

A aplicação estará em `http://localhost:3000`. A administração registra saídas manuais e pedidos online em **Operações da Central**; o parceiro utiliza **Vendas e Ocorrências** no próprio PDV.

## Preparação futura do Supabase de homologação

**Os comandos desta seção são instruções para uma etapa futura. Eles não foram executados nesta correção.** Confirme no painel qual projeto é de homologação e se o banco já contém tabelas ou dados. O identificador que constava anteriormente no projeto não é prova de que esse ambiente seja descartável ou de homologação.

Autentique e vincule a pasta ao projeto correto:

```powershell
npx supabase@3.4.0 login
npx supabase@3.4.0 link --project-ref <PROJECT_REF_DE_HOMOLOGACAO>
```

Confira o histórico e visualize as migrations pendentes, sem aplicá-las:

```powershell
npx supabase@3.4.0 migration list --remote
npx supabase@3.4.0 db push --dry-run --remote
```

O `--dry-run` não executa as migrations; ele não substitui testes das operações. Se o banco já tiver sido montado pelo SQL Editor, concilie o esquema e seu histórico antes do push. Não use `--include-all`, `migration repair` ou reset remoto para contornar divergências sem investigar.

Somente depois da revisão e autorização para envio, a aplicação efetiva será:

```powershell
npx supabase@3.4.0 db push --remote
```

No terminal interativo, confira o destino e confirme o plano apresentado pela CLI. Não use `--yes` em scripts ou agentes sem autorização para aplicar. Um `db push` sem `--remote` na CLI v3 não prepara o banco hospedado.

As migrations versionadas são:

1. `202612110001_schema.sql`
2. `202612110002_rls.sql`
3. `202612110003_rpcs_inventory.sql`
4. `202612110004_rpcs_transfers.sql`
5. `202612110005_security_consistency.sql`
6. `202612110006_api_table_grants.sql`

A migration 005 rejeita dados existentes cujo lote pertença a outro SKU ou que tenham compensações duplicadas. Se isso ocorrer, investigue e reconcilie os registros; não remova a restrição para forçar a aplicação.

Aplicar SQL de schema pelo painel não atualiza automaticamente o histórico da CLI. Prefira a aplicação das migrations pela CLI. O seed de homologação é separado do schema.

### Erro `relation "public.lots" does not exist`

A tabela `public.lots` é criada pela migration **001_schema**. A **005_security_consistency** é uma correção incremental e depende das migrations **001, 002, 003 e 004**, aplicadas nessa ordem e no mesmo banco. O `seed.sql` também pressupõe um schema pronto.

Esse erro pode indicar banco novo, migration inicial interrompida ou projeto diferente do esperado. Ele não deve ser corrigido criando apenas uma tabela `lots` avulsa ou ignorando o erro com `IF EXISTS`: as outras tabelas, relações e funções também são necessárias.

No SQL Editor, esta consulta apenas verifica a estrutura existente:

```sql
SELECT tablename
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

- Em uma instalação nova confirmada, a sequência é **001 → 002 → 003 → 004 → 005 → 006**, e só depois o seed opcional. A CLI aplica essa sequência pelos arquivos e registra o histórico.
- Se já houver tabelas ou dados, não repita a 001 inteira: confira qual etapa falhou e concilie o histórico antes de continuar.
- Executar a 005 isoladamente não instala o OXIUM do zero. Ela agora verifica os pré-requisitos antes de modificar o schema e informa o que está ausente.
- Não aplique o seed ou crie o perfil administrativo enquanto as migrations não tiverem concluído. SQL aplicado manualmente continua exigindo conciliação do histórico antes de usar a CLI.

### Erro `permission denied for table profiles` (42501)

Ter RLS e suas políticas configuradas não concede, por si só, o privilégio de consultar uma tabela pela Data API. As migrations precisam declarar esses privilégios explicitamente. A migration **006_api_table_grants** resolve essa etapa e é necessária mesmo se os cinco primeiros SQLs concluíram com sucesso.

Se as migrations 001–005 já foram aplicadas pelo SQL Editor, aplique **somente a 006** nesse mesmo projeto. Não repita as anteriores. Esta entrega não a aplica automaticamente no remoto.

A 006 permite consultas autenticadas sujeitas à RLS e edição administrativa de cadastros. A chave de servidor ganha acesso apenas a `profiles` e `user_locations`, para provisionar usuários. O acesso anônimo e a escrita direta de saldos, remessas e auditoria permanecem bloqueados. A migration exige RLS habilitada antes de conceder os privilégios.

Os testes locais agora dependem exclusivamente dos grants das migrations; o bootstrap de testes não concede mais permissões de tabela por fora delas.

### Dados fictícios

O `supabase/seed.sql` cria Central, dois PDVs fictícios, os SKUs `OX-NEX` (Nexus Limão) e `OX-FRV` (Frutas Vermelhas), custos e lotes de exemplo. Ele **não cria usuários nem saldos oficiais**. Quantidades de abertura só entram no estoque após contagem e aprovação.

Na homologação vazia, depois de revisar o ambiente e autorizar o envio, o seed pode ser aplicado pelo SQL Editor ou incluído explicitamente:

```powershell
npx supabase@3.4.0 db push --include-seed --remote
```

Não execute o seed em produção. Não o repita como forma de corrigir dados.

## Primeiro administrador, parceiros e Auth

No Studio local ou painel do projeto de homologação:

1. Em **Authentication → Users**, crie a conta individual do administrador.
2. Associe o UID ao perfil abaixo, substituindo os campos de exemplo:

```sql
INSERT INTO public.profiles (id, email, full_name, role, active)
VALUES ('<UID-DO-ADMIN>', '<EMAIL-DO-ADMIN>', 'Administração OXIUM', 'admin', true);
```

3. Entre no aplicativo e use **Usuários e Vínculos** para criar/convidar os responsáveis e vinculá-los aos PDVs. Para o teste local, a criação com senha provisória evita dependência de entrega de e-mail.
4. No Supabase hospedado, confira separadamente que o cadastro público está desabilitado, que a Site URL e os redirects autorizados correspondem ao aplicativo e que o serviço de e-mail foi configurado. O `config.toml` local não altera essas opções no projeto remoto.
5. Homologue o convite completo, retorno ao app, acesso posterior e encerramento da sessão. Use contas A/B em PDVs diferentes e uma conta sem vínculo. Não reutilize contas entre parceiros.

## Operações e correções

- A proposta/aceite não reserva saldo. O despacho revalida o estoque e credita somente o trânsito daquela remessa.
- Revisar uma proposta antes do despacho preserva a versão anterior e exige novo aceite no destino. Rascunhos podem ser salvos na tela administrativa.
- O recebimento informa quantidades por linha e pode ocorrer em etapas, inclusive na remessa reversa. Lote vencido em trânsito chega bloqueado.
- Estornos comuns são compensatórios e só podem compensar cada movimento uma vez. Movimentos de remessa não permitem compensação direta: regularize sua pendência no fluxo de transferências, preservando o trânsito e a posição física.
- Reenvios conservam a chave da operação no armazenamento da sessão até a confirmação do sucesso. Mesma chave/dados retorna a resposta anterior; dados diferentes com a mesma chave são rejeitados. O banco serializa operações simultâneas por chave.
- A abertura é acompanhada por SKU e local. Um SKU sem contagem fica pendente, mesmo se outro SKU do mesmo local já estiver aprovado. Zero só é confirmado por registro aprovado. Quantidades já confirmadas continuam visíveis com aviso de cobertura parcial.
- Se qualquer alteração do saldo ocorrer após uma contagem, inclusive sair e voltar à mesma quantidade, o ajuste exige nova conferência.

## Testes e verificações

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

- `tests/db.integration.test.ts`: cenário principal de estoque e RLS em PGlite, com `auth.uid()` simulado.
- `tests/api-grants.test.ts`: grants explícitos da Data API, provisionamento com chave de servidor e preservação da RLS.
- `tests/security.regression.test.ts`: restrições das funções internas, isolamento entre PDVs, SKU/lote, compensação, reenvios, revisão e recebimento reverso bloqueado.
- `tests/ui.render.test.tsx`: renderização das telas para zero confirmado, inventário pendente, recebimento reverso e operações da Central.
- `tests/mutations.test.ts`: chave persistida após perda de resposta, duplo clique, separação entre contas e cobertura de inventário.
- `tests/postgres.concurrency.test.ts`: PostgreSQL 15 nativo descartável, conexões independentes e sobreposição forçada para duas vendas da última unidade, repetição simultânea da mesma chave e dois recebimentos disputando uma pendência.

O PostgreSQL de teste usa uma porta temporária em `127.0.0.1` e um diretório isolado em `.test-postgres/`; o processo é encerrado e seus dados são removidos ao final. Essa suíte não lê `.env.local`, não aceita URL externa e não se conecta ao Supabase remoto. A dependência é somente de desenvolvimento.

Ainda precisam ser conferidos na stack completa de homologação: chamadas à Data API com IDs de outro PDV, permissões/convites do Auth, configuração de redirects, respostas de rede perdidas e navegação desktop/mobile. PGlite e PostgreSQL nativo não exercitam o gateway HTTP do Supabase.

## Backup e restauração

Antes de operar com estoque real, defina e teste a recuperação do ambiente adotado.

- No Supabase hospedado, confira no plano contratado a disponibilidade/retenção dos backups e, quando aplicável, recuperação por ponto no tempo. Teste a restauração em um destino separado.
- Um `pg_dump --schema=public` isolado não é backup completo do Supabase: os perfis dependem dos usuários em `auth.users`. Inclua Auth e demais componentes exigidos pelo procedimento oficial do ambiente. Arquivos de Storage exigem sua própria cópia.
- Para um backup lógico complementar das tabelas da aplicação, use a conexão adequada ao ambiente no PowerShell:

```powershell
$env:DATABASE_URL = '<CONEXAO_POSTGRES_DO_AMBIENTE>'
$backupName = 'oxium_public_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump'
pg_dump --dbname="$env:DATABASE_URL" --schema=public --format=custom --file="$backupName"
```

Esse dump complementar só deve ser restaurado em uma instância preparada, com os usuários Auth correspondentes. Antes de qualquer restauração, confira o destino e o procedimento; não use `pg_restore --clean` no banco em uso como teste de recuperação.

## GitHub e publicação futura

A pasta contém regras para ignorar segredos, artefatos de build, estado da CLI e bancos de teste. Confira `git status` e `git check-ignore .env.local` antes de adicionar arquivos. Inicialize o Git local se necessário; publicação, commit e envio ao GitHub são etapas separadas.

Depois de homologar, conecte o repositório à Vercel, configure as quatro variáveis do ambiente e as URLs do Supabase Auth. Nenhum deploy ou publicação é realizado pelos comandos de teste/build deste projeto.

## Roteiro do piloto

1. Contar fisicamente a Central e o primeiro PDV, por SKU/lote; registrar ausências como zero explícito e mercadorias sem identificação como pendentes.
2. Conferir e aprovar as aberturas, revisando a cobertura de todos os SKUs em ambos os locais.
3. Enviar a primeira proposta, obter aceite do parceiro e despachar quando a mercadoria sair fisicamente.
4. Confirmar apenas o que chegou; tratar diferenças, retornos e perdas na remessa correspondente.
5. Registrar venda no PDV e toda saída da Central, inclusive pedidos online, sem duplicar lançamentos.
6. Conferir o cenário 100 → despacho de 20 → recebimento de 18 → retorno de 2 → venda de 3, terminando com Central 82, PDV 15 e físico 97.
7. Após validar o piloto, cadastrar e treinar os demais parceiros. Registrar movimentações na hora, realizar fechamento diário, conferência semanal e inventário mensal.

Omie, Nuvemshop, baixa automática de pedidos, PDFs, notificações externas e importação CSV permanecem na fase seguinte.

## Referências

- [Privilégios explícitos da Data API](https://supabase.com/docs/guides/api/securing-your-api)
- [Chaves públicas, secretas e legadas](https://supabase.com/docs/guides/getting-started/api-keys)

- [Migração para Supabase CLI v3](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)
- [Comandos da CLI](https://supabase.com/docs/reference/cli/introduction)
- [Fluxo de desenvolvimento local](https://supabase.com/docs/guides/local-development/cli-workflows)
- [Certificados do sistema no Node.js](https://nodejs.org/api/cli.html#--use-system-ca)
