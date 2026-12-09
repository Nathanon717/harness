#!/usr/bin/env bash
# Runs the web E2E scenarios in the WSL checkout, skipping every scenario that has already passed.
# Passing files are recorded in $LOG_DIR/passed.txt as soon as they pass, so a killed run
# keeps its progress. Delete that file to start over from scratch.
# Scenarios run in batches (default 10 files) so each batch starts a fresh app: a single
# 381-scenario run got the app OOM-killed in the 6 GB VM.
# The terminal shows one line per scenario file ([n/total] PASS|FAIL|SKIP name); each batch's
# full output goes to $LOG_DIR/batch-NN.log.
# Usage: TEST_ROOT=<test root> run-e2e-web.sh [batch-size] [scenario names...]
#   TEST_ROOT holds the WSL checkout (repo/) and pinned tools (tools/); see fork/setup.md.
#   LOG_DIR is $E2E_LOG_DIR if set, else $TEST_ROOT/logs/e2e-web.
#   With names (e.g. xlsx-foo or xlsx-foo.e2e.ts), runs only those that haven't passed.
batch=${1:-10}
shift
only=("$@")

pkill -f KotlinCompileDaemon
: "${TEST_ROOT:?set TEST_ROOT to the WSL test root, see fork/setup.md}"
export TEST_ROOT
export PATH="$TEST_ROOT/tools/node_modules/.bin:$HOME/.local/node-bootstrap/bin:$HOME/.local/git-2.56.1-bin:$HOME/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
cd "$TEST_ROOT/repo" || exit 1
export T3CODE_DEV_MEMORY_LIMIT_GB=6 T3_SCENARIO_INHERIT_ENV=T3CODE_DEV_MEMORY_LIMIT_GB
logdir=${E2E_LOG_DIR:-$TEST_ROOT/logs/e2e-web}
passed_file=$logdir/passed.txt
mkdir -p "$logdir"
touch "$passed_file"
prefix=batch
[ ${#only[@]} -gt 0 ] && prefix=rerun
rm -f "$logdir"/"$prefix"-*.log

# Web scenarios: every .e2e.ts file except the iOS-only ones (those import the mobile helpers).
mapfile -t all < <(cd scripts && grep -L -E 't3-mobile' scenarios/*.e2e.ts)
todo=()
for f in "${all[@]}"; do
  if [ ${#only[@]} -gt 0 ]; then
    want=0
    for o in "${only[@]}"; do
      o=${o#scenarios/}
      [[ $f == "scenarios/${o%.e2e.ts}.e2e.ts" ]] && want=1
    done
    [ $want -eq 1 ] || continue
  fi
  grep -qxF "$f" "$passed_file" || todo+=("$f")
done
total=${#todo[@]}
echo "${#all[@]} web scenarios, $(wc -l < "$passed_file") already passed, running $total"
echo "Full output in $logdir"

n=0 pass=0 fail=0 skip=0 failed=() b=0
for ((i = 0; i < total; i += batch)); do
  b=$((b + 1))
  log=$(printf '%s/%s-%02d.log' "$logdir" "$prefix" "$b")
  # Process substitution keeps the loop in this shell so the counters survive across batches.
  while IFS= read -r line; do
    # File-level result lines start with one space, a status mark, then "|web| scenarios/...".
    if [[ $line =~ ^\ (✓|❯|×|↓)\ \|web\|\ (scenarios/[^ ]+) ]]; then
      n=$((n + 1))
      file=${BASH_REMATCH[2]}
      case ${BASH_REMATCH[1]} in
        ✓) status="PASS"; pass=$((pass + 1)); echo "$file" >> "$passed_file" ;;
        ↓) status="SKIP"; skip=$((skip + 1)) ;;
        *) status="FAIL"; fail=$((fail + 1)); failed+=("$file") ;;
      esac
      printf '[%d/%s] %s %s\n' "$n" "$total" "$status" "${file#scenarios/}"
    elif [[ $line == *APP_UNREACHABLE* ]]; then
      echo "  !! batch $b: app died (APP_UNREACHABLE), see $log"
    fi
  done < <(vp run scenarios --target web "${todo[@]:i:batch}" 2>&1 | tee "$log" | sed -u 's/\x1b\[[0-9;]*m//g')
done

echo "Done: $pass passed, $fail failed, $skip skipped ($n files)"
for f in "${failed[@]}"; do echo "  FAIL ${f#scenarios/}"; done
[ "$fail" -eq 0 ] && [ "$skip" -eq 0 ]
