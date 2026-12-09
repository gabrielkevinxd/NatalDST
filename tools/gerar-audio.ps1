<#
 Gera as falas do jogo com a API TTS da xAI (POST https://api.x.ai/v1/tts, language pt-PT).
 A key vem do cofre DPAPI (nunca impressa, nunca em argumentos, nunca em ficheiros).

 Uso:
   .\tools\gerar-audio.ps1 -Amostras            # 1 fala de teste por voz candidata -> audio\amostras\<voz>.mp3
   .\tools\gerar-audio.ps1 -Voz <voz_id>        # gera todas as falas -> audio\voz\<id>.mp3 + audio\manifest.json
   .\tools\gerar-audio.ps1 -Voz <voz_id> -Forcar
 Vozes candidatas: campo "candidatas" de audio\falas.json (ou -Candidatas a,b,c).
#>
param(
  [string]$Voz,
  [switch]$Amostras,
  [switch]$Forcar,
  [string[]]$Candidatas,
  [double]$Velocidade = 1.0
)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$audio = Join-Path $raiz 'audio'
$cfg = Get-Content (Join-Path $audio 'falas.json') -Raw -Encoding UTF8 | ConvertFrom-Json

. "$env:USERPROFILE\.cofre-fibra\ler-key.ps1"
if (-not $env:XAI_API_KEY) { Write-Error 'XAI_API_KEY nao existe no cofre (corra guardar-key.ps1).'; exit 2 }

function Get-Duracao($ficheiro) {
  $fp = Get-Command ffprobe -ErrorAction SilentlyContinue
  if ($fp) {
    $d = & $fp.Source -v error -show_entries format=duration -of csv=p=0 $ficheiro 2>$null
    $v = 0.0; if ([double]::TryParse(($d | Select-Object -First 1), [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$v)) { return [math]::Round($v, 2) }
  }
  return [math]::Round(((Get-Item $ficheiro).Length * 8) / 128000, 2)  # estimativa mp3 128 kbps
}

function Invoke-Tts($texto, $voz, $destino) {
  $corpo = @{ text = $texto; language = 'pt-PT'; voice_id = $voz; speed = $Velocidade
              output_format = @{ codec = 'mp3'; sample_rate = 44100; bit_rate = 128000 } } | ConvertTo-Json -Depth 4 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($corpo)
  for ($t = 1; $t -le 3; $t++) {
    try {
      Invoke-WebRequest -Uri 'https://api.x.ai/v1/tts' -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' `
        -Headers @{ Authorization = "Bearer $env:XAI_API_KEY" } -OutFile $destino -UseBasicParsing | Out-Null
      if ((Get-Item $destino).Length -le 0) { throw 'resposta vazia' }
      return
    } catch {
      $code = $null; if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
      Remove-Item $destino -ErrorAction SilentlyContinue
      if ($code -eq 429 -and $t -lt 3) { Start-Sleep -Seconds (2 * $t); continue }
      if ($code) { throw "TTS falhou: HTTP $code (voz '$voz')" } else { throw "TTS falhou: $($_.Exception.GetType().Name) (voz '$voz')" }
    }
  }
}

if ($Amostras) {
  $dir = Join-Path $audio 'amostras'; New-Item -ItemType Directory -Force $dir | Out-Null
  $lista = if ($Candidatas) { $Candidatas } else { $cfg.candidatas }
  foreach ($v in $lista) {
    $f = Join-Path $dir "amostra_$v.mp3"
    if ((Test-Path $f) -and -not $Forcar) { Write-Host "ja existe: $v"; continue }
    try { Invoke-Tts $cfg.amostra.texto $v $f; Write-Host ("ok {0}  {1}s" -f $v, (Get-Duracao $f)) }
    catch { Write-Warning $_.Exception.Message }
  }
  exit 0
}

if (-not $Voz) { Write-Error 'Indique -Voz <voz_id> (ou use -Amostras).'; exit 1 }
$dir = Join-Path $audio 'voz'; New-Item -ItemType Directory -Force $dir | Out-Null
$manifest = @()
foreach ($fala in $cfg.falas) {
  $f = Join-Path $dir "$($fala.id).mp3"
  if ((Test-Path $f) -and -not $Forcar) { Write-Host "ja existe: $($fala.id)" }
  else {
    try { Invoke-Tts $fala.texto $Voz $f; Write-Host "ok $($fala.id)" }
    catch { Write-Warning "$($fala.id): $($_.Exception.Message)"; continue }
  }
  $manifest += [ordered]@{ id = $fala.id; ficheiro = "audio/voz/$($fala.id).mp3"; texto = $fala.texto; gatilho = $fala.gatilho; duracao_s = (Get-Duracao $f); voz = $Voz }
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $audio 'manifest.json') -Encoding UTF8
Write-Host "manifest: $($manifest.Count) falas"
