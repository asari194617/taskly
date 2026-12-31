import type { Locator } from "@playwright/test";

export function textContrast(label: Locator) {
  return contrastRatio(label, "text");
}

// Composite solid CSS colors in sRGB, including translucent backgrounds on ancestors.
export function contrastRatio(target: Locator, part: "text" | "placeholder" | "border" | "outline") {
  return target.evaluate(async (element, part) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
    const ctx = document.createElement("canvas").getContext("2d")!;
    function paint(color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    }
    function luminance() {
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (byte) => {
        const c = byte / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const backgrounds: string[] = [];
    for (let node = element.parentElement; node; node = node.parentElement) {
      backgrounds.unshift(getComputedStyle(node).backgroundColor);
    }
    backgrounds.forEach(paint);
    const parent = luminance();
    const style = getComputedStyle(element);
    if (part !== "border" || style.backgroundClip === "border-box") paint(style.backgroundColor);
    const background = part === "border" ? parent : luminance();
    if (part === "border") {
      paint(style.borderBottomColor);
    } else if (part === "outline") {
      paint(style.outlineColor);
    } else if (part === "placeholder") {
      const placeholder = getComputedStyle(element, "::placeholder");
      ctx.globalAlpha = Number(placeholder.opacity);
      paint(placeholder.color);
    } else {
      paint(style.color);
    }
    const foreground = luminance();
    return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
  }, part);
}
