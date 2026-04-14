' 漫剧AI工作室 - 一键启动
' 双击此文件即可启动，无任何命令行窗口

Dim fso, dir, venvPython, batFile
Set fso = CreateObject("Scripting.FileSystemObject")
Set WshShell = CreateObject("WScript.Shell")

' 获取脚本所在目录
dir = fso.GetParentFolderName(WScript.ScriptFullName)
venvPython  = dir & "\backend\venv\Scripts\pythonw.exe"
batFile     = dir & "\start.bat"
launcherPy  = dir & "\launcher.py"

' 判断是否首次运行（venv 不存在）
If Not fso.FileExists(venvPython) Then
    ' 首次：显示安装窗口（必须看进度），安装完毕后继续
    WshShell.Run "cmd /c """ & batFile & """ --install-only", 1, True

    ' 安装完毕再检查一次
    If Not fso.FileExists(venvPython) Then
        MsgBox "依赖安装失败，请检查 Python 是否已安装（3.11+）并重试。", 48, "漫剧AI工作室"
        WScript.Quit
    End If
End If

' 单实例检测：如果 8000 端口已占用说明已在运行，直接打开浏览器
Dim http
On Error Resume Next
Set http = CreateObject("MSXML2.XMLHTTP")
http.Open "GET", "http://localhost:8000/docs", False
http.Send
If Err.Number = 0 And http.Status >= 200 Then
    ' 已在运行，打开前端即可
    Dim frontendUrl
    frontendUrl = "http://127.0.0.1:8000/app/index.html?_v=" & CStr(Timer)
    WshShell.Run "explorer """ & frontendUrl & """"
    WScript.Quit
End If
On Error GoTo 0

' 正常启动：用 pythonw 静默运行 launcher（无任何窗口）
WshShell.Run """" & venvPython & """ """ & launcherPy & """", 0, False
