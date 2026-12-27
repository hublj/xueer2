!include "getProcessInfo.nsh"
Var pid

!ifndef BUILD_UNINSTALLER
  !macro customInstallMode
    ; Let the assisted installer apply the selected scope and handle elevation.
    ${If} ${isUpdated}
    ${AndIf} $hasPerMachineInstallation != $hasPerUserInstallation
    ${AndIfNot} ${isForAllUsers}
    ${AndIfNot} ${isForCurrentUser}
      StrCpy $isForceMachineInstall $hasPerMachineInstallation
      StrCpy $isForceCurrentInstall $hasPerUserInstallation
    ${EndIf}
  !macroend
!endif

; Keep the child uninstaller's temp directory on the same drive as the app.
; electron-builder's update path renames the old install into $PLUGINSDIR; if the
; app is on D: and temp is on C:, that cross-volume rename fails and the installer
; loops with a misleading "cannot be closed" prompt even when the app is not running.
; The folder name must not start with the app's install folder name, otherwise the
; installer's own StartsWith($INSTDIR) process check matches its temp uninstaller.
!macro customCheckAppRunning
  StrCpy $R0 "$INSTDIR\..\xupd-tmp"
  CreateDirectory "$R0"
  System::Call 'Kernel32::SetEnvironmentVariable(t "TEMP", t "$R0")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "TMP", t "$R0")'
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
  !ifndef BUILD_UNINSTALLER
    ; Moving the old tree file-by-file in the updater is very slow for large
    ; resource directories. Rename the whole directory in place, leave just the
    ; old uninstaller for electron-builder to invoke, and delete the backup below.
    ${If} $INSTDIR != ""
    ${AndIf} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      ClearErrors
      Rename "$INSTDIR" "$INSTDIR\..\xupd-old"
      ${IfNot} ${Errors}
        CreateDirectory "$INSTDIR"
        CopyFiles /SILENT "$INSTDIR\..\xupd-old\${UNINSTALL_FILENAME}" "$INSTDIR\${UNINSTALL_FILENAME}"
      ${EndIf}
    ${EndIf}
  !endif
!macroend

!macro customInstall
  ${If} ${FileExists} "$INSTDIR\..\xupd-old\*.*"
    ExecShell "open" "$SYSDIR\cmd.exe" `/c rd /s /q "$INSTDIR\..\xupd-old"` SW_HIDE
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\..\xupd-old-del\*.*"
    ExecShell "open" "$SYSDIR\cmd.exe" `/c rd /s /q "$INSTDIR\..\xupd-old-del"` SW_HIDE
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\..\xupd-tmp\*.*"
    ExecShell "open" "$SYSDIR\cmd.exe" `/c rd /s /q "$INSTDIR\..\xupd-tmp"` SW_HIDE
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\..\Xueer-update-temp\*.*"
    ExecShell "open" "$SYSDIR\cmd.exe" `/c rd /s /q "$INSTDIR\..\Xueer-update-temp"` SW_HIDE
  ${EndIf}
!macroend

; Delete old files in place instead of renaming them into $PLUGINSDIR on another drive.
; For updates the new installer only leaves the old uninstaller here, so this is fast.
!macro customRemoveFiles
  SetOutPath $TEMP
  ${If} ${isUpdated}
    RMDir /r "$INSTDIR"
  ${Else}
    StrCpy $R0 "$INSTDIR\..\xupd-old-del"
    ClearErrors
    Rename "$INSTDIR" "$R0"
    ${If} ${Errors}
      RMDir /r "$INSTDIR"
    ${Else}
      ExecShell "open" "$SYSDIR\cmd.exe" `/c rd /s /q "$R0"` SW_HIDE
    ${EndIf}
  ${EndIf}
!macroend
