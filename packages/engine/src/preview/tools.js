export const PREVIEW_START = "start_preview";
export const PREVIEW_STATUS = "preview_status";
export const PREVIEW_STOP = "stop_preview";
export const PREVIEW_TOOL_NAMES = new Set([PREVIEW_START, PREVIEW_STATUS, PREVIEW_STOP]);

const none = { type: "object", properties: {}, additionalProperties: false };

export const previewToolDefinitions = [
  {
    type: "function",
    function: {
      name: PREVIEW_START,
      description:
        "Start the project's preview so he can see it in the Preview tab. It runs the project's `dev` script, or serves index.html, and waits until something answers. You choose nothing: it picks the command and the port. It never installs packages: if dependencies are missing, run the install command first. Starting again restarts it. A running preview means the server answers, not that the app is right.",
      parameters: none,
    },
  },
  {
    type: "function",
    function: {
      name: PREVIEW_STATUS,
      description: "Check the preview: whether it is running, the HTTP status of its home page and the last lines of its output. Use it after a change to see compile errors.",
      parameters: none,
    },
  },
  { type: "function", function: { name: PREVIEW_STOP, description: "Stop the preview.", parameters: none } },
];

export async function runPreviewTool(manager, name) {
  if (name === PREVIEW_START) return manager.start();
  if (name === PREVIEW_STATUS) return manager.status();
  if (name === PREVIEW_STOP) return manager.stop();
  return { ok: false, code: "UNKNOWN_TOOL", message: `There is no preview tool named ${String(name).slice(0, 60)}.` };
}
