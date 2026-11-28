# Find `$x = if (...) { @(...) } else { @() }` assignments whose variable is later used with .Count or [n].
$hits = foreach ($f in Get-ChildItem -Path . -Recurse -Filter *.ps1) {
    $text = Get-Content -Raw -LiteralPath $f.FullName
    $ast = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$null)
    $assigns = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and
        $n.Right -is [System.Management.Automation.Language.PipelineAst] -and
        $n.Right.PipelineElements.Count -eq 1 -and
        $n.Right.PipelineElements[0].Expression -eq $null -and
        $n.Right.PipelineElements[0] -is [System.Management.Automation.Language.CommandExpressionAst] }, $true)
    foreach ($a in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Right -is [System.Management.Automation.Language.IfStatementAst] }, $true)) {
        $clauseText = $a.Right.Clauses[0].Item2.Extent.Text
        if ($clauseText -notmatch '^\{\s*@\(') { continue }
        $var = $a.Left.Extent.Text -replace '^\[[^\]]+\]', ''
        $esc = [regex]::Escape($var)
        $after = $text.Substring($a.Extent.EndOffset)
        if ($after -match "$esc(\.Count|\[\d+\]|\.Length)") {
            [pscustomobject]@{ File = $f.FullName.Substring((Get-Location).Path.Length + 1); Line = $a.Extent.StartLineNumber; Var = $var }
        }
    }
}
"total risky: $(@($hits).Count) in $(@($hits | Select-Object -ExpandProperty File -Unique).Count) files"
$hits | Sort-Object File, Line | ForEach-Object { "{0}:{1} {2}" -f $_.File, $_.Line, $_.Var }
