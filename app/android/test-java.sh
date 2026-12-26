#!/usr/bin/env bash
# Without the Android SDK: compiles all of the app's Java and its tests against Android's own classes (about 200 MB,
# downloaded once), then runs the tests of the app's plain Java.
# Downloads are kept in $DASHY_JAVA_CACHE (default ~/.cache/dashy-java), outside the repository.
set -euo pipefail
cd "$(dirname "$0")"
CACHE="${DASHY_JAVA_CACHE:-$HOME/.cache/dashy-java}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
mkdir -p "$CACHE"

get() { # group path, artifact, version -> the jar's path
  local f="$CACHE/$2-$3.jar"
  if [ ! -s "$f" ]; then
    echo "downloading $2 $3" >&2
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 -o "$f.part" "https://repo1.maven.org/maven2/$1/$2/$3/$2-$3.jar"
    mv "$f.part" "$f"
  fi
  printf %s "$f"
}
JUNIT="$(get junit junit 4.13.2)"
HAMCREST="$(get org/hamcrest hamcrest-core 1.3)"
JSON="$(get org/json json 20240303)"

ANDROID="$(get org/robolectric android-all 16-robolectric-13921718)" # Android 16 = API 36 = compileSdk
OKHTTP="$(get com/squareup/okhttp3 okhttp 4.12.0)"
OKIO="$(get com/squareup/okio okio-jvm 3.6.0)"
KOTLIN="$(get org/jetbrains/kotlin kotlin-stdlib 1.8.21)"
TINK="$(get com/google/crypto/tink tink-android 1.20.0)"

MAIN=app/src/main/java/dev/laptopdashboard/app
TESTS=app/src/test/java/dev/laptopdashboard/app
mkdir -p "$OUT/app" "$OUT/tests" "$OUT/gen/dev/laptopdashboard/app"
# what the Android build generates from res/
{ echo 'package dev.laptopdashboard.app; public final class R { public static final class drawable {'
  i=0; for f in app/src/main/res/drawable/*; do n="$(basename "$f")"; echo "public static final int ${n%%.*} = $((++i));"; done
  echo '} }'; } > "$OUT/gen/dev/laptopdashboard/app/R.java"

# Everything is compiled against Android's classes, as the Android build does. Its org.json differs from the one on
# Maven Central (JSONException is checked, many methods are missing), so that one is not even on this classpath.
# test-stubs/ stands in for Capacitor and androidx, which are not on Maven Central. The Android jar has no java.*, so
# those classes come from the desktop: check by hand that a java.* class or method you add exists on Android 7.
find "$MAIN" "$OUT/gen" test-stubs -name '*.java' -print0 | xargs -0 \
  javac -Xlint:unchecked -Werror -proc:none -encoding UTF-8 -d "$OUT/app" -cp "$ANDROID:$OKHTTP:$OKIO:$KOTLIN:$TINK"
echo "All of the app's Java compiles against Android 16."
javac -Xlint:unchecked -Werror -proc:none -encoding UTF-8 -d "$OUT/tests" -cp "$OUT/app:$ANDROID:$JUNIT:$HAMCREST:$OKHTTP:$OKIO:$KOTLIN:$TINK" "$TESTS"/*/*.java
echo "The tests compile against Android 16."

CLASSES="$(cd "$TESTS" && for t in */*Test.java; do t="${t%.java}"; printf 'dev.laptopdashboard.app.%s ' "${t/\//.}"; done)"
# Twice: with the org.json that Gradle's unit tests use, and with Android's own, which is what runs on the phone.
for json in "$JSON" "$ANDROID"; do
  echo "tests with org.json from $(basename "$json")"
  # shellcheck disable=SC2086 # one word per class
  java -cp "$OUT/app:$OUT/tests:$JUNIT:$HAMCREST:$json:$OKHTTP:$OKIO:$KOTLIN:$TINK" org.junit.runner.JUnitCore $CLASSES
done

# The joined-up check: the real laptop program with stand-ins for Windows (FAKE=1), in a folder of its own.
AGENT=../../agent
if ! command -v node >/dev/null || [ ! -d "$AGENT/node_modules" ]; then
  echo "LiveAgentTest skipped: it needs Node and the laptop program's packages (cd agent && npm ci)."
  exit 0
fi
LIVE="$OUT/live"
mkdir -p "$LIVE/received" "$LIVE/agent"
cp -r "$AGENT/src" "$AGENT/package.json" "$LIVE/agent/"
ln -s "$(cd "$AGENT/node_modules" && pwd -P)" "$LIVE/agent/node_modules"
printf '{"token":"%s","port":%d}\n' "$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')" $((20000 + RANDOM % 20000)) > "$LIVE/agent/config.json"
# A build machine may have no home-network address: the program is told it has one (the test uses 127.0.0.1).
NET="data:text/javascript,import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';"
NET+="os.networkInterfaces=()=>({lan:[{family:'IPv4',internal:false,address:'192.168.1.2'}]});syncBuiltinESMExports()"
FAKE=1 NO_BROWSER=1 DASHY_FAKE_FILES_DIR="$LIVE/received" node --import "$NET" "$LIVE/agent/src/main.ts" > "$LIVE/agent.log" 2>&1 &
AGENT_PID=$!
trap 'kill "$AGENT_PID" 2>/dev/null || true; wait "$AGENT_PID" 2>/dev/null || true; rm -rf "$OUT"' EXIT
for _ in $(seq 100); do [ -s "$LIVE/agent/ui.json" ] && break; sleep 0.1; done
[ -s "$LIVE/agent/ui.json" ] || { echo "The laptop program didn't start:"; cat "$LIVE/agent.log"; exit 1; }
# the test reads the program's settings and puts its files in one folder
ln -s agent/config.json "$LIVE/config.json"; ln -s agent/ui.json "$LIVE/ui.json"; ln -s agent/outbox "$LIVE/outbox"
echo "joined-up check against the laptop program"
DASHY_LIVE_DIR="$LIVE" java -cp "$OUT/app:$OUT/tests:$JUNIT:$HAMCREST:$JSON:$OKHTTP:$OKIO:$KOTLIN:$TINK" org.junit.runner.JUnitCore \
  dev.laptopdashboard.app.files.LiveAgentTest || { tail -30 "$LIVE/agent.log"; exit 1; }
