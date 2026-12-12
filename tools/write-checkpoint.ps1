[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string] $Content
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$checkpoint = Join-Path $projectRoot 'CHECKPOINT.md'
$temporary = Join-Path $projectRoot ('CHECKPOINT.md.' + [Guid]::NewGuid().ToString('N') + '.tmp')
$encoding = [System.Text.UTF8Encoding]::new($false)
$bytes = $encoding.GetBytes($Content.TrimEnd() + [Environment]::NewLine)

$stream = [System.IO.File]::Open($temporary, [System.IO.FileMode]::CreateNew,
    [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
try {
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
} finally {
    $stream.Dispose()
}

# Keep the old checkpoint readable until the replacement is fully written.
# A failed replace leaves the staged file available for recovery.
if ([System.IO.File]::Exists($checkpoint)) {
    [System.IO.File]::Replace($temporary, $checkpoint, [System.Management.Automation.Language.NullString]::Value)
} else {
    [System.IO.File]::Move($temporary, $checkpoint)
}
