/**
 * Deliver the pictures a search_images action found. Telegram sometimes refuses
 * a hotlinked image, so a rejection becomes the links plus one honest line
 * instead of silence.
 */
export async function deliverSearchImages({ actions = [], sendPhoto = null, sendText, limit = 3 } = {}) {
  const action = (actions || []).find(
    (entry) => entry?.name === "search_images" && entry.result?.ok && entry.result.images?.length,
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
    ? "I found this, but Telegram wouldn't accept the image, so here is the link:"
    : "I found this, but I can't send pictures here, so here is the link:";
  await sendText(`${prefix}\n${links}`);
  return { attempted: true, sent: false, imageUrl: null };
}
