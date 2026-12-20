; Removes the "Start with Windows" entry (src/main/startup.ts) on uninstall, but not when updating.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "R3N Mailroom"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "R3N Mailroom"
  ${endIf}
!macroend
