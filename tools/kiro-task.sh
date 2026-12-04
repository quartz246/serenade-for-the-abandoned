#!/usr/bin/env bash
# Run one Kiro build task headless and leave evidence in docs/kiro-log/<UTC>-<slug>/.
# Spec: .kiro/specs/kiro-workflow/
#   tools/kiro-task.sh [--dry-run] <slug> "<task text>"
#   tools/kiro-task.sh [--dry-run] <slug> -f <file>
#
# Edit-proof (R9): bash reads a script from disk while it runs, so Kiro editing this file mid-run
# could break the run. All code lives in functions. Bash parses a whole function, and the whole last
# line, before running them, so it never reads from this file again once main starts.
# Keep it that way: no command outside a function, and the last line stays exactly as it is.

usage() { echo 'usage: tools/kiro-task.sh [--dry-run] <slug> "<task text>" | -f <file>' >&2; exit 2; }

strip_ansi() { LC_ALL=C sed -E 's/\x1b\[[0-9;?]*[A-Za-z]//g; s/\x1b\][^\x07]*\x07//g; s/\x1b[()][A-Za-z0-9]//g; s/\r//g'; }

# Paths we never open (R5) or never list (our own logs, and live data the hub rewrites during a run).
skip_path() {
  case $1 in
    docs/kiro-log/*|data/*|.env|*/.env|.env.*|*/.env.*) return 0 ;;
    web/mystery/live/*.json|web/mystery/fleet/status.json) return 0 ;;
  esac
  return 1
}

# status_paths: dirty paths, one per line (renames: the new name).
status_paths() {
  git status --porcelain -uall 2>/dev/null | while IFS= read -r line; do
    p=${line:3}
    case $p in *' -> '*) p=${p##* -> } ;; esac
    p=${p#\"}; p=${p%\"}
    skip_path "$p" || printf '%s\n' "$p"
  done | sort -u
}

# hash_paths <file with paths>: "path<TAB>sha256" (or "-" if the file is gone).
hash_paths() {
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    if [ -f "$p" ]; then h=$(sha256sum -- "$p" | cut -d' ' -f1); else h=-; fi
    printf '%s\t%s\n' "$p" "$h"
  done < "$1" | sort
}

ticked() {
  for f in .kiro/specs/*/tasks.md; do
    [ -f "$f" ] && grep -E '^[[:space:]]*- \[[xX]\]' "$f" | sed "s|^|$f: |"
  done | sort
}

# parse_args "$@": sets DRY, SLUG, TASKFILE, TASK_ARG. Exits 2 on bad input.
parse_args() {
  DRY=0
  if [ "${1:-}" = "--dry-run" ]; then DRY=1; shift; fi
  [ $# -ge 2 ] || usage
  SLUG=$1; shift
  case $SLUG in
    [a-z0-9]*) ;;
    *) echo "bad slug: use lowercase letters, digits, dashes" >&2; exit 2 ;;
  esac
  case $SLUG in *[!a-z0-9-]*) echo "bad slug: use lowercase letters, digits, dashes" >&2; exit 2 ;; esac

  TASKFILE=""
  TASK_ARG=""
  if [ "$1" = "-f" ]; then
    [ $# -eq 2 ] || usage
    TASKFILE=$2
    case $TASKFILE in
      .env|*/.env|.env.*|*/.env.*|*kit-ear.code*) echo "refusing: will not read $TASKFILE" >&2; exit 2 ;;
    esac
    [ -f "$TASKFILE" ] || { echo "no such file: $TASKFILE" >&2; exit 2; }
    TASKFILE="$(cd "$(dirname "$TASKFILE")" && pwd)/$(basename "$TASKFILE")"
  else
    [ $# -eq 1 ] || usage
    TASK_ARG=$1
  fi
}

# R5: refuse key-looking text. Only the task text is scanned.
check_secrets() {
  SECRET_RE='sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|AKIA[A-Z0-9]{8,}|ghp_[A-Za-z0-9]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  if [ -n "$TASKFILE" ]; then
    if grep -Eq -e "$SECRET_RE" "$TASKFILE"; then echo "refusing: the task text looks like it holds a key or secret" >&2; exit 2; fi
  else
    if printf '%s' "$TASK_ARG" | grep -Eq -e "$SECRET_RE"; then echo "refusing: the task text looks like it holds a key or secret" >&2; exit 2; fi
  fi
}

# R3: files changed during the run. Writes $TMP/changed.
compute_changed() {
  status_paths > "$TMP/after.status"
  sort -u "$TMP/before.paths" "$TMP/after.status" > "$TMP/union.paths"
  hash_paths "$TMP/union.paths" > "$TMP/after.hash"
  : > "$TMP/changed"
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    if grep -Fxq -- "$p" "$TMP/before.paths"; then
      bh=$(awk -F'\t' -v p="$p" '$1==p{print $2; exit}' "$TMP/before.hash")
      ah=$(awk -F'\t' -v p="$p" '$1==p{print $2; exit}' "$TMP/after.hash")
      [ "$bh" != "$ah" ] && printf '%s\n' "$p" >> "$TMP/changed"
    else
      printf '%s\n' "$p" >> "$TMP/changed"
    fi
  done < "$TMP/union.paths"
}

# R12: session log directory of Kiro CLI.
sessions_dir() { printf '%s/.kiro/sessions/cli' "${HOME:-/nonexistent}"; }

# snapshot_sessions: names of the session files that exist now. Lists names only, opens nothing.
snapshot_sessions() {
  d=$(sessions_dir)
  if [ -d "$d" ]; then ( cd "$d" && ls -1 -- *.json 2>/dev/null | sort ) > "$TMP/before.sessions"; else : > "$TMP/before.sessions"; fi
}

# attribute_changes: R12. Sets SESS_N (sessions of this repo created during the run) and writes
# $TMP/kiro.changed: the changed files named in Kiro's write paths or shell commands.
# Runs may overlap (R10), so among those it keeps the sessions whose first user message contains the
# first 200 characters of this run's prompt; if none does it uses all of them (SESS_FALLBACK=1).
# It opens only session files that are new since the snapshot, reads cwd from the metadata of each,
# and reads the turns (.jsonl) only of those whose cwd is this repo. It prints only file names
# from $TMP/changed, never session text.
attribute_changes() {
  SESS_N=0
  SESS_FALLBACK=0
  : > "$TMP/kiro.changed"
  command -v node >/dev/null 2>&1 || return 0
  d=$(sessions_dir)
  [ -d "$d" ] || return 0
  out=$(KIRO_TASK_PREFIX=$(printf '%s' "$TASK" | head -c 200) node -e '
    const fs = require("fs"), path = require("path");
    const [dir, beforeFile, root, changedFile] = process.argv.slice(1);
    const prefix = process.env.KIRO_TASK_PREFIX || "";
    const before = new Set(fs.readFileSync(beforeFile, "utf8").split("\n").filter(Boolean));
    const changed = fs.readFileSync(changedFile, "utf8").split("\n").filter(Boolean);
    const mine = [];
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json") || before.has(f)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        if (meta && typeof meta.cwd === "string" && path.resolve(meta.cwd) === root) mine.push(f.slice(0, -5));
      } catch (e) {}
    }
    const readTurns = id => { try { return fs.readFileSync(path.join(dir, id + ".jsonl"), "utf8"); } catch (e) { return null; } };
    const firstPrompt = text => {
      for (const line of text.split("\n")) {
        if (!line) continue;
        let o; try { o = JSON.parse(line); } catch (e) { continue; }
        if (o && o.kind === "Prompt") {
          const c = o.data && o.data.content;
          return Array.isArray(c) ? c.map(x => (x && typeof x.data === "string" ? x.data : "")).join("") : "";
        }
      }
      return "";
    };
    let ids = mine, fallback = false;
    if (mine.length > 1 && prefix) {
      const hit = mine.filter(id => { const t = readTurns(id); return t !== null && firstPrompt(t).includes(prefix); });
      if (hit.length) ids = hit; else fallback = true;
    }
    const writes = new Set(), cmds = [];
    const walk = (v, key, name) => {
      if (typeof v === "string") {
        if (name === "write" && (key === "path" || key === "file_path" || key === "filePath")) writes.add(path.resolve(root, v));
        if (name === "shell" && key === "command") cmds.push(v);
      } else if (Array.isArray(v)) v.forEach(x => walk(x, key, name));
      else if (v && typeof v === "object") for (const k of Object.keys(v)) walk(v[k], k, name);
    };
    for (const id of ids) {
      const text = readTurns(id);
      if (text === null) continue;
      for (const line of text.split("\n")) {
        if (!line) continue;
        let o; try { o = JSON.parse(line); } catch (e) { continue; }
        const content = o && o.data && o.data.content;
        if (!Array.isArray(content)) continue;
        for (const c of content) if (c && c.kind === "toolUse" && c.data && c.data.input) walk(c.data.input, "", c.data.name);
      }
    }
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const named = p => {
      const abs = path.join(root, p);
      if (writes.has(abs)) return true;
      for (const form of [p, abs]) {
        const re = new RegExp("(^|[^A-Za-z0-9_./-])" + esc(form) + "($|[^A-Za-z0-9_-])");
        if (cmds.some(c => re.test(c))) return true;
      }
      return false;
    };
    console.log("SESSIONS " + ids.length);
    console.log("FALLBACK " + (fallback ? 1 : 0));
    for (const p of changed) if (ids.length && named(p)) console.log("FILE " + p);
  ' "$d" "$TMP/before.sessions" "$ROOT" "$TMP/changed" 2>/dev/null) || return 0
  SESS_N=$(printf '%s\n' "$out" | sed -n 's/^SESSIONS //p' | head -1)
  SESS_N=${SESS_N:-0}
  SESS_FALLBACK=$(printf '%s\n' "$out" | sed -n 's/^FALLBACK //p' | head -1)
  SESS_FALLBACK=${SESS_FALLBACK:-0}
  printf '%s\n' "$out" | sed -n 's/^FILE //p' > "$TMP/kiro.changed"
}

write_summary() {
  {
    echo "# Kiro run: $SLUG"
    echo
    echo "- Start (UTC): $START_ISO"
    echo "- End (UTC): $END_ISO"
    echo "- Seconds: $((END_EPOCH - START_EPOCH))"
    echo "- Kiro exit code: $KIRO_RC"
    echo "- Model: $KIRO_MODEL · Effort: $KIRO_EFFORT"
    echo "- Command: \`kiro-cli chat --no-interactive --trust-workspace --agent builder --model $KIRO_MODEL --effort $KIRO_EFFORT --trust-tools=fs_read,fs_write,grep,glob,shell <task in prompt.md>\`"
    echo
    if [ "$SESS_N" -gt 0 ]; then
      echo "## Files Kiro changed"
      echo
      if [ -s "$TMP/kiro.changed" ]; then sed 's/^/- `/; s/$/`/' "$TMP/kiro.changed"; else echo "(none)"; fi
      echo
      echo "## Other changes during the run (not Kiro's)"
      echo
      grep -Fvx -f "$TMP/kiro.changed" "$TMP/changed" > "$TMP/other.changed"
      if [ -s "$TMP/other.changed" ]; then sed 's/^/- `/; s/$/`/' "$TMP/other.changed"; else echo "(none)"; fi
      echo
      if [ "$SESS_FALLBACK" = 1 ]; then echo "No session matched the first 200 characters of this run's prompt, so all sessions of this repo created during the run were used. Runs may overlap, so some files may be credited to the wrong run."; echo; fi
      echo "Split by Kiro's own session log ($SESS_N session(s) of this repo created during the run): a file is Kiro's if it changed during the run and its path appears in one of Kiro's write paths or shell commands. Nothing from the session log is copied here."
    else
      echo "## Files changed during the run"
      echo
      if [ -s "$TMP/changed" ]; then sed 's/^/- `/; s/$/`/' "$TMP/changed"; else echo "(none)"; fi
      echo
      echo "No Kiro session log for this repo was found for this run, so these files are not split by author: any of them may have been changed by someone else."
    fi
    echo
    echo "Found by comparing \`git status --porcelain\` before and after, plus a content hash for files already dirty before the run. Another session may edit other files at the same time: concurrent edits by others cannot be fully excluded. Files under \`docs/kiro-log/\`, \`.env\` files and \`data/kit-ear.code\` are not listed or read."
    echo
    echo "## Tests ($TEST_CMD_DESC)"
    echo
    echo "- Exit code: $TEST_RC"
    echo "- Pass: $TEST_PASS"
    echo "- Fail: $TEST_FAIL"
    echo
    echo '```'
    tail -15 "$TMP/test.log" | strip_ansi | sed -E "s/($SECRET_RE)/[redacted]/g"
    echo '```'
    echo
    echo "## Spec tasks ticked during the run"
    echo
    if [ -s "$TMP/newticked" ]; then sed 's/^/- /' "$TMP/newticked"; else echo "(none)"; fi
    echo
    echo "Runner exit code: $RC"
  } > "$LOGDIR/summary.md"
}

main() {
  set -u

  parse_args "$@"

  # Always run from the repo root.
  cd "$(dirname "$0")/.." || exit 2
  ROOT=$(pwd)

  check_secrets

  TS=$(date -u +%Y%m%dT%H%M%SZ)
  LOGDIR="docs/kiro-log/${TS}-${SLUG}"

  if [ -n "$TASKFILE" ]; then TASK=$(cat "$TASKFILE"); else TASK=$TASK_ARG; fi
  # R13: model and effort, overridable from the environment.
  KIRO_MODEL=${KIRO_MODEL:-claude-opus-5.5}
  KIRO_EFFORT=${KIRO_EFFORT:-high}
  CMD=(kiro-cli chat --no-interactive --trust-workspace --agent builder --model "$KIRO_MODEL" --effort "$KIRO_EFFORT" --trust-tools=fs_read,fs_write,grep,glob,shell "$TASK")

  if [ "$DRY" = 1 ]; then
    echo "dry run: nothing is run, nothing is written"
    echo "cwd:     $ROOT"
    echo "model:   $KIRO_MODEL"
    echo "effort:  $KIRO_EFFORT"
    printf 'command: kiro-cli chat --no-interactive --trust-workspace --agent builder --model %q --effort %q --trust-tools=fs_read,fs_write,grep,glob,shell %q\n' "$KIRO_MODEL" "$KIRO_EFFORT" "$TASK"
    echo "log dir: $LOGDIR/"
    exit 0
  fi

  mkdir -p "$LOGDIR" || exit 2
  if [ -n "$TASKFILE" ]; then cp "$TASKFILE" "$LOGDIR/prompt.md"; else printf '%s' "$TASK_ARG" > "$LOGDIR/prompt.md"; fi

  TMP=$(mktemp -d) || exit 2
  trap 'rm -rf "$TMP"' EXIT

  status_paths > "$TMP/before.paths"
  hash_paths "$TMP/before.paths" > "$TMP/before.hash"
  ticked > "$TMP/before.ticked"
  snapshot_sessions

  START_EPOCH=$(date -u +%s)
  START_ISO=$(date -u +%Y-%m-%dT%H:%M:%SZ)

  # R10: no lock and no time limit; runs may overlap.
  "${CMD[@]}" 2>&1 | tee "$TMP/raw.log"
  KIRO_RC=${PIPESTATUS[0]}

  END_EPOCH=$(date -u +%s)
  END_ISO=$(date -u +%Y-%m-%dT%H:%M:%SZ)

  # Strip ANSI colour/control codes and carriage returns; redact key-looking strings.
  strip_ansi < "$TMP/raw.log" \
    | sed -E "s/($SECRET_RE)/[redacted]/g" > "$LOGDIR/output.log"

  compute_changed
  attribute_changes

  ticked > "$TMP/after.ticked"
  comm -13 "$TMP/before.ticked" "$TMP/after.ticked" > "$TMP/newticked"

  # R4: full npm test if Kiro changed a file under server/ or kit/, else the fast suite.
  # With no session log of this repo (SESS_N=0) we cannot tell Kiro's files apart, so use every changed file.
  if [ "$SESS_N" -gt 0 ]; then WHO="$TMP/kiro.changed"; else WHO="$TMP/changed"; fi
  if grep -Eq '^(server|kit)/' "$WHO" 2>/dev/null; then
    TEST_CMD_DESC="full npm test, because Kiro changed a file under server/ or kit/"
    npm test > "$TMP/test.log" 2>&1
  else
    TEST_CMD_DESC="fast suite node --test test/*.test.js, because Kiro changed nothing under server/ or kit/"
    node --test test/*.test.js > "$TMP/test.log" 2>&1
  fi
  TEST_RC=$?
  TEST_PASS=$(grep -E '^# pass ' "$TMP/test.log" | tail -1 | awk '{print $3}')
  TEST_FAIL=$(grep -E '^# fail ' "$TMP/test.log" | tail -1 | awk '{print $3}')
  TEST_PASS=${TEST_PASS:-unknown}
  TEST_FAIL=${TEST_FAIL:-unknown}

  RC=0
  if [ "$KIRO_RC" -ne 0 ]; then RC=$KIRO_RC
  elif [ "$TEST_RC" -ne 0 ]; then RC=1
  elif [ "$TEST_FAIL" != 0 ]; then RC=1
  fi

  write_summary

  echo "kiro-task: log in $LOGDIR/ (kiro=$KIRO_RC, tests pass=$TEST_PASS fail=$TEST_FAIL, exit=$RC)"
  exit "$RC"
}

main "$@"; exit $?
