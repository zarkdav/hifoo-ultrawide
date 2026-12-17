param(
    [Parameter(Mandatory)] [string] $FoobarSdkRoot,
    [Parameter(Mandatory)] [string] $ColumnsSdkRoot,
    [ValidateSet('Win32','x64')] [string] $Platform='Win32',
    [string] $OutputDirectory=(Join-Path $PSScriptRoot 'build')
)
$ErrorActionPreference='Stop'
$foobar=(Resolve-Path -LiteralPath $FoobarSdkRoot).Path
$columns=(Resolve-Path -LiteralPath $ColumnsSdkRoot).Path
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$out=(Resolve-Path -LiteralPath $OutputDirectory).Path
$vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$msbuild=& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find 'MSBuild\**\Bin\MSBuild.exe' | Select-Object -First 1
if(-not $msbuild){throw 'Visual Studio 2022 Build Tools with MSVC were not found.'}
& $msbuild (Join-Path $PSScriptRoot 'NativeMeters.vcxproj') /nologo /m:1 /nodeReuse:false /p:Configuration=Release "/p:Platform=$Platform" "/p:FoobarSdkRoot=$foobar" "/p:ColumnsSdkRoot=$columns" "/p:OutDir=$out\"
if($LASTEXITCODE -ne 0){throw 'HiFoo Native Meters build failed.'}
