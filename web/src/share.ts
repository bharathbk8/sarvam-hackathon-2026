// Makes a picture of her finished kolam and hands it to the phone's own share sheet.
// She picks who gets it. Nothing is sent before that, and nothing passes through our server.

import { diamond, SCALE } from "./kolam";

const WIDE = 1080;
const TALL = 1350;
const REACH = 3;
const FONT = '"Baloo Thambi 2", "Noto Sans Tamil", sans-serif';
const NAME = "kolam.png";

export async function kolamPicture(line: string, title: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDE;
  canvas.height = TALL;
  const pen = canvas.getContext("2d")!;
  // The letters are loaded first, or the picture could be drawn in another font.
  await Promise.allSettled([document.fonts.load(`700 64px ${FONT}`, line), document.fonts.load(`500 40px ${FONT}`, title)]);

  pen.fillStyle = "#8a2b1f";
  pen.fillRect(0, 0, WIDE, TALL);

  const { dots, lines } = diamond(REACH);
  const scale = 860 / ((REACH * 2 + 2) * 2 * SCALE);
  pen.save();
  pen.translate(WIDE / 2, 510);
  pen.scale(scale, scale);
  pen.strokeStyle = "#fff8ec";
  pen.lineWidth = 2.4;
  for (const d of lines) pen.stroke(new Path2D(d));
  pen.fillStyle = "#f7bc0a";
  for (const [x, y] of dots) {
    pen.beginPath();
    pen.arc(x * SCALE, y * SCALE, 2.4, 0, 2 * Math.PI);
    pen.fill();
  }
  pen.restore();

  pen.textAlign = "center";
  pen.fillStyle = "#fff8ec";
  pen.font = `700 64px ${FONT}`;
  pen.fillText(line, WIDE / 2, 1110, WIDE - 120);
  pen.fillStyle = "#f7bc0a";
  pen.font = `500 40px ${FONT}`;
  pen.fillText(title, WIDE / 2, 1210, WIDE - 120);

  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("The picture could not be made");
  return new File([blob], NAME, { type: "image/png" });
}

export type Shared = "shared" | "closed" | "saved";
type Sharer = Pick<Navigator, "share" | "canShare">;

/** Opens the share sheet. A browser that cannot share pictures saves the picture instead. */
export async function share(
  picture: File,
  text: string,
  sharer: Partial<Sharer> = navigator,
  save: (picture: File) => void = download,
): Promise<Shared> {
  if (sharer.share && sharer.canShare?.({ files: [picture] })) {
    try {
      await sharer.share({ files: [picture], text });
      return "shared";
    } catch (error) {
      // She closed the sheet without picking anyone.
      if ((error as Error).name === "AbortError") return "closed";
      console.warn("Could not share, saving instead", error);
    }
  }
  save(picture);
  return "saved";
}

function download(picture: File): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(picture);
  link.download = picture.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
