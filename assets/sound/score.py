"""Makes takes of the score, and a few layers for the effects, with Stable Audio 3 (medium-base). Needs a graphics card with 16 GB or more.

    python score.py OUT_DIR

It writes several takes of everything; listen, pick, and give the picks to master.py. About 25 to 35 seconds a take on an L4.

Leave negative prompts out. With one, this model gives dull takes with left and right almost cancelling each other.
"""
import os, sys, soundfile as sf
from stable_audio_3 import StableAudioModel

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
SR = 44100; LONG = (SR * 400 // 4096) * 4096  # room to work in: takes are cut to length, not squeezed
M="TrackType: Music, VocalType: Instrumental, "
J=[]
def j(n,p,d,k,cfg=5.5): J.append((n,M+p,d,k,cfg))
j("bed_drift","Genre: Ambient, Genre: Film Score, Instruments: Cello, Double Bass, Synth Pad. A dark cinematic space ambient underscore without any drums. A very low sustained cello and double bass drone sits under a slow breathing analog synth pad, with distant bowed metal and a faint high shimmer. Desolate, immense, patient, lonely. Hard science fiction film, deep reverb, spacious and detailed.",200,6)
j("bed_canyon","Genre: Film Score, Genre: Dark Ambient, Instruments: Strings, French Horns, Sub Bass. A slow beatless orchestral underscore. Low strings swell and recede like breathing, cold distant french horns hold long notes, granular dust-like texture on top. Awe and danger, a giant canyon of broken rock in deep space. Recorded in a large hall, wide dynamic range.",200,6)
j("bed_ice","Genre: Ambient, Genre: Minimal, Instruments: Bowed Vibraphone, Violin Harmonics, Low Drone. Cold, glassy and slow. Bowed vibraphone and high violin harmonics drift over a deep soft drone, with long icy reverb tails and no percussion. Isolation, melancholy, frozen moon, suspense film score.",200,6)
j("bed_wreck","Genre: Dark Ambient, Genre: Industrial, Instruments: Contrabass Clarinet, Prepared Piano, Bowed Metal. Beatless and sparse. Groaning resonant metal, a low contrabass clarinet, single detuned piano notes far apart in a huge reverb. A graveyard of dead ships, ominous and sad, horror film underscore.",200,6)
j("bed_dread","Genre: Film Score, Genre: Drone, Instruments: Low Brass, Choir Pad, Sub Bass, Synthesizer. Enormous slow brass swells rise from far away over a rumbling sub bass drone and a wordless choir-like pad. No drums. A dying star is expanding behind you: overwhelming scale, awe and terror, slowly growing.",200,6)
j("fight_hunt","Genre: Film Score, Genre: Action, Instruments: Taiko, Low Toms, Muted Metal, Double Bass. 120 BPM. Tense, dry, gritty chase percussion from a war film. Low taiko and toms drive relentlessly, muted metallic hits answer, a ticking pulse and short staccato basses underneath. No melody, dark and urgent.",130,6,6)
j("fight_steel","Genre: Industrial, Genre: Film Score, Instruments: Drums, Anvil, Distorted Synth Bass. 120 BPM. Heavy cinematic war drums with struck steel plates and anvils over a distorted pulsing synth bass. Brutal, mechanical, dark, a space battle at close range. No melody.",130,6,6)
j("fight_pulse","Genre: Thriller, Genre: Film Score, Instruments: Double Bass, Cello, Analog Synth Bass, Orchestral Bass Drum. 120 BPM. Low staccato string ostinato on one note with a deep pulsing analog bass and sparse giant drum hits. Suspense that keeps tightening, modern science fiction thriller score.",130,6,6)
j("fight_capital","Genre: Epic, Genre: Film Score, Instruments: Taiko Ensemble, Trombones, Tuba, Sub Bass. 120 BPM. Massive taiko ensemble with thunderous low brass stabs and sub bass impacts. A colossal warship arrives. Enormous, dreadful, slow and heavy, dark orchestral battle music.",130,6,6)
j("title","Genre: Film Score, Genre: Neoclassical, Instruments: Solo Cello, Strings, French Horn, Synth Pad. A slow, dark, beautiful main title for a hard science fiction film. A solitary cello line over a vast low drone, then distant swelling horns and strings. A star has died. Awe, grief and dread, intimate then immense, no drums.",170,8)
j("dead","Genre: Film Score, Instruments: Cello, Bowed Metal, Sub Bass. One deep impact, then a long decaying low string and bowed metal drone that fades into silence. Loss, emptiness, end of a science fiction film.",24,6)
def s(n,p,d,k=8,cfg=5.0): J.append(("sfx_"+n,"TrackType: SFX, "+p,d,k,cfg))
s("rail_fire","A massive electromagnetic railgun fires once: a violent supersonic crack and electrical discharge at the very start, a deep recoil thump, then a long metallic ringing tail. Recorded close with a huge natural outdoor decay, aggressive and heavy.",5)
s("rail_charge","A heavy industrial capacitor bank charging up. A rising electrical whine with crackling arcs and transformer buzz that climbs steadily in pitch and tension for three seconds.",3)
s("mine_open","A gravitational implosion. A reversed suck of air collapses into a deep sub bass drop with stressed, groaning metal. Science fiction film sound design.",5)
s("mine_hold","A continuous deep unstable drone, slow throbbing sub bass with low distorted resonance. Steady, ominous science fiction energy hum.",10,6)
s("shock_wave","A colossal shockwave hits a spacecraft. Low rumble approaches, a thunderous boom, the hull shakes with rattling metal, and the rumble dies away.",8)
s("shield_hit","An energy shield struck by a heavy projectile. A dull heavy thud with an electric crackle and a short plasma sizzle that dies fast.",2.5)
s("tether_strain","A thick steel cable under extreme tension, creaking, groaning and pinging as if about to snap. Close microphone, dry.",8,6)

m = StableAudioModel.from_pretrained("medium-base")
for n, p, d, k, cfg in J:
    for i in range(k):
        a = m.generate(prompt=p, duration=d, steps=60, cfg_scale=cfg, seed=1000 + i * 77, sample_size=LONG)[0].float().cpu().numpy()
        sf.write(f"{OUT}/{n}_{i}.flac", a.T / max(abs(a).max(), 1e-6) * .97, SR, subtype="PCM_24"); print(n, i, flush=True)
