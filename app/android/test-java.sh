#!/usr/bin/env bash
# Without the Android SDK: compiles all of the app's Java and its tests against Android's own classes (about 200 MB,
# downloaded once), then runs the tests of the background service's plain Java.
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

MAIN=app/src/main/java/dev/laptopdashboard/app
TESTS=app/src/test/java/dev/laptopdashboard/app/watch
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
  javac -Xlint:unchecked -Werror -proc:none -encoding UTF-8 -d "$OUT/app" -cp "$ANDROID:$OKHTTP:$OKIO:$KOTLIN"
echo "All of the app's Java compiles against Android 16."
javac -Xlint:unchecked -Werror -proc:none -encoding UTF-8 -d "$OUT/tests" -cp "$OUT/app:$ANDROID:$JUNIT:$HAMCREST" "$TESTS"/*.java
echo "The tests compile against Android 16."

CLASSES="$(cd "$TESTS" && for t in *Test.java; do printf 'dev.laptopdashboard.app.watch.%s ' "${t%.java}"; done)"
# Twice: with the org.json that Gradle's unit tests use, and with Android's own, which is what runs on the phone.
for json in "$JSON" "$ANDROID"; do
  echo "tests with org.json from $(basename "$json")"
  # shellcheck disable=SC2086 # one word per class
  java -cp "$OUT/app:$OUT/tests:$JUNIT:$HAMCREST:$json" org.junit.runner.JUnitCore $CLASSES
done
