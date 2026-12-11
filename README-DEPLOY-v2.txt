============================================================
CONECTA — COMO PUBLICAR E PEGAR O LINK (VERSÃO 2 — CORRIGIDA)
Pacote pronto para deploy — 11 de dezembro de 2026
============================================================

LEIA ISTO PRIMEIRO — O ERRO MAIS COMUM
---------------------------------------
Os arquivos deste zip precisam ir para a RAIZ do repositório
no GitHub, NÃO dentro de uma pasta.

ERRADO: o repositório mostra uma pasta chamada "conecta-deploy"
        (ou "conecta-deploy-v2") e os arquivos dentro dela.
CERTO:  ao abrir o repositório no GitHub você vê direto os
        arquivos: package.json, bun.lock, nixpacks.toml, server/,
        client-dist/, drizzle/...

Se você descompactou o zip e arrastou a PASTA inteira para o
GitHub, está errado — arraste o CONTEÚDO da pasta (os arquivos
e pastas de dentro dela), não a pasta.

Se o repositório já está com a pasta dentro, dá para consertar
de dois jeitos (sem apagar nada):
  a) No GitHub, apague a pasta e envie os arquivos de novo, desta
     vez o conteúdo, não a pasta; OU
  b) No Railway, no serviço da Conecta, vá em Settings e procure
     "Root Directory" (Diretório Raiz) e escreva o nome da pasta
     (ex.: conecta-deploy). Salve e faça um novo deploy.

O QUE MUDOU DA V1 PARA A V2 (POR QUE A V1 FALHOU)
--------------------------------------------------
A v1 foi rejeitada pelo Railway com "The Dockerfile failed
validation" na etapa Build > Build image. As causas prováveis:

  1. O railway.json da v1 FORÇAVA o builder DOCKERFILE e apontava
     para um Dockerfile na raiz. Se os arquivos foram enviados
     dentro de uma pasta (veja o aviso acima), não havia Dockerfile
     na raiz — e o Railway falhou na validação.
  2. O Dockerfile da v1 tinha uma linha VOLUME ["/app/data"].
     Volume no Railway se configura no painel, não no Dockerfile,
     e essa linha pode ter atrapalhado a validação.

Na v2 NÃO EXISTE Dockerfile nem railway.json. O Railway usa o
builder automático (Nixpacks/Railpack), que detecta o Bun sozinho:
  - bun.lock (gerado por "bun install") diz que o projeto é Bun;
  - package.json tem "packageManager": "bun@1.4.4" e o comando
    de início "bun run server/standalone.ts";
  - nixpacks.toml garante que o Bun seja instalado e define o
    comando de início.
Nada disso precisa de configuração manual: é só enviar o código
para a raiz do repositório e o Railway monta tudo sozinho.

O QUE É ESTE PACOTE
-------------------
A Conecta é uma rede social de verdade: login com senha, posts,
stories, vídeos curtos, mensagens, curtidas, comentários, seguir
e salvar — tudo salvo no servidor. Ela abre vazia, só com pessoas
reais, sem nada inventado.

Um detalhe importante: a Conecta nasceu dentro do Muse, e lá ela
usa um sistema próprio do Muse para rodar. Por isso este pacote
traz, além do código original da Conecta, dois arquivos novos que
deixam ela rodar em qualquer servidor normal:
  - server/standalone.ts — o servidor da Conecta (abre o banco,
    atende o aplicativo e serve as fotos/vídeos).
  - server/sdk-shim.ts — um substituto pequeno do sistema do
    Muse, só com o pedacinho que a Conecta usa.
O resto do aplicativo (telas, login, posts, banco de dados) é o
mesmo de sempre — só uma linha de importação foi trocada no
server/actions.ts para apontar para o substituto.

Teste feito em 11/12/2026: servidor local subiu, conta criada,
senha errada recusada, @ duplicado recusado, post criado e visto
no feed, servidor reiniciado e o post continuou lá.

O QUE VOCÊ VAI PRECISAR
-----------------------
- Um computador (o notebook) com internet.
- Uma conta no GitHub (grátis, é onde o código vai ficar guardado).
- Uma conta no Railway (grátis, é onde o site vai ficar no ar).
- Nenhum cartão de crédito. O plano grátis do Railway não pede
  cartão: conta nova ganha US$ 5 de crédito por 30 dias, e depois
  continua no plano Free com US$ 5 de crédito por mês. Se o
  Railway pedir cartão em alguma tela, NÃO coloque — pare e avise.

PASSO 1 — COLOCAR O CÓDIGO NO GITHUB (10 minutos)
-------------------------------------------------
1. Descompacte o arquivo conecta-deploy-v2.zip no computador.
   Vai aparecer uma pasta "conecta-deploy-v2" — ABRA essa pasta.
2. Abra github.com e entre na sua conta (ou crie uma grátis).
3. Clique no + no canto superior direito e depois em
   "New repository".
4. Nome do repositório: conecta
5. Deixe marcado "Public" e clique em "Create repository".
6. Na página que abrir, clique em "uploading an existing file".
7. Selecione TODOS os arquivos e pastas DE DENTRO da pasta
   "conecta-deploy-v2" (package.json, bun.lock, nixpacks.toml,
   server, client-dist, drizzle, space.json, .gitignore) e
   arraste para a página do GitHub — OU clique em "choose your
   files" e selecione todos eles.
   NÃO arraste a pasta "conecta-deploy-v2" em si. O repositório
   precisa mostrar os arquivos direto, sem pasta no meio.
   NÃO envie a pasta node_modules, nem data, nem arquivo .db.
8. Embaixo, clique no botão verde "Commit changes".
9. Confira: abrindo github.com/seu-usuario/conecta você precisa
   ver o arquivo package.json direto na página, sem precisar
   entrar em nenhuma pasta. Se tiver uma pasta no meio, apague
   e envie de novo do jeito certo (veja o aviso no topo).

PASSO 2 — CRIAR A CONTA NO RAILWAY (5 minutos)
----------------------------------------------
1. Abra railway.com e clique em "Start a New Project" ou
   "Login".
2. Entre com a conta do GitHub (botão "Login with GitHub") — é
   o jeito mais fácil, porque o Railway já fica ligado ao seu
   GitHub.
3. Autorize o Railway a ver seus repositórios quando ele pedir.

PASSO 3 — SUBIR A CONECTA NO RAILWAY (5 minutos)
------------------------------------------------
1. No painel do Railway, clique em "New Project".
2. Clique em "GitHub Repository" (é a primeira opção).
3. Escolha o repositório "conecta" que você criou no Passo 1.
4. O Railway vai detectar o Bun sozinho e começar a montar o
   site. Isso demora alguns minutos na primeira vez (ele baixa
   o Bun, instala as dependências e prepara tudo). Não feche a
   página — espere aparecer "Success" ou o status "Active".
5. Se aparecer erro no deploy, copie a mensagem de erro exata
   (aba "Deployments" > clique no deploy com erro > "View Logs")
   e mande para o Muse.
6. Se o erro for de "build" de novo: no serviço da Conecta, vá
   em Settings > Build > "Build method" e escolha "Nixpacks",
   depois clique em "Redeploy".

PASSO 4 — CRIAR O VOLUME (PARA NÃO PERDER AS CONTAS E POSTS)
------------------------------------------------------------
ATENÇÃO — este passo é o mais importante. Sem ele, cada vez que
o Railway atualizar o site, o banco de dados é apagado e todas
as contas e posts somem.

1. No projeto do Railway, clique no serviço da Conecta (o
   quadrado com o nome do repositório).
2. Clique no botão "+ Add" (ou "+ New") e escolha "Volume".
3. Em "Mount Path", digite exatamente:  /app/data
4. Salve. O Railway vai reiniciar o serviço sozinho — é normal,
   espere ele voltar para "Active".

PASSO 5 — PEGAR O LINK PÚBLICO (2 minutos)
------------------------------------------
1. Ainda no serviço da Conecta, clique na aba "Settings".
2. Procure a seção "Networking" e clique em
   "Generate Domain".
3. Vai aparecer um link assim:
   https://conecta-production-xxxx.up.railway.app
4. COPIE ESSE LINK. Ele é o endereço público da sua Conecta.
5. Abra o link no navegador do celular ou do notebook. A
   Conecta deve abrir vazia, na tela de entrar/criar conta.

PASSO 6 — TESTAR ANTES DE PASSAR PARA TODO MUNDO
------------------------------------------------
1. No link, clique em "Criar conta", crie a sua conta
   (ex.: nome Aires, @aires, uma senha).
2. Faça um post de teste e veja se aparece no feed.
3. Feche e abra o link de novo: sua conta e o post precisam
   continuar lá. Se sumirem, o Volume do Passo 4 não foi criado
   — volte lá e crie.

PASSO 7 — COLOCAR O LINK NO APLICATIVO (ANDROID STUDIO)
------------------------------------------------------
1. No Android Studio, abra o MainActivity.kt do projeto
   conecta-app-android.
2. Na linha do SITE_URL, cole o link entre as aspas:
   private val SITE_URL: String = "https://conecta-production-xxxx.up.railway.app"
3. Salve (Ctrl + S), depois Build > Build APK(s).
4. Copie o APK para o celular, instale e abra — a Conecta vai
   abrir dentro do aplicativo.

LIMITES HONESTOS
----------------
- O plano grátis pode dormir quando ninguém usa: o primeiro
  acesso depois de um tempo parado demora mais para abrir.
- O crédito de US$ 5 por mês cabe numa rede pequena. Se acabar,
  o site para até o mês seguinte — sem cartão, não há cobrança.
- O banco é um arquivo SQLite, bom para uma rede pequena, não
  para escala de Instagram.
- O zip foi feito do código atual de 11/12/2026 (migrações
  0001–0007, incluindo @ único, nome congelado no post, stories
  com mídia, Reels e Direct com foto/vídeo e encaminhamento).
