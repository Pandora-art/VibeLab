Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

Name "VibeLab"
OutFile "..\dist\VibeLab-Setup-1.3.0.exe"
InstallDir "$LOCALAPPDATA\VibeLab"
InstallDirRegKey HKCU "Software\VibeLab" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib

!define MUI_ABORTWARNING
!define MUI_ICON "..\branding\icon.ico"
!define MUI_UNICON "..\branding\icon.ico"
!define MUI_WELCOMEPAGE_TITLE "VibeLab — практикум вайбкодинга"
!define MUI_WELCOMEPAGE_TEXT "Семь модулей, 18 уроков, наставник с бесплатной ИИ и песочница API.$\r$\n$\r$\nУстановка не требует прав администратора. Прогресс и настройки хранятся в папке пользователя."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "VibeLab установлен"
!define MUI_FINISHPAGE_TEXT "Ярлык VibeLab уже на рабочем столе и в меню «Пуск».$\r$\n$\r$\nБесплатная ИИ работает без ключа. Ключ TokenRouter можно добавить позже в настройках."
!define MUI_FINISHPAGE_RUN "$INSTDIR\VibeLab.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить VibeLab"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

VIProductVersion "1.3.0.0"
VIAddVersionKey "ProductName" "VibeLab"
VIAddVersionKey "FileDescription" "VibeLab — практикум вайбкодинга и API TokenRouter"
VIAddVersionKey "CompanyName" "VibeLab"
VIAddVersionKey "LegalCopyright" "(c) 2026 VibeLab"
VIAddVersionKey "FileVersion" "1.3.0"
VIAddVersionKey "ProductVersion" "1.3.0"
BrandingText "VibeLab 1.3.0"
ShowInstDetails show
ShowUninstDetails show

Section "VibeLab" SEC01
  ; Если установленная версия запущена, её EXE заблокирован для записи.
  ; Останавливаемся до изменения файлов, ярлыков и реестра, чтобы не получить
  ; полуустановленную смесь старых и новых файлов.
  IfFileExists "$INSTDIR\VibeLab.exe" 0 proceed
  ClearErrors
  FileOpen $0 "$INSTDIR\VibeLab.exe" a
  IfErrors app_running
  FileClose $0
  Goto proceed
app_running:
  MessageBox MB_OK|MB_ICONSTOP "VibeLab уже запущен. Закройте окно VibeLab и запустите установщик снова." /SD IDOK
  Abort
proceed:

  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File /r "..\dist\win-unpacked\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\VibeLab" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "DisplayName" "VibeLab"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "DisplayVersion" "1.3.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "Publisher" "VibeLab"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "DisplayIcon" "$INSTDIR\VibeLab.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "QuietUninstallString" "$INSTDIR\Uninstall.exe /S"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab" "NoRepair" 1

  CreateShortcut "$DESKTOP\VibeLab.lnk" "$INSTDIR\VibeLab.exe" "" "$INSTDIR\VibeLab.exe" 0
  CreateShortcut "$SMPROGRAMS\VibeLab.lnk" "$INSTDIR\VibeLab.exe" "" "$INSTDIR\VibeLab.exe" 0
  CreateShortcut "$SMPROGRAMS\Удалить VibeLab.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0
SectionEnd

Section "Uninstall"
  ; Не удаляем ярлыки и реестр, пока работает исполняемый файл.
  IfFileExists "$INSTDIR\VibeLab.exe" 0 uninstall_proceed
  ClearErrors
  FileOpen $0 "$INSTDIR\VibeLab.exe" a
  IfErrors uninstall_running
  FileClose $0
  Goto uninstall_proceed
uninstall_running:
  MessageBox MB_OK|MB_ICONSTOP "VibeLab запущен. Закройте его перед удалением." /SD IDOK
  Abort
uninstall_proceed:

  SetShellVarContext current
  Delete "$DESKTOP\VibeLab.lnk"
  Delete "$SMPROGRAMS\VibeLab.lnk"
  Delete "$SMPROGRAMS\Удалить VibeLab.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\VibeLab"
  DeleteRegKey HKCU "Software\VibeLab"
  RMDir /r "$INSTDIR"
  MessageBox MB_YESNO|MB_ICONQUESTION "Удалить также данные VibeLab (прогресс, историю и сохранённый ключ) в папке %APPDATA%\VibeLab?$\r$\n$\r$\nВыберите «Нет», если хотите сохранить их для следующей установки." /SD IDNO IDNO keep_data
  RMDir /r "$APPDATA\VibeLab"
keep_data:
SectionEnd
