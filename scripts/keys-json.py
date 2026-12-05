#!/usr/bin/env python3
"""Text-preserving edits of Herdr's keys.json.

  keys-json.py holder <file> <chord>                  sections and actions bound to <chord>
  keys-json.py add    <file> <section> <chord> <action>
  keys-json.py remove <file> <section> <chord> <action>   only if the chord still maps to <action>

Edits splice text instead of re-serializing, so key order, indentation and
escapes such as "\\u001b" stay exactly as the person (or Herdr) wrote them.
Every edit is checked by parsing the result and comparing it with the
intended dictionary before the file is replaced. Just before the replace the
file is read again; if anyone changed it since this edit read it, nothing is
written and the command fails (run it again). Editors and Herdr take no lock,
so this narrows the race to the read-back and the rename instead of the whole edit.
"""

import json
import os
import sys
import tempfile

WS = " \t\r\n"


def skip_ws(s, i):
    while i < len(s) and s[i] in WS:
        i += 1
    return i


def end_of_string(s, i):
    i += 1
    while s[i] != '"':
        i += 2 if s[i] == "\\" else 1
    return i + 1


def end_of_value(s, i):
    if s[i] == '"':
        return end_of_string(s, i)
    if s[i] in "{[":
        depth = 0
        while True:
            c = s[i]
            if c == '"':
                i = end_of_string(s, i)
                continue
            if c in "{[":
                depth += 1
            elif c in "}]":
                depth -= 1
                if depth == 0:
                    return i + 1
            i += 1
    while i < len(s) and s[i] not in ",}]" + WS:
        i += 1
    return i


def members(s, brace):
    """Members of the object whose '{' is at `brace`: (key, key_start, value_start, value_end), and its '}' index."""
    out = []
    i = skip_ws(s, brace + 1)
    if s[i] == "}":
        return out, i
    while True:
        key_start = i
        key_end = end_of_string(s, i)
        key = json.loads(s[key_start:key_end])
        i = skip_ws(s, key_end)
        i = skip_ws(s, i + 1)
        value_end = end_of_value(s, i)
        out.append((key, key_start, i, value_end))
        i = skip_ws(s, value_end)
        if s[i] == "}":
            return out, i
        i = skip_ws(s, i + 1)


def chord_id(chord):
    parts = chord.lower().split("-")
    key = parts[-1] if parts[-1] else "-"
    mods = sorted(p for p in parts[:-1] if p)
    return tuple(mods), key


def indent_before(s, pos):
    line_start = s.rfind("\n", 0, pos) + 1
    return s[line_start:pos] if s[line_start:pos].strip() == "" else None


def write_checked(path, original, text, expected):
    if json.loads(text) != expected:
        sys.exit("keys-json: edit would change more than intended; file left as it was")
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), prefix=".keys-json-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.chmod(tmp, os.stat(path).st_mode & 0o777)
        if open(path, encoding="utf-8").read() != original:
            sys.exit(f"keys-json: {path} changed while it was being edited; nothing written, run again")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def cmd_holder(path, chord):
    data = json.load(open(path, encoding="utf-8"))
    want = chord_id(chord)
    for section, binds in data.items():
        if isinstance(binds, dict):
            for k, v in binds.items():
                if chord_id(k) == want:
                    print(f"{section}\t{k}\t{v}")


def cmd_add(path, section, chord, action):
    s = open(path, encoding="utf-8").read()
    data = json.loads(s)
    held = [f"[{sec}] {k}" for sec, binds in data.items() if isinstance(binds, dict) for k in binds if chord_id(k) == chord_id(chord)]
    if held:
        sys.exit(f"keys-json: {chord} is already bound ({', '.join(held)}); nothing written")
    expected = json.loads(s)
    expected.setdefault(section, {})[chord] = action
    original = s
    root = skip_ws(s, 0)
    top, top_close = members(s, root)
    entry = f"{json.dumps(chord)}: {json.dumps(action)}"
    sec = next((m for m in top if m[0] == section), None)
    if sec is None:
        inner = (indent_before(s, top[0][1]) if top else None) or "  "
        block = f"{json.dumps(section)}: {{\n{inner * 2}{entry}\n{inner}}}"
        if top:
            last_end = top[-1][3]
            s = s[:last_end] + f",\n{inner}{block}" + s[last_end:]
        else:
            s = s[:top_close] + f"\n{inner}{block}\n" + s[top_close:]
    else:
        if not isinstance(data[section], dict):
            sys.exit(f"keys-json: section {section!r} is not an object")
        binds, close = members(s, sec[2])
        if binds:
            ind = indent_before(s, binds[-1][1]) or "    "
            last_end = binds[-1][3]
            s = s[:last_end] + f",\n{ind}{entry}" + s[last_end:]
        else:
            outer = indent_before(s, sec[1]) or "  "
            s = s[: sec[2] + 1] + f"\n{outer}  {entry}\n{outer}" + s[close:]
    write_checked(path, original, s, expected)


def cmd_remove(path, section, chord, action):
    s = open(path, encoding="utf-8").read()
    data = json.loads(s)
    if not isinstance(data.get(section), dict) or data[section].get(chord) != action:
        print("absent")
        return
    original = s
    expected = json.loads(s)
    del expected[section][chord]
    top, _ = members(s, skip_ws(s, 0))
    sec = next(m for m in top if m[0] == section)
    binds, close = members(s, sec[2])
    idx = next(i for i, m in enumerate(binds) if m[0] == chord)
    _, key_start, _, value_end = binds[idx]
    if idx + 1 < len(binds):
        start = s.rfind("\n", 0, key_start) + 1 if indent_before(s, key_start) is not None else key_start
        end = binds[idx + 1][1]
        end = s.rfind("\n", 0, end) + 1 if indent_before(s, end) is not None else end
    elif idx > 0:
        start = binds[idx - 1][3]
        end = value_end
    else:
        start = sec[2] + 1
        end = close
    s = s[:start] + s[end:]
    write_checked(path, original, s, expected)
    print("removed")


def main(argv):
    if len(argv) >= 3 and argv[0] == "holder":
        return cmd_holder(argv[1], argv[2])
    if len(argv) == 5 and argv[0] == "add":
        return cmd_add(*argv[1:])
    if len(argv) == 5 and argv[0] == "remove":
        return cmd_remove(*argv[1:])
    sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
