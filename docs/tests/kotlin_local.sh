#!/bin/sh
# Локальный запуск тестов Kotlin без Android SDK и Maven: нужен только Gradle (в его папке lib лежат компилятор Kotlin и JUnit).
# Проверяются файлы без Android: Guard.kt, Texts.kt, UpdateRules.kt, GithubRules.kt, ToolCalls.kt, HttpRules.kt. Весь Bridge.kt так не собрать (нужен android.jar).
# Запуск из корня репозитория:  sh docs/tests/kotlin_local.sh /путь/к/gradle/lib
L="${1:-/opt/gradle-8.14.3/lib}"
APP=app/src/main/java/com/kairema/app
OUT=$(mktemp -d)
CP=$(ls "$L"/kotlin-compiler-embeddable-*.jar "$L"/kotlin-stdlib-*.jar "$L"/kotlin-script-runtime-*.jar "$L"/kotlin-reflect-*.jar "$L"/kotlinx-coroutines-core-jvm-*.jar "$L"/trove4j*.jar "$L"/annotations-*.jar "$L"/kotlin-daemon-embeddable-*.jar | tr '\n' ':')
STD=$(ls "$L"/kotlin-stdlib-*.jar | head -1)
LIBS="$STD:$(ls "$L"/junit-4.13.2.jar):$(ls "$L"/hamcrest-core-1.3.jar)"
java -cp "$CP" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -cp "$LIBS" -d "$OUT" \
  $APP/bridge/Guard.kt $APP/bridge/Texts.kt $APP/update/UpdateRules.kt $APP/github/GithubRules.kt $APP/shot/ShotRules.kt $APP/bridge/ToolCalls.kt $APP/bridge/HttpRules.kt $APP/attach/ZipText.kt $APP/data/ChatJson.kt $APP/sound/SoundRules.kt $APP/host/HostRules.kt $APP/verify/VerifyRules.kt \
  app/src/test/java/com/kairema/app/attach/ZipTextTest.kt app/src/test/java/com/kairema/app/bridge/GuardTest.kt \
  app/src/test/java/com/kairema/app/bridge/HttpRulesTest.kt app/src/test/java/com/kairema/app/bridge/TextsTest.kt \
  app/src/test/java/com/kairema/app/bridge/ToolCallsTest.kt app/src/test/java/com/kairema/app/data/ChatJsonTest.kt \
  app/src/test/java/com/kairema/app/github/GithubRulesTest.kt app/src/test/java/com/kairema/app/host/HostRulesTest.kt \
  app/src/test/java/com/kairema/app/shot/ShotRulesTest.kt app/src/test/java/com/kairema/app/sound/SoundRulesTest.kt \
  app/src/test/java/com/kairema/app/update/UpdateRulesTest.kt app/src/test/java/com/kairema/app/verify/VerifyRulesTest.kt || exit 1
java -cp "$OUT:$LIBS" org.junit.runner.JUnitCore com.kairema.app.bridge.GuardTest com.kairema.app.bridge.TextsTest com.kairema.app.update.UpdateRulesTest com.kairema.app.bridge.ToolCallsTest com.kairema.app.data.ChatJsonTest com.kairema.app.bridge.HttpRulesTest com.kairema.app.attach.ZipTextTest com.kairema.app.github.GithubRulesTest com.kairema.app.shot.ShotRulesTest com.kairema.app.sound.SoundRulesTest com.kairema.app.host.HostRulesTest com.kairema.app.verify.VerifyRulesTest
