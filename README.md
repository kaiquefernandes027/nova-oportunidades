# Nova Oportunidades

Portal comunitário de vagas, bicos e serviços em Nova Andradina, MS. Moradores podem encontrar oportunidades de trabalho, contratar profissionais da região e divulgar seus serviços. Contratantes podem publicar anúncios e acompanhar candidaturas.

## O que o portal oferece

| Perfil | Funcionalidades |
| --- | --- |
| Visitante | Consulta vagas, bicos e profissionais. Filtra por categoria e bairro e pesquisa sem distinção de acentos. |
| Trabalhador | Mantém um perfil, salva oportunidades, acompanha alertas de categoria e gerencia candidaturas. |
| Contratante | Publica vagas e bicos para revisão, acompanha candidatos e registra o resultado da contratação. |
| Prestador de serviços | Publica um perfil profissional com portfólio após revisão e responde a pedidos de orçamento. |
| Moderador | Revisa anúncios e perfis, trata denúncias e analisa recursos. |
| Administrador | Gerencia usuários, categorias e solicitações de privacidade. Consulta métricas e registros de auditoria. |

## Execute localmente

Você precisa de Git, Node.js 24 com npm e Docker com o plugin `docker compose`. O Docker inicia o PostgreSQL 18. A API e a interface rodam na sua máquina. O Vite usa WebAssembly SIMD para compilar o frontend. Se aparecer `Wasm SIMD unsupported`, execute o build em uma máquina com suporte a WebAssembly SIMD.

```bash
git clone https://github.com/kaiquefernandes027/nova-oportunidades.git
cd nova-oportunidades
cp .env.example .env
docker compose up -d --wait postgres
npm ci
npm run build
npm run db:deploy
npm run db:seed
npm run dev
```

No PowerShell, use `Copy-Item .env.example .env` no lugar de `cp .env.example .env`. Se já tiver um PostgreSQL, crie um banco exclusivo e ajuste `DATABASE_URL` no `.env`. O usuário que aplica as migrações precisa conseguir instalar a extensão `unaccent` se ela ainda não estiver disponível. O build gera o cliente Prisma e compila o script usado por `db:seed`.

| Serviço | Endereço padrão |
| --- | --- |
| Portal | [http://127.0.0.1:4184](http://127.0.0.1:4184) |
| Saúde da API | [http://127.0.0.1:4310/api/v1/health](http://127.0.0.1:4310/api/v1/health) |
| Swagger UI | [http://127.0.0.1:4310/api/docs](http://127.0.0.1:4310/api/docs) com `SWAGGER_ENABLED=true` |

### Contas de demonstração

Com `DEMO_MODE=true`, o comando `npm run db:seed` cria contas e anúncios fictícios. Todas as contas abaixo usam a senha de demonstração `NovaDemo2027!`.

| Perfil | E-mail |
| --- | --- |
| Trabalhador | `trabalhador@nova.example` |
| Contratante empresarial | `empresa@nova.example` |
| Prestador | `prestador@nova.example` |
| Moderador | `moderador@nova.example` |
| Administrador | `admin@nova.example` |

O ambiente local salva imagens em `.local/media`. Com `MAIL_MODE=local`, a interface exibe links de confirmação de e-mail e recuperação de senha.

## Arquitetura e código

```mermaid
flowchart LR
    U[Usuário] --> W[Portal React]
    W -->|REST /api/v1| A[API NestJS]
    A --> P[(PostgreSQL)]
    A --> R[Armazenamento local ou Cloudflare R2]
    A --> M[SMTP em produção]
```

O projeto é um monorepo com npm workspaces. O frontend usa React, Vite, TypeScript, Tailwind CSS e TanStack Query. O Vite encaminha `/api` durante o desenvolvimento. Em produção, o Nginx serve a aplicação e encaminha as chamadas à API no mesmo domínio.

| Caminho | Conteúdo |
| --- | --- |
| [`apps/web`](apps/web) | Interface React, rotas públicas, painéis e arquivos da PWA |
| [`apps/api`](apps/api) | API REST com NestJS e módulos de autenticação, catálogo, perfis, oportunidades, interações, moderação e mídia |
| [`apps/api/prisma`](apps/api/prisma) | Modelo relacional e migrações PostgreSQL, incluindo busca textual em português |
| [`tests`](tests) e [`scripts`](scripts) | Testes Playwright, executor de integração e utilitários de backup e restauração |
| [`ops`](ops) e [`.github/workflows`](.github/workflows) | Configuração do Nginx e fluxo de testes do GitHub Actions |

A API usa Argon2id para senhas, JWT com renovação rotativa para sessões e TOTP para operadores em produção. Alterações em conteúdo publicado voltam para revisão. A API confere as permissões do usuário antes de servir mídias e aplica consentimento e regras de divulgação aos contatos. Imagens JPG, PNG e WebP de até 5 MB são recodificadas para remover metadados. A PWA pode ser instalada pelo navegador e exibe uma página de aviso quando fica offline.

### Configuração

Copie [`.env.example`](.env.example) para `.env` e ajuste os grupos abaixo conforme o ambiente.

| Variáveis | Finalidade |
| --- | --- |
| `DATABASE_URL`, `DB_PASSWORD`, `DB_PORT` | Conexão PostgreSQL e parâmetros do contêiner local. Ao alterar a porta ou a senha local, atualize também a URL do banco. |
| `API_HOST`, `API_PORT`, `WEB_URL`, `WEB_ORIGIN` | Endereço da API, URL pública do portal e origens permitidas. Se alterar a porta da API em desenvolvimento, exporte `NOVA_API_PORT` com o mesmo valor para o Vite. |
| `JWT_SECRET`, `STAFF_MFA_KEYS` | Segredo de sessão com ao menos 32 caracteres e configuração do segundo fator dos operadores. |
| `DEMO_MODE`, `SWAGGER_ENABLED` | Dados e comportamento de demonstração e acesso à documentação da API. |
| `MAIL_MODE`, `MAIL_FROM`, `SMTP_*` | Modo de envio, remetente e conexão SMTP. |
| `STORAGE_DRIVER`, `MEDIA_DIRECTORY`, `R2_*` | Armazenamento local ou bucket privado no Cloudflare R2. |

## Testes

```bash
npm run generate
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

O Jest cobre regras de oportunidades e de autenticação de operadores. O Playwright exercita os fluxos de busca, cadastro, publicação, candidatura, denúncia, orçamento e autenticação com segundo fator usando PostgreSQL com migrações reais. Por padrão, o executor cria um banco descartável usando a conexão local de `DATABASE_URL`. Se o usuário do banco não puder criar bancos, configure `NOVA_TEST_DATABASE_URL` com uma instância ou banco exclusivo para testes. Para reaproveitar um Chrome já instalado, defina `PLAYWRIGHT_CHROME_PATH`. O fluxo [de integração contínua](.github/workflows/testes.yml) roda em pushes e pull requests.

## Implantação

O [`compose.prod.yaml`](compose.prod.yaml) define os serviços da API, do frontend e de operação. Disponibilize PostgreSQL e configure `.env` com `NODE_ENV=production`, `DEMO_MODE=false`, `MAIL_MODE=smtp`, `STORAGE_DRIVER=r2` e um `JWT_SECRET` exclusivo. Configure os dados do SMTP e do bucket R2 privado. Use HTTPS em `WEB_URL` e `WEB_ORIGIN`, coloque o proxy HTTPS à frente do Nginx e ajuste `TRUST_PROXY_HOPS` ao número real de proxies confiáveis.

1. Aplique as migrações com `docker compose -f compose.prod.yaml run --build --rm operations`.
2. Defina temporariamente `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` com senha de pelo menos 14 caracteres. Rode `docker compose -f compose.prod.yaml run --rm operations npm run db:seed` para cadastrar as categorias e os bairros iniciais e criar o administrador. Remova as variáveis de bootstrap após a operação.
3. Configure `STAFF_MFA_KEYS` como um objeto JSON que associa o e-mail de cada administrador ou moderador a uma chave Base32 exclusiva de 32 caracteres. Configure o autenticador com SHA-1, seis dígitos e período de 30 segundos e mantenha o relógio do servidor sincronizado.
4. Inicie a API e o frontend com `docker compose -f compose.prod.yaml up -d --build api web`. Confira a rota de saúde e teste a entrega de e-mails, o acesso às mídias e a entrada dos operadores com TOTP.

## Backup e restauração

Disponibilize `pg_dump` e `pg_restore` no `PATH` ou informe o diretório dos executáveis em `PG_BIN`. Grave o backup com `npm run db:backup -- caminho/arquivo.dump`. O arquivo usa o formato customizado do PostgreSQL.

Para testar uma recuperação, aponte `NOVA_RESTORE_DATABASE_URL` para um banco vazio e separado e execute `npm run db:restore -- caminho/arquivo.dump`. Verifique o acesso aos registros e a busca. O backup do PostgreSQL cobre os registros da aplicação. Os objetos do R2 precisam de cópia e restauração próprias para manter os vínculos com as imagens.
