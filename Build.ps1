param(
    [string]$OutputDirectory=(Join-Path $PSScriptRoot 'build'),
    [ValidateSet('Win32','x64')][string]$Platform='Win32'
)
$ErrorActionPreference='Stop'
$source=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'src')).Path
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$out=(Resolve-Path -LiteralPath $OutputDirectory).Path
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(-not (Test-Path -LiteralPath $csc)){throw 'The Windows .NET Framework 4.x compiler is required.'}
$vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if(-not (Test-Path -LiteralPath $vswhere)){throw 'Install Visual Studio 2022 Build Tools with Desktop development with C++ and a Windows 10/11 SDK.'}
$vs=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if(-not $vs){throw 'MSVC x86/x64 build tools were not found.'}
$vcvars=Join-Path $vs 'VC\Auxiliary\Build\vcvarsall.bat'
if(-not (Test-Path -LiteralPath $vcvars)){throw 'vcvarsall.bat was not found.'}
$bridgeArchitecture=if($Platform -eq 'Win32'){'x86'}else{'x64'}
& $csc /nologo /target:winexe "/platform:$bridgeArchitecture" /optimize+ "/out:$out\HiFooBridge.exe" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll "$source\SpectrumDock.cs"
if($LASTEXITCODE -ne 0){throw 'Failed to build HiFooBridge.'}
# All of these historic entry points use the same reviewed native bridge source.
foreach($name in 'HiFooBridge-Visual.exe','HiFooBridge-Frame.exe','HiFooBridge-Layout.exe','HiFooBridge-Eq2.exe'){
    Copy-Item -LiteralPath "$out\HiFooBridge.exe" -Destination "$out\$name" -Force
}
& $csc /nologo /target:winexe "/platform:$bridgeArchitecture" /optimize+ "/out:$out\MilkDropDock.exe" "$source\MilkDropDock.cs"
if($LASTEXITCODE -ne 0){throw 'Failed to build MilkDropDock.'}
function Invoke-NativeBuild([string]$Architecture,[string]$Command) {
    $batch=Join-Path $out "build-$Architecture.cmd"
    @"
@echo off
call "$vcvars" $Architecture
if errorlevel 1 exit /b %errorlevel%
$Command
exit /b %errorlevel%
"@ | Set-Content -LiteralPath $batch -Encoding ascii
    & cmd.exe /d /c $batch
    if($LASTEXITCODE -ne 0){throw "Native $Architecture build failed."}
}
Invoke-NativeBuild 'x64' "cl /nologo /EHsc /O2 /MT /std:c++17 /Fo`"$out\StereoAnalyzer.obj`" /Fe`"$out\StereoAnalyzer-Rms.exe`" `"$source\StereoAnalyzer.cpp`" /link /SUBSYSTEM:WINDOWS ole32.lib mmdevapi.lib shell32.lib user32.lib ws2_32.lib bcrypt.lib"
Invoke-NativeBuild $bridgeArchitecture "cl /nologo /EHsc /O2 /MT /LD /std:c++17 /Fo`"$out\EqWindowGuard.obj`" /Fe`"$out\EqWindowGuard.dll`" `"$source\EqWindowGuard.cpp`" /link /IMPLIB:`"$out\EqWindowGuard.lib`" user32.lib"
Write-Host "Build complete: $out"

