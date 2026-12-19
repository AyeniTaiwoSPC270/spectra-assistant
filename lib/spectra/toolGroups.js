/**
 * Which tools belong together, so the router can narrow one turn without ever
 * granting anything new.
 *
 * This is a lookup, not a permission system: every name below is already offered
 * (or not) by the module that owns it, and the router can only remove tools from
 * that list. Anything unmapped is withheld from a narrowed turn and logged, which
 * makes a forgotten tool a visible widening rather than a silent disappearance.
 */

export const ALWAYS_GROUPS = ["core", "memory_admin"];

export const TOOL_GROUPS = {
  // His own memory, mood and small bookkeeping: useful in almost every turn.
  core: [
    "remember",
    "update_profile",
    "forget_memory",
    "add_goal",
    "complete_goal",
    "drop_goal",
    "add_win",
    "set_emotion",
    "set_mood",
    "note_choice",
    "speak_reply",
    "read_aloud",
    "transcribe_audio",
    "my_files",
    "send_file",
    "choose_nickname",
    "usage_status",
    "memory_stats",
    "lookup_toolbook",
  ],
  // Standing instructions and how she behaves; never hidden, because a correction
  // can arrive inside any sentence.
  memory_admin: [
    "set_instruction",
    "clear_instruction",
    "set_behaviour_rule",
    "clear_behaviour_rule",
    "revise_persona",
    "remember_lesson",
    "remember_person_fact",
  ],
  web: [
    "web_search",
    "fetch_url",
    "search_images",
    "research_brief",
    "get_weather",
    "find_place",
    "get_route",
    "convert_currency",
    "crypto_price",
    "check_site",
    "read_feed",
    "reddit_posts",
    "youtube_channel",
    "mastodon_posts",
    "bluesky_posts",
  ],
  files: [
    "write_document",
    "revise_document",
    "send_toolbook",
    "make_pdf",
    "make_picture",
    "make_slides",
    "convert_document",
    "convert_image",
    "convert_media",
    "convert_special",
    "convert_data",
    "read_pdf",
  ],
  email: ["read_email", "draft_email_reply"],
  calendar: ["agenda", "add_event", "add_reminder", "cancel_reminder"],
  tasks: [
    "schedule_task",
    "list_tasks",
    "manage_task",
    "send_task_result",
    "start_goal",
    "design_taste",
    "design_taste_set",
    "design_critique",
    "design_pick",
    "design_gallery",
    "design_variants",
    "study_tell",
    "study_confirm",
    "study_overview",
    "study_forget_course",
    "study_add_card",
    "study_due_cards",
    "study_answer",
    "study_plan",
    "list_runs",
    "run_status",
    "pause_run",
    "resume_run",
    "cancel_run",
  ],
  messaging: [
    "draft_message",
    "post_message",
    "read_chat",
    "list_groups",
    "react_to_message",
    "post_status",
    "post_channel",
    "list_channels",
    "create_channel",
    "add_channel",
    "follow_channel",
    "show_status",
    "read_statuses",
    "send_audio",
  ],
  media: ["generate_image", "compose_music", "save_sticker", "send_sticker", "set_profile_picture"],
  browser: ["browse_page", "browse_act", "browse_screenshot", "hand_off"],
  shell: ["run_command"],
  git: ["git_status", "git_diff", "git_branch", "git_commit", "git_clone", "git_push"],
  guest: [
    "list_guests",
    "guest_thread",
    "list_guest_messages",
    "block_guest",
    "unblock_guest",
    "delete_message",
    "answer_guest_request",
  ],
  routines: ["create_routine", "save_routine_from_run", "list_routines", "run_routine", "delete_routine"],
  proactivity: ["add_watcher", "list_watchers", "remove_watcher"],
  agents: ["delegate_tasks", "create_agent", "list_agents", "drop_agent"],
  phone: ["phone_calendar", "phone_contacts", "phone_notifications", "phone_set_alarm", "alarm_contacts", "alarm_contact_authorise", "alarm_contact_remove", "phone_text_draft", "phone_control", "pc_control", "pc_do", "pc_approve", "pc_auto", "pc_stop"],
  // MCP tools are namespaced `<server>__<tool>`; the group is matched by shape.
  mcp: [],
  // Coding turns only: these change files, so every other kind of turn is spared them.
  // run_command stays in the shell group; the coding loop adds it to its own tool list.
  coding: ["read_file", "write_file", "edit_file", "apply_patch", "glob", "grep", "todo_write", "remember_note", "use_skill", "delegate_coding_agent", "notebook_read", "notebook_edit", "notebook_insert", "notebook_delete", "lsp_definition", "lsp_references", "lsp_hover", "lsp_symbols", "lsp_diagnostics"],
};

export const ROUTER_GROUPS = Object.keys(TOOL_GROUPS).filter((group) => group !== "core" && group !== "memory_admin");

const BY_NAME = new Map();
for (const [group, names] of Object.entries(TOOL_GROUPS)) {
  for (const name of names) BY_NAME.set(name, group);
}

export function groupForTool(name) {
  const clean = String(name || "");
  if (!clean) return null;
  if (BY_NAME.has(clean)) return BY_NAME.get(clean);
  // `<server>__<tool>` is the only other shape she ever offers.
  if (clean.includes("__")) return "mcp";
  return null;
}

/** Which groups a set of tool definitions touches, in stable order. */
export function groupsForTools(tools = []) {
  const present = new Set();
  for (const tool of tools) {
    const group = groupForTool(tool?.function?.name);
    if (group) present.add(group);
  }
  return [...present];
}

/**
 * Keep the tools the router chose, plus the two groups that are never hidden.
 * A null/undefined decision means "no narrowing", which is the fail-open path.
 */
export function filterTools(tools = [], decision = null) {
  if (!decision) return tools;
  const allowed = new Set([...ALWAYS_GROUPS, ...(Array.isArray(decision.toolGroups) ? decision.toolGroups : [])]);
  if (decision.needsTools === false) {
    for (const tool of tools) {
      const group = groupForTool(tool?.function?.name);
      if (group === "core" || group === "memory_admin") allowed.add(group);
    }
  }
  return tools.filter((tool) => {
    const group = groupForTool(tool?.function?.name);
    // An unmapped tool is not silently dropped without a trace: the caller audits
    // the names it had to withhold. Keeping it would defeat narrowing.
    return Boolean(group) && allowed.has(group);
  });
}

export function ungroupedToolNames(tools = []) {
  return tools.map((tool) => tool?.function?.name).filter((name) => name && !groupForTool(name));
}
