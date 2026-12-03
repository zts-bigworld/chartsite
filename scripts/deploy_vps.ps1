param(
    [Parameter(Mandatory=$true)][string]$VpsHost,
    [string]$RemoteDir = '/opt/chartsite',
    [string]$ServiceName = 'chartsite.service'
)

# Run on Windows with Python, Node, tar, and OpenSSH on PATH. The operator must
# install server dependencies and configure systemd separately (port 8080).
# Remote commands require noninteractive sudo; sudo -n fails instead of prompting.
# Backups contain app/static only; .env and data are never deployed or removed.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-CheckedNative {
    param([string]$Command, [string[]]$ArgumentList, [string]$Label)
    & $Command @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "$Label failed (exit $LASTEXITCODE). Deployment stopped."
    }
}

# Restrict values used by scp and the remote shell. Supports DNS names, IPv4,
# SSH config aliases, and an optional user; IPv6 literals are not supported.
if ($VpsHost -notmatch '\A(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*\z') {
    throw 'VpsHost must be a hostname/IPv4/SSH alias, optionally prefixed with user@.'
}
if ($RemoteDir -notmatch '\A/(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+/?\z' -or
    ($RemoteDir.Split('/') | Where-Object { $_ -eq '.' -or $_ -eq '..' })) {
    throw 'RemoteDir must be an absolute, non-root POSIX path without traversal or shell characters.'
}
$RemoteDir = $RemoteDir.TrimEnd('/')
if ($ServiceName -notmatch '\A[A-Za-z0-9_][A-Za-z0-9_.@-]*\.service\z') {
    throw 'ServiceName must be a systemd .service name without shell characters.'
}
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'This deployment script supports Windows only: temporary files require D:\DevCache; there is no C: or non-Windows fallback.'
}

$callerLocation = Get-Location
$repoRoot = Split-Path -Parent $PSScriptRoot
$archivePath = $null
$previousPycachePrefix = $env:PYTHONPYCACHEPREFIX
try {
    Set-Location -LiteralPath $repoRoot
    Invoke-CheckedNative -Command 'python' -ArgumentList @('scripts/check_secrets.py') -Label 'Secret check'

    # Keep compile caches on D:, including when the existing checkout is on C:.
    $cacheRoot = 'D:\DevCache'
    if (-not (Test-Path -LiteralPath 'D:\' -PathType Container)) {
        throw 'D:\DevCache is required for deployment temporary files; no fallback is allowed.'
    }
    [void](New-Item -ItemType Directory -Path $cacheRoot -Force)
    $env:PYTHONPYCACHEPREFIX = Join-Path $cacheRoot 'chartsite-pycache'
    $pythonFiles = @(Get-ChildItem -LiteralPath 'app' -Filter '*.py' -File | Sort-Object Name | ForEach-Object { $_.FullName })
    if ($pythonFiles.Count -eq 0) { throw 'No app/*.py files were found.' }
    Invoke-CheckedNative -Command 'python' -ArgumentList (@('-m', 'py_compile') + $pythonFiles) -Label 'Python syntax check'

    $jsFiles = @(Get-ChildItem -LiteralPath 'static' -Filter '*.js' -File |
        Where-Object { $_.Name -notlike '*.min.js' } | Sort-Object Name)
    foreach ($jsFile in $jsFiles) {
        Invoke-CheckedNative -Command 'node' -ArgumentList @('--check', $jsFile.FullName) -Label "JavaScript syntax check ($($jsFile.Name))"
    }

    $deploymentId = [Guid]::NewGuid().ToString('N')
    $archiveName = "chartsite-deploy-$deploymentId.tar.gz"
    $archivePath = Join-Path $cacheRoot $archiveName
    Invoke-CheckedNative -Command 'tar' -ArgumentList @(
        '--exclude=__pycache__', '--exclude=*.pyc', '--exclude=data',
        '--exclude=.env', '--exclude=tests', '-czf', $archivePath,
        '-C', $repoRoot, 'app', 'static'
    ) -Label 'Archive creation'

    $sshPath = (Get-Command 'ssh' -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    Invoke-CheckedNative -Command 'scp' -ArgumentList @(
        '-o', 'BatchMode=yes', '--', $archivePath, "${VpsHost}:/tmp/$archiveName"
    ) -Label 'Archive upload'

    # All interpolated arguments have been restricted to safe ASCII characters.
    # Write the script directly to stdin: PowerShell pipelines can append CRLF.
    $remoteCommand = "sudo -n sh -s -- '$RemoteDir' '$ServiceName' '$archiveName' '$deploymentId'"
    $remoteScript = @'
set -eu
remote_dir=$1
service=$2
archive=/tmp/$3
deployment_id=$4
trap 'rm -f -- "$archive"' EXIT

command -v tar >/dev/null
command -v curl >/dev/null
command -v systemctl >/dev/null
test -f "$archive"
mkdir -p -- "$remote_dir"
backup_dir="$remote_dir/.deploy-backups"
mkdir -p -- "$backup_dir"
backup="$backup_dir/$deployment_id.tar.gz"
set --
for entry in app static; do
    if [ -e "$remote_dir/$entry" ] || [ -L "$remote_dir/$entry" ]; then
        # Refuse links/non-directories rather than following them during extraction.
        if [ ! -d "$remote_dir/$entry" ] || [ -L "$remote_dir/$entry" ]; then
            echo "Remote app/static must be ordinary directories." >&2
            exit 1
        fi
        set -- "$@" "$entry"
    fi
done
if [ "$#" -gt 0 ]; then
    # set -e aborts before extraction if this backup fails.
    tar -czf "$backup" -C "$remote_dir" -- "$@"
    echo "Remote app/static backup created."
fi

# Overlay app/static only; remote .env, data, and other files stay in place.
tar -xzf "$archive" -C "$remote_dir" --no-same-owner
systemctl restart "$service"
attempt=1
while [ "$attempt" -le 30 ]; do
    status=$(curl --silent --output /dev/null --write-out '%{http_code}' \
        --connect-timeout 1 --max-time 2 --noproxy '*' \
        http://127.0.0.1:8080/healthz) || status=000
    if [ "$status" = 200 ]; then
        echo "Deployment ready: /healthz returned HTTP 200."
        exit 0
    fi
    if [ "$attempt" -lt 30 ]; then sleep 2; fi
    attempt=$((attempt + 1))
done
echo "Readiness failed: /healthz did not return HTTP 200. Restore app/static from the backup if needed." >&2
exit 1
'@
    $remoteScript = $remoteScript.Replace("`r`n", "`n") + "`n"
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $sshPath
    $startInfo.UseShellExecute = $false
    $startInfo.RedirectStandardInput = $true
    # Host contains no spaces/quotes; command contains no double quotes/backslashes.
    $startInfo.Arguments = '-o BatchMode=yes -- ' + $VpsHost + ' "' + $remoteCommand + '"'
    $sshProcess = New-Object System.Diagnostics.Process
    $sshProcess.StartInfo = $startInfo
    try {
        if (-not $sshProcess.Start()) { throw 'Could not start ssh.' }
        try {
            $sshProcess.StandardInput.Write($remoteScript)
        }
        finally {
            $sshProcess.StandardInput.Close()
        }
        $sshProcess.WaitForExit()
        if ($sshProcess.ExitCode -ne 0) {
            throw "Remote deployment failed (ssh exit $($sshProcess.ExitCode)); inspect the remote backup before retrying."
        }
    }
    finally {
        $sshProcess.Dispose()
    }
}
finally {
    $env:PYTHONPYCACHEPREFIX = $previousPycachePrefix
    try {
        # Delete only this exact generated archive; never recursively remove paths.
        if ($null -ne $archivePath -and (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
            Remove-Item -LiteralPath $archivePath -Force
        }
    }
    finally {
        Set-Location -LiteralPath $callerLocation.Path
    }
}
