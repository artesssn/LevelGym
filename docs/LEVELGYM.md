# LevelGym

LevelGym é uma versão modificada do openGym. Ela adiciona níveis, ranks, missões e PvP. Tudo é
calculado a partir dos treinos que o app já registra, então nenhum dado novo é inventado ou
enviado para fora.

## Onde fica cada parte

| Parte | Arquivo |
|---|---|
| Regras (XP, níveis, ranks, atributos, missões, penalidade, placar da Arena) | `frontend/src/lib/leveling-core.js` |
| Cópia das regras no servidor (precisa ser idêntica) | `api/arena/leveling-core.js` |
| Teste de paridade das duas cópias | `frontend/src/lib/leveling-parity.test.js` |
| Testes das regras | `frontend/src/lib/leveling-core.test.js` |
| Arena no servidor (desafios, apuração, Elo, ranking) | `api/arena/arena.js`, `api/arena/routes.js` |
| Testes da Arena | `api/test/arena.test.js` |
| Tela Status + Arena | `frontend/src/views/Level.jsx`, `Level.css` |
| Card da Home | `frontend/src/components/LevelCard.jsx` |
| Textos (pt-BR e inglês) | `frontend/src/lib/levelgym-text.js` |
| Chamadas à API da Arena | `frontend/src/lib/arena-api.js` |

Depois de mudar `leveling-core.js`, copie o arquivo para `api/arena/`:

```bash
cp frontend/src/lib/leveling-core.js api/arena/leveling-core.js
```

## Regras

**XP**

- Uma série concluída vale 5 XP, mais (peso × reps ÷ peso corporal) × 4, até 40 XP. Séries só com
  o peso do corpo valem 5 + 2 por rep. Séries por tempo, cardio e carregadas têm fórmulas próprias.
- Cada treino dá +50. Cada novo recorde de 1RM estimado dá +100, até 3 por treino.
- Corrida: 30 XP por km mais 1 por minuto. Bike, natação e outros esportes valem por minuto.
- Missão diária cumprida: +30, mais 10 por dia de sequência (até +100).
- O máximo é 2.500 XP por dia, e cada treino vale no máximo 1.500.

**Níveis e ranks**

- Para ir do nível L ao L+1 são precisos `100 × L^1.5` XP.
- Os ranks começam nestes níveis: E 1, D 5, C 10, B 20, A 30, S 45.

**Missão diária.** Vale nos dias escolhidos (por padrão, os dias com treino no plano semanal, ou
então seg/qua/sex). Para cumprir, conclua N séries ou corra K km. N e K dependem do rank:

| Rank | E | D | C | B | A | S |
|---|---|---|---|---|---|---|
| Séries | 8 | 10 | 12 | 15 | 18 | 20 |
| km | 2 | 3 | 4 | 5 | 6 | 8 |

**Missão de penalidade.** Quem falha a missão diária recebe, no dia seguinte, uma missão 1,5×
maior. Enquanto ela não é cumprida, todo XP ganho é perdido (aparece em "Perdido em
penalidades"). No dia em que é cumprida, o XP daquele dia volta a contar. Penalidades não se
acumulam.

**Atributos**

- Força: séries pesadas.
- Resistência: séries longas, por tempo e cardio.
- Agilidade: km corridos.
- Vitalidade: dias treinados.

**Treinos antigos.** O histórico anterior à ativação dá XP, mas as missões só contam a partir do
dia em que você ativou a LevelGym.

## Arena (PvP)

O PvP só existe entre perfis do mesmo servidor. Para valer "para todos", hospede um servidor
público, e cada pessoa cria uma conta nele.

**Tipos de desafio** (de 1 a 30 dias):

- Volume relativo: total levantado ÷ peso corporal.
- Força: maior 1RM estimado num exercício escolhido.
- Frequência: dias com treino ou atividade.
- Corrida de XP.
- Corrida: km corridos, a partir das atividades do tipo corrida. Elas entram à mão no app ou vêm
  do Apple Health e do Health Connect (Strava, Garmin etc.).

**Como funciona**

- Um desafio expira se não for aceito em 48 horas.
- O período começa no dia do aceite. Treinos iniciados antes do aceite não contam.
- Quem apura o resultado é o servidor, a partir do estado sincronizado de cada jogador. O app
  nunca envia a pontuação.
- O ranking usa Elo: todo mundo começa com 1000, e o K é 32.
- Só aparece na Arena quem ativou a LevelGym. A tela de ativação avisa que nome, nível, rank e
  histórico ficam visíveis para os outros jogadores do servidor.
- Para desligar a Arena num servidor, defina `ARENA=off` no `.env`.

**API**

- `GET /api/arena`
- `POST /api/arena/challenge`
- `POST /api/arena/respond`

A documentação completa está em `api/openapi.yaml`.

## Licença

O LevelGym continua sob a AGPL-3.0. Quem publicar uma versão modificada para outras pessoas usarem
pela internet precisa deixar o código-fonte dessa versão disponível. As mídias de exercício (Gym
visual) só podem ir num fork **sem fins comerciais**. Para cobrar pelo app, é preciso uma licença
própria em gymvisual.com. Os detalhes estão em `NOTICE.md`.

## Social (v2)

- **Seguir:** cada jogador segue quem quiser. Quando duas pessoas se seguem, viram **amigos**.
- **Feed:** mostra os últimos 30 dias de treinos e corridas seus e de quem você segue. Os treinos
  vêm com tempo, volume, séries e o melhor set de cada exercício; as corridas, com distância,
  tempo, ritmo e o mapa da rota.
- **Perfil:** nível, rank, seguidores, pontos e histórico da Arena, atributos, totais e os últimos
  treinos e corridas. O botão "Desafiar" abre o desafio na Arena.
- **Arena:** o ranking pode ser filtrado por Todos, Amigos ou Seguindo.
- **Servidor:** `api/arena/social.js`, com os dados em `DATA/social.json`. Rotas:
  `GET /api/social/people`, `GET /api/social/profile`, `POST /api/social/follow` e
  `GET /api/social/feed`.

## Corrida com GPS (v2)

- A tela `/run` usa o GPS do navegador (exige https), mostra o mapa do OpenStreetMap (Leaflet),
  a distância, o tempo e o ritmo ao vivo, com pausa, e no fim o resumo com as parciais por km.
- **Filtro do GPS** (`frontend/src/lib/run-track.js`): pontos com precisão pior que 35 m são
  ignorados, passos menores que 3 m contam como tremor e velocidades acima de 43 km/h contam
  como salto.
- **Como a corrida é salva:** vira uma atividade `sport: 'run'` em `S.activities`, com `sec` e a
  rota (`route`, polyline codificada). Por isso conta para o XP, a missão diária e a Arena.
- **Limitação no navegador:** o GPS para quando a tela bloqueia. Gravar com a tela bloqueada exige
  o app nativo (APK).

## Nome

- Os textos da interface trocam "openGym" por "LevelGym" em `t()` (`i18n-core.js`).
- O crédito ao openGym fica só em Configurações → Sobre, porque a licença exige.
- Depois de mudar o script inline do `index.html`, atualize o hash `sha256-…` na
  `CONTENT_SECURITY_POLICY` do `web/Dockerfile`.

## Recordes e conquistas de corrida (v3)

- **Distâncias:** 400 m, 1 km, 1 milha, 5 km, 10 km, meia maratona e maratona (`RUN_DISTANCES`
  em `leveling-core.js`).
- **Como uma corrida conta:** vale o trecho mais rápido de cada distância dentro dela. Ao salvar,
  o app calcula isso com os tempos do GPS (`bestEfforts`) e guarda em `efforts`. Uma corrida sem
  GPS conta o tempo total, se a distância dela tiver até 5% a mais que a distância do recorde.
- **Medalhas** (`runMedals`): cada corrida é comparada com as anteriores. 🥇 é recorde pessoal,
  🥈 é a 2ª melhor e 🥉 a 3ª. Aparecem no resumo da corrida, no feed e no perfil.
- **XP:** bater um recorde anterior dá +100 XP, no máximo 3 por corrida. A primeira vez numa
  distância não dá bônus.
- **Conquistas** (`lib/run-records.js`): primeira corrida; primeiros 5 km, 10 km, meia e
  maratona; 10 e 50 corridas; 50 e 100 km num mês; 100 e 500 km no total. São calculadas a
  partir das corridas, e nada fica guardado à parte.

## Mapa dos desafios de corrida (v3)

- **Na Arena:** num desafio de corrida, o servidor envia os percursos de GPS dos dois jogadores
  dentro do período do desafio (`duelRoutes` em `api/arena/arena.js`, no máximo 12 por jogador).
  Corridas iniciadas antes do aceite ficam de fora.
- **Mapa do duelo:** os seus percursos aparecem em azul e os do adversário em laranja
  (`RouteMap` com `others`).
- **Durante a corrida** (`views/Run.jsx`): com um desafio de corrida ativo, os percursos do
  adversário aparecem no mapa ao vivo na cor dele, junto com o placar em km somando a corrida em
  andamento.

## Visual do mapa (v3)

- **Fundo:** os mapas do OpenStreetMap, gratuitos e sem chave, suavizados por CSS (filtro no
  `.leaflet-tile-pane` em `views/Level.css`). O padrão é o claro; o botão ☀️/🌙 troca para o
  escuro, e a escolha fica guardada no aparelho (`lg_map_style`).
- **Rota:** linha grossa com contorno escuro (`drawLine`), largada verde, chegada quadriculada,
  um marcador em cada km (`kmMarkers` em `run-track.js`) e, durante a corrida, um ponto azul
  pulsando.
- **Cards do feed:** o mapa aparece como uma imagem parada, sem botões de zoom. Nos mapas
  interativos, os botões de zoom ficam no canto superior direito.

## Caminhada, pedal, esteira e tela desligada (v4)

- **Tipos** (`MODES` em `views/Run.jsx`): corrida, caminhada e pedal usam o GPS; a esteira usa só
  o cronômetro, e no fim a pessoa digita os km. A esteira é salva como corrida
  (`sport: 'run', indoor: true`, sem rota), então conta para XP, missões, recordes (pelo tempo
  total) e Arena. Um ritmo mais rápido que 2:30/km é recusado como erro de digitação.
- **XP:** caminhada vale 12 XP por km mais 1 por minuto; o pedal continua 8 XP por km mais 1 por
  minuto. Recordes e Arena valem só para corrida.
- **Tela desligada:** no navegador, o celular para o GPS quando a tela apaga. Um ponto que chega
  depois de 20 s ou mais sem GPS começa um trecho novo (`gap`). A rota é guardada como uma
  polyline por trecho, separadas por espaço (`encode`/`decode`), e o mapa desenha a falha como
  linha cinza tracejada. A distância da falha conta em linha reta se a velocidade for possível
  para a atividade (`MAX_SPEED_BY`).
- **Modo bolso:** uma tela preta com os números que mantém a tela ligada (Wake Lock) e, com ela,
  o GPS. Para sair, segure o dedo por 1 segundo.
- **Para gravar de verdade com a tela bloqueada** é preciso o app nativo (APK com GPS em segundo
  plano).
