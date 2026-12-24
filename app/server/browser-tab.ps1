$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$request = $env:SHY_TAB_REQUEST | ConvertFrom-Json
function Reply($message, $token = $null) {
    [Console]::WriteLine((@{ message = $message; token = $token } | ConvertTo-Json -Compress))
    exit
}
$browsers = @{chrome='chrome'; edge='msedge'; brave='brave'; firefox='firefox'; vivaldi='vivaldi'; opera='opera'}
$names = if ($request.browser) { $browsers[$request.browser] } else { $browsers.Values }
$element = [Windows.Automation.AutomationElement]
$scope = [Windows.Automation.TreeScope]
$control = [Windows.Automation.ControlType]
$tabFilter = [Windows.Automation.PropertyCondition]::new($element::ControlTypeProperty,$control::TabItem)
$buttonFilter = [Windows.Automation.PropertyCondition]::new($element::ControlTypeProperty,$control::Button)
$walker = [Windows.Automation.TreeWalker]::ControlViewWalker
$found = @()
foreach ($window in $element::RootElement.FindAll($scope::Children,[Windows.Automation.Condition]::TrueCondition)) {
    try {
        $proc = Get-Process -Id $window.Current.ProcessId -ErrorAction Stop
        if ($proc.ProcessName -notin $names) { continue }
        $hwnd = $window.Current.NativeWindowHandle
        foreach ($tab in $window.FindAll($scope::Descendants,$tabFilter)) {
            # Never treat a tab widget inside a web page as browser chrome.
            $parent = $walker.GetParent($tab)
            while ($parent -and !$parent.Equals($window) -and $parent.Current.ControlType -ne $control::Document) {
                $parent = $walker.GetParent($parent)
            }
            if (!$parent -or !$parent.Equals($window)) { continue }
            $title = $tab.Current.Name
            if ($request.name) {
                if ($title.IndexOf($request.name,[StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
            } elseif (!$tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { continue }
            $token = "$($proc.Id):${hwnd}:$($tab.GetRuntimeId() -join '.'):$title"
            $found += @{ tab=$tab; title=$title; token=$token }
        }
    } catch [Windows.Automation.ElementNotAvailableException] { continue }
      catch [Microsoft.PowerShell.Commands.ProcessCommandException] { continue }
}
if (!$found.Count) { Reply 'I could not find that browser tab. Check its title and try again.' }
if ($found.Count -gt 1) { Reply 'More than one tab matches. Tell me a more specific tab title.' }
$target = $found[0]
$buttons = @($target.tab.FindAll($scope::Children,$buttonFilter) | Where-Object { $_.Current.Name -match '^Close(?: tab)?\b' })
if ($buttons.Count -ne 1) { Reply 'This tab has no accessible Close button. It may be pinned.' }
if (!$request.token -and !$request.auto) {
    $label = ($target.title -replace '[\x00-\x1f\u202a-\u202e\u2066-\u2069]', ' ').Trim()
    if ($label.Length -gt 75) { $label = $label.Substring(0,72) + '...' }
    Reply "Close the tab `"$label`"?" $target.token
}
if (!$request.auto -and $request.token -cne $target.token) { Reply 'The tab changed. I left it open.' }
$strip = $walker.GetParent($target.tab)
$id = $target.tab.GetRuntimeId() -join '.'
$buttons[0].GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
for ($i = 0; $i -lt 14; $i++) {
    Start-Sleep -Milliseconds 100
    try {
        $remaining = $strip.FindAll($scope::Children,$tabFilter) | Where-Object { ($_.GetRuntimeId() -join '.') -eq $id }
        if (!$remaining) { Reply 'Closed the tab.' }
    }
    catch [Windows.Automation.ElementNotAvailableException] { Reply 'Closed the tab.' }
}
Reply 'The browser still shows that tab. Check for an unsaved changes prompt.'
