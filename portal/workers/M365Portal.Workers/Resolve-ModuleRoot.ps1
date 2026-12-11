# Shared M365-Assess module root resolver for Portal PowerShell workers (MASTER_PLAN Phase 11 — Private Portal Split).
# Resolution order:
#   1. $env:M365_ASSESS_MODULE_ROOT (direct module dir or parent checkout containing src/M365-Assess)
#   2. <portalRoot>/vendor/M365-Assess/src/M365-Assess (git submodule in standalone private repo)
#   3. <portalRoot>/vendor/M365-Assess (vendored module release in standalone private repo)
#   4. <portalRoot>/../src/M365-Assess (default monorepo layout)

function Resolve-M365AssessModuleRoot {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [string]$PortalRoot
    )

    if (-not $PortalRoot) {
        # portal/workers/M365Portal.Workers -> portal
        $PortalRoot = Split-Path -Path (Split-Path -Path $PSScriptRoot -Parent) -Parent
    }

    if (-not [string]::IsNullOrWhiteSpace($env:M365_ASSESS_MODULE_ROOT)) {
        $override = $env:M365_ASSESS_MODULE_ROOT.Trim()
        $nested = Join-Path -Path $override -ChildPath 'src/M365-Assess'
        if (Test-Path -LiteralPath (Join-Path -Path $nested -ChildPath 'controls/registry.json') -PathType Leaf) {
            return $nested
        }
        return $override
    }

    $submoduleDir = Join-Path -Path $PortalRoot -ChildPath 'vendor/M365-Assess/src/M365-Assess'
    if (Test-Path -LiteralPath (Join-Path -Path $submoduleDir -ChildPath 'controls/registry.json') -PathType Leaf) {
        return $submoduleDir
    }

    $vendoredDir = Join-Path -Path $PortalRoot -ChildPath 'vendor/M365-Assess'
    if (Test-Path -LiteralPath (Join-Path -Path $vendoredDir -ChildPath 'controls/registry.json') -PathType Leaf) {
        return $vendoredDir
    }

    $repoRoot = Split-Path -Path $PortalRoot -Parent
    return Join-Path -Path $repoRoot -ChildPath 'src/M365-Assess'
}

function Resolve-M365AssessModulePath {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$RelativePath,

        [Parameter()]
        [string]$PortalRoot
    )

    $moduleRoot = Resolve-M365AssessModuleRoot -PortalRoot $PortalRoot
    return Join-Path -Path $moduleRoot -ChildPath $RelativePath
}
