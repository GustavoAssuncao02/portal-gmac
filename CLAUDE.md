# Portal GMAC

## Defeitos encontrados

Ao identificar um defeito que é claramente um erro, corrigir direto, sem pedir confirmação, mesmo que ele não faça parte do pedido em andamento (pedido do usuário em 2026-12-29). Na entrega, dizer o que estava errado e o que foi corrigido. Perguntar só quando houver dúvida se é mesmo um erro ou qual deveria ser o comportamento certo.

## Notas de atualização (`src/releaseNotes.js`)

Escreva sempre de forma profissional, simples e direta, pensando na facilidade de quem usa o portal entender.

Desde a 1.0.47 as notas são agrupadas (padrão adotado em 2026-12-15):

- Uma linha com o título do grupo: a tela ou o assunto (`Ofertas e cotações`, `Orçamentos Nestlé`). Escreva em letras normais; a tela mostra o título em maiúsculas.
- Abaixo do título, uma linha por mudança, começando com `• `.
- Nunca repita o mesmo grupo na mesma versão: junte tudo o que mudou naquela tela no mesmo grupo.
- Cada item diz em uma frase curta o que mudou ou qual é o recurso novo, e termina aí (pedido do usuário em 2026-12-16). Sem explicar como usar, sem exemplos, sem passo a passo.
- Linguagem profissional e impessoal: sem “você” e sem verbos no imperativo (“clique”, “escolha”, “use”).
- Cite entre aspas o nome do botão, do campo ou do filtro quando for o próprio recurso (`Novo filtro “Em andamento”`). Sem termos técnicos.

Modelo (a 1.0.49):

```
Proposta por e-mail
• Sugestão de contatos ao digitar nos campos “Para” e “Cc”.
Serviços em andamento
• Novo filtro “Em andamento”, que mostra apenas as OS em produção.
Ofertas e serviços
• O título da oferta aparece completo na lista.
```

No arquivo, cada linha é uma entrada da lista `notes` (`'Ofertas e cotações'`, `'• Corrigir dados…'`). O mesmo texto funciona em Desenvolvedor › Editar notas de atualização, que mostra uma prévia de como vai ficar. As versões até a 1.0.46 continuam no formato antigo (`Tela: mudança, mudança`) e aparecem como lista simples; as já publicadas ficam como estão.
