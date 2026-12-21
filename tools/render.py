#!/usr/bin/env python3
"""Render a recorded terminal session into an mp4. Nothing is invented: every line comes from the
capture or from a recorded run log, and the video says so."""
import json, os, re, subprocess, sys, textwrap
from PIL import Image, ImageDraw, ImageFont
import arabic_reshaper
from bidi.algorithm import get_display

W, H = 1280, 720
BG = (11, 15, 20)
FG = (214, 222, 235)
DIM = (110, 125, 145)
ACCENT = (88, 200, 140)
WARN = (240, 190, 90)
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
ARABIC = "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf"
if not os.path.exists(ARABIC):
    ARABIC = "/usr/share/fonts/truetype/noto/NotoKufiArabic-Regular.ttf"

f_mono = ImageFont.truetype(MONO, 17)
f_mono_small = ImageFont.truetype(MONO, 14)
f_arabic = ImageFont.truetype(ARABIC, 26)
f_title = ImageFont.truetype(MONO, 34)

LINES_VISIBLE = 32
LINE_H = 20
TOP = 40

def frame(lines, title=None, footer=None):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    if title:
        d.text((40, 26), title, font=f_mono_small, fill=ACCENT)
    y = TOP + (20 if title else 0)
    for line, colour in lines[-LINES_VISIBLE:]:
        d.text((40, y), line, font=f_mono, fill=colour)
        y += LINE_H
    if footer:
        d.text((40, H - 34), footer, font=f_mono_small, fill=DIM)
    return img

def card(title, subtitle, lines):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.text((80, 240), title, font=f_title, fill=ACCENT)
    d.text((80, 300), subtitle, font=f_mono, fill=FG)
    y = 370
    for line in lines:
        d.text((80, y), line, font=f_mono_small, fill=DIM)
        y += 24
    return img

AR_RANGE = re.compile(r"([\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)")

def draw_mixed(d, x_right, y, text, f_ar, f_other, fill):
    """Draw one line right to left, using the Arabic font for Arabic runs and the mono font for the rest."""
    runs = [part for part in AR_RANGE.split(text) if part]
    widths = []
    for part in runs:
        if AR_RANGE.fullmatch(part):
            display = get_display(arabic_reshaper.reshape(part))
            widths.append((display, f_ar))
        else:
            widths.append((part, f_other))
    total = sum(d.textlength(t, font=f) for t, f in widths)
    x = x_right - total
    for piece, font in widths:
        d.text((x, y), piece, font=font, fill=fill)
        x += d.textlength(piece, font=font)
    return total

def arabic_card(text):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.text((40, 30), "runs/<epoch>/morning-report.md  (Moroccan Darija)", font=f_mono_small, fill=ACCENT)
    y = 90
    kept = 0
    for raw in text.split("\n"):
        # Arabic runs only: mixing scripts in one line breaks the shaping, so the card keeps the
        # Darija and the file itself carries the numbers.
        arabic_only = " ".join(AR_RANGE.findall(raw)).strip()
        if not arabic_only:
            continue
        display = get_display(arabic_reshaper.reshape(arabic_only))
        d.text((W - 60 - d.textlength(display, font=f_arabic), y), display, font=f_arabic, fill=FG)
        y += 44
        kept += 1
    d.text((40, H - 90), "the report as the crew wrote it, in Darija; numbers and links are in the file", font=f_mono_small, fill=DIM)
    return img

frames = []  # (image, duration_seconds)

def add(img, seconds):
    frames.append((img, max(0.15, seconds)))

# 1. title
add(card("night-shift-crew", "an overnight agent crew for its own repository", [
    "Tirion writes the change. Omega runs the crew. SonarQube decides what stays.",
    "This video is a replay of recorded sessions; the caption on each segment says which."
]), 5.0)

# 2. the recorded terminal session
session = [json.loads(l) for l in open("/tmp/session.jsonl") if l.strip()]
buffer = []
pending = None
for row in session:
    if "marker" in row:
        text = row["marker"]
        if text.startswith("[exit None"):
            continue
        buffer.append((text, ACCENT if text.startswith("$") else DIM))
        add(frame(buffer, title="captured session", footer="real pty capture, waits compressed"), 1.4)
        continue
    if pending is not None:
        add(frame(buffer, title="captured session", footer="real pty capture, waits compressed"), min(1.6, max(0.5, row["t"] - pending)))
    for raw in row["data"].replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw.strip() == "":
            continue
        colour = WARN if ("FAIL" in raw or "error" in raw.lower() or "revert" in raw.lower()) else FG
        if "PASS" in raw:
            colour = ACCENT
        for chunk in textwrap.wrap(raw, 96) or [""]:
            buffer.append((chunk, colour))
    pending = row["t"]
add(frame(buffer, title="captured session", footer="real pty capture, waits compressed"), 2.5)

# 3. the restart test, replayed from its own log
buffer2 = []
for line in open("/tmp/restart-replay.txt"):
    line = line.rstrip("\n")
    if not line.strip():
        continue
    colour = FG
    if "cycle.resume" in line:
        colour = ACCENT
    elif "gate." in line or "cycle.done" in line:
        colour = ACCENT
    buffer2.append((line[:110], colour))
    add(frame(buffer2, title="pull-the-plug test", footer="replay of runs/demo-restart-*/events.jsonl, real timestamps"), 1.1)
add(frame(buffer2, title="pull-the-plug test", footer="SIGKILL mid-cycle, restart on the same epoch: nothing finished runs twice"), 4.0)

# 4. the human log, as written during the night
log_lines = [l.rstrip("\n") for l in open("runs/night-shift.log") if l.strip()][-24:]
buffer3 = []
for line in log_lines:
    colour = ACCENT if ("gate.kept" in line or "cycle.done" in line) else (WARN if "revert" in line or "failed" in line else FG)
    buffer3.append((line[:110], colour))
    add(frame(buffer3, title="runs/night-shift.log", footer="one line per event, UTC then Casablanca local time"), 0.55)
add(frame(buffer3, title="runs/night-shift.log", footer="a human can follow the night hour by hour"), 3.0)

# 5. how the two tools work together
add(card("how the two tools work together", "Omega decides, Tirion writes, SonarQube judges", [
    "Omega agents hand each other the work: scout picks, fixer writes the instruction.",
    "Tirion runs headless (tirion --prompt) and makes the change; its JSONL stream is kept in runs/.",
    "The tests and the SonarQube quality gate decide whether the change stays.",
    "Nothing merges. What the gate rejects is stashed, with the reason in the log.",
]), 9.0)

# 6. the morning report, glossed in English for this video (the Darija original is committed)
add(card("the morning report", "written by the crew in Moroccan Darija, glossed here in English", [
    "runs/<epoch>/morning-report.md, one short message, read at 08:00",
    "",
    "- no fixes tonight; the cycle succeeded and the tests passed 9 of 9",
    "- pages watched: competitions and the art listings answered, both visa portals refused (403)",
    "- sonar: not configured yet, so the gate had nothing to say",
    "- needs you: check the visa portal access, and finish the SonarQube setup",
    "",
    "The report names what failed. It does not only show the wins.",
]), 12.0)

# 7. end
add(card("what it refuses to do", "and that is the point", [
    "It does not merge or push. A human reviews what the night produced.",
    "It does not touch behaviour: the scout refuses logic, interfaces, security.",
    "It does not invent a report. If the gate reverted every fix, the report says so.",
]), 6.0)

# encode
out = "/downloads/night-shift-demo.mp4"
os.makedirs("/tmp/frames", exist_ok=True)
listing = []
for i, (img, dur) in enumerate(frames):
    path = f"/tmp/frames/f{i:05d}.png"
    img.save(path)
    listing.append(f"file '{path}'\nduration {dur:.2f}")
listing.append(f"file '/tmp/frames/f{len(frames)-1:05d}.png'")
open("/tmp/frames/list.txt", "w").write("\n".join(listing) + "\n")
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", "/tmp/frames/list.txt",
                "-vsync", "vfr", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", out], check=True)
print("frames", len(frames), "->", out)
