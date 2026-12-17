# Decision 93: C# syntax check with the Roslyn that PowerShell 7 ships for itself. Reads one Base64 source per line on
# stdin, parses each as text and prints one JSON object: the Roslyn version and the diagnostics per source. Nothing is
# compiled, loaded or run. Same output as ParseOnly.cs.
$ErrorActionPreference = 'Stop'
$null = [Reflection.Assembly]::LoadFrom((Join-Path $PSHOME 'Microsoft.CodeAnalysis.dll'))
$roslyn = [Reflection.Assembly]::LoadFrom((Join-Path $PSHOME 'Microsoft.CodeAnalysis.CSharp.dll'))
$utf8 = [Text.UTF8Encoding]::new($false)
$in = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$results = [Collections.Generic.List[object]]::new()
while ($null -ne ($line = $in.ReadLine())) {
  $source = $utf8.GetString([Convert]::FromBase64String($line))
  $options = [Microsoft.CodeAnalysis.CSharp.CSharpParseOptions]::Default
  $tree = [Microsoft.CodeAnalysis.CSharp.CSharpSyntaxTree]::ParseText([string]$source, $options, '', $null, [Threading.CancellationToken]::None)
  $found = @(foreach ($d in $tree.GetDiagnostics()) {
    $at = $d.Location.GetLineSpan().StartLinePosition
    @{ code = $d.Id; severity = $d.Severity.ToString().ToLowerInvariant(); line = $at.Line + 1; column = $at.Character + 1; message = $d.GetMessage([Globalization.CultureInfo]::InvariantCulture) }
  })
  $results.Add($found)
}
$json = ConvertTo-Json -Compress -Depth 5 -InputObject @{ roslyn = $roslyn.GetName().Version.ToString(); results = $results.ToArray() }
$bytes = $utf8.GetBytes($json)
[Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
