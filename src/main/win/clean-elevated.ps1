<#
  Novus yonetici adimi (0.4.0) - elevated helper.

  One UAC prompt, one run. The request carries target *ids* only; the id -> path
  table lives below, so a tampered request cannot turn elevation into an arbitrary
  file deleter. It follows the same rules as src/main/cleaner.js:
    - unknown ids are refused;
    - reparse points (symlinks, junctions) are never followed or deleted;
    - in-use files are skipped, not treated as a failure;
    - the target folder itself is kept, only its contents are removed;
    - under -SelfTest only `selftest-*` ids are accepted and no UAC is requested.

  Result and progress are plain files (UTF-8, no BOM) and errors carry a `code`,
  so the caller translates them and this file stays pure ASCII (Windows PowerShell
  5.1 reads BOM-less scripts as ANSI).
#>
param(
  [string]$Ids = '',
  [string]$Result = '',
  [string]$Progress = '',
  [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'

$Targets = [ordered]@{
  'win-temp'     = @{ path = (Join-Path $env:SystemRoot 'Temp') }
  'minidump'     = @{ path = (Join-Path $env:SystemRoot 'Minidump') }
  'update-cache' = @{ path = (Join-Path $env:SystemRoot 'SoftwareDistribution\Download') }
}
$Sandbox = Join-Path $env:TEMP 'novus-selftest\elevated'

function Get-IsElevated {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  return ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Write-Result($data) {
  if (-not $Result) { return }
  $json = $data | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($Result, $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Stop-With([string]$code, [string]$detail, [int]$exitCode) {
  Write-Result ([ordered]@{ ok = $false; code = $code; detail = $detail })
  exit $exitCode
}

try {
  $idList = @($Ids.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
  if ($idList.Count -eq 0) { Stop-With 'no-ids' '' 2 }

  foreach ($id in $idList) {
    if ($id -like 'selftest-*') {
      if (-not $SelfTest) { Stop-With 'unknown' $id 2 }
    } elseif (-not $Targets.Contains($id)) {
      Stop-With 'unknown' $id 2
    }
  }
  if ($SelfTest) {
    $foreign = @($idList | Where-Object { $_ -notlike 'selftest-*' })
    if ($foreign.Count -gt 0) { Stop-With 'selftest' ($foreign -join ',') 2 }
  }

  if (-not $SelfTest -and -not (Get-IsElevated)) {
    # Relaunch through UAC and wait; the elevated copy writes the result file.
    $argLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -Ids "{1}"' -f $PSCommandPath, $Ids
    if ($Result) { $argLine += ' -Result "{0}"' -f $Result }
    if ($Progress) { $argLine += ' -Progress "{0}"' -f $Progress }
    try {
      $child = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argLine -PassThru -Wait -WindowStyle Hidden
      exit $child.ExitCode
    } catch {
      $why = $_.Exception.Message
      if ($_.Exception.NativeErrorCode -eq 1223 -or $why -match 'cancel|1223') { exit 1223 }
      Stop-With 'elevate' $why 1
    }
  }

  $script:Bytes = [int64]0
  $script:Deleted = 0
  $script:Skipped = 0
  $script:Denied = 0

  function Remove-JunkTree([string]$dir) {
    $entries = $null
    try { $entries = [System.IO.Directory]::GetFileSystemEntries($dir) } catch { $script:Denied++; return }
    foreach ($entry in $entries) {
      $attr = $null
      try { $attr = [System.IO.File]::GetAttributes($entry) } catch { $script:Denied++; continue }
      # Reparse points (symlinks, junctions) are left alone: following one would
      # take the delete outside the root.
      if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { $script:Skipped++; continue }
      if (($attr -band [System.IO.FileAttributes]::Directory) -ne 0) {
        Remove-JunkTree $entry
        try {
          if ([System.IO.Directory]::GetFileSystemEntries($entry).Length -eq 0) {
            [System.IO.Directory]::Delete($entry, $false)
          } else {
            $script:Skipped++
          }
        } catch { $script:Denied++ }
        continue
      }
      $size = [int64]0
      try { $size = [System.IO.FileInfo]::new($entry).Length } catch { }
      try {
        [System.IO.File]::Delete($entry)
        $script:Bytes += $size
        $script:Deleted++
      } catch [System.UnauthorizedAccessException] {
        # Read-only leftovers are common in the update cache: clear the flag and retry once.
        try {
          $ro = [System.IO.File]::GetAttributes($entry)
          if (($ro -band [System.IO.FileAttributes]::ReadOnly) -ne 0) {
            $plain = [System.IO.FileAttributes]($ro -band (-bnot [System.IO.FileAttributes]::ReadOnly))
            [System.IO.File]::SetAttributes($entry, $plain)
            [System.IO.File]::Delete($entry)
            $script:Bytes += $size
            $script:Deleted++
          } else {
            $script:Denied++
          }
        } catch { $script:Denied++ }
      } catch {
        # Held open by a service or the update orchestrator: skip it, keep going.
        $script:Skipped++
      }
    }
  }

  $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
  $rows = New-Object System.Collections.Generic.List[object]
  [int64]$totalBytes = 0
  $totalDeleted = 0
  $totalSkipped = 0
  $totalDenied = 0

  foreach ($id in $idList) {
    if ($Progress) {
      try { [System.IO.File]::AppendAllText($Progress, ($id + "`n")) } catch { }
    }
    if ($id -like 'selftest-*') {
      $root = [System.IO.Path]::GetFullPath($Sandbox)
    } else {
      $root = [System.IO.Path]::GetFullPath($Targets[$id].path)
    }
    $row = [ordered]@{ id = $id; bytes = [int64]0; deleted = 0; skipped = 0; denied = 0; note = '' }

    # The table pins the roots; this only catches a broken environment variable
    # (an empty SystemRoot) before it could turn into a drive-root delete.
    if ($root -eq [System.IO.Path]::GetPathRoot($root) -or $root -eq [System.IO.Path]::GetFullPath($env:USERPROFILE)) {
      $row.note = 'refused'
      $row.denied = 1
      $rows.Add($row)
      continue
    }
    if (-not [System.IO.Directory]::Exists($root)) {
      $row.note = 'missing'
      $rows.Add($row)
      continue
    }

    $script:Bytes = [int64]0
    $script:Deleted = 0
    $script:Skipped = 0
    $script:Denied = 0
    Remove-JunkTree $root
    $row.bytes = $script:Bytes
    $row.deleted = $script:Deleted
    $row.skipped = $script:Skipped
    $row.denied = $script:Denied
    $totalBytes += $row.bytes
    $totalDeleted += $row.deleted
    $totalSkipped += $row.skipped
    $totalDenied += $row.denied
    $rows.Add($row)
  }

  Write-Result ([ordered]@{
    ok = $true
    elevated = $true
    freed = $totalBytes
    deleted = $totalDeleted
    skipped = $totalSkipped
    denied = $totalDenied
    targets = $rows.ToArray()
    durationMs = $stopwatch.ElapsedMilliseconds
  })
  exit 0
} catch {
  Stop-With 'failed' $_.Exception.Message 4
}
