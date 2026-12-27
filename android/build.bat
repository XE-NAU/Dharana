@echo off
rem Builds the Android app into Dharana-debug.apk, next to this file.
rem Java and the Android tools are plain folders, not installed programs, so this file says where they are.
setlocal
cd /d "%~dp0"
if not defined DHARANA_TOOLS set "DHARANA_TOOLS=C:\Users\acer\dharana-work\tools"
set "JAVA_HOME=%DHARANA_TOOLS%\jdk-17"
set "ANDROID_HOME=%DHARANA_TOOLS%\android-sdk"
set "ANDROID_USER_HOME=%DHARANA_TOOLS%\android-home"
set "GRADLE_USER_HOME=%DHARANA_TOOLS%\gradle-home"
if not exist "%JAVA_HOME%\bin\java.exe" (
    echo Java was not found in %JAVA_HOME%
    echo Set DHARANA_TOOLS to the folder that holds jdk-17 and android-sdk, then try again.
    goto :failed
)
call "%~dp0gradlew.bat" --no-daemon assembleDebug || goto :failed
copy /y "app\build\outputs\apk\debug\app-debug.apk" "Dharana-debug.apk" >nul || goto :failed
echo.
echo Built android\Dharana-debug.apk
goto :eof

:failed
echo Build failed.
pause
exit /b 1
