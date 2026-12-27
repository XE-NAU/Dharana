@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Setting up Dharana for the first time...
    python -m venv .venv || goto :failed
    ".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt || goto :failed
)
rem websockets is what sharing on the same Wi-Fi sends live changes with, and defusedxml what Excel files are read
rem with. Both are loaded by name while the app runs, so PyInstaller has to be told to pack them.
rem Working files go to the temp folder: a synced folder such as OneDrive can lock them mid-build.
set "WORK=%TEMP%\dharana-build"
".venv\Scripts\python.exe" -m PyInstaller --noconfirm --onefile --windowed --name Dharana ^
    --workpath "%WORK%" --specpath "%WORK%" --distpath "%~dp0dist" ^
    --icon "%~dp0assets\dharana.ico" --add-data "%~dp0static;static" ^
    --collect-submodules uvicorn --collect-submodules websockets --collect-submodules defusedxml ^
    --collect-all winrt "%~dp0main.py" || goto :failed
rem The browser extension is loaded from a folder, so a copy goes beside the exe.
xcopy /E /I /Y /Q "%~dp0extension" "%~dp0dist\extension" >nul
echo.
echo Built dist\Dharana.exe
goto :eof

:failed
echo Build failed. Close Dharana if it is open, then try again.
pause
