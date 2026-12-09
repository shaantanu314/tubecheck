import { describe, expect, it } from "vitest";
import { aboutCheck } from "./aboutCheck";

const cooking = ["Easy pasta recipes for busy weeknights", "Homemade pasta dough from scratch", "Sourdough bread for beginners", "Quick pasta sauce recipes", "Weeknight dinner recipes with chicken", "Bread baking mistakes beginners make"].map((title) => ({ title }));

const GOOD =
  "I'm Maria and I cook every recipe you see here in my own kitchen. Each video shows pasta, bread and weeknight dinner recipes from scratch, with my own testing notes and mistakes. I film, edit and write everything myself.";

const ids = (r: ReturnType<typeof aboutCheck>) => r.findings.map((f) => f.id);

describe("aboutCheck", () => {
  it("flags an empty About", () => {
    expect(ids(aboutCheck("", cooking))).toEqual(["empty"]);
    expect(ids(aboutCheck("   \n ", cooking))).toEqual(["empty"]);
  });

  it("flags a short About", () => {
    const r = aboutCheck("I make recipes.", cooking);
    expect(ids(r)).toContain("short");
    expect(r.findings.find((f) => f.id === "short")?.label).toContain("15 characters");
  });

  it("returns no findings for a good About", () => {
    expect(ids(aboutCheck(GOOD, cooking))).toEqual([]);
  });

  it("flags automation and mass-production wording, quoting the phrase", () => {
    for (const phrase of ["AI-generated stories", "uploads daily", "Daily uploads", "best compilation", "videos 24/7", "fully automated channel"]) {
      const r = aboutCheck(`${GOOD} ${phrase} about pasta and bread.`, cooking);
      expect(ids(r), phrase).toContain("automation");
    }
  });

  it("flags an About that never says who makes the videos", () => {
    const r = aboutCheck("Pasta recipes, bread recipes and weeknight dinner recipes for everyone. Delicious food every single time, simple ingredients, big flavour.", cooking);
    expect(ids(r)).toEqual(["no-maker"]);
  });

  it("flags a topic mismatch between About and titles", () => {
    const r = aboutCheck(
      "I am a travel photographer exploring mountains, beaches and cities around the globe, with stories from every continent I visit. Join my adventures.",
      cooking,
    );
    expect(ids(r)).toEqual(["topic-mismatch"]);
  });

  it("skips the topic check when there are too few uploads", () => {
    const r = aboutCheck("I am a travel photographer exploring mountains, beaches and cities around the globe, with stories from every continent I visit.", cooking.slice(0, 2));
    expect(ids(r)).not.toContain("topic-mismatch");
  });

  it("does not crash on non-English text and only checks length", () => {
    const jp = aboutCheck("毎日更新！面白い動画をお届けします。チャンネル登録お願いします。", cooking);
    expect(jp.languageChecked).toBe(false);
    expect(ids(jp)).toEqual(["short"]);
    const ru = aboutCheck("Мы делаем видео о путешествиях по всему миру. ".repeat(4), cooking);
    expect(ru.languageChecked).toBe(false);
    expect(ids(ru)).toEqual([]);
    expect(() => aboutCheck("😀😀😀", [])).not.toThrow();
  });
});
