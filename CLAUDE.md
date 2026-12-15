# Portal GMAC

## Notas de atualização (`src/releaseNotes.js`)

Escreva sempre de forma profissional, simples e direta, pensando na facilidade de quem usa o portal entender.

Desde a 1.0.47 as notas são agrupadas (padrão adotado em 2026-12-15):

- Uma linha com o título do grupo: a tela ou o assunto (`Ofertas e cotações`, `Orçamentos Nestlé`). Escreva em letras normais; a tela mostra o título em maiúsculas.
- Abaixo do título, uma linha por mudança, começando com `• `.
- Nunca repita o mesmo grupo na mesma versão: junte tudo o que mudou naquela tela no mesmo grupo.
- Cada item começa pelo que a pessoa ganha ou pode fazer agora, em poucas palavras, e segue com uma ou duas frases curtas dizendo como usar.
- Cite entre aspas o nome do botão ou do campo quando isso ajuda a pessoa a encontrar a função (`“Mudar só no sistema”`). Sem termos técnicos.
- Uma correção simples cabe em um item curto (`A tela não fica mais travada, sem rolagem, depois de editar uma OS concluída.`).

Modelo (a 1.0.47):

```
Ofertas e cotações
• Corrigir dados de uma oferta já cotada. Para alterar título, solicitante, comprador, empresa ou prazo, use “Mudar só no sistema”. A cotação continua válida, com o mesmo número, valor e PDF.
• Voltar a usar uma cotação anterior. Em “Ver cotações”, clique em “Usar esta cotação” para torná-la a principal.
Orçamentos Nestlé
• O botão “Exportar” baixa o que está na tela em Excel, PDF ou imagem PNG em 4K, mantendo os filtros, a busca e a ordem.
```

No arquivo, cada linha é uma entrada da lista `notes` (`'Ofertas e cotações'`, `'• Corrigir dados…'`). O mesmo texto funciona em Desenvolvedor › Editar notas de atualização, que mostra uma prévia de como vai ficar. As versões até a 1.0.46 continuam no formato antigo (`Tela: mudança, mudança`) e aparecem como lista simples.
