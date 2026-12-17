param(
    [Parameter(Mandatory=$true)][string]$Target,
    [Parameter(Mandatory=$true)][string]$HiFooImages,
    [string]$SmokeCollection,
    [string]$BuildDirectory=(Join-Path $PSScriptRoot 'build'),
    [switch]$SkipBuild,
    [switch]$NativeMeters,
    [string]$FoobarSdkRoot,
    [string]$ColumnsSdkRoot
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Target).Path
$profile=Join-Path $root 'profile'
$db=Join-Path $profile 'config.sqlite'
if(-not (Test-Path -LiteralPath (Join-Path $root 'foobar2000.exe')) -or
   -not (Test-Path -LiteralPath (Join-Path $root 'portable_mode_enabled')) -or
   -not (Test-Path -LiteralPath $db)) {
    throw 'Use a Windows portable foobar2000 v2 x86 installation, started once to initialize its profile.'
}
$reader=[IO.BinaryReader]::new([IO.File]::OpenRead((Join-Path $root 'foobar2000.exe')))
try {
    $reader.BaseStream.Position=0x3c
    $reader.BaseStream.Position=$reader.ReadInt32()+4
    if($reader.ReadUInt16() -ne 0x14c){throw 'HiFoo-Ultrawide currently targets foobar2000 x86.'}
} finally {$reader.Dispose()}
if(Get-Process foobar2000 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $root 'foobar2000.exe') -or -not $_.Path }){
    throw 'Close the target foobar2000 before installing HiFoo.'
}
foreach($component in 'foo_ui_columns','foo_spider_monkey_panel','foo_vis_milk2') {
    $dll=Join-Path $profile "user-components\$component\$component.dll"
    if(-not (Test-Path -LiteralPath $dll)){throw "Install $component through foobar2000 before running this script."}
}
$milkDll=Join-Path $profile 'user-components\foo_vis_milk2\foo_vis_milk2.dll'
if((Get-Item -LiteralPath $milkDll).VersionInfo.ProductVersion -ne '0.10.5.0'){
    throw 'The installer is validated with MilkDrop 0.10.5.0.'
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
if($NativeMeters){$python=(Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source}
if(-not $SkipBuild){& (Join-Path $PSScriptRoot 'Build.ps1') -OutputDirectory $BuildDirectory}
$build=(Resolve-Path -LiteralPath $BuildDirectory).Path
$source=Join-Path $PSScriptRoot 'src'
$jobs=[ordered]@{}
if($NativeMeters){
    if(-not $SkipBuild){
        & (Join-Path $PSScriptRoot 'native-meters\Build-NativeMeters.ps1') -FoobarSdkRoot $FoobarSdkRoot -ColumnsSdkRoot $ColumnsSdkRoot -OutputDirectory $build
    }
    $layout=Join-Path $build 'HiFoo-Native-Meters.fcl'
    & $python (Join-Path $PSScriptRoot 'native-meters\Build-ColumnsUILayout.py') $layout
    if($LASTEXITCODE -ne 0){throw 'Could not generate the HiFoo Columns UI layout.'}
    $jobs['user-components\foo_vis_hifoo\foo_vis_hifoo.dll']=Join-Path $build 'foo_vis_hifoo.dll'
    $jobs['hifoo-ultrawide\HiFoo-Native-Meters.fcl']=$layout
}
foreach($file in 'hifoo-theme.js','hifoo-controls.js','hifoo-milkdrop.js','library-tree.js','localization.js','brainz.js'){
    $jobs["hifoo-ultrawide\$file"]=Join-Path $source $file
}
foreach($file in 'HiFooBridge.exe','HiFooBridge-Visual.exe','HiFooBridge-Frame.exe','HiFooBridge-Layout.exe',
    'HiFooBridge-Eq2.exe','MilkDropDock.exe','StereoAnalyzer-Rms.exe','EqWindowGuard.dll'){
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
$backup=Join-Path $root ('HiFoo-backups\Install-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item -LiteralPath $db -Destination (Join-Path $backup 'config.sqlite')
foreach($suffix in @('-wal','-shm')){
    if(Test-Path -LiteralPath ($db+$suffix)){Copy-Item -LiteralPath ($db+$suffix) -Destination (Join-Path $backup ('config.sqlite'+$suffix))}
}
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
    if(-not $NativeMeters){& (Join-Path $PSScriptRoot 'Configure-MilkDrop.ps1') -Database $db}
} catch {
    foreach($rel in $installed){
        $dest=Join-Path $profile $rel
        $saved=Join-Path $backup $rel
        if(Test-Path -LiteralPath $saved){Copy-Item -LiteralPath $saved -Destination $dest -Force}
        else{Remove-Item -LiteralPath $dest -Force}
    }
    throw
}
Write-Host "HiFoo installed. Backup: $backup"
if($NativeMeters){
    Write-Host "Import the layout from profile\hifoo-ultrawide\HiFoo-Native-Meters.fcl in Columns UI and select HiFoo Ultrawide - Native Meters. See README.md."
} else {
    Write-Host "Open foobar2000, install one full-size Spider Monkey Panel in Columns UI, and configure its script as shown in README.md."
}

