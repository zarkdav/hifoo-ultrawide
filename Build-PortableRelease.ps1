param(
    [Parameter(Mandatory)] [string] $X86Dll,
    [Parameter(Mandatory)] [string] $X64Dll,
    [string] $OutputDirectory = (Join-Path $PSScriptRoot 'dist')
)

$ErrorActionPreference = 'Stop'
$version = '0.2'
$python = (Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$output = (New-Item -ItemType Directory -Path $OutputDirectory -Force).FullName
$builds = @(
    @{ Arch = 'x86'; Dll = $X86Dll; Machine = 0x14c; Components = 'user-components' },
    @{ Arch = 'x64'; Dll = $X64Dll; Machine = 0x8664; Components = 'user-components-x64' }
)

foreach ($build in $builds) {
    $dll = (Resolve-Path -LiteralPath $build.Dll).Path
    $bytes = [IO.File]::ReadAllBytes($dll)
    if ([BitConverter]::ToUInt16($bytes, [BitConverter]::ToInt32($bytes, 60) + 4) -ne $build.Machine) {
        throw "Wrong DLL architecture for $($build.Arch): $dll"
    }

    $name = "HiFoo-Ultrawide-v$version-$($build.Arch)-portable"
    $package = New-Item -ItemType Directory -Path (Join-Path $output "$name-staging")
    $profile = Join-Path $package.FullName 'profile'
    $theme = Join-Path $profile 'hifoo-ultrawide'
    $component = Join-Path $profile "$($build.Components)\foo_vis_hifoo"
    $presets = Join-Path $profile 'milkdrop2\presets\HiFoo Smoke'
    New-Item -ItemType Directory -Path $theme,$component,$presets -Force | Out-Null

    Copy-Item (Join-Path $PSScriptRoot 'src\*.js') $theme
    Copy-Item -LiteralPath $dll -Destination (Join-Path $component 'foo_vis_hifoo.dll')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'presets\Smoke 1998.milk') -Destination $presets
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'LICENSE') -Destination $package.FullName
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'LICENSES') -Destination $package.FullName -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'docs\portable-install.md') -Destination (Join-Path $package.FullName 'README.md')

    $layout = Join-Path $theme 'HiFoo-UltraWide.fcl'
    & $python (Join-Path $PSScriptRoot 'native-meters\Build-ColumnsUILayout.py') $layout --jsplitter --native-milkdrop --fresh-install
    if ($LASTEXITCODE -ne 0) { throw 'Columns UI layout generation failed.' }

    $archive = Join-Path $output "$name.zip"
    Compress-Archive -Path (Join-Path $package.FullName '*') -DestinationPath $archive -Force
    & $python -m zipfile -t $archive
    if ($LASTEXITCODE -ne 0) { throw "Archive verification failed: $archive" }
    Write-Output $archive
}
