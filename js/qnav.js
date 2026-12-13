// Question navigator: a compact numbered grid of the round, sitting right above
// the question cards. Grey = not answered yet, brand green = answered right,
// danger red = answered wrong, and the number you are on carries a dark ring
// instead of a third colour. In an exam the right answer stays hidden until you
// submit, so there the grid shows answered / not answered, and the colours show
// up in the review afterwards.

const LABELS = {
  ar: { nav: "شبكة أسئلة الجولة", chip: "سؤال" },
  en: { nav: "Question navigator", chip: "Question" },
};

const currentLang = () => (document.documentElement.lang === "en" ? "en" : "ar");

function cardState(card, mode) {
  if (mode === "review") {
    const value = card.getAttribute("data-qnav-state");
    return value === "correct" ? "correct" : value === "wrong" ? "wrong" : "none";
  }
  if (mode === "exam") {
    return card.querySelector("[data-exam-answer].selected") ? "answered" : "none";
  }
  let correct = false;
  let wrong = false;
  card.querySelectorAll("[data-practice-answer]").forEach((button) => {
    if (button.classList.contains("is-wrong")) wrong = true;
    else if (button.classList.contains("is-correct")) correct = true;
  });
  return wrong ? "wrong" : correct ? "correct" : "none";
}

export function mountQuestionNav(root, options = {}) {
  if (!root) return null;
  const mode = options.mode || "practice";
  const selector = options.cardSelector || "[data-question-card]";
  root.querySelectorAll("[data-qnav]").forEach((old) => old.remove());

  const cards = [...root.querySelectorAll(selector)];
  // One question needs no grid, and the admin's own question cards have none.
  if (cards.length < 2) return null;

  const nav = document.createElement("nav");
  nav.className = "q-nav";
  nav.setAttribute("data-qnav", mode);
  const grid = document.createElement("div");
  grid.className = "q-nav-grid";
  nav.appendChild(grid);

  const chips = cards.map((card, index) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "q-chip";
    chip.dataset.qnavIndex = String(index);
    const number = document.createElement("span");
    number.className = "q-chip-num";
    number.setAttribute("dir", "ltr");
    number.textContent = String(index + 1);
    chip.appendChild(number);
    grid.appendChild(chip);
    return chip;
  });

  cards[0].parentElement.insertBefore(nav, cards[0]);

  let active = 0;

  const paint = () => {
    const words = LABELS[currentLang()];
    nav.setAttribute("aria-label", words.nav);
    cards.forEach((card, index) => {
      const state = cardState(card, mode);
      const chip = chips[index];
      chip.classList.toggle("is-correct", state === "correct");
      chip.classList.toggle("is-wrong", state === "wrong");
      chip.classList.toggle("is-answered", state === "answered");
      chip.classList.toggle("is-current", index === active);
      chip.setAttribute("aria-label", `${words.chip} ${index + 1}`);
      if (index === active) chip.setAttribute("aria-current", "true");
      else chip.removeAttribute("aria-current");
    });
  };

  const setActive = (index) => {
    if (index === active) return;
    active = index;
    paint();
  };

  const onNavClick = (event) => {
    const chip = event.target.closest("[data-qnav-index]");
    if (!chip) return;
    const index = Number(chip.dataset.qnavIndex);
    const card = cards[index];
    if (!card) return;
    setActive(index);
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.add("is-qnav-target");
    setTimeout(() => card.classList.remove("is-qnav-target"), 1400);
  };
  nav.addEventListener("click", onNavClick);

  // The ring follows whichever question the reader is actually looking at.
  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      let best = active;
      let bestDistance = Infinity;
      cards.forEach((card, index) => {
        const box = card.getBoundingClientRect();
        if (box.bottom < 0 || box.top > window.innerHeight) return;
        const distance = Math.abs(box.top - 140);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      setActive(best);
    });
  };
  window.addEventListener("scroll", onScroll, { passive: true });

  // Answers arrive as class changes on the option buttons.
  const observer = new MutationObserver(paint);
  cards.forEach((card) =>
    observer.observe(card, { subtree: true, attributes: true, attributeFilter: ["class", "disabled"] }),
  );

  paint();
  return {
    refresh: paint,
    destroy() {
      window.removeEventListener("scroll", onScroll);
      nav.removeEventListener("click", onNavClick);
      observer.disconnect();
      nav.remove();
    },
  };
}
