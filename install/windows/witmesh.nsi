; WitMesh setup wizard for Windows (NSIS 3, built by install/windows/build.sh).
; Installs for the current user, without administrator rights. The program is WitMesh's own window on the Electron
; runtime, which also runs the agent: nothing is downloaded and nothing else has to be installed. On an organisation's computer it warns and lets only an administrator go on.
; Silent use: WitMesh-Setup.exe /S [/D=folder]   (on an organisation's computer also /IAMALLOWED, as an administrator)

Unicode true
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef STAGE
  !error "STAGE (the folder with the files to install) is not set; use build.sh"
!endif
!ifndef OUT
  !define OUT "WitMesh-Setup-${VERSION}.exe"
!endif
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\WitMesh"
!define APP_KEY "Software\WitMesh"
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"

Name "WitMesh"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\WitMesh"
InstallDirRegKey HKCU "${APP_KEY}" "InstallDir"
SetCompressor /SOLID lzma
ManifestDPIAware true
BrandingText "WitMesh ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "WitMesh"
VIAddVersionKey "FileDescription" "WitMesh Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "WitMesh"

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "Sections.nsh"
!include "FileFunc.nsh"
!include "WinVer.nsh"
!include "x64.nsh"

Var Managed   ; why this looks like an organisation's computer ("" when it does not)
Var IsAdmin   ; 1 when the user is an administrator of this computer
Var OrgCheck

!define MUI_ICON "witmesh.ico"
!define MUI_UNICON "witmesh.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEFINISHPAGE_BITMAP "sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "sidebar.bmp"
!define MUI_LANGDLL_REGISTRY_ROOT HKCU
!define MUI_LANGDLL_REGISTRY_KEY "${APP_KEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "InstallerLanguage"
!define MUI_LANGDLL_ALLLANGUAGES

!define MUI_WELCOMEPAGE_TEXT "$(WELCOME_TEXT)"
!insertmacro MUI_PAGE_WELCOME
Page custom OrgPage OrgLeave
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE DirLeave
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\WitMesh.exe"
!define MUI_FINISHPAGE_RUN_TEXT "$(FINISH_RUN)"
!define MUI_FINISHPAGE_TEXT "$(FINISH_TEXT)"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Hebrew"
!insertmacro MUI_RESERVEFILE_LANGDLL

LangString WELCOME_TEXT ${LANG_ENGLISH} "WitMesh is an AI agent that is installed on this computer and works on it: chat and voice, files, programs and the browser.$\r$\n$\r$\nEverything is installed for your user only. Nothing is downloaded during setup, and no administrator rights are needed.$\r$\n$\r$\nWhen setup ends, WitMesh opens in its own window, where you choose this agent's role and what it may do."
LangString WELCOME_TEXT ${LANG_HEBREW} "WitMesh הוא סוכן AI שמותקן על המחשב הזה ועובד עליו: שיחה בכתב ובקול, קבצים, תוכנות ודפדפן.$\r$\n$\r$\nההתקנה היא למשתמש שלך בלבד. שום דבר לא יורד מהרשת במהלך ההתקנה, ואין צורך בהרשאות מנהל.$\r$\n$\r$\nבסיום, WitMesh ייפתח בחלון משלו, ושם בוחרים את תפקיד הסוכן ומה מותר לו לעשות."
LangString ORG_TITLE ${LANG_ENGLISH} "Organisation computer"
LangString ORG_TITLE ${LANG_HEBREW} "מחשב של ארגון"
LangString ORG_SUB ${LANG_ENGLISH} "Read this before you continue."
LangString ORG_SUB ${LANG_HEBREW} "יש לקרוא לפני שממשיכים."
LangString ORG_TEXT ${LANG_ENGLISH} "This computer looks like it belongs to an organisation ($Managed).$\r$\n$\r$\nAn agent that works on this computer can reach the organisation's files, programs and data. Install WitMesh here only if the organisation allows it."
LangString ORG_TEXT ${LANG_HEBREW} "נראה שהמחשב הזה שייך לארגון ($Managed).$\r$\n$\r$\nסוכן שעובד על המחשב הזה יכול להגיע לקבצים, לתוכנות ולנתונים של הארגון. יש להתקין את WitMesh כאן רק אם הארגון מרשה זאת."
LangString ORG_ALLOWED ${LANG_ENGLISH} "I am an administrator of this computer and I am allowed to install WitMesh on it"
LangString ORG_ALLOWED ${LANG_HEBREW} "אני מנהל של המחשב הזה ומותר לי להתקין עליו את WitMesh"
LangString ORG_NOADMIN ${LANG_ENGLISH} "Only an administrator can install WitMesh on an organisation's computer. Your user is not an administrator of this computer, so setup cannot continue."
LangString ORG_NOADMIN ${LANG_HEBREW} "רק מנהל יכול להתקין את WitMesh על מחשב של ארגון. המשתמש שלך אינו מנהל של המחשב הזה, ולכן אי אפשר להמשיך בהתקנה."
LangString ORG_SILENT ${LANG_ENGLISH} "This is an organisation's computer: only an administrator can install WitMesh, and a silent install needs /IAMALLOWED."
LangString ORG_SILENT ${LANG_HEBREW} "זה מחשב של ארגון: רק מנהל יכול להתקין את WitMesh, והתקנה שקטה דורשת ‎/IAMALLOWED."
LangString NEED_WIN10 ${LANG_ENGLISH} "WitMesh needs 64-bit Windows 10 or newer."
LangString NEED_WIN10 ${LANG_HEBREW} "WitMesh דורש Windows 10 ומעלה, בגרסת 64 סיביות."
LangString DIR_IS_DATA ${LANG_ENGLISH} "This folder is where WitMesh keeps its memory and settings. Choose another folder for the program."
LangString DIR_IS_DATA ${LANG_HEBREW} "בתיקייה הזאת WitMesh שומר את הזיכרון וההגדרות שלו. יש לבחור תיקייה אחרת לתוכנה."
LangString SEC_CORE ${LANG_ENGLISH} "WitMesh"
LangString SEC_CORE ${LANG_HEBREW} "WitMesh"
LangString SEC_DESK ${LANG_ENGLISH} "Desktop shortcut"
LangString SEC_DESK ${LANG_HEBREW} "קיצור דרך בשולחן העבודה"
LangString SEC_AUTO ${LANG_ENGLISH} "Start when I sign in"
LangString SEC_AUTO ${LANG_HEBREW} "להפעיל כשאני נכנס ל-Windows"
LangString DESC_CORE ${LANG_ENGLISH} "The WitMesh program: its window, the agent and the built-in Tailscale component."
LangString DESC_CORE ${LANG_HEBREW} "התוכנה WitMesh: החלון, הסוכן ורכיב ה-Tailscale המובנה."
LangString DESC_DESK ${LANG_ENGLISH} "Puts a WitMesh icon on the desktop."
LangString DESC_DESK ${LANG_HEBREW} "מוסיף סמל של WitMesh לשולחן העבודה."
LangString DESC_AUTO ${LANG_ENGLISH} "Starts the agent in the background at sign-in, so scheduled tasks run and your other devices can reach it."
LangString DESC_AUTO ${LANG_HEBREW} "מפעיל את הסוכן ברקע בכניסה ל-Windows, כדי שמשימות מתוזמנות ירוצו והמכשירים האחרים שלך יוכלו לפנות אליו."
LangString FINISH_TEXT ${LANG_ENGLISH} "WitMesh is installed. Open it from the Start menu at any time.$\r$\n$\r$\nOn first opening you choose the agent's role and permissions."
LangString FINISH_TEXT ${LANG_HEBREW} "WitMesh הותקן. אפשר לפתוח אותו בכל עת מתפריט התחל.$\r$\n$\r$\nבפתיחה הראשונה בוחרים את תפקיד הסוכן ואת ההרשאות שלו."
LangString FINISH_RUN ${LANG_ENGLISH} "Open WitMesh now"
LangString FINISH_RUN ${LANG_HEBREW} "לפתוח את WitMesh עכשיו"
LangString UN_DATA ${LANG_ENGLISH} "Also delete this agent's memory, settings and saved provider key from this computer?$\r$\n$\r$\nThis cannot be undone. Choose No to keep them for a later install."
LangString UN_DATA ${LANG_HEBREW} "למחוק מהמחשב גם את הזיכרון של הסוכן, ההגדרות ומפתח הספק השמור?$\r$\n$\r$\nאי אפשר לבטל את המחיקה. בחירה ב'לא' משאירה אותם להתקנה עתידית."

; ---- organisation computer -------------------------------------------------------------------------------------
Function DetectOrg
  StrCpy $Managed ""
  ReadEnvStr $0 "WITMESH_FAKE_ENTERPRISE"
  ${If} $0 != ""
    StrCpy $Managed "test"
  ${EndIf}
  ; joined to a domain
  System::Call 'netapi32::NetGetJoinInformation(p 0, *p .r0, *i .r1) i .r2'
  ${If} $2 == 0
    ${If} $1 == 3
      System::Call '*$0(&w256 .r3)'
      StrCpy $Managed "domain: $3"
    ${EndIf}
    System::Call 'netapi32::NetApiBufferFree(p r0)'
  ${EndIf}
  SetRegView 64
  ; joined to Microsoft Entra ID
  ${If} $Managed == ""
    ClearErrors
    EnumRegKey $0 HKLM "SYSTEM\CurrentControlSet\Control\CloudDomainJoin\JoinInfo" 0
    ${If} $0 != ""
      StrCpy $Managed "Microsoft Entra ID"
    ${EndIf}
  ${EndIf}
  ; enrolled in device management
  ${If} $Managed == ""
    StrCpy $1 0
    ${Do}
      ClearErrors
      EnumRegKey $2 HKLM "SOFTWARE\Microsoft\Enrollments" $1
      ${If} $2 == ""
        ${ExitDo}
      ${EndIf}
      ReadRegStr $3 HKLM "SOFTWARE\Microsoft\Enrollments\$2" "UPN"
      ReadRegStr $4 HKLM "SOFTWARE\Microsoft\Enrollments\$2" "ProviderID"
      ${If} $3 != ""
      ${AndIf} $4 != ""
        StrCpy $Managed "MDM"
        ${ExitDo}
      ${EndIf}
      IntOp $1 $1 + 1
    ${Loop}
  ${EndIf}
  SetRegView lastused
  ClearErrors
  ; administrator of this computer, also when the wizard itself runs without elevation
  StrCpy $IsAdmin 0
  UserInfo::GetOriginalAccountType
  Pop $0
  ${If} $0 == "Admin"
    StrCpy $IsAdmin 1
  ${EndIf}
  ReadEnvStr $0 "WITMESH_FAKE_NOADMIN"
  ${If} $0 != ""
    StrCpy $IsAdmin 0
  ${EndIf}
FunctionEnd

Function OrgPage
  ${If} $Managed == ""
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "$(ORG_TITLE)" "$(ORG_SUB)"
  nsDialogs::Create 1018
  Pop $0
  nsDialogs::SetRTL $(^RTL)
  ${NSD_CreateLabel} 0 0 100% 62u "$(ORG_TEXT)"
  Pop $0
  GetDlgItem $1 $HWNDPARENT 1
  EnableWindow $1 0
  ${If} $IsAdmin == 1
    ${NSD_CreateCheckbox} 0 70u 100% 24u "$(ORG_ALLOWED)"
    Pop $OrgCheck
    ${NSD_OnClick} $OrgCheck OrgClick
  ${Else}
    ${NSD_CreateLabel} 0 70u 100% 40u "$(ORG_NOADMIN)"
    Pop $0
    StrCpy $OrgCheck ""
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function OrgClick
  Pop $0
  ${NSD_GetState} $OrgCheck $0
  GetDlgItem $1 $HWNDPARENT 1
  ${If} $0 == ${BST_CHECKED}
    EnableWindow $1 1
  ${Else}
    EnableWindow $1 0
  ${EndIf}
FunctionEnd

Function OrgLeave
  ${If} $IsAdmin != 1
    Abort
  ${EndIf}
  ${NSD_GetState} $OrgCheck $0
  ${If} $0 != ${BST_CHECKED}
    Abort
  ${EndIf}
FunctionEnd

Function DirLeave
  ; a folder that already holds other things gets a WitMesh folder of its own inside it
  ${If} ${FileExists} "$INSTDIR\*.*"
  ${AndIfNot} ${FileExists} "$INSTDIR\WitMesh.exe"
    FindFirst $0 $1 "$INSTDIR\*.*"
    ${DoWhile} $1 != ""
      ${If} $1 != "."
      ${AndIf} $1 != ".."
        StrCpy $INSTDIR "$INSTDIR\WitMesh"
        ${ExitDo}
      ${EndIf}
      FindNext $0 $1
    ${Loop}
    FindClose $0
  ${EndIf}
  ${If} $INSTDIR == "$LOCALAPPDATA\WitMesh"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(DIR_IS_DATA)"
    Abort
  ${EndIf}
FunctionEnd

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(NEED_WIN10)" /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  Call DetectOrg
  ${If} ${Silent}
  ${AndIf} $Managed != ""
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/IAMALLOWED" $1
    ${If} ${Errors}
    ${OrIf} $IsAdmin != 1
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
FunctionEnd

; ---- install ---------------------------------------------------------------------------------------------------
!macro StopRunning
  ; the window, the agent it runs and the network component: all under WitMesh's own names, nothing else is touched
  nsExec::Exec 'taskkill /F /T /IM WitMesh.exe'
  Pop $0
  nsExec::Exec 'taskkill /F /IM witmesh-net-windows-amd64.exe'
  Pop $0
  nsExec::Exec 'taskkill /F /T /IM witmesh-node.exe'
  Pop $0
  Sleep 700
!macroend

Section "$(SEC_CORE)" SecCore
  SectionIn RO
  !insertmacro StopRunning
  ; program files of an older version must not linger; the agent's data is elsewhere and is not touched
  RMDir /r "$INSTDIR\resources\app"
  RMDir /r "$INSTDIR\bin"
  RMDir /r "$INSTDIR\core"
  RMDir /r "$INSTDIR\ui"
  RMDir /r "$INSTDIR\net"
  RMDir /r "$INSTDIR\runtime"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\WitMesh.lnk" "$INSTDIR\WitMesh.exe" "" "$INSTDIR\witmesh.ico"
  WriteRegStr HKCU "${APP_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_KEY}" "Version" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "WitMesh"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "WitMesh"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\witmesh.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  SectionGetSize ${SecCore} $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" $0
SectionEnd

Section "$(SEC_DESK)" SecDesk
  CreateShortCut "$DESKTOP\WitMesh.lnk" "$INSTDIR\WitMesh.exe" "" "$INSTDIR\witmesh.ico"
SectionEnd

Section "$(SEC_AUTO)" SecAuto
  WriteRegStr HKCU "${RUN_KEY}" "WitMesh" '"$INSTDIR\WitMesh.exe" --background'
SectionEnd

Section "-settle"
  ; a reinstall with a box cleared takes that choice away again
  ${IfNot} ${SectionIsSelected} ${SecDesk}
    Delete "$DESKTOP\WitMesh.lnk"
  ${EndIf}
  ${IfNot} ${SectionIsSelected} ${SecAuto}
    DeleteRegValue HKCU "${RUN_KEY}" "WitMesh"
  ${EndIf}
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "$(DESC_CORE)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesk} "$(DESC_DESK)"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAuto} "$(DESC_AUTO)"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ---- uninstall -------------------------------------------------------------------------------------------------
Function un.onInit
  !insertmacro MUI_UNGETLANGUAGE
FunctionEnd

Section "Uninstall"
  !insertmacro StopRunning
  DeleteRegValue HKCU "${RUN_KEY}" "WitMesh"
  Delete "$SMPROGRAMS\WitMesh.lnk"
  Delete "$DESKTOP\WitMesh.lnk"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  Delete "$INSTDIR\*.dll"
  Delete "$INSTDIR\*.pak"
  Delete "$INSTDIR\*.bin"
  Delete "$INSTDIR\*.dat"
  Delete "$INSTDIR\*.json"
  Delete "$INSTDIR\LICENSE*"
  Delete "$INSTDIR\version"
  Delete "$INSTDIR\WitMesh.exe"
  Delete "$INSTDIR\witmesh.cmd"
  Delete "$INSTDIR\witmesh.ico"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${APP_KEY}"
  ; the agent's own data stays unless the person asks for it to go
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(UN_DATA)" /SD IDNO IDNO keep
    RMDir /r "$LOCALAPPDATA\WitMesh"
  keep:
SectionEnd
