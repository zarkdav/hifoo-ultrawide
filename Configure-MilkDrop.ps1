param(
    [Parameter(Mandatory=$true)][string]$Database
)
$ErrorActionPreference='Stop'
if (-not (Test-Path -LiteralPath $Database -PathType Leaf)) { throw "Missing profile config.sqlite: $Database" }
if (-not ('HiFooMilkSqlite' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HiFooMilkSqlite {
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)] public static extern int sqlite3_open16([MarshalAs(UnmanagedType.LPWStr)] string path, out IntPtr db);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)] public static extern int sqlite3_exec(IntPtr db, [MarshalAs(UnmanagedType.LPStr)] string sql, IntPtr callback, IntPtr data, out IntPtr error);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)] public static extern void sqlite3_free(IntPtr ptr);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)] public static extern int sqlite3_close(IntPtr db);
    public static void Execute(string path,string sql) {
        IntPtr db, error=IntPtr.Zero;
        int rc=sqlite3_open16(path,out db);
        try {
            if(rc!=0) throw new Exception("sqlite open failed: "+rc);
            rc=sqlite3_exec(db,sql,IntPtr.Zero,IntPtr.Zero,out error);
            if(rc!=0) throw new Exception("sqlite update failed: "+Marshal.PtrToStringAnsi(error));
        } finally {
            if(error!=IntPtr.Zero) sqlite3_free(error);
            if(db!=IntPtr.Zero) sqlite3_close(db);
        }
    }
}
"@
}
# GUIDs correspond to the installed MilkDrop 0.10.5 component and foobar2000 v2 config schema.
$ints=[ordered]@{
    '8A6C8C08-C298-4485-B9B5-A31DD4EDFA4B'=1 # startup user lock
    '032BE30F-5320-429C-B07E-F89FE29A92C9'=0 # clear persisted code lock
    'E3BDC4CE-496C-47D2-91BF-582B748443E6'=0 # no automatic lock when idle
    '2C669890-66FB-4419-A9B7-93C824F2FD19'=60
    '40B4B1F8-26E2-4C63-B5A8-1927D6534963'=0 # one monitor
    '5D1A0E92-3F95-410C-AD66-B4A5FA4FDCF4'=1 # hard cuts disabled
    '315111A3-DC30-42D5-BFF3-A3AF6AD8E9C4'=0
    'A4E72C1B-3D8F-4A91-B562-7C01D94EFB33'=0 # no recursive scan
    '1F672DA1-0B45-469B-875D-C8B90C711A45'=1 # sequential
    '4C2E81AB-FBDE-4C22-8195-E91F7409599C'=0 # hide help prompt
    '7FF565AA-8402-4AE0-99C7-1118441DEEC2'=0 # title already in HiFoo
}
$reals=[ordered]@{
    'D6B27268-0457-411A-BC48-56DB1760372C'=120
    '7A1DF54C-82BB-4E71-9C8E-8FF10B86DD4E'=0
    '53F17431-FBF0-47A6-B16C-63C8A7A880BE'=8
    '901D5B5C-5038-4236-8BD3-6A5342D24523'=8
}
$sql=@('BEGIN IMMEDIATE;')
foreach($key in $ints.Keys){$sql+="INSERT OR REPLACE INTO configInts (name,value) VALUES ('cfg_var.$key',$($ints[$key]));"}
foreach($key in $reals.Keys){$sql+="INSERT OR REPLACE INTO configReals (name,value) VALUES ('cfg_var.$key',$($reals[$key]));"}
$sql+="INSERT OR REPLACE INTO configInts (name,value) VALUES ('milk2.bRemoteControl',1);"
$sql+="INSERT OR REPLACE INTO configInts (name,value) VALUES ('milk2.bReleaseHiddenDevice',0);"
$portable='%fb2k_profile_path%\milkdrop2\presets\HiFoo Smoke\'
$sql+="INSERT OR REPLACE INTO configStrings (name,value) VALUES ('milk2.szPresetDir','$portable');"
# Update the saved v4 UI element's folder as well. A previous MilkDrop
# instance can otherwise override the advanced preference on startup.
function ConvertTo-PresetField([string]$Text,[switch]$Padded) {
    $bytes=[Text.Encoding]::Unicode.GetBytes($Text+[char]0)
    if($bytes.Length -gt 520){throw "MilkDrop preset path or name is too long: $Text"}
    if($Padded){
        $field=New-Object byte[] 520
        [Array]::Copy($bytes,$field,$bytes.Length)
        $bytes=$field
    }
    return ([BitConverter]::ToString($bytes)).Replace('-','')
}
$instance='ui.elem.204B0345-4DF5-4B47-ADD3-989F811BD9A5.config'
$folder=Join-Path (Split-Path (Resolve-Path -LiteralPath $Database).Path) 'milkdrop2\presets\HiFoo Smoke'
$pathHex=ConvertTo-PresetField $portable -Padded
$defaultHex=ConvertTo-PresetField 'Smoke 1998.milk' -Padded
$validNames=@("substr(value,529,2)=X'0000'")
foreach($preset in (Get-ChildItem -LiteralPath $folder -File | Where-Object Extension -In '.milk','.milk2','.milk3')){
    $hex=ConvertTo-PresetField $preset.Name
    $validNames+="substr(value,529,$($hex.Length/2))=X'$hex'"
}
$keepLast=$validNames -join ' OR '
$sql+=@"
CREATE TEMP TABLE milkdrop_layout_check(valid INTEGER CHECK(valid=1));
INSERT INTO milkdrop_layout_check
SELECT CASE WHEN EXISTS(SELECT 1 FROM configBlobs WHERE name='$instance'
AND (typeof(value)<>'blob' OR length(value)<>1057 OR hex(substr(value,1,8))<>'4D494C4B04000000'))
THEN 0 ELSE 1 END;
UPDATE configBlobs SET value=CAST(substr(value,1,8)||X'$pathHex'||
CASE WHEN $keepLast THEN substr(value,529,520) ELSE X'$defaultHex' END||
substr(value,1049) AS BLOB) WHERE name='$instance';
"@
$sql+='COMMIT;'
[HiFooMilkSqlite]::Execute((Resolve-Path -LiteralPath $Database).Path,($sql -join [Environment]::NewLine))
Write-Host "MilkDrop preferences updated in $Database"
