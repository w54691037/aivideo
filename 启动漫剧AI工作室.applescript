on run
    set appPosixPath to POSIX path of (path to me)
    set appDir to do shell script "dirname " & quoted form of appPosixPath

    set desktopPosix to POSIX path of (path to desktop folder)
    set fallbackRoot to desktopPosix & "manga-ai-studio"

    set rootPosix to ""

    set startInAppDir to appDir & "/start.sh"
    set startInFallback to fallbackRoot & "/start.sh"

    try
        do shell script "test -f " & quoted form of startInAppDir
        set rootPosix to appDir
    on error
        try
            do shell script "test -f " & quoted form of startInFallback
            set rootPosix to fallbackRoot
        on error
            display alert "漫剧AI工作室" message "未找到启动脚本：start.sh。请把 .app 放到项目目录，或确保项目位于桌面的 manga-ai-studio 文件夹。" as warning
            return
        end try
    end try

    set startPath to rootPosix & "/start.sh"
    do shell script "chmod +x " & quoted form of startPath

    try
        do shell script "cd " & quoted form of rootPosix & " && ./start.sh >/dev/null 2>&1 &"
    on error errMsg
        display alert "漫剧AI工作室" message ("启动失败：" & errMsg) as warning
    end try
end run
