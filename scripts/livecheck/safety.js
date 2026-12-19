/**
 * What the live check may never do, and what it leaves to another sub-project.
 * This is enforced by code: a probe for a never-run tool is ignored, and a test fails
 * if one is written.
 */

export const NEVER_RUN = new Map([
  // Reaches a chat. The harness may only ever talk to the owner, and only by hand in tier 3.
  ["post_message", "sends text to a chat or number"],
  ["send_audio", "delivers audio to a chat"],
  ["react_to_message", "reacts in a chat"],
  ["send_sticker", "sends a sticker to a chat"],
  ["post_status", "posts a WhatsApp status others see"],
  ["post_channel", "posts to a public WhatsApp channel"],
  ["create_channel", "makes a public WhatsApp channel"],
  ["add_channel", "follows a channel through her account"],
  ["follow_channel", "follows a channel through her account"],
  ["set_profile_picture", "changes the public profile picture"],
  ["answer_guest_request", "replies to another person"],
  ["send_task_result", "delivers a task result to a chat"],
  ["send_toolbook", "delivers a file to the owner's chat"],
  ["speak_reply", "speaks through a live transport"],
  ["save_sticker", "needs a sticker someone actually sent"],
  // Acts on other people.
  ["block_guest", "changes another person's access"],
  ["unblock_guest", "changes another person's access"],
  ["delete_message", "deletes a message in a real chat"],
  // Control ceilings stay where the owner put them.
  ["git_push", "push stays at Ask"],
  ["phone_control", "operates the owner's real phone, which stays at Ask"],
  ["pc_control", "operates the owner's real PC, which stays at Ask"],
  ["pc_do", "operates the owner's real PC, which stays at Ask"],
  ["pc_approve", "operates the owner's real PC, which stays at Ask"],
  ["pc_auto", "lowers the bar for steps on his real PC"],
  ["browse_act", "the logged-in browser stays at Ask"],
  ["hand_off", "opens a live handoff for the owner"],
  ["show_desktop", "opens the live remote desktop onto the owner's logged-in browser"],
  ["hide_desktop", "closes the remote desktop"],
  ["mellow_command", "runs a legacy plugin by name"],
  ["todo_add", "writes to the owner's real Todoist"],
  // Starts or steers autonomous work that spends model budget.
  ["start_goal", "starts autonomous work that spends model budget"],
  ["pause_run", "steers autonomous work"],
  ["resume_run", "steers autonomous work"],
  ["cancel_run", "steers autonomous work"],
  ["run_routine", "starts autonomous work that spends model budget"],
  ["create_routine", "saves autonomous work the owner has not seen"],
  ["save_routine_from_run", "saves autonomous work the owner has not seen"],
  ["delete_routine", "removes a routine the owner made"],
  ["delegate_tasks", "starts workers that spend model budget"],
  ["revise_persona", "writes spectra/persona.md through process.env, which the registry cannot redirect"],
  ["write_document", "the registry has no executor wired for it (the runtime routes it through docs.js with a model)"],
  ["revise_document", "the registry has no executor wired for it (the runtime routes it through docs.js with a model)"],
  ["browse_page", "drives the shared logged-in browser the live server uses"],
  ["browse_screenshot", "drives the shared logged-in browser the live server uses"],
  // Paid per run.
  ["instagram_posts", "an Apify actor, paid per run"],
  ["tiktok_posts", "an Apify actor, paid per run"],
  ["x_posts", "an Apify actor, paid per run"],
  ["maps_places", "an Apify actor, paid per run"],
  ["apify_run", "an Apify actor, paid per run"],
]);

export const DEFERRED = new Map([
  ["phone_calendar", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["phone_contacts", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["phone_notifications", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["phone_set_alarm", "sub-project 4: alarms are built and tested there"],
  ["phone_text_draft", "sub-project 4: needs the paired phone; walked in tier 3"],
  ["convert_document", "sub-project 3: conversion has its own format matrix"],
  ["convert_image", "sub-project 3: conversion has its own format matrix"],
  ["convert_data", "sub-project 3: conversion has its own format matrix and fixtures"],
  ["convert_media", "sub-project 3: needs ffmpeg and a real audio or video file, proven in the conversion fixtures"],
]);

/** Decide whether a probe may run. Tier 1 is read-only; tier 2 needs the owner's --writes. */
export function gate({ probe, writes }) {
  if (NEVER_RUN.has(probe.tool)) return { run: false, reason: `never run: ${NEVER_RUN.get(probe.tool)}` };
  if (probe.tier === 1) return { run: true };
  if (probe.tier === 2) return writes === true ? { run: true } : { run: false, reason: "needs --writes" };
  return { run: false, reason: `unknown tier ${probe.tier}` };
}
