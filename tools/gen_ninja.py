#!/usr/bin/env python3
"""Generate the ninja pose sheets (4 colours x 2 sheets) through the images command."""
import subprocess, sys, concurrent.futures as cf
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets' / 'sheets'
OUT.mkdir(parents=True, exist_ok=True)

COLORS = {
    'black': ('jet black', 'black'),
    'red': ('crimson red', 'red'),
    'blue': ('royal blue', 'blue'),
    'green': ('deep green', 'green'),
}

A_POSES = ("(1) standing idle facing right, (2) tiptoe sneaking to the right with one knee raised, "
           "(3) sudden stop with arms out, alarmed, (4) crouching very low flat and small, "
           "(5) hanging from above by both hands, arms straight up, legs tucked, "
           "(6) peeking out and leaning forward cautiously")
B_POSES = ("(1) running to the right while hugging something in front of the chest with both arms, "
           "(2) panicking with arms flailing up and sweat drops, mouth open in a comic scream, "
           "(3) crouching with a ninja hand seal, small puff of pale smoke around the feet, "
           "(4) cheering victory with both arms raised high, jumping, "
           "(5) tumbling backwards comically, one leg up, dizzy, "
           "(6) bowing cheerfully with hands together")

def prompt(color_word, poses):
    return (f"Character pose sheet on a 3 columns by 2 rows grid: six copies of the same cute chibi ninja, "
            f"2.5 head proportion, glossy 3D anime figurine style, Edo-period Japanese ninja in a {color_word} "
            f"cloth outfit with a {color_word} headband and {color_word} mask, big expressive eyes, "
            f"each cell one centered full-body pose with wide white margins: {poses}. "
            f"Pure white seamless background, soft studio lighting, no props, no text, no shadow")

jobs = []
for key, (word, _) in COLORS.items():
    jobs.append((f'ninja-{key}-a.png', prompt(word, A_POSES)))
    jobs.append((f'ninja-{key}-b.png', prompt(word, B_POSES)))

def run(job):
    name, p = job
    dest = OUT / name
    r = subprocess.run(['images', p, '--out', str(dest)], capture_output=True, text=True, timeout=300)
    return name, r.returncode, dest.exists()

which = sys.argv[1:] or [j[0] for j in jobs]
sel = [j for j in jobs if j[0] in which]
with cf.ThreadPoolExecutor(max_workers=4) as ex:
    for name, code, ok in ex.map(run, sel):
        print(name, code, ok, flush=True)
