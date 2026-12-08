param(
    [switch]$SpotifyOnly
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRt {
    param($WinRtTask, [Type]$ResultType)
    if ($null -eq $WinRtTask) { return $null }
    try {
        $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
        $netTask = $asTask.Invoke($null, @($WinRtTask))
        $netTask.Wait(1500) | Out-Null
        if ($netTask.IsCompleted -and -not $netTask.IsFaulted) {
            return $netTask.Result
        }
    } catch {
        return $null
    }
    return $null
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null

$manager = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if ($null -eq $manager) {
    $errObj = @{ type = 'error'; message = 'Unable to acquire Windows GlobalSystemMediaTransportControlsSessionManager.' }
    [Console]::Out.WriteLine(($errObj | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
    exit 1
}

$readyObj = @{ type = 'ready' }
[Console]::Out.WriteLine(($readyObj | ConvertTo-Json -Compress))
[Console]::Out.Flush()

$lastAnchorSignature = ''
$lastEmitMs = 0L

while ($true) {
    try {
        $sessions = $manager.GetSessions()
        $selected = $null

        if ($null -ne $sessions -and $sessions.Count -gt 0) {
            # Priority 1: Actively playing Spotify session
            foreach ($s in $sessions) {
                $appId = "$($s.SourceAppUserModelId)"
                if ($appId -match 'Spotify') {
                    $pb = $s.GetPlaybackInfo()
                    if ($null -ne $pb -and "$($pb.PlaybackStatus)" -eq 'Playing') {
                        $selected = $s
                        break
                    }
                }
            }

            # Priority 2: Any Spotify session (even paused)
            if ($null -eq $selected) {
                foreach ($s in $sessions) {
                    if ("$($s.SourceAppUserModelId)" -match 'Spotify') {
                        $selected = $s
                        break
                    }
                }
            }

            # Priority 3: If not SpotifyOnly, pick any actively playing session
            if ($null -eq $selected -and -not $SpotifyOnly.IsPresent) {
                foreach ($s in $sessions) {
                    $pb = $s.GetPlaybackInfo()
                    if ($null -ne $pb -and "$($pb.PlaybackStatus)" -eq 'Playing') {
                        $selected = $s
                        break
                    }
                }
                if ($null -eq $selected) {
                    $selected = $manager.GetCurrentSession()
                }
            }
        }

        $nowUtcMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

        if ($null -eq $selected) {
            $sig = 'NONE'
            if ($sig -ne $lastAnchorSignature) {
                $lastAnchorSignature = $sig
                $lastEmitMs = $nowUtcMs
                $payload = @{
                    type = 'media'
                    active = $false
                    anchorChanged = $true
                    serverUtcMs = $nowUtcMs
                }
                [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress))
                [Console]::Out.Flush()
            }
        } else {
            $pb = $selected.GetPlaybackInfo()
            $tl = $selected.GetTimelineProperties()
            $props = Await-WinRt ($selected.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])

            $appId = "$($selected.SourceAppUserModelId)"
            $statusStr = if ($null -ne $pb) { "$($pb.PlaybackStatus)" } else { 'Stopped' }
            $isPlaying = ($statusStr -eq 'Playing')
            $playbackRate = 1.0
            if ($null -ne $pb -and $null -ne $pb.PlaybackRate) {
                $rateVal = [double]$pb.PlaybackRate
                if ($rateVal -gt 0.0) { $playbackRate = $rateVal }
            }

            $title = if ($null -ne $props -and $null -ne $props.Title) { "$($props.Title)".Trim() } else { '' }
            $artist = if ($null -ne $props -and $null -ne $props.Artist) { "$($props.Artist)".Trim() } else { '' }
            $album = if ($null -ne $props -and $null -ne $props.AlbumTitle) { "$($props.AlbumTitle)".Trim() } else { '' }

            $rawPosMs = if ($null -ne $tl) { [long][Math]::Max(0, $tl.Position.TotalMilliseconds) } else { 0L }
            $endMs = if ($null -ne $tl) { [long][Math]::Max(0, $tl.EndTime.TotalMilliseconds) } else { 0L }
            $lastUpdatedUtcMs = 0L
            if ($null -ne $tl -and $tl.LastUpdatedTime.Year -gt 2000) {
                $lastUpdatedUtcMs = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
            }

            # True real-time playback position via LastUpdatedTime compensation (ONLY while Playing):
            # actualPositionMs = positionMs + (nowUtcMs - lastUpdatedTimeUtcMs) * playbackRate
            $actualPositionMs = $rawPosMs
            if ($isPlaying -and $lastUpdatedUtcMs -gt 0L) {
                $elapsedSinceUpdateMs = $nowUtcMs - $lastUpdatedUtcMs
                if ($elapsedSinceUpdateMs -gt 0L -and $elapsedSinceUpdateMs -lt 7200000L) {
                    $actualPositionMs = $rawPosMs + [long][Math]::Round($elapsedSinceUpdateMs * $playbackRate)
                }
            }
            if ($endMs -gt 0L -and $actualPositionMs -gt $endMs) {
                $actualPositionMs = $endMs
            }

            # Anchor signature captures every SMTC state change (track, status, Position, LastUpdatedTime, rate)
            $anchorSignature = "$appId|$statusStr|$title|$artist|$album|$rawPosMs|$endMs|$lastUpdatedUtcMs|$playbackRate"
            $anchorChanged = ($anchorSignature -ne $lastAnchorSignature)
            $heartbeatDue = $isPlaying -and (($nowUtcMs - $lastEmitMs) -ge 2000L)

            if ($anchorChanged -or $heartbeatDue) {
                $lastAnchorSignature = $anchorSignature
                $lastEmitMs = $nowUtcMs

                $payload = @{
                    type = 'media'
                    active = ($title.Length -gt 0)
                    anchorChanged = $anchorChanged
                    appId = $appId
                    title = $title
                    artist = $artist
                    album = $album
                    status = $statusStr
                    isPlaying = $isPlaying
                    positionMs = $actualPositionMs
                    rawPositionMs = $rawPosMs
                    durationMs = $endMs
                    playbackRate = $playbackRate
                    lastUpdatedUtcMs = $lastUpdatedUtcMs
                    serverUtcMs = $nowUtcMs
                }
                [Console]::Out.WriteLine(($payload | ConvertTo-Json -Compress))
                [Console]::Out.Flush()
            }
        }
    } catch {
        # Keep polling resilient across transient WinRT COM disconnects
    }

    # Re-poll SMTC every 500ms to catch silent seeks or buffering stutters promptly
    Start-Sleep -Milliseconds 500
}
