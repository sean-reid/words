const FACES = [
  /[\u{3400}-\u{4DBF}\u{F900}-\u{FAFF}\u{2F800}-\u{2FA1F}]/u,
  /[\u{20000}-\u{2F7FF}]/u,
];

const asked = new Set<number>();

// Canvas text does not start a unicode-range download; this asks for the face a label needs.
export function requestRareHan(text: string): void {
  if (!document.fonts) return;
  FACES.forEach((face, i) => {
    const m = !asked.has(i) && face.exec(text);
    if (!m) return;
    asked.add(i);
    document.fonts.load('12px "Words Han"', m[0]).catch(() => asked.delete(i));
  });
}
