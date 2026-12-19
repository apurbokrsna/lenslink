@echo off
setlocal
title LensLink Firewall Setup

net session >nul 2>&1
if %errorlevel%==0 goto add_rule

echo Asking Windows for administrator permission to add a firewall rule...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
exit /b 0

:add_rule
echo Allowing LensLink ^(TCP 8443^) on private and domain networks...
netsh advfirewall firewall delete rule name="LensLink (TCP 8443)" >nul 2>&1
netsh advfirewall firewall add rule name="LensLink (TCP 8443)" dir=in action=allow protocol=TCP localport=8443 profile=private,domain enable=yes
if errorlevel 1 (
  echo.
  echo Could not add the firewall rule. Make sure you approved the administrator prompt.
) else (
  echo.
  echo Done. LensLink can now receive connections from your phone on private networks.
  echo If your PC is on a Public network profile, switch it to Private in Windows Settings.
)
echo.
pause
exit /b 0
