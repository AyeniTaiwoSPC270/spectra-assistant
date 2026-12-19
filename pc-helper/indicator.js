import { spawn } from "node:child_process";

// WS_EX_NOACTIVATE (0x08000000) plus WS_EX_TOOLWINDOW (0x80): showing the window never takes keyboard focus,
// so a key press meant for the app in front cannot land on the Stop button. A click on Stop still works.
export const INDICATOR_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
public class SpectraNoFocusForm : System.Windows.Forms.Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override System.Windows.Forms.CreateParams CreateParams {
    get { var p = base.CreateParams; p.ExStyle |= 0x08000000 | 0x80; return p; }
  }
}
"@
$form = New-Object SpectraNoFocusForm
$form.Text = "Spectra"
$form.TopMost = $true
$form.FormBorderStyle = "FixedToolWindow"
$form.StartPosition = "Manual"
$form.Size = New-Object System.Drawing.Size(320, 110)
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object System.Drawing.Point(($screen.Right - 330), ($screen.Bottom - 120))
$label = New-Object System.Windows.Forms.Label
$label.Text = "Spectra is using this PC."
$label.AutoSize = $true
$label.Location = New-Object System.Drawing.Point(12, 14)
$button = New-Object System.Windows.Forms.Button
$button.Text = "Stop"
$button.Location = New-Object System.Drawing.Point(12, 42)
$button.Size = New-Object System.Drawing.Size(280, 30)
$button.Add_Click({
  try { Invoke-RestMethod -Method Post -Uri "http://$($env:SPECTRA_HOST):$($env:SPECTRA_PORT)/session" -Headers @{ "x-spectra-pc-token" = $env:SPECTRA_TOKEN } -ContentType "application/json" -Body '{"action":"stop"}' | Out-Null } catch {}
  $form.Close()
})
$form.Controls.Add($label)
$form.Controls.Add($button)
[void]$form.ShowDialog()
`;

/**
 * A small always-on-top window that says Spectra is using this PC, with a Stop button that ends the
 * session at once. It shows for as long as a session is on and goes away with it.
 */
export function createWindowsIndicator({ port, token, host = "127.0.0.1" }) {
  let child = null;
  return {
    show() {
      if (child) return;
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", INDICATOR_SCRIPT], {
        env: { ...process.env, SPECTRA_HOST: host, SPECTRA_PORT: String(port), SPECTRA_TOKEN: token },
        windowsHide: false,
        stdio: "ignore",
      });
      child.on("close", () => {
        child = null;
      });
    },
    hide() {
      if (child) child.kill();
      child = null;
    },
  };
}
