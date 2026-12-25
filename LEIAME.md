# Planos 777

App para o telemóvel do barbeiro: quantos cortes tem cada cliente, quando foram feitos e quanto entrou. Não tem servidor nem conta. Depois de instalada funciona sem internet, e os dados ficam só naquele telemóvel.

## Publicar no GitHub Pages

1. Cria um repositório no GitHub e envia esta pasta para o ramo `main`.
2. Em **Settings > Pages > Source**, escolhe **GitHub Actions**.
3. A cada envio para `main`, o GitHub testa, constrói e publica. O endereço aparece no separador **Actions**.

O que se publica é só o código da app: os clientes nunca saem do telemóvel. O endereço tem de ficar sempre o mesmo, porque os dados estão ligados a ele. 

**Usa uma conta ou organização do GitHub só para esta app.** Todas as páginas em `utilizador.github.io` partilham o mesmo armazenamento: qualquer outro projeto publicado na mesma conta consegue ler, mudar ou apagar os clientes.

## Instalar

- **iPhone (iOS 15.4 ou mais recente):** abre o endereço no Safari, toca em Partilhar, **Adicionar ao ecrã principal**. Usa sempre o ícone: o que se regista no Safari não passa para a app instalada.
- **Android:** abre no Chrome, três pontos, **Adicionar ao ecrã principal** ou **Instalar app**.

Depois de instalar, abre-a uma vez com internet. Em **Definições > Neste telemóvel** tem de dizer "Pronta a usar sem internet: sim".

## Cópias e troca de telemóvel

Sem cópias, perder o telemóvel é perder tudo. Em **Definições > Guardar cópia** sai um ficheiro com nomes e telemóveis: guarda-o num sítio privado fora do telemóvel (iCloud, Google Drive). A app lembra ao fim de 7 dias ou de 20 alterações sem cópia. O ficheiro é `.txt` porque o Android não deixa partilhar `.json`; por dentro é JSON. Depois de a cópia nova estar fora do telemóvel, apaga as antigas da pasta Transferências: qualquer pessoa com o telemóvel na mão as pode abrir.

Para mudar de telemóvel: faz uma cópia no antigo, instala a app no novo, e em **Definições > Restaurar uma cópia** escolhe o ficheiro. Restaurar substitui tudo o que lá estiver. Um ficheiro com erros é recusado e não muda nada.

**Cliente com problema:** se um registo se estragar, a app mostra-o à parte e os outros continuam a funcionar. **Guardar ficheiro para reparar** leva tudo, incluindo o que está estragado. Corrige-o num editor de texto (a mensagem diz qual o cliente e o erro) e restaura-o. A cópia normal deixa esses registos de fora, e diz isso: enquanto houver um cliente com problema, **não apagues as cópias antigas**. O ficheiro para reparar tem os dados de todos os clientes: envia-o só a quem o vai reparar, e apaga-o depois.

## Mudar o código

Precisa do Node 22.18 ou mais recente.

```
npm ci
npm test            # tipos e regras
npm run build       # cria dist/
npm run servir      # http://localhost:4777/planos/
pip install playwright==1.63.0 && npm run test:ecra   # percorre a app no Chrome (uns 10 minutos)
```

| Ficheiro em `src/` | O que faz |
| --- | --- |
| `regras.ts`, `acoes.ts`, `calendario.ts` | regras e contas, sem ecrã nem base de dados |
| `validar.ts`, `copia.ts` | verificar dados, cópia e folha de cálculo |
| `dados.ts` | IndexedDB, o único sítio que grava |
| `nucleo.ts`, `app.ts` | dados em memória, gravar com Anular, escolha do ecrã |
| `ecra-*.ts`, `formularios.ts`, `dialogos.ts` | o que se vê |
| `toques.ts` | toques duplos, e não redesenhar com o dedo pousado |
| `sw.ts`, `atualizar.ts` | funcionar sem internet e trocar de versão |

Cuidados:

- Todo o HTML passa por `` html`...` `` (em `formato.ts`), que escapa os valores. Não juntes texto à mão em `innerHTML`.
- Uma regra nova vai para `regras.ts` e é usada em `acoes.ts` e em `validar.ts`, para as cópias a cumprirem também.
- Se mudares a forma dos dados: sobe `VERSAO` em `dados.ts` com um passo que converta os antigos, sobe `VERSAO_FORMATO` em `copia.ts`, e continua a aceitar as cópias antigas.

**Lançar uma versão:** envia para `main`. A versão é calculada a partir do conteúdo. Quando ele abrir a app com internet, ela descarrega a versão nova e mostra "Há uma versão nova da app". Troca quando ele tocar em **Atualizar**, ou sozinha da próxima vez que fechar a app por completo e a voltar a abrir.
