# Loterias PRO

Central local de resultados, estatísticas, geração, fechamento e conferência de jogos das 9 loterias numéricas da Caixa:
Mega-Sena, Lotofácil, Quina, Lotomania, Dupla Sena, Timemania, Dia de Sorte, Super Sete e +Milionária.

## Como rodar

Requer **Node.js 18+**, sem nenhuma dependência para instalar.

- Windows: dê dois cliques em `iniciar.bat`
- Ou no terminal: `node server.js` e abra http://localhost:3000

Na primeira execução o servidor baixa o histórico completo de todas as modalidades (cerca de 1 minuto) e guarda tudo em `./data`.

## App para Android (PWA)

A pasta `public/` é um app completo que funciona sem servidor: vem com o histórico embutido (`public/dados`),
busca os resultados novos direto na API da Caixa e funciona offline depois do primeiro uso.

1. Hospede a pasta `public/` em qualquer endereço **HTTPS**
   (Netlify, GitHub Pages, Cloudflare Pages…).
2. Abra o endereço no Chrome do Android e toque em **📲 Instalar app** (ou ⋮ → *Instalar app*).
3. Para gerar um APK/Play Store, informe o endereço em https://www.pwabuilder.com.

O histórico embutido se atualiza sozinho: o GitHub Actions (`.github/workflows/atualizar.yml`) roda todo dia,
acrescenta os concursos novos e republica o site. Para fazer à mão: `npm run atualizar`.

Para rodar os testes: `npm test` (Node 19+).

## Otimizador de cobertura

A chance de cada jogo é fixa, mas a chance de um **conjunto** de jogos ganhar algum prêmio depende de quanto
eles se sobrepõem. O otimizador simula milhares de sorteios e troca dezenas entre os jogos (respeitando fixas e filtros)
até maximizar essa chance, e mede o resultado em 20 mil sorteios novos. Exemplo: 10 jogos de Lotofácil foram de
63% para 78%. Vale para modalidades em que cada jogo tem ao menos ~1% de chance de prêmio (Lotofácil, Quina,
Dia de Sorte, Timemania, Dupla Sena, +Milionária). Na Mega-Sena a quadra é rara demais para uma diferença mensurável.

## Módulos

| Seção | O que faz |
|---|---|
| Painel | Último resultado e prêmio estimado de todas as loterias, com contagem regressiva. Atualiza sozinho a cada 60 s e avisa quando sai um resultado novo |
| Resultados | Navega por qualquer concurso: dezenas, ordem do sorteio, rateio, cidades dos ganhadores, arrecadação |
| Estatísticas | Mapa de calor, frequência e valor esperado, atrasos e recordes, quentes e frias, duplas, pares/ímpares, soma, primos, sequências, linhas, repetidas, trevos, times e meses, e teste qui-quadrado de aleatoriedade |
| Gerador | 7 estratégias, dezenas fixas e excluídas, filtros de equilíbrio, diversidade entre jogos, índice de popularidade, custo, backtest comparado com jogos aleatórios, exportação |
| Fechamento | Desdobramento guloso com garantia matemática ("se X sorteadas estiverem no grupo, ao menos um jogo faz X") |
| Conferidor | Cola jogos em texto livre e confere contra qualquer concurso ou contra todo o histórico |
| Meus jogos | Jogos salvos no navegador, conferidos automaticamente quando sai o resultado do concurso deles, com backup e restauração |
| Notícias | Notícias e palpites agregados do Google Notícias |

## Fontes de dados

1. **API oficial das Loterias Caixa** (`servicebus2.caixa.gov.br/portaldeloterias/api`): resultado mais recente, rateio e concursos individuais.
2. **Espelho público** (`loteriascaixa-api.herokuapp.com`): baixa o histórico completo de uma vez. Se ele cair, o servidor completa o histórico concurso a concurso pela API oficial.
3. **Google Notícias RSS**: manchetes.

## Aviso importante

Cada sorteio é independente e todas as combinações têm exatamente a mesma probabilidade. Nenhuma estatística,
estratégia ou palpite aumenta a chance de acerto, e o backtest embutido mostra isso na prática. O que o sistema realmente
oferece é organização, jogos equilibrados e diversificados, fechamentos com garantia, menor risco de dividir o prêmio
(estratégia anti-popular), controle de custo e conferência automática.

A Caixa não oferece API pública para registrar apostas: aposte em https://www.loteriasonline.caixa.gov.br ou numa lotérica.
Proibido para menores de 18 anos.
