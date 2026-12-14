import { renderCharacter } from "./character";
import { APPEARANCES } from "./data/appearances";

const grid = document.getElementById("grid")!;

for (const appearance of APPEARANCES) {
  const card = document.createElement("article");
  const art = document.createElement("div");
  art.className = "art";
  renderCharacter(art, appearance, appearance.features.previewExpression);

  const copy = document.createElement("div");
  copy.className = "copy";
  const name = document.createElement("h2");
  name.textContent = appearance.name;
  const subtitle = document.createElement("small");
  subtitle.textContent = appearance.subtitle;
  const personality = document.createElement("p");
  personality.className = "personality";
  personality.textContent = appearance.features.personality;
  copy.append(name, subtitle, personality);

  card.append(art, copy);
  grid.append(card);
}
