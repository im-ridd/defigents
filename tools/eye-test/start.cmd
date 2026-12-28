@echo off
rem Double click to start the eye test and open its page.
cd /d "%~dp0"
node --disable-warning=ExperimentalWarning src/cli/serve.ts --open
pause
