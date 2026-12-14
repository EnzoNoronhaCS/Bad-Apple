# Bad Apple em Fourier

O clipe de "Bad Apple!!" desenhado num plano cartesiano com séries de Fourier: cada silhueta do vídeo vira uma soma de círculos girando, e a música toca sincronizada.

![Player em 0:53, com a janela de cálculos aberta ao lado do plano](docs/tela-0-53.png)

- Repositório: https://github.com/EnzoNoronhaCS/Bad-Apple
- Autor: [EnzoNoronhaCS](https://github.com/EnzoNoronhaCS)

> **O vídeo e o áudio não estão no repositório.** O clipe e a música são de terceiros. Aqui só tem o código. Para rodar, você precisa da sua própria cópia do vídeo em `.mp4`.

## Prints

| 0:08 | 2:10 |
|---|---|
| ![Quadro em 0:08 com a tabela de termos de Fourier](docs/tela-0-08.png) | ![Quadro em 2:10 com os epiciclos sobre a silhueta](docs/tela-2-10.png) |

À esquerda fica a janela de cálculos: cada linha é um termo da série (frequência `k`, coeficiente `cₖ`, raio `|cₖ|`, fase, o termo daquele instante e a soma acumulada até ali). À direita fica o plano cartesiano com as formas, os círculos e a caneta.

## Como funciona

1. **Contornos.** O conversor em Python lê o vídeo quadro a quadro, separa preto e branco e acha o contorno de cada forma (e dos buracos dentro delas).
2. **Fourier.** Cada contorno vira uma lista de pontos `x + iy`. A transformada de Fourier reescreve essa lista como uma soma de termos `cₖ · e^(i·k·t)`. Cada termo é um círculo de raio `|cₖ|` que gira `k` vezes por volta.
3. **Epiciclos.** Encaixando os círculos um na ponta do outro, a ponta da corrente passa exatamente pelo contorno. Com poucos termos a forma derrete; com 97 ela fica fiel.
4. **Player.** O navegador lê os coeficientes, soma os termos e preenche as formas com a regra even-odd, para que os buracos fiquem vazados. O tempo do áudio decide qual quadro aparece.

## O vídeo

O clipe usado como referência é este: https://www.youtube.com/watch?v=FtutLA63Cp8

Arranje uma cópia do vídeo em `.mp4` e coloque dentro da pasta `media/` do projeto. O conversor usa o primeiro vídeo que encontrar lá. Se tiver mais de um, passe o caminho com `--video`.

## Instalação

Você precisa de **Git**, **Python 3**, **ffmpeg** e um navegador.

### Windows

1. Instale o Python pelo site oficial: https://www.python.org/downloads/. No instalador, marque **"Add python.exe to PATH"**.
2. Instale o Git: https://git-scm.com/download/win
3. Instale o ffmpeg pelo PowerShell:
   ```powershell
   winget install -e --id Gyan.FFmpeg
   ```
4. Feche e abra o terminal de novo, para o PATH atualizar.

### Linux (Arch)

```sh
sudo pacman -S --needed git python ffmpeg
```

### macOS

Com o [Homebrew](https://brew.sh) instalado:

```sh
brew install git python ffmpeg
```

No macOS, use `python3` no lugar de `python` nos comandos abaixo.

## Rodar

### 1. Baixar o projeto

```sh
git clone https://github.com/EnzoNoronhaCS/Bad-Apple.git
cd Bad-Apple
mkdir media
```

Coloque o seu `.mp4` dentro de `media/`.

### 2. Criar o ambiente Python

```sh
python -m venv .venv
```

Ativar o ambiente:

| Sistema / shell | Comando |
|---|---|
| Linux / macOS (bash, zsh) | `source .venv/bin/activate` |
| Linux (fish) | `source .venv/bin/activate.fish` |
| Windows (PowerShell) | `.venv\Scripts\Activate.ps1` |
| Windows (cmd) | `.venv\Scripts\activate.bat` |

Se o PowerShell bloquear o script, rode `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` uma vez e tente de novo.

Instalar as dependências:

```sh
pip install -r converter/requirements.txt
```

### 3. Converter o vídeo

```sh
python converter/convert.py
```

Isso gera `data/badapple.bin` (os coeficientes de Fourier de todos os quadros) e `media/audio.m4a`. Leva alguns minutos.

Opcional: `python converter/preview.py` salva em `data/preview/` alguns quadros com o original e a versão em Fourier lado a lado.

Opções do conversor: `--video`, `--width` (480), `--otsu`, `--min-area` (30), `--points` (512), `--harmonics` (48).

### 4. Abrir o player

Na raiz do projeto:

```sh
python -m http.server 8000
```

Abra http://localhost:8000/player/ no navegador e aperte play.

## Controles

| | |
|---|---|
| espaço | tocar / pausar |
| barra de progresso (embaixo) | clique ou arraste para pular |
| cálculos | abre a janela lateral com a fórmula e os termos ao vivo |
| ajustes (aba da janela) | harmônicos, cores da forma e do fundo, espessura e opacidade da linha da caneta |

Cada contorno tem a sua corrente de até 40 círculos, girando uma volta por quadro do clipe. Como a caneta dá a volta inteira a cada quadro, o traço dela é o próprio contorno, desenhado como uma linha branca com borda preta, visível sobre o fundo e sobre as formas.

## Estrutura

```
converter/   convert.py, preview.py, requirements.txt
player/      index.html, style.css, main.js
docs/        prints usados neste README
media/       vídeo e áudio (fora do git)
data/        coeficientes gerados (fora do git)
```
