---
source:
  start:
    "1e3c8adbe8b641eb"
  "#share-a-card":
    "3a25002ff4a71dab"
  "#after-you-share":
    "525caa733147e387"
  "#free-links":
    "f0e2ca74a5aec849"
  "#sealed-so-we-cannot-read-it":
    "2d608dd67a1b25da"
title: Compartilhar um cartão como link
description: Envie um cartão a qualquer pessoa como uma página web que ela pode ler, votar e comentar com notas, e encerre o link quando terminar.
---

Você pode compartilhar um cartão como link.
Quem tem o link vê o cartão numa página web, desenhado como o Infinitary o desenha, num computador ou num celular.
As pessoas podem votar nas opções e nos botões dele e deixar notas nas palavras e imagens, ao vivo com todos os outros que têm o link.
Não há contas nem permissões: o link é o acesso.

## Compartilhar um cartão {#share-a-card}

Abra o menu **⋯** do cartão, no canto superior dele, e escolha **Compartilhar…**.
Ou abra a busca de comandos com ⌘K (Ctrl+K no Linux e no Windows) e escolha **Compartilhar cartão como link**.
O painel de compartilhamento se abre.
Nada sai do seu computador até você pressionar **Criar link**.

O painel mostra a página que as pessoas vão ver, e o que você pode mudar antes que ela saia:

- **Palavras a ocultar**: selecione palavras na página e pressione **Ocultar palavras selecionadas**, ou digite-as. Elas ficam ocultas em todo lugar onde aparecem.
- **Dados privados encontrados**: caminhos de arquivo, os nomes dos seus computadores, endereços de e-mail e endereços de rede ficam ocultos até você mostrá-los. Chaves e tokens nunca são mostrados.
- **Imagens**: o texto dentro de uma imagem não é encontrado, então deixe de fora uma imagem que mostre algo privado. As imagens perdem os metadados ocultos, como o lugar onde foram tiradas.
- **Seu nome na página**: opcional. Ninguém o verifica.
- **Duração do link**: por quantos dias o link fica aberto.

Algumas coisas nunca saem: a conversa do cartão, as versões anteriores dele, a tarefa, o projeto e o modelo, e a sua resposta.
Os arquivos anexados ficam no seu computador, e a página só cita os nomes deles.
Um cartão que roda scripts próprios mostra só uma página de aviso na web, e o painel avisa isso antes de você criar o link.

Cartões que fazem login, pagam, abrem um segredo ou pedem o seu consentimento não podem ser compartilhados, nem os cartões que o próprio Infinitary levanta.

## Depois de compartilhar {#after-you-share}

Pressione **Copiar link** e envie o link como quiser.

- **Atualizar link** envia a versão atual do cartão, quando ele mudou depois que você o compartilhou. A página diz que foi atualizada.
- **Encerrar link** apaga da web o cartão, os votos e as notas dele.
- **Mostrar o que eu decidir**: quando você responde ao cartão, a votação se encerra e a página diz só que você decidiu. Ative isto para mostrar também o que você escolheu. Depois de mostrado, continua mostrado.

Ajustes → **Geral** lista cada link aberto em **Links de cartões**, abaixo de **Compartilhamento**, onde você pode copiar ou encerrar cada um.
**Redefinir o Infinitary** encerra antes todos os links abertos, e **Excluir dados das tarefas** encerra os links dos cartões que remove.

## Links gratuitos {#free-links}

Compartilhar é gratuito por enquanto, dentro de limites: até 10 links abertos, cada um durando até 30 dias.
Na sua primeira semana compartilhando, o limite é de 3 links de até 7 dias; o painel de compartilhamento avisa quando ele aumenta.

## Lacrado para que não possamos lê-lo {#sealed-so-we-cannot-read-it}

O cartão é lacrado no seu computador com uma chave que faz parte do link, depois do `#`.
Os navegadores nunca enviam essa parte, então o serviço de compartilhamento guarda só o que não consegue abrir.
Veja [O que sai do seu computador](/pt-br/what-leaves-your-computer/#a-card-you-share-as-a-link).

Uma organização pode desligar o compartilhamento com `disableCardSharing`; veja [Gerenciar o Infinitary na sua organização](/pt-br/manage-in-your-organization/).
