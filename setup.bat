@echo off
echo ==========================================
echo  Auto-Social MCP Server v2 - Setup & Build
echo ==========================================
cd /d "%~dp0mcp-server"
echo [1/2] Installing dependencies...
call npm install
if %errorlevel% neq 0 (
    echo Error: npm install failed. Please make sure Node.js is installed.
    pause
    exit /b %errorlevel%
)
echo [2/2] Building TypeScript...
call npm run build
if %errorlevel% neq 0 (
    echo Error: npm run build failed.
    pause
    exit /b %errorlevel%
)
echo.
echo ==========================================
echo  Build Complete!
echo  MCP Server entry: %~dp0mcp-server\dist\index.js
echo ==========================================
pause
