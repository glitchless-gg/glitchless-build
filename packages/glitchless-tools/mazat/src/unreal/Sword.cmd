@echo off
cd /d "%~dp0"
node launch.mjs --sword --trail
if errorlevel 1 pause
