/**
 * Deliver the pictures an action produced — found by search or generated.
 * Telegram sometimes refuses a hotlinked image, so a rejection becomes the
 * links plus one honest line instead of silence.
 *
 * Every picture the action brought back goes out, not only the first: "send me
 * five" used to arrive as one picture and four links.
 */
const PICTURE_ACTIONS = ["search_images", "generate_image"];
// Ten is the ceiling she is asked for; beyond that a chat is just a slideshow.
export const MAX_PICTURES = 10;

export async function deliverSearchImages({ actions = [], sendPhoto = null, sendText, limit = MAX_PICTURES } = {}) {
  const action = (actions || []).find(
    (entry) => PICTURE_ACTIONS.includes(entry?.name) && entry.result?.ok && entry.result.images?.length,
  );
  if (!action) return { attempted: false, sent: false };
  const images = action.result.images
    .filter((image) => /^https?:\/\//i.test(image?.imageUrl || ""))
    .slice(0, Math.max(1, limit));
  if (!images.length) return { attempted: false, sent: false };

  if (typeof sendPhoto === "function") {
    let count = 0;
    for (const image of images) {
      try {
        await sendPhoto(image.imageUrl);
        count += 1;
      } catch {
        // One refusal is the transport's answer, not a reason to keep hammering it.
        break;
      }
    }
    if (count) return { attempted: true, sent: true, imageUrl: images[0].imageUrl, count };
  }

  const links = images.map((image, index) => `${index + 1}. ${image.imageUrl}`).join("\n");
  const prefix = sendPhoto
    ? "Here's the picture — Telegram wouldn't take the image itself, so here is the link:"
    : "Here's the picture as a link, since I can't send images here:";
  await sendText(`${prefix}\n${links}`);
  return { attempted: true, sent: false, imageUrl: null };
}
