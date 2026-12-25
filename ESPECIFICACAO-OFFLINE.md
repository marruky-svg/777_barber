# Planos 777 offline: especificação

App pessoal de um barbeiro, no telemóvel dele (iPhone ou Android), para saber quantos cortes tem cada cliente e quando foram feitos. Sem servidor, sem conta, sem internet depois de instalada. Código pequeno, para um programador júnior manter. Textos, nomes e comentários em português europeu.

## Stack

PWA estática: HTML, CSS e TypeScript `strict` compilado com `tsc` para módulos ES, sem framework nem dependências em execução. IndexedDB para os dados, service worker para funcionar offline. `npm run build` gera `dist/`, que se publica tal e qual em alojamento estático com HTTPS (GitHub Pages, também dentro de uma subpasta: só caminhos relativos). Testes com `node:test` para as regras e Playwright (Python) para o ecrã.

## Regras

1. **Tipos de plano** criados por ele: nome, preço, número de cortes (1 a 20). Vem um de origem: "Cortes", 50 €, 4 cortes. Editar ou arquivar um tipo não muda planos já vendidos: nome, preço e cortes ficam copiados no plano. Tem de haver sempre pelo menos um tipo ativo.
2. **Cliente novo:** nome, telemóvel opcional (normalizado: 9 algarismos passam a 351...; único), tipo de plano, data do pagamento, valor pago, cortes já usados (0 ao total; por defeito 1, porque o corte do dia do pagamento já conta).
3. **Corte:** fica com data `AAAA-MM-DD` e hora `HH:MM`, no fuso do telemóvel. "Registar corte" usa o momento do toque; um corte esquecido pode ser registado com data e hora escolhidas; a data e hora de um corte podem ser corrigidas. Nunca no futuro nem antes do dia do pagamento do seu plano. Cortes de quem já ia a meio: o primeiro fica com o dia do pagamento sem hora, os outros sem data. Nunca inventar datas ou horas. Um **pagamento** também se corrige (data e valor), em qualquer plano: nunca no futuro, antes do pagamento do plano anterior, depois do do seguinte, nem depois de um corte com data desse plano. Em `perde`, se o plano anterior tem cortes por usar, mudar a data segue a mesma regra que renovar. O corte sem hora que está no dia do pagamento, de quem já ia a meio, acompanha a data.
4. **O saldo nunca é guardado:** conta-se a partir dos cortes.
5. Gastos os cortes, só se pode renovar. O corte seguinte é a renovação e conta como 1.º do plano novo. Ao renovar pode-se mudar de tipo. Os cortes que sobrarem passam para o plano novo (`extra`).
6. **Prazo** (definição global, por defeito `nenhum`): `nenhum`; `perde` (um mês, o que sobra perde-se); `acumula` (um mês, o que sobra passa). Último dia válido = mesmo dia do mês seguinte, inclusive, limitado ao fim do mês. Depois disso não aceita cortes com data posterior ao fim, mas aceita um corte esquecido com data dentro do prazo. Em `perde` só se renova com o plano gasto ou expirado, nada passa e, se havia sobras, o pagamento novo tem de ser posterior ao fim do antigo. O prazo limita cortes novos, mas não a correção da data de um corte que já existe: esse já foi gasto e a data só diz o que aconteceu. Antes de mudar o prazo, mostrar quantos clientes ficam fora e quantos cortes perdem. Ao renovar, dizer "Perdem-se N cortes do plano atual" quando for o caso, e lembrar de registar cortes em falta se ainda houver sobras.
7. Dois cortes do mesmo cliente no mesmo dia pedem confirmação, também na renovação e ao corrigir uma data.
8. **Anular:** corte do plano atual; última renovação, só se não tiver cortes além do criado com ela. O botão "Anular" do aviso nunca pode desfazer algo mais recente do que a ação a que pertence.
9. Apagar cliente apaga o histórico, com confirmação que diz o que se perde.
10. Dinheiro em cêntimos inteiros.
11. Limites, ao criar e ao restaurar: 3000 clientes, 300 planos por cliente, 100 tipos de plano, ficheiro de 50 MB. Um plano com mais de 40 cortes mostra só texto, sem navalhas.
12. **Toques repetidos:** durante 700 ms, no máximo, depois de a ação de um toque mudar o ecrã, um toque no mesmo sítio que acerte noutra coisa (outro cliente, Anular, Enviar saldo) não conta, e o ecrã di-lo. Mudanças que vêm de outro lado não ligam esta espera e um toque ignorado não a prolonga. Noutro sítio conta logo. O ecrã não se redesenha com o dedo pousado, nem ao voltar à app se nada mudou.
13. Ao editar só se gravam os campos em que ele mexeu. Se passar da meia-noite com um formulário aberto, as datas de "hoje" atualizam-se à vista antes de confirmar.

## Ecrã

Aspeto da marca: partir de `/home/claude/referencia/index.html` (aprovado: preto, branco, amarelo, letra Archivo larga, cartões com navalhas em forma de 7), mas sem o que for de servidor, sem modo de exemplos e sem `window.claude`. Letra local (`@fontsource-variable/archivo`), nenhum pedido externo. Dois separadores em baixo:

- **Clientes:** resumo (ativos, por renovar, recebido este mês), pesquisa, filtros, cartões com nome, tipo de plano, navalhas, "Restam N", último corte com data e hora (o de data mais recente, de qualquer plano), botão Registar corte ou Renovar. Ficha com histórico completo (data e hora), corrigir ou apagar corte, corte esquecido, renovar, editar, enviar saldo por WhatsApp (precisa de internet), apagar.
- **Calendário:** mês em grelha, semana a começar à segunda, com o número de cortes em cada dia e hoje destacado; andar entre meses e voltar a hoje. Tocar num dia mostra os cortes desse dia por hora: hora, cliente, tipo de plano, "2.º de 4", com ligação à ficha. Os pagamentos do dia também aparecem. Total de cortes e recebido no mês à vista. Cortes sem data não aparecem, e o ecrã di-lo se existirem.

Definições: tipos de plano, prazo, cópias, estado do armazenamento, "Pronta a usar sem internet: sim/não" (só conta a versão aberta) com nova tentativa. Funciona a 320 px, com texto aumentado, teclado e leitor de ecrã; alvos de 44 px; respeita as margens do iPhone (`safe-area`) e "reduzir movimento".

## Dados e segurança dos dados

- IndexedDB com esquema versionado. Cada alteração é uma só transação que lê, valida e grava: nunca metade. Só avisar "registado" depois de a transação terminar. Duas janelas abertas não se atropelam e atualizam-se.
- Pedir `navigator.storage.persist()` e mostrar o resultado em linguagem simples.
- No iPhone, o Safari e a app instalada têm dados separados, e o Safari pode apagar dados de sites não instalados. Fora da app instalada, num telemóvel, explicar primeiro como instalar (passos para iPhone e Android) e só depois deixar usar, com opção "Continuar mesmo assim".
- **Cópia:** ficheiro `planos777-copia-AAAA-MM-DD.txt` (texto, com JSON lá dentro e versão; o Android não partilha `.json`), por partilha do sistema (`navigator.share` com ficheiro) ou transferência. Mostrar quando foi a última. Lembrar quando há alterações por guardar há mais de 7 dias ou mais de 20 alterações. Cancelar a partilha não conta como cópia feita. Depois de uma transferência, pedir que tire o ficheiro do telemóvel antes de confirmar. O ecrã diz que o ficheiro tem nomes e telemóveis e deve ficar num sítio privado.
- **Restaurar:** validar o ficheiro por completo antes de tocar nos dados (tipos, limites, regras, ids repetidos, tamanho), mostrar um resumo do que tem e do que vai ser substituído, confirmar, substituir tudo numa transação. Aceita `.txt` e `.json`. Ficheiro inválido não muda nada, e diz que registos têm problema. Antes de substituir, oferecer guardar o que está agora. Também exportar para folha de cálculo (protegida contra fórmulas).
- Dados sempre escapados ou por `textContent`. CSP por `<meta>` sem `unsafe-inline` nem origens externas (exceto a ligação de saída para wa.me). Sem telemetria.
- Falhas de armazenamento (cheio, bloqueado, modo privado, base de dados estragada) dão mensagem clara e nunca fingem que ficou guardado. Um erro que não é nosso nem falta de espaço deita fora a ligação à base de dados: ler repete-se uma vez, gravar nunca se repete sozinho e pede-se que confirme na ficha. Se nem ler dá, oferecer "Reabrir" e sugerir reiniciar o telemóvel. Enquanto grava, "A guardar…" à vista, também dentro das janelas.
- **Registo estragado:** verifica-se cliente a cliente. Os bons usam-se; os maus aparecem "com problema", sem se apagarem nem se gravar por cima. A cópia normal deixa-os de fora e di-lo, com o aviso de não apagar as cópias antigas; nenhum número novo pode repetir o de um deles; o ficheiro para reparar leva tudo e, depois de corrigido, restaura-se.

## Offline e atualizações

Service worker guarda todos os ficheiros da app numa cache com versão gerada no build; abre sem rede. Versão nova: avisar e atualizar quando ele tocar, nunca a meio de um formulário ou de uma gravação, e nunca misturar ficheiros de versões diferentes. Manifesto com nome "Planos 777", ícones PNG (192, 512, maskable, apple-touch-icon) feitos a partir do logótipo.

## Entrega

`LEIAME.md` curto: publicar no GitHub Pages, instalar no iPhone e no Android, cópias e troca de telemóvel, como mudar o código e lançar uma versão nova. Workflow do GitHub Actions para testar e publicar.
