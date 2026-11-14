/**
 * Deliver the pictures an action produced — found by search or generated.
 * Telegram sometimes refuses a hotlinked image, so a rejection becomes the
 * links plus one honest line instead of silence.
 */
const PICTURE_ACTIONS = ["search_images", "generate_image"];

export async function deliverSearchImages({ actions = [], sendPhoto = null, sendText, limit = 3 } = {}) {
  const action = (actions || []).find(
    (entry) => PICTURE_ACTIONS.includes(entry?.name) && entry.result?.ok && entry.result.images?.length,
  );
  if (!action) return { attempted: false, sent: false };
  const images = action.result.images
    .filter((image) => /^https?:\/\//i.test(image?.imageUrl || ""))
    .slice(0, Math.max(1, limit));
  if (!images.length) return { attempted: false, sent: false };

  if (typeof sendPhoto === "function") {
    try {
      await sendPhoto(images[0].imageUrl);
      return { attempted: true, sent: true, imageUrl: images[0].imageUrl };
    } catch {
      // Fall through to the links below; the owner must always get an answer.
    }
  }

  const links = images.map((image, index) => `${index + 1}. ${image.imageUrl}`).join("\n");
  const prefix = sendPhoto
    ? "Here's the picture — Telegram wouldn't take the image itself, so here is the link:"
    : "Here's the picture as a link, since I can't send images here:";
  await sendText(`${prefix}\n${links}`);
  return { attempted: true, sent: false, imageUrl: null };
}
