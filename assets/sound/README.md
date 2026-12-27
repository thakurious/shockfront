# Sound

Two things are built here. The game only ships the results.

| Result | Made from | By |
|---|---|---|
| `public/sfx/bank.bin`: every effect, 62 cues and about 120 recordings | Professional field and studio recordings, layered | `build.py`, following the recipes in `cues.py` |
| `public/music/*.ogg`: the score | Stable Audio 3 (medium-base), prompts in `score.py` | `score.py` on a graphics card with 16 GB or more, then `master.py` |

## Effects

The recordings come from the free Sonniss GameAudioGDC bundles. They're real guns, metal, machinery and explosions recorded at 96 or 48 kHz. `sources.tsv` lists each one: its short name here, its file name, and the archive it's in. Put them in one folder under their short names, then:

```bash
cd assets/sound
uv run --with numpy --with scipy --with soundfile python build.py <recordings> ../../public/sfx [<generated effects>]
```

A cue is a few recordings on top of each other: a crack, a body, a tail, some machinery. Most have several variants, so nothing repeats exactly. The sound engine is in `src/sound`.

## Licences

- **Recordings**: Sonniss GameAudioGDC licence. Free in finished games, no credit needed. The sounds may not be passed on as sounds, and **may not be used to train or feed AI models**. That's why the recordings aren't in this repository. If the repository is ever made public, check whether `bank.bin` may stay in it: it holds mixes, not the originals, but anyone could take it apart.
- **Score**: Stability AI Community Licence. Free while the owner's yearly revenue is under US$1 million; commercial use needs a (free) registration at stability.ai/community-license. You own what it makes, but may not train a foundation model on it.
