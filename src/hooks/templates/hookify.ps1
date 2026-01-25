# hecli-hookify
# This is a helper template for environments where hooks are executed via PowerShell.

param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Args
)

$hookName = "__HOOK_NAME__"

& hecli hookify run $hookName @Args
exit $LASTEXITCODE
