# Publicar o LevelGym no Render, com os dados no Supabase

O LevelGym vira um único serviço no Render: o app, a API, a Arena e as imagens dos exercícios. Os
dados (contas, treinos, corridas, Arena, quem segue quem) ficam num bucket privado do Supabase
Storage. O plano grátis do Render não tem disco permanente, e o Supabase guarda tudo.

## Como funciona

- **Ao ligar:** `deploy/render/start.mjs` baixa a pasta de dados do Supabase. Se o Supabase não
  responder, o servidor **não sobe**, para que uma pasta vazia nunca sobrescreva os dados reais.
- **Enquanto roda:** a cada 5 segundos, os arquivos que mudaram sobem para o Supabase
  (`api/supabase-sync.js`).
- **Ao dormir ou ser atualizado:** o Render avisa antes de desligar, e o servidor envia o que
  faltava.
- **O resto:** nada mais no servidor mudou. Ele continua lendo e gravando os mesmos arquivos JSON.

## 1. Supabase

1. Entre em supabase.com e abra o seu projeto. Se não tiver um, crie: **New project**, região
   **South America (São Paulo)**.
2. Copie a **Project URL**, algo como `https://abcd1234.supabase.co`. Ela fica no botão
   **Connect** ou em **Project Settings → Data API**.
3. Em **Project Settings → API Keys**, copie uma **Secret key** (começa com `sb_secret_`). Se o
   projeto for antigo, a chave legada `service_role` também funciona.
4. Não precisa criar tabela nem bucket. O servidor cria sozinho o bucket privado `levelgym-data`
   na primeira vez.

> A secret key dá acesso total ao projeto. Ela vai **só** nas variáveis do Render. Nunca coloque
> essa chave no código, no GitHub ou no app.

## 2. Render

1. Entre em render.com com a sua conta do GitHub.
2. Clique em **New → Blueprint** e escolha o repositório **artesssn/LevelGym**. O Render lê o
   `render.yaml`.
3. Preencha as duas variáveis que ele pede:
   - `SUPABASE_URL`: a Project URL.
   - `SUPABASE_SERVICE_KEY`: a secret key.
4. Clique em **Apply**. A primeira construção leva de 5 a 10 minutos.
5. No fim aparece o endereço, por exemplo `https://levelgym-xxxx.onrender.com`. Abra no celular,
   toque em **Criar novo perfil** e ative a LevelGym.

O endereço do site (`ORIGIN`) e o nome usado nas passkeys (`RP_ID`) vêm sozinhos do Render.
Como o endereço é https, o login por biometria também funciona.

## Depois

- **Atualizar o app:** a cada `git push` na branch `main`, o Render publica a versão nova sozinho.
- **Domínio próprio:** em Render → Settings → Custom Domains, adicione o domínio. Depois defina
  `ORIGIN=https://seu.dominio` e `RP_ID=seu.dominio` nas variáveis do serviço.
- **Primeira abertura lenta:** o plano grátis dorme depois de 15 minutos sem uso, e a primeira
  abertura depois disso leva de 30 a 60 segundos. Um monitor grátis, como o UptimeRobot,
  acessando `https://seu-endereco/healthz` a cada 10 minutos, mantém o serviço acordado.
- **Backup:** os arquivos ficam em Supabase → Storage → `levelgym-data`, e dá para baixá-los
  por lá.
- **Logs:** Render → o serviço → Logs. As linhas `[levelgym]` mostram quantos arquivos foram
  restaurados e enviados.
