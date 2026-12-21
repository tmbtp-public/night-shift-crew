#!/usr/bin/env python3
"""Run a scripted terminal session in a pty and record every chunk with its real timestamp."""
import json, os, pty, select, subprocess, sys, time

ROOT = "/workspace/night-shift-crew"
OUT = "/tmp/session.jsonl"

STEPS = [
    ("git log --oneline | head -8", 25),
    ("node tools/replay-tirion.mjs runs/build/step2.jsonl | tail -6", 30),
    ("node src/demo/restart.mjs", 260),
    ("npm test 2>&1 | tail -6", 90),
]

def run(cmd, limit, fh):
    master, slave = pty.openpty()
    env = dict(os.environ, PS1="$ ", TERM="dumb", NO_COLOR="1", FORCE_COLOR="0")
    proc = subprocess.Popen(["bash", "-lc", cmd], cwd=ROOT, stdin=slave, stdout=slave,
                            stderr=slave, env=env, close_fds=True)
    os.close(slave)
    start = time.time()
    while True:
        if proc.poll() is not None:
            # drain what is left
            while True:
                r, _, _ = select.select([master], [], [], 0.1)
                if not r:
                    break
                try:
                    data = os.read(master, 65536)
                except OSError:
                    break
                if not data:
                    break
                fh.write(json.dumps({"t": time.time() - start, "data": data.decode("utf-8", "replace")}) + "\n")
            break
        r, _, _ = select.select([master], [], [], 0.2)
        if r:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if data:
                fh.write(json.dumps({"t": time.time() - start, "data": data.decode("utf-8", "replace")}) + "\n")
                fh.flush()
        if time.time() - start > limit:
            proc.kill()
            break
    os.close(master)
    return proc.poll()

args = sys.argv[1:]
picked = [int(a) for a in args] if args else list(range(len(STEPS)))
mode = "a" if os.path.exists(OUT) and 0 not in picked else "w"

with open(OUT, mode) as fh:
    for index in picked:
        cmd, limit = STEPS[index]
        fh.write(json.dumps({"t": 0, "marker": f"$ {cmd}"}) + "\n")
        started = time.time()
        code = run(cmd, limit, fh)
        fh.write(json.dumps({"t": 0, "marker": f"[exit {code} after {time.time() - started:.0f}s]", "gap": True}) + "\n")
        print(f"{cmd} -> {code} in {time.time() - started:.0f}s", flush=True)
print("wrote", OUT)
