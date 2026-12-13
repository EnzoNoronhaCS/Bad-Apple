# Bad Apple em Fourier

O clipe de "Bad Apple!!" desenhado num plano cartesiano com séries de Fourier: cada silhueta do vídeo vira uma soma de círculos girando, e a música toca sincronizada.

- Repositório: https://github.com/EnzoNoronhaCS/Bad-Apple
- Autor: [EnzoNoronhaCS](https://github.com/EnzoNoronhaCS)

> **O vídeo e o áudio não estão no repositório.** O clipe e a música são de terceiros. Aqui só tem o código. Para rodar, use a sua própria cópia do vídeo.

## Como funciona

1. **Contornos.** O conversor em Python lê o vídeo quadro a quadro, separa preto e branco e acha o contorno de cada forma (e dos buracos dentro delas).
2. **Fourier.** Cada contorno vira uma lista de pontos `x + iy`. A transformada de Fourier reescreve essa lista como uma soma de termos `cₖ · e^(i·k·t)`. Cada termo é um círculo de raio `|cₖ|` que gira `k` vezes por volta.
3. **Epiciclos.** Encaixando os círculos um na ponta do outro, a ponta da corrente passa exatamente pelo contorno. Com poucos termos a forma derrete; com 97 ela fica fiel.
4. **Player.** O navegador lê os coeficientes, soma os termos e preenche as formas com a regra even-odd, para que os buracos fiquem vazados. O tempo do áudio decide qual quadro aparece.

## Rodar com a sua cópia do vídeo

Precisa de Python 3, ffmpeg e um navegador.

```sh
git clone https://github.com/EnzoNoronhaCS/Bad-Apple.git
cd Bad-Apple
mkdir media
```

Coloque o vídeo do clipe (`.mp4`) dentro de `media/`. Depois:

```sh
python -m venv .venv
source .venv/bin/activate        # no Fish: source .venv/bin/activate.fish
pip install -r converter/requirements.txt

python converter/convert.py      # gera data/badapple.bin e media/audio.m4a
python converter/preview.py      # opcional: compara original e Fourier em data/preview/

python -m http.server 8000
```

Abra http://localhost:8000/player/.

Opções do conversor: `--video`, `--width` (480), `--otsu`, `--min-area` (30), `--points` (512), `--harmonics` (48).

## Controles

| | |
|---|---|
| espaço | tocar / pausar |
| `C` | alterna entre modo normal e modo caos |
| barra de progresso | clique ou arraste para pular |
| cálculos | fórmula, termos ao vivo e ajustes (cores, harmônicos, rastro) |

- **Modo normal:** uma corrente de até 40 círculos no maior contorno, girando devagar, com rastro.
- **Modo caos:** correntes em todos os contornos, girando uma volta por quadro do clipe.

## Estrutura

```
converter/   convert.py, preview.py, requirements.txt
player/      index.html, style.css, main.js
media/       vídeo e áudio (fora do git)
data/        coeficientes gerados (fora do git)
```
