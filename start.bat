@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================
echo    漫剧AI工作室 - 环境初始化
echo ========================================

:: 检查 Python
python --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 Python，请先安装 Python 3.11+
    start https://www.python.org/downloads/
    pause & exit /b 1
)

:: 创建 projects 目录
if not exist "projects" mkdir "projects"

:: 安装/检查依赖
if not exist "backend\venv" (
    echo [1/2] 正在创建虚拟环境并安装依赖，请稍候...
    cd backend
    python -m venv venv
    call venv\Scripts\activate.bat
    pip install -r requirements.txt -q
    pip install pystray Pillow -q
    cd ..
    echo [2/2] 依赖安装完成！
) else (
    :: 补装托盘依赖（如果之前没装）
    backend\venv\Scripts\python.exe -c "import pystray, PIL" >nul 2>&1
    if errorlevel 1 (
        echo 正在补充安装托盘依赖...
        backend\venv\Scripts\pip.exe install pystray Pillow -q
    )
)

:: 如果是被 vbs 调用的安装模式，装完就退出
if "%1"=="--install-only" (
    echo 安装完成，请双击「漫剧AI工作室.vbs」启动。
    timeout /t 2 /nobreak >nul
    exit /b 0
)

:: 直接双击 bat 时的回退启动（有窗口，作为备用）
echo 正在启动...
backend\venv\Scripts\pythonw.exe "%~dp0launcher.py"
if errorlevel 1 (
    backend\venv\Scripts\python.exe "%~dp0launcher.py"
)
