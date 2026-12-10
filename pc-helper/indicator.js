import { spawn } from "node:child_process";

/**
 * A small always-on-top window that says Spectra is using this PC, with a Stop button that ends the
 * session at once. It shows for as long as a session is on and goes away with it.
 */
export function createWindowsIndicator({ port, token, host = "127.0.0.1" }) {
  let child = null;
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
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
  return {
    show() {
      if (child) return;
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script], {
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
