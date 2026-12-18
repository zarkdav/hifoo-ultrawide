param(
    [Parameter(Mandatory=$true)][string]$Target,
    [Parameter(Mandatory=$true)][string]$HiFooImages,
    [string]$SmokeCollection,
    [string]$BuildDirectory=(Join-Path $PSScriptRoot 'build'),
    [switch]$SkipBuild,
    [switch]$NativeMeters,
    [switch]$JSplitter,
    [string]$FoobarSdkRoot,
    [string]$ColumnsSdkRoot,
    [string]$ProfileDirectory,
    [string]$PrebuiltLayout
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Target).Path
if(-not (Test-Path -LiteralPath (Join-Path $root 'foobar2000.exe') -PathType Leaf)){
    throw 'Target must be the directory containing foobar2000.exe.'
}
if($ProfileDirectory){
    $profile=(Resolve-Path -LiteralPath $ProfileDirectory).Path
} elseif(Test-Path -LiteralPath (Join-Path $root 'portable_mode_enabled')){
    $profile=Join-Path $root 'profile'
} else {
    $profile=Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'foobar2000-v2'
}
if(-not (Test-Path -LiteralPath $profile -PathType Container)){
    throw "Start foobar2000 once to initialize the profile: $profile"
}
if($PrebuiltLayout -and (-not $NativeMeters -or -not $SkipBuild)){
    throw 'Use -PrebuiltLayout together with -NativeMeters -SkipBuild.'
}
$reader=[IO.BinaryReader]::new([IO.File]::OpenRead((Join-Path $root 'foobar2000.exe')))
try {
    $reader.BaseStream.Position=0x3c
    $reader.BaseStream.Position=$reader.ReadInt32()+4
    $machine=$reader.ReadUInt16()
} finally {$reader.Dispose()}
if($JSplitter -and -not $NativeMeters){throw 'Use -JSplitter together with -NativeMeters.'}
if($machine -eq 0x8664 -and $JSplitter){
    $platform='x64'
    $componentDirectory='user-components-x64'
} elseif($machine -eq 0x14c){
    $platform='Win32'
    $componentDirectory='user-components'
} else {
    throw 'Use an x86 player or the experimental x64 installation with -NativeMeters -JSplitter.'
}
if(Get-Process foobar2000 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $root 'foobar2000.exe') -or -not $_.Path }){
    throw 'Close the target foobar2000 before installing HiFoo.'
}
$scriptHost=if($JSplitter){'foo_uie_jsplitter'}else{'foo_spider_monkey_panel'}
foreach($component in 'foo_ui_columns',$scriptHost,'foo_vis_milk2') {
    $dll=Join-Path $profile "$componentDirectory\$component\$component.dll"
    if(-not (Test-Path -LiteralPath $dll)){throw "Install $component through foobar2000 before running this script."}
}
$milkDll=Join-Path $profile "$componentDirectory\foo_vis_milk2\foo_vis_milk2.dll"
$milkVersion=(Get-Item -LiteralPath $milkDll).VersionInfo.ProductVersion
if($milkVersion -notin '0.10.5.0','0.10.6-rc1'){
    throw 'Install MilkDrop 0.10.5 or 0.10.6-rc1.'
}
$nativeMilkDrop=$NativeMeters -and $milkVersion -eq '0.10.6-rc1'
foreach($shader in 'include.fx','blur_vs.fx','blur1_ps.fx','blur2_ps.fx','comp_ps.fx','comp_vs.fx','warp_ps.fx','warp_vs.fx'){
    $path=Join-Path (Split-Path $milkDll) "data\$shader"
    if(-not (Test-Path -LiteralPath $path -PathType Leaf)){
        throw "MilkDrop resource missing: $shader. Install the complete MilkDrop component package through foobar2000 Preferences > Components."
    }
}
$images=(Resolve-Path -LiteralPath $HiFooImages).Path
$assetPaths=@('bg_top.png','bg_bot.png','no_cover.png','bt\pbo_normal.png','bt\pbo_repeat_playlist.png',
    'bt\pbo_repeat.png','bt\pbo_random.png','bt\pbo_shuffle.png','bt\pbo_shuffle_album.png',
    'bt\pbo_shuffle_folder.png','bt\pbo_sac.png')
foreach($asset in $assetPaths){
    if(-not (Test-Path -LiteralPath (Join-Path $images $asset) -PathType Leaf)){
        throw "Missing original HiFoo image: $asset. Supply the extracted skins\hifoo\images folder."
    }
}
if($NativeMeters -and -not $SkipBuild -and (-not $FoobarSdkRoot -or -not $ColumnsSdkRoot)){
    throw 'Supply -FoobarSdkRoot and -ColumnsSdkRoot to build the native visualizer.'
}
if(-not $SkipBuild){& (Join-Path $PSScriptRoot 'Build.ps1') -OutputDirectory $BuildDirectory -Platform $platform}
$build=(Resolve-Path -LiteralPath $BuildDirectory).Path
$source=Join-Path $PSScriptRoot 'src'
$jobs=[ordered]@{}
if($NativeMeters){
    if(-not $SkipBuild){
        & (Join-Path $PSScriptRoot 'native-meters\Build-NativeMeters.ps1') -FoobarSdkRoot $FoobarSdkRoot -ColumnsSdkRoot $ColumnsSdkRoot -OutputDirectory $build -Platform $platform
    }
    if($PrebuiltLayout){
        $layout=(Resolve-Path -LiteralPath $PrebuiltLayout).Path
    } else {
        $python=(Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
        $layout=Join-Path $build 'HiFoo-Native-Meters.fcl'
        $layoutArgs=@($layout)
        if($JSplitter){$layoutArgs+='--jsplitter'}
        if($nativeMilkDrop){$layoutArgs+='--native-milkdrop'}
        & $python (Join-Path $PSScriptRoot 'native-meters\Build-ColumnsUILayout.py') @layoutArgs
        if($LASTEXITCODE -ne 0){throw 'Could not generate the HiFoo Columns UI layout.'}
    }
    $jobs["$componentDirectory\foo_vis_hifoo\foo_vis_hifoo.dll"]=Join-Path $build 'foo_vis_hifoo.dll'
    $jobs['hifoo-ultrawide\HiFoo-Native-Meters.fcl']=$layout
}
foreach($file in 'hifoo-theme.js','hifoo-controls.js','hifoo-milkdrop.js','library-tree.js','localization.js','brainz.js'){
    $jobs["hifoo-ultrawide\$file"]=Join-Path $source $file
}
$helpers=@()
if(-not $nativeMilkDrop){$helpers+='MilkDropDock.exe'}
if(-not $JSplitter){$helpers+=@('HiFooBridge.exe','HiFooBridge-Layout.exe','HiFooBridge-Eq2.exe','EqWindowGuard.dll')}
if(-not $NativeMeters){$helpers+=@('HiFooBridge-Visual.exe','StereoAnalyzer-Rms.exe','HiFooBridge-Frame.exe')}
foreach($file in $helpers){
    $jobs["hifoo-ultrawide\$file"]=Join-Path $build $file
}
foreach($asset in $assetPaths){
    $jobs[('hifoo-ultrawide\textures\'+(Split-Path $asset -Leaf))]=Join-Path $images $asset
}
$jobs['milkdrop2\presets\HiFoo Smoke\Smoke 1998.milk']=Join-Path $PSScriptRoot 'presets\Smoke 1998.milk'
if(-not $SmokeCollection){
    $candidate=Join-Path $profile 'milkdrop2\presets\Smoke Collection'
    if(Test-Path -LiteralPath $candidate){$SmokeCollection=$candidate}
}
if($SmokeCollection){
    $collection=(Resolve-Path -LiteralPath $SmokeCollection).Path
    foreach($preset in 'Geiss - Smoke.milk','Geiss - Smoke Trail.milk','Geiss - Smoke Rings.milk',
        'Geiss - Plasma 2.milk','Geiss - Aurora Industrialis.milk'){
        $path=Join-Path $collection $preset
        if(Test-Path -LiteralPath $path -PathType Leaf){$jobs["milkdrop2\presets\HiFoo Smoke\$preset"]=$path}
        else{Write-Warning "Optional preset missing: $preset"}
    }
}
foreach($file in $jobs.Values){
    if(-not (Test-Path -LiteralPath $file -PathType Leaf)){throw "Missing installation file: $file"}
}
$backup=Join-Path $profile ('HiFoo-backups\Install-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
foreach($rel in $jobs.Keys){
    $dest=Join-Path $profile $rel
    if(Test-Path -LiteralPath $dest){
        $saved=Join-Path $backup $rel
        New-Item -ItemType Directory -Path (Split-Path $saved) -Force | Out-Null
        Copy-Item -LiteralPath $dest -Destination $saved
    }
}
$installed=@()
try {
    foreach($rel in $jobs.Keys){
        $dest=Join-Path $profile $rel
        New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
        Copy-Item -LiteralPath $jobs[$rel] -Destination $dest -Force
        $installed+=$rel
    }
} catch {
    foreach($rel in $installed){
        $dest=Join-Path $profile $rel
        $saved=Join-Path $backup $rel
        if(Test-Path -LiteralPath $saved){Copy-Item -LiteralPath $saved -Destination $dest -Force}
        else{Remove-Item -LiteralPath $dest -Force}
    }
    throw
}
Write-Host "HiFoo installed in $profile"
if(Test-Path -LiteralPath $backup){Write-Host "Replaced files backed up in $backup"}
if($NativeMeters){
    $installedLayout=Join-Path $profile 'hifoo-ultrawide\HiFoo-Native-Meters.fcl'
    Write-Host "Import $installedLayout in Columns UI and select HiFoo Ultrawide - Native Meters. See README.md."
} else {
    Write-Host "Open foobar2000, install one full-size Spider Monkey Panel in Columns UI, and configure its script as shown in README.md."
}

Write-Host "Enable remote control and set the preset directory in MilkDrop preferences as shown in README.md."
